"""Student photo and documents: private bucket, one photo, many documents, cleanup."""
from __future__ import annotations

import asyncio
import io
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, UploadFile

from app.services import student_files
from tests.test_students_module import FakeTable, SCHOOL


class FakeBucket:
    def __init__(self, store):
        self.store = store

    def upload(self, path, file, file_options):
        self.store["objects"][path] = file

    def remove(self, paths):
        for path in paths:
            self.store["objects"].pop(path, None)

    def create_signed_url(self, path, seconds):
        return {"signedURL": f"https://signed/{path}?t={seconds}"}

    def create_signed_urls(self, paths, seconds):
        return [{"path": path, "signedURL": f"https://signed/{path}?t={seconds}"} for path in paths]


class FakeStorage:
    def __init__(self):
        self.store = {"objects": {}, "buckets": [], "created": []}

    def list_buckets(self):
        return [SimpleNamespace(name=name) for name in self.store["buckets"]]

    def create_bucket(self, name, options=None):
        self.store["buckets"].append(name)
        self.store["created"].append((name, options))

    def from_(self, _bucket):
        return FakeBucket(self.store)


@pytest.fixture()
def env(monkeypatch):
    data = {"students": [{"id": "s1", "school_id": SCHOOL, "metadata": {"city": "Shimla"}}]}
    storage = FakeStorage()
    client = SimpleNamespace(table=lambda name: FakeTable(data, name), storage=storage)
    monkeypatch.setattr(student_files, "get_supabase_admin_client", lambda: client)
    monkeypatch.setattr(student_files, "_bucket_ready", False)
    return data, storage


def _file(name, content=b"data"):
    return UploadFile(filename=name, file=io.BytesIO(content))


def _upload(kind, name, content=b"data"):
    return asyncio.run(student_files.upload_student_file(SCHOOL, "s1", kind, _file(name, content)))


def test_files_go_to_a_private_bucket_and_other_details_stay(env):
    data, storage = env
    _upload("photo", "face.jpg")
    assert storage.store["created"] == [("student-files", {"public": False, "file_size_limit": student_files.DOCUMENT_MAX_BYTES})]
    meta = data["students"][0]["metadata"]
    assert meta["city"] == "Shimla" and meta["photo_path"].startswith(f"{SCHOOL}/s1/photos/")


def test_a_new_photo_replaces_the_old_one(env):
    data, storage = env
    _upload("photo", "one.jpg")
    first = data["students"][0]["metadata"]["photo_path"]
    _upload("photo", "two.png")
    second = data["students"][0]["metadata"]["photo_path"]
    assert first != second and first not in storage.store["objects"] and second in storage.store["objects"]


def test_documents_are_listed_with_signed_links_and_can_be_removed(env):
    data, storage = env
    doc = _upload("document", "TC certificate.pdf")
    _upload("document", "aadhaar.png")
    listed = student_files.list_student_files(SCHOOL, "s1")
    assert [item["name"] for item in listed["documents"]] == ["TC certificate.pdf", "aadhaar.png"]
    assert listed["documents"][0]["url"].startswith("https://signed/") and listed["photo_url"] is None
    student_files.delete_student_file(SCHOOL, "s1", doc["id"])
    assert [item["name"] for item in student_files.list_student_files(SCHOOL, "s1")["documents"]] == ["aadhaar.png"]
    assert len(storage.store["objects"]) == 1


def test_wrong_type_empty_and_too_large_files_are_refused(env):
    for kind, name, content in [("photo", "x.pdf", b"a"), ("document", "x.exe", b"a"), ("document", "x.pdf", b"")]:
        with pytest.raises(HTTPException) as exc:
            _upload(kind, name, content)
        assert exc.value.status_code == 400
    with pytest.raises(HTTPException):
        _upload("photo", "big.jpg", b"0" * (student_files.PHOTO_MAX_BYTES + 1))


def test_deleting_a_student_removes_its_files(env):
    data, storage = env
    _upload("photo", "face.jpg")
    _upload("document", "tc.pdf")
    student_files.remove_all_student_files(data["students"][0])
    assert storage.store["objects"] == {}


def test_photo_links_for_many_students_only_cover_students_with_a_photo(env):
    data, storage = env
    data["students"].append({"id": "s2", "school_id": SCHOOL, "metadata": {}})
    data["students"].append({"id": "s3", "school_id": "other-school", "metadata": {"photo_path": "x/y.jpg"}})
    _upload("photo", "face.jpg")
    links = student_files.photo_links(SCHOOL, ["s1", "s2", "s3"])
    assert list(links) == ["s1"] and links["s1"].startswith("https://signed/")
