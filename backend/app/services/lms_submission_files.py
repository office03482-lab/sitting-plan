"""Students' assignment submission files, kept in a private Supabase Storage bucket.

A student's work is personal, so new submission files go to a bucket that is not
public. The submission stores only the storage path of each file; whoever may read
the submission (the student, or staff of the course) gets a short-lived signed link.

Older submissions still hold public links (bucket "assignment-submissions"); those
files are left where they are and shown as before.
"""

from __future__ import annotations

import threading
from typing import Any, Iterable
from uuid import uuid4

from fastapi import HTTPException, UploadFile

from app.services.supabase_admin import get_supabase_admin_client
from app.services.supabase_storage import read_validated_upload

SUBMISSIONS_BUCKET = "assignment-submissions-private"
SIGNED_URL_SECONDS = 60 * 60

_bucket_ready = False
_bucket_lock = threading.Lock()


def _storage():
    return get_supabase_admin_client().storage


def ensure_submissions_bucket() -> None:
    """Create the private bucket the first time it is needed."""
    global _bucket_ready
    if _bucket_ready:
        return
    with _bucket_lock:
        if _bucket_ready:
            return
        names = {getattr(bucket, "name", None) or getattr(bucket, "id", None) for bucket in _storage().list_buckets()}
        if SUBMISSIONS_BUCKET not in names:
            # No per-bucket size limit: the app already checks the size (read_validated_upload), and a limit
            # above the project's global upload limit makes Supabase refuse to create the bucket (413).
            _storage().create_bucket(SUBMISSIONS_BUCKET, options={"public": False})
        _bucket_ready = True


def _student_prefix(school_id: str, student_id: str) -> str:
    return f"{str(school_id).strip()}/{str(student_id).strip()}/"


async def upload_submission_file(school_id: str, student_id: str, file: UploadFile) -> dict[str, Any]:
    """Store one file of a student's work; returns its path and a signed link to preview it."""
    if not str(student_id or "").strip():
        raise HTTPException(status_code=403, detail="Only students can upload their work")
    content, name, content_type = await read_validated_upload("assignment_submission", file)
    path = f"{_student_prefix(school_id, student_id)}{uuid4().hex}-{name}"
    ensure_submissions_bucket()
    try:
        _storage().from_(SUBMISSIONS_BUCKET).upload(
            path=path,
            file=content,
            file_options={"content-type": content_type, "upsert": "false"},
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Failed to upload file to storage") from exc
    return {
        "url": signed_links([path]).get(path) or "",
        "file_name": name,
        "size": len(content),
        "bucket": SUBMISSIONS_BUCKET,
        "storage_path": path,
        "content_type": content_type,
        "private": True,
    }


def signed_links(paths: Iterable[str]) -> dict[str, str]:
    """Signed links for several files at once (one storage call)."""
    wanted = sorted({str(path).strip() for path in paths if str(path or "").strip()})
    if not wanted:
        return {}
    try:
        signed = _storage().from_(SUBMISSIONS_BUCKET).create_signed_urls(wanted, SIGNED_URL_SECONDS)
    except Exception:
        return {}
    links: dict[str, str] = {}
    for item in signed or []:
        item = item if isinstance(item, dict) else getattr(item, "__dict__", {})
        url = item.get("signedURL") or item.get("signedUrl") or item.get("signed_url")
        if item.get("path") and url:
            links[str(item["path"])] = str(url)
    return links


def clean_submission_files(school_id: str, student_id: str, files: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What is saved with a submission.

    Private files keep only their storage path (a signed link expires, so it is never stored),
    and a student may only attach files from their own folder. Old public links pass unchanged.
    """
    prefix = _student_prefix(school_id, student_id)
    cleaned: list[dict[str, Any]] = []
    for item in files:
        path = str(item.get("storage_path") or "").strip()
        if not path:
            entry = {key: value for key, value in item.items() if key not in {"storage_path", "bucket", "private"}}
            cleaned.append(entry)
            continue
        if not path.startswith(prefix) or ".." in path or "//" in path[len(prefix):]:
            raise HTTPException(status_code=400, detail="A submitted file does not belong to you. Upload it again.")
        cleaned.append(
            {
                "title": str(item.get("title") or "").strip() or path.rsplit("/", 1)[-1],
                "file_type": str(item.get("file_type") or "file"),
                "storage_path": path,
                "bucket": SUBMISSIONS_BUCKET,
            }
        )
    return cleaned


def private_file_urls(files: list[dict[str, Any]]) -> set[str]:
    """The (signed) links the client sent for private files; they must not be stored as attachment_url."""
    return {str(item.get("url") or "").strip() for item in files if str(item.get("storage_path") or "").strip() and item.get("url")}


def _private_paths(submission: dict[str, Any] | None) -> list[str]:
    if not submission:
        return []
    return [
        str(item.get("storage_path"))
        for item in submission.get("submission_files") or []
        if isinstance(item, dict) and item.get("storage_path")
    ]


def sign_submissions(submissions: Iterable[dict[str, Any] | None]) -> None:
    """Give each private file of these (serialized) submissions a fresh signed link, in place."""
    items = [item for item in submissions if item]
    paths = [path for item in items for path in _private_paths(item)]
    if not paths:
        return
    links = signed_links(paths)
    for submission in items:
        files = []
        for file in submission.get("submission_files") or []:
            if isinstance(file, dict) and file.get("storage_path"):
                file = {**file, "url": links.get(str(file["storage_path"])) or "", "private": True}
            files.append(file)
        submission["submission_files"] = files


def sign_assignment_submissions(assignments: Iterable[dict[str, Any]]) -> None:
    sign_submissions(item.get("submission") for item in assignments)
