"""Student photo and documents, kept in a private Supabase Storage bucket.

Files are private personal records (photos, ID cards, certificates), so the
bucket is not public: the app hands out short-lived signed links instead.
What is stored for each student lives in students.metadata:
  photo_path  -> storage path of the current photo
  documents   -> [{id, name, path, size, content_type, uploaded_at}]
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

STUDENT_FILES_BUCKET = "student-files"
SIGNED_URL_SECONDS = 60 * 60
PHOTO_MAX_BYTES = 5 * 1024 * 1024
DOCUMENT_MAX_BYTES = 10 * 1024 * 1024
MAX_DOCUMENTS = 20

PHOTO_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
DOCUMENT_TYPES = {
    **PHOTO_TYPES,
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

_bucket_ready = False
_bucket_lock = threading.Lock()


def _storage():
    return get_supabase_admin_client().storage


def ensure_student_files_bucket() -> None:
    """Create the private bucket the first time it is needed."""
    global _bucket_ready
    if _bucket_ready:
        return
    with _bucket_lock:
        if _bucket_ready:
            return
        names = {getattr(bucket, "name", None) or getattr(bucket, "id", None) for bucket in _storage().list_buckets()}
        if STUDENT_FILES_BUCKET not in names:
            _storage().create_bucket(
                STUDENT_FILES_BUCKET,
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


def _student_row(school_id: str, student_id: str) -> dict[str, Any]:
    rows = (
        get_supabase_admin_client()
        .table("students")
        .select("id,school_id,metadata")
        .eq("school_id", school_id)
        .eq("id", student_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Student not found")
    return dict(rows[0])


def _save_metadata(school_id: str, student_id: str, metadata: dict[str, Any]) -> None:
    (
        get_supabase_admin_client()
        .table("students")
        .update({"metadata": metadata})
        .eq("school_id", school_id)
        .eq("id", student_id)
        .execute()
    )


def _signed_url(path: str) -> str | None:
    try:
        result = _storage().from_(STUDENT_FILES_BUCKET).create_signed_url(path, SIGNED_URL_SECONDS)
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
        _storage().from_(STUDENT_FILES_BUCKET).remove(paths)
    except Exception:
        pass  # a missing object must not block the change in the record


def _clean_name(name: str) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in {"-", "_", "."} else "_" for ch in (name or "").strip())
    return cleaned[-120:] or "file"


def list_student_files(school_id: str, student_id: str) -> dict[str, Any]:
    metadata = _metadata(_student_row(school_id, student_id))
    photo_path = str(metadata.get("photo_path") or "").strip()
    documents = []
    for item in metadata.get("documents") or []:
        if not isinstance(item, dict) or not item.get("path"):
            continue
        documents.append(
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "size": item.get("size"),
                "content_type": item.get("content_type"),
                "uploaded_at": item.get("uploaded_at"),
                "url": _signed_url(str(item["path"])),
            }
        )
    return {"photo_url": _signed_url(photo_path) if photo_path else None, "documents": documents}


async def upload_student_file(school_id: str, student_id: str, kind: str, file: UploadFile) -> dict[str, Any]:
    if kind not in {"photo", "document"}:
        raise HTTPException(status_code=400, detail="Choose photo or document")
    row = _student_row(school_id, student_id)
    metadata = _metadata(row)

    name = _clean_name(file.filename or f"{kind}.bin")
    extension = Path(name).suffix.lower()
    allowed = PHOTO_TYPES if kind == "photo" else DOCUMENT_TYPES
    if extension not in allowed:
        kinds = "JPG, PNG or WEBP" if kind == "photo" else "PDF, Word, JPG, PNG or WEBP"
        raise HTTPException(status_code=400, detail=f"This file type is not allowed. Use {kinds}.")
    content = await file.read()
    limit = PHOTO_MAX_BYTES if kind == "photo" else DOCUMENT_MAX_BYTES
    if not content:
        raise HTTPException(status_code=400, detail="The file is empty")
    if len(content) > limit:
        raise HTTPException(status_code=400, detail=f"The file is larger than {limit // (1024 * 1024)} MB")
    documents = [item for item in (metadata.get("documents") or []) if isinstance(item, dict)]
    if kind == "document" and len(documents) >= MAX_DOCUMENTS:
        raise HTTPException(status_code=400, detail=f"A student can have at most {MAX_DOCUMENTS} documents")

    content_type = allowed[extension] or mimetypes.guess_type(name)[0] or "application/octet-stream"
    path = f"{school_id}/{student_id}/{kind}s/{uuid4().hex}-{name}"
    ensure_student_files_bucket()
    try:
        _storage().from_(STUDENT_FILES_BUCKET).upload(
            path=path,
            file=content,
            file_options={"content-type": content_type, "upsert": "false"},
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail="The file could not be uploaded") from exc

    # Read again just before writing, so a parallel upload is not lost.
    metadata = _metadata(_student_row(school_id, student_id))
    if kind == "photo":
        old_path = str(metadata.get("photo_path") or "").strip()
        metadata["photo_path"] = path
        _save_metadata(school_id, student_id, metadata)
        _remove([old_path])
        return {"kind": "photo", "url": _signed_url(path)}

    entry = {
        "id": uuid4().hex,
        "name": file.filename or name,
        "path": path,
        "size": len(content),
        "content_type": content_type,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }
    metadata["documents"] = [item for item in (metadata.get("documents") or []) if isinstance(item, dict)] + [entry]
    _save_metadata(school_id, student_id, metadata)
    return {"kind": "document", "id": entry["id"], "name": entry["name"], "size": entry["size"], "url": _signed_url(path)}


def delete_student_file(school_id: str, student_id: str, file_id: str) -> None:
    metadata = _metadata(_student_row(school_id, student_id))
    if file_id == "photo":
        old_path = str(metadata.pop("photo_path", "") or "").strip()
        _save_metadata(school_id, student_id, metadata)
        _remove([old_path])
        return
    documents = [item for item in (metadata.get("documents") or []) if isinstance(item, dict)]
    target = next((item for item in documents if str(item.get("id")) == file_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Document not found")
    metadata["documents"] = [item for item in documents if item is not target]
    _save_metadata(school_id, student_id, metadata)
    _remove([str(target.get("path") or "")])


def remove_all_student_files(row: dict[str, Any]) -> None:
    """Called when a student is deleted."""
    metadata = _metadata(row)
    paths = [str(metadata.get("photo_path") or "")]
    paths += [str(item.get("path") or "") for item in metadata.get("documents") or [] if isinstance(item, dict)]
    _remove(paths)


def photo_links(school_id: str, student_ids: list[str]) -> dict[str, str]:
    """Signed photo links for several students at once (for the directory cards)."""
    ids = [str(item).strip() for item in student_ids if str(item).strip()][:200]
    if not ids:
        return {}
    rows = (
        get_supabase_admin_client()
        .table("students")
        .select("id,metadata")
        .eq("school_id", school_id)
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    path_by_id = {str(row["id"]): str(_metadata(row).get("photo_path") or "").strip() for row in rows}
    paths = [path for path in path_by_id.values() if path]
    if not paths:
        return {}
    try:
        signed = _storage().from_(STUDENT_FILES_BUCKET).create_signed_urls(paths, SIGNED_URL_SECONDS)
    except Exception:
        return {}
    url_by_path: dict[str, str] = {}
    for item in signed or []:
        item = item if isinstance(item, dict) else getattr(item, "__dict__", {})
        url = item.get("signedURL") or item.get("signedUrl") or item.get("signed_url")
        if item.get("path") and url:
            url_by_path[str(item["path"])] = url
    return {student_id: url_by_path[path] for student_id, path in path_by_id.items() if path in url_by_path}
