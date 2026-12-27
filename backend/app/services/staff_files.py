"""Staff documents (ID proofs, certificates, appointment letters), kept in a private bucket.

Built the same way as student_files: the bucket is not public, the app hands out short-lived
signed links, and the list of a staff member's documents lives in staff_members.metadata:
  documents -> [{id, name, path, size, content_type, uploaded_at}]
Teaching and non-teaching staff are both rows of staff_members, so one set of routes serves both.
The staff photo is not stored here; it stays where Add Staff keeps it (metadata.photoDataUrl).
"""

from __future__ import annotations

import json
import mimetypes
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, UploadFile

from app.services.supabase_admin import get_supabase_admin_client

STAFF_FILES_BUCKET = "staff-files"
SIGNED_URL_SECONDS = 60 * 60
DOCUMENT_MAX_BYTES = 10 * 1024 * 1024
MAX_DOCUMENTS = 20

DOCUMENT_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

_bucket_ready = False
_bucket_lock = threading.Lock()


def _storage():
    return get_supabase_admin_client().storage


def ensure_staff_files_bucket() -> None:
    """Create the private bucket the first time it is needed."""
    global _bucket_ready
    if _bucket_ready:
        return
    with _bucket_lock:
        if _bucket_ready:
            return
        names = {getattr(bucket, "name", None) or getattr(bucket, "id", None) for bucket in _storage().list_buckets()}
        if STAFF_FILES_BUCKET not in names:
            _storage().create_bucket(
                STAFF_FILES_BUCKET,
                options={"public": False, "file_size_limit": DOCUMENT_MAX_BYTES},
            )
        _bucket_ready = True


def _metadata(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("metadata") or {}
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            value = {}
    return dict(value) if isinstance(value, dict) else {}


def _staff_row(school_id: str, staff_id: str) -> dict[str, Any]:
    rows = (
        get_supabase_admin_client()
        .table("staff_members")
        .select("id,school_id,metadata")
        .eq("school_id", school_id)
        .eq("id", staff_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Staff member not found")
    return dict(rows[0])


def _save_metadata(school_id: str, staff_id: str, metadata: dict[str, Any]) -> None:
    (
        get_supabase_admin_client()
        .table("staff_members")
        .update({"metadata": metadata})
        .eq("school_id", school_id)
        .eq("id", staff_id)
        .execute()
    )


def _signed_url(path: str) -> str | None:
    try:
        result = _storage().from_(STAFF_FILES_BUCKET).create_signed_url(path, SIGNED_URL_SECONDS)
    except Exception:
        return None
    if isinstance(result, dict):
        return result.get("signedURL") or result.get("signedUrl") or result.get("signed_url")
    return getattr(result, "signed_url", None) or getattr(result, "signedURL", None)


def _remove(paths: list[str]) -> None:
    paths = [path for path in paths if path]
    if not paths:
        return
    try:
        _storage().from_(STAFF_FILES_BUCKET).remove(paths)
    except Exception:
        pass  # a missing object must not block the change in the record


def _clean_name(name: str) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in {"-", "_", "."} else "_" for ch in (name or "").strip())
    return cleaned[-120:] or "file"


def _documents(metadata: dict[str, Any]) -> list[dict[str, Any]]:
    return [item for item in (metadata.get("documents") or []) if isinstance(item, dict) and item.get("path")]


def list_staff_files(school_id: str, staff_id: str) -> dict[str, Any]:
    metadata = _metadata(_staff_row(school_id, staff_id))
    return {
        "documents": [
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "size": item.get("size"),
                "content_type": item.get("content_type"),
                "uploaded_at": item.get("uploaded_at"),
                "url": _signed_url(str(item["path"])),
            }
            for item in _documents(metadata)
        ]
    }


async def upload_staff_document(school_id: str, staff_id: str, file: UploadFile) -> dict[str, Any]:
    metadata = _metadata(_staff_row(school_id, staff_id))

    name = _clean_name(file.filename or "document.bin")
    extension = Path(name).suffix.lower()
    if extension not in DOCUMENT_TYPES:
        raise HTTPException(status_code=400, detail="This file type is not allowed. Use PDF, Word, JPG, PNG or WEBP.")
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="The file is empty")
    if len(content) > DOCUMENT_MAX_BYTES:
        raise HTTPException(status_code=400, detail=f"The file is larger than {DOCUMENT_MAX_BYTES // (1024 * 1024)} MB")
    if len(_documents(metadata)) >= MAX_DOCUMENTS:
        raise HTTPException(status_code=400, detail=f"A staff member can have at most {MAX_DOCUMENTS} documents")

    content_type = DOCUMENT_TYPES[extension] or mimetypes.guess_type(name)[0] or "application/octet-stream"
    path = f"{school_id}/{staff_id}/documents/{uuid4().hex}-{name}"
    ensure_staff_files_bucket()
    try:
        _storage().from_(STAFF_FILES_BUCKET).upload(
            path=path,
            file=content,
            file_options={"content-type": content_type, "upsert": "false"},
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail="The file could not be uploaded") from exc

    entry = {
        "id": uuid4().hex,
        "name": file.filename or name,
        "path": path,
        "size": len(content),
        "content_type": content_type,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }
    # Read again just before writing, so a parallel upload or edit is not lost.
    metadata = _metadata(_staff_row(school_id, staff_id))
    metadata["documents"] = _documents(metadata) + [entry]
    _save_metadata(school_id, staff_id, metadata)
    return {"id": entry["id"], "name": entry["name"], "size": entry["size"], "url": _signed_url(path)}


def delete_staff_document(school_id: str, staff_id: str, file_id: str) -> None:
    metadata = _metadata(_staff_row(school_id, staff_id))
    documents = _documents(metadata)
    target = next((item for item in documents if str(item.get("id")) == file_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Document not found")
    metadata["documents"] = [item for item in documents if item is not target]
    _save_metadata(school_id, staff_id, metadata)
    _remove([str(target.get("path") or "")])
