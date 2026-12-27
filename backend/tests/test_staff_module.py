"""Staff: edits keep the photo and documents; documents are uploaded, listed and removed."""
import asyncio
import io

import pytest
from fastapi import HTTPException, UploadFile

from app.services import staff_files, supabase_invigilators, supabase_teachers


class _Resp:
    def __init__(self, data):
        self.data = data


class _Table:
    """A one-row staff_members table in memory."""

    def __init__(self, row):
        self.row = row
        self.updates: list[dict] = []

    def table(self, _name):
        return self

    def select(self, *_a, **_k):
        return self

    def eq(self, *_a):
        return self

    def neq(self, *_a):
        return self

    def limit(self, _n):
        return self

    def update(self, payload):
        self.updates.append(payload)
        self.row = {**self.row, **payload}
        return self

    def execute(self):
        return _Resp([dict(self.row)])


def _stored_row():
    return {
        "id": "s1",
        "school_id": "school",
        "full_name": "Old Name",
        "staff_type": "teaching",
        "employee_code": "E1",
        "is_active": True,
        "metadata": {
            "subject": "Physics",
            "photoDataUrl": "data:image/png;base64,AAA",
            "documents": [{"id": "d1", "name": "id.pdf", "path": "school/s1/documents/x-id.pdf"}],
        },
    }


def test_editing_a_teacher_keeps_photo_and_documents(monkeypatch):
    table = _Table(_stored_row())
    monkeypatch.setattr(supabase_teachers, "get_supabase_admin_client", lambda: table)
    monkeypatch.setattr(supabase_teachers, "_get_teacher_row", lambda school_id, teacher_id: dict(table.row))
    # The edit form sends its own metadata and no photo: both used to be wiped.
    supabase_teachers.update_teacher("school", "s1", {"name": "New Name", "metadata": {"category": "Teacher"}})
    saved = table.updates[-1]["metadata"]
    assert saved["photoDataUrl"] == "data:image/png;base64,AAA"
    assert saved["documents"][0]["id"] == "d1"
    assert saved["category"] == "Teacher"


def test_a_new_photo_in_the_same_edit_replaces_the_old_one(monkeypatch):
    table = _Table(_stored_row())
    monkeypatch.setattr(supabase_teachers, "get_supabase_admin_client", lambda: table)
    monkeypatch.setattr(supabase_teachers, "_get_teacher_row", lambda school_id, teacher_id: dict(table.row))
    supabase_teachers.update_teacher(
        "school", "s1", {"photoDataUrl": "data:image/png;base64,NEW", "metadata": {"category": "Teacher"}}
    )
    assert table.updates[-1]["metadata"]["photoDataUrl"] == "data:image/png;base64,NEW"


def test_editing_non_teaching_staff_keeps_photo_and_documents(monkeypatch):
    row = {**_stored_row(), "staff_type": "non_teaching"}
    table = _Table(row)
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: table)
    monkeypatch.setattr(supabase_invigilators, "get_invigilator", lambda school_id, staff_id: dict(table.row))
    supabase_invigilators.update_invigilator("school", "s1", {"metadata": {"category": "Peon"}})
    saved = table.updates[-1]["metadata"]
    assert saved["photoDataUrl"] and saved["documents"][0]["id"] == "d1" and saved["category"] == "Peon"


class _Bucket:
    def __init__(self):
        self.uploaded: list[str] = []
        self.removed: list[str] = []

    def from_(self, _bucket):
        return self

    def upload(self, path, file, file_options):
        self.uploaded.append(path)

    def remove(self, paths):
        self.removed.extend(paths)

    def create_signed_url(self, path, _seconds):
        return {"signedURL": f"https://signed/{path}"}


def _setup_files(monkeypatch, documents=None):
    row = {"id": "s1", "school_id": "school", "metadata": {"category": "Peon", "documents": documents or []}}
    table = _Table(row)
    bucket = _Bucket()
    monkeypatch.setattr(staff_files, "get_supabase_admin_client", lambda: table)
    monkeypatch.setattr(staff_files, "_storage", lambda: bucket)
    monkeypatch.setattr(staff_files, "ensure_staff_files_bucket", lambda: None)
    return table, bucket


def _upload(name: str, content: bytes) -> UploadFile:
    return UploadFile(filename=name, file=io.BytesIO(content))


def test_a_document_is_stored_and_listed(monkeypatch):
    table, bucket = _setup_files(monkeypatch)
    result = asyncio.run(staff_files.upload_staff_document("school", "s1", _upload("Aadhaar Card.pdf", b"%PDF-1")))
    assert bucket.uploaded and bucket.uploaded[0].startswith("school/s1/documents/")
    assert result["name"] == "Aadhaar Card.pdf" and result["url"].startswith("https://signed/")
    # The rest of the record's metadata is kept.
    assert table.row["metadata"]["category"] == "Peon"
    listed = staff_files.list_staff_files("school", "s1")["documents"]
    assert [item["name"] for item in listed] == ["Aadhaar Card.pdf"]


def test_unsupported_or_empty_files_are_refused(monkeypatch):
    _setup_files(monkeypatch)
    with pytest.raises(HTTPException) as wrong_type:
        asyncio.run(staff_files.upload_staff_document("school", "s1", _upload("run.exe", b"MZ")))
    assert wrong_type.value.status_code == 400
    with pytest.raises(HTTPException) as empty:
        asyncio.run(staff_files.upload_staff_document("school", "s1", _upload("a.pdf", b"")))
    assert empty.value.status_code == 400


def test_removing_a_document_deletes_the_file_too(monkeypatch):
    table, bucket = _setup_files(monkeypatch, [{"id": "d1", "name": "a.pdf", "path": "school/s1/documents/a.pdf"}])
    staff_files.delete_staff_document("school", "s1", "d1")
    assert table.row["metadata"]["documents"] == []
    assert bucket.removed == ["school/s1/documents/a.pdf"]
