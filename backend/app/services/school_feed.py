"""School Feed: a scrolling feed of school updates, kept per school.

Two feeds live in one table, told apart by ``audience``:

* ``staff``    – Office Feed. Only the school's admin and staff see it; both may post.
* ``students`` – Student Feed. Only the office (school admin) posts; students see the
  posts meant for all students or for their batch, and parents see what their children see.

Who may do what (``viewer`` comes from :func:`viewer_kind`):

=============  ==============  ===================  ================  =======
feed           view            post / pin / delete  comment           like
=============  ==============  ===================  ================  =======
staff          admin, staff    admin, staff         admin, staff      all who view
students       everyone        admin                admin, staff,     all who view
                                                    student
=============  ==============  ===================  ================  =======

Staff may post in the Office Feed but only delete their own posts; the admin may delete any.
Admin and staff may delete any comment; others only their own.

Pictures, videos and PDFs are kept in a private storage bucket and shown through
short-lived signed links.
"""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any, Iterable
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile, status

from app.services.supabase_admin import get_supabase_admin_client
from app.services.supabase_storage import read_validated_upload

FEED_BUCKET = "school-feed"
SIGNED_URL_SECONDS = 60 * 60 * 6
AUDIENCES = ("staff", "students")
STAFF_CATEGORIES = ("notice", "meeting", "circular", "event", "achievement", "general")
STUDENT_CATEGORIES = ("test_series", "coming_soon", "motivation", "event", "notice", "achievement", "holiday", "general")
THEMES = ("indigo", "rose", "emerald", "amber", "sky", "violet", "slate")
MAX_MEDIA = 10
MAX_BODY = 5000
MAX_COMMENT = 1000
PAGE_SIZE = 10

_bucket_ready = False
_bucket_lock = threading.Lock()


def _client():
    return get_supabase_admin_client()


def _table(name: str):
    return _client().table(name)


def _text(value: Any) -> str:
    return str(value or "").strip()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_uuid(value: str) -> bool:
    try:
        UUID(str(value))
        return True
    except (TypeError, ValueError):
        return False


# ── who is looking ────────────────────────────────────────────────────────────

def viewer_kind(*, is_admin: bool, is_student: bool, is_parent: bool) -> str:
    """admin, student, parent or staff (every other school login)."""
    if is_admin:
        return "admin"
    if is_student:
        return "student"
    if is_parent:
        return "parent"
    return "staff"


def can_view(audience: str, kind: str) -> bool:
    return kind in ("admin", "staff") if audience == "staff" else True


def can_post(audience: str, kind: str) -> bool:
    return kind in ("admin", "staff") if audience == "staff" else kind == "admin"


def can_comment(audience: str, kind: str) -> bool:
    return kind in ("admin", "staff") if audience == "staff" else kind in ("admin", "staff", "student")


def can_moderate_comments(kind: str) -> bool:
    return kind in ("admin", "staff")


def can_manage_post(post: dict[str, Any], kind: str, profile_id: str) -> bool:
    """Pin, change or delete a post: the admin always; staff their own Office Feed posts."""
    if kind == "admin":
        return True
    return (
        kind == "staff"
        and post.get("audience") == "staff"
        and bool(profile_id)
        and _text(post.get("created_by")) == profile_id
    )


def viewer_rights(audience: str, kind: str) -> dict[str, Any]:
    return {
        "kind": kind,
        "can_post": can_post(audience, kind),
        "can_comment": can_comment(audience, kind),
        "can_moderate": can_moderate_comments(kind),
        "can_pin": kind == "admin",
    }


def require_view(audience: str, kind: str) -> None:
    if audience not in AUDIENCES:
        raise HTTPException(status_code=400, detail="Unknown feed")
    if not can_view(audience, kind):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="The Office Feed is only for the school's staff")


def role_label(kind: str) -> str:
    return {"admin": "Office", "staff": "Staff", "student": "Student", "parent": "Parent"}.get(kind, "Staff")


# ── storage ───────────────────────────────────────────────────────────────────

def _storage():
    return _client().storage


def ensure_feed_bucket() -> None:
    global _bucket_ready
    if _bucket_ready:
        return
    with _bucket_lock:
        if _bucket_ready:
            return
        names = {getattr(bucket, "name", None) or getattr(bucket, "id", None) for bucket in _storage().list_buckets()}
        if FEED_BUCKET not in names:
            _storage().create_bucket(FEED_BUCKET, options={"public": False})
        _bucket_ready = True


def _media_kind(content_type: str, file_name: str) -> str:
    lowered = file_name.lower()
    if content_type.startswith("image/") or lowered.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")):
        return "image"
    if content_type.startswith("video/") or lowered.endswith((".mp4", ".mov", ".m4v", ".webm")):
        return "video"
    return "pdf"


def _upload_category(file_name: str) -> str:
    lowered = file_name.lower()
    if lowered.endswith((".mp4", ".mov", ".m4v", ".webm")):
        return "school_feed_video"
    if lowered.endswith(".pdf"):
        return "school_feed_pdf"
    return "school_feed_image"


async def upload_media(school_id: str, file: UploadFile) -> dict[str, Any]:
    """Store one picture, video or PDF for a post that is being written."""
    content, name, content_type = await read_validated_upload(_upload_category(file.filename or ""), file)
    path = f"{school_id}/{uuid4().hex}-{name}"
    ensure_feed_bucket()
    try:
        _storage().from_(FEED_BUCKET).upload(
            path=path,
            file=content,
            file_options={"content-type": content_type, "upsert": "false"},
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Could not upload the file") from exc
    return {
        "kind": _media_kind(content_type, name),
        "storage_path": path,
        "file_name": name,
        "content_type": content_type,
        "size": len(content),
        "url": signed_links([path]).get(path, ""),
    }


def signed_links(paths: Iterable[str]) -> dict[str, str]:
    wanted = sorted({_text(path) for path in paths if _text(path)})
    if not wanted:
        return {}
    try:
        signed = _storage().from_(FEED_BUCKET).create_signed_urls(wanted, SIGNED_URL_SECONDS)
    except Exception:
        return {}
    links: dict[str, str] = {}
    for item in signed or []:
        item = item if isinstance(item, dict) else getattr(item, "__dict__", {})
        url = item.get("signedURL") or item.get("signedUrl") or item.get("signed_url")
        if item.get("path") and url:
            links[str(item["path"])] = str(url)
    return links


def _remove_files(paths: list[str]) -> None:
    if not paths:
        return
    try:
        _storage().from_(FEED_BUCKET).remove(paths)
    except Exception:
        pass  # The post is gone either way; a left-over file only uses space.


def _clean_media(school_id: str, media: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Only files uploaded for this school are kept, without any (expiring) link."""
    prefix = f"{school_id}/"
    cleaned: list[dict[str, Any]] = []
    for item in (media or [])[:MAX_MEDIA]:
        path = _text(item.get("storage_path"))
        if not path.startswith(prefix) or ".." in path or "/" in path[len(prefix):]:
            raise HTTPException(status_code=400, detail="A file of this post was not uploaded here. Upload it again.")
        file_name = _text(item.get("file_name")) or path.rsplit("/", 1)[-1]
        content_type = _text(item.get("content_type"))
        cleaned.append({
            "kind": _media_kind(content_type, file_name),
            "storage_path": path,
            "file_name": file_name,
            "content_type": content_type,
        })
    return cleaned


# ── reading ───────────────────────────────────────────────────────────────────

def _batch_names(school_id: str, batch_ids: Iterable[str]) -> dict[str, str]:
    ids = sorted({_text(item) for item in batch_ids if _is_uuid(_text(item))})
    if not ids:
        return {}
    rows = _table("batches").select("id,name").eq("school_id", school_id).in_("id", ids).execute().data or []
    return {_text(row.get("id")): _text(row.get("name")) for row in rows}


def _apply_batch_filter(query, batch_ids: list[str] | None):
    """Students and parents: posts for everyone, or for one of their batches."""
    if batch_ids is None:
        return query
    ids = [item for item in batch_ids if _is_uuid(item)]
    if not ids:
        return query.eq("batch_ids", "{}")
    return query.or_(f"batch_ids.eq.{{}},batch_ids.ov.{{{','.join(ids)}}}")


def _serialize_posts(
    school_id: str,
    rows: list[dict[str, Any]],
    *,
    kind: str,
    profile_id: str,
) -> list[dict[str, Any]]:
    if not rows:
        return []
    post_ids = [_text(row.get("id")) for row in rows]
    likes = _table("school_feed_likes").select("post_id,profile_id").in_("post_id", post_ids).execute().data or []
    comments = _table("school_feed_comments").select("post_id").in_("post_id", post_ids).execute().data or []
    like_count: dict[str, int] = {}
    liked: set[str] = set()
    for like in likes:
        key = _text(like.get("post_id"))
        like_count[key] = like_count.get(key, 0) + 1
        if profile_id and _text(like.get("profile_id")) == profile_id:
            liked.add(key)
    comment_count: dict[str, int] = {}
    for comment in comments:
        key = _text(comment.get("post_id"))
        comment_count[key] = comment_count.get(key, 0) + 1

    links = signed_links(
        _text(item.get("storage_path"))
        for row in rows
        for item in (row.get("media") or [])
        if isinstance(item, dict)
    )
    names = _batch_names(school_id, (item for row in rows for item in (row.get("batch_ids") or [])))

    result: list[dict[str, Any]] = []
    for row in rows:
        key = _text(row.get("id"))
        batch_ids = [_text(item) for item in (row.get("batch_ids") or [])]
        result.append({
            "id": key,
            "audience": row.get("audience"),
            "category": row.get("category") or "general",
            "title": row.get("title") or "",
            "body": row.get("body") or "",
            "theme": row.get("theme") or None,
            "media": [
                {
                    "kind": item.get("kind") or "image",
                    "file_name": item.get("file_name") or "",
                    "content_type": item.get("content_type") or "",
                    "url": links.get(_text(item.get("storage_path")), ""),
                }
                for item in (row.get("media") or [])
                if isinstance(item, dict)
            ],
            # Students and parents do not need to know which other batches a post went to.
            "batch_ids": batch_ids if kind in ("admin", "staff") else [],
            "batch_names": [names.get(item, "") for item in batch_ids if names.get(item)] if kind in ("admin", "staff") else [],
            "is_pinned": bool(row.get("is_pinned")),
            "comments_enabled": bool(row.get("comments_enabled", True)),
            "is_example": bool(row.get("is_example")),
            "author_name": row.get("author_name") or "School",
            "author_role": row.get("author_role") or "",
            "created_at": row.get("created_at"),
            "updated_at": row.get("updated_at"),
            "like_count": like_count.get(key, 0),
            "liked_by_me": key in liked,
            "comment_count": comment_count.get(key, 0),
            "can_manage": can_manage_post(row, kind, profile_id),
        })
    return result


def list_posts(
    school_id: str,
    audience: str,
    *,
    kind: str,
    profile_id: str,
    batch_ids: list[str] | None,
    category: str | None = None,
    before: str | None = None,
    limit: int = PAGE_SIZE,
) -> dict[str, Any]:
    """One page of the feed, newest first. The first page also carries the pinned posts on top."""
    require_view(audience, kind)
    limit = max(1, min(int(limit or PAGE_SIZE), 30))

    def base():
        query = _table("school_feed_posts").select("*").eq("school_id", school_id).eq("audience", audience)
        if category:
            query = query.eq("category", category)
        return _apply_batch_filter(query, batch_ids)

    pinned: list[dict[str, Any]] = []
    if not before:
        pinned = list(base().eq("is_pinned", True).order("created_at", desc=True).limit(20).execute().data or [])

    query = base().eq("is_pinned", False).order("created_at", desc=True).limit(limit + 1)
    if before:
        query = query.lt("created_at", before)
    rows = list(query.execute().data or [])
    has_more = len(rows) > limit
    rows = rows[:limit]

    return {
        "items": _serialize_posts(school_id, pinned + rows, kind=kind, profile_id=profile_id),
        "next_cursor": rows[-1].get("created_at") if has_more and rows else None,
        "viewer": viewer_rights(audience, kind),
    }


def _get_post(school_id: str, post_id: str) -> dict[str, Any]:
    if not _is_uuid(post_id):
        raise HTTPException(status_code=404, detail="Post not found")
    rows = _table("school_feed_posts").select("*").eq("school_id", school_id).eq("id", post_id).limit(1).execute().data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Post not found")
    return dict(rows[0])


def _get_visible_post(school_id: str, post_id: str, *, kind: str, batch_ids: list[str] | None) -> dict[str, Any]:
    post = _get_post(school_id, post_id)
    require_view(post.get("audience"), kind)
    if batch_ids is not None and post.get("audience") == "students":
        targets = {_text(item) for item in (post.get("batch_ids") or [])}
        if targets and not targets.intersection(batch_ids):
            raise HTTPException(status_code=404, detail="Post not found")
    return post


# ── writing posts ─────────────────────────────────────────────────────────────

def _clean_category(audience: str, value: Any) -> str:
    category = _text(value).lower() or "general"
    allowed = STAFF_CATEGORIES if audience == "staff" else STUDENT_CATEGORIES
    return category if category in allowed else "general"


def _clean_batch_ids(school_id: str, audience: str, value: Any) -> list[str]:
    if audience != "students":
        return []
    wanted = [_text(item) for item in (value or []) if _is_uuid(_text(item))]
    if not wanted:
        return []
    known = _batch_names(school_id, wanted)
    missing = [item for item in wanted if item not in known]
    if missing:
        raise HTTPException(status_code=400, detail="One of the chosen batches does not belong to this school")
    return sorted(set(wanted))


def create_post(
    school_id: str,
    payload: dict[str, Any],
    *,
    kind: str,
    profile_id: str,
    author_name: str,
    is_example: bool = False,
) -> dict[str, Any]:
    audience = _text(payload.get("audience"))
    if audience not in AUDIENCES:
        raise HTTPException(status_code=400, detail="Choose the Office Feed or the Student Feed")
    if not can_post(audience, kind):
        detail = "Only the office can post in the Student Feed" if audience == "students" else "Only staff can post in the Office Feed"
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)

    title = _text(payload.get("title"))[:200]
    body = _text(payload.get("body"))[:MAX_BODY]
    media = _clean_media(school_id, payload.get("media"))
    if not title and not body and not media:
        raise HTTPException(status_code=400, detail="Write something or add a picture, video or PDF")
    theme = _text(payload.get("theme")).lower()

    row = {
        "school_id": school_id,
        "audience": audience,
        "category": _clean_category(audience, payload.get("category")),
        "title": title or None,
        "body": body,
        "media": media,
        "batch_ids": _clean_batch_ids(school_id, audience, payload.get("batch_ids")),
        "theme": theme if theme in THEMES else None,
        "is_pinned": bool(payload.get("is_pinned")) and kind == "admin",
        "comments_enabled": bool(payload.get("comments_enabled", True)),
        "is_example": is_example,
        "created_by": profile_id or None,
        "author_name": author_name or "School",
        "author_role": role_label(kind),
    }
    created = _table("school_feed_posts").insert(row).execute().data or []
    if not created:
        raise HTTPException(status_code=500, detail="Could not save the post")
    return _serialize_posts(school_id, [dict(created[0])], kind=kind, profile_id=profile_id)[0]


def update_post(school_id: str, post_id: str, payload: dict[str, Any], *, kind: str, profile_id: str) -> dict[str, Any]:
    post = _get_post(school_id, post_id)
    if not can_manage_post(post, kind, profile_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot change this post")
    changes: dict[str, Any] = {}
    if "is_pinned" in payload and payload["is_pinned"] is not None:
        if kind != "admin":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the office can pin posts")
        changes["is_pinned"] = bool(payload["is_pinned"])
    if "comments_enabled" in payload and payload["comments_enabled"] is not None:
        changes["comments_enabled"] = bool(payload["comments_enabled"])
    if payload.get("title") is not None:
        changes["title"] = _text(payload.get("title"))[:200] or None
    if payload.get("body") is not None:
        changes["body"] = _text(payload.get("body"))[:MAX_BODY]
    if payload.get("category") is not None:
        changes["category"] = _clean_category(post["audience"], payload.get("category"))
    if not changes:
        return _serialize_posts(school_id, [post], kind=kind, profile_id=profile_id)[0]
    changes["updated_at"] = _now()
    updated = _table("school_feed_posts").update(changes).eq("school_id", school_id).eq("id", post_id).execute().data or []
    return _serialize_posts(school_id, [dict(updated[0]) if updated else {**post, **changes}], kind=kind, profile_id=profile_id)[0]


def delete_post(school_id: str, post_id: str, *, kind: str, profile_id: str) -> dict[str, Any]:
    post = _get_post(school_id, post_id)
    if not can_manage_post(post, kind, profile_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot delete this post")
    _table("school_feed_posts").delete().eq("school_id", school_id).eq("id", post_id).execute()
    _remove_files([_text(item.get("storage_path")) for item in (post.get("media") or []) if isinstance(item, dict) and item.get("storage_path")])
    return {"message": "Post deleted"}


# ── likes and comments ────────────────────────────────────────────────────────

def toggle_like(school_id: str, post_id: str, *, kind: str, profile_id: str, batch_ids: list[str] | None) -> dict[str, Any]:
    if not profile_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sign in again to like posts")
    _get_visible_post(school_id, post_id, kind=kind, batch_ids=batch_ids)
    existing = (
        _table("school_feed_likes").select("post_id").eq("post_id", post_id).eq("profile_id", profile_id).limit(1).execute().data or []
    )
    if existing:
        _table("school_feed_likes").delete().eq("post_id", post_id).eq("profile_id", profile_id).execute()
    else:
        _table("school_feed_likes").insert({"post_id": post_id, "school_id": school_id, "profile_id": profile_id}).execute()
    count = len(_table("school_feed_likes").select("profile_id").eq("post_id", post_id).execute().data or [])
    return {"liked": not existing, "like_count": count}


def _serialize_comment(row: dict[str, Any], *, kind: str, profile_id: str) -> dict[str, Any]:
    mine = bool(profile_id) and _text(row.get("profile_id")) == profile_id
    return {
        "id": _text(row.get("id")),
        "post_id": _text(row.get("post_id")),
        "author_name": row.get("author_name") or "",
        "author_role": row.get("author_role") or "",
        "body": row.get("body") or "",
        "created_at": row.get("created_at"),
        "can_delete": mine or can_moderate_comments(kind),
    }


def list_comments(school_id: str, post_id: str, *, kind: str, profile_id: str, batch_ids: list[str] | None) -> list[dict[str, Any]]:
    _get_visible_post(school_id, post_id, kind=kind, batch_ids=batch_ids)
    rows = (
        _table("school_feed_comments").select("*").eq("school_id", school_id).eq("post_id", post_id)
        .order("created_at").limit(500).execute().data or []
    )
    return [_serialize_comment(dict(row), kind=kind, profile_id=profile_id) for row in rows]


def add_comment(
    school_id: str,
    post_id: str,
    body: str,
    *,
    kind: str,
    profile_id: str,
    author_name: str,
    batch_ids: list[str] | None,
) -> dict[str, Any]:
    post = _get_visible_post(school_id, post_id, kind=kind, batch_ids=batch_ids)
    if not can_comment(post["audience"], kind):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Parents can like posts but not comment")
    if not post.get("comments_enabled", True):
        raise HTTPException(status_code=400, detail="Comments are turned off for this post")
    if not profile_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sign in again to comment")
    text = _text(body)[:MAX_COMMENT]
    if not text:
        raise HTTPException(status_code=400, detail="Write a comment first")
    created = _table("school_feed_comments").insert({
        "post_id": post_id,
        "school_id": school_id,
        "profile_id": profile_id,
        "author_name": author_name or role_label(kind),
        "author_role": role_label(kind),
        "body": text,
    }).execute().data or []
    if not created:
        raise HTTPException(status_code=500, detail="Could not save the comment")
    return _serialize_comment(dict(created[0]), kind=kind, profile_id=profile_id)


def delete_comment(school_id: str, comment_id: str, *, kind: str, profile_id: str) -> dict[str, Any]:
    if not _is_uuid(comment_id):
        raise HTTPException(status_code=404, detail="Comment not found")
    rows = _table("school_feed_comments").select("*").eq("school_id", school_id).eq("id", comment_id).limit(1).execute().data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Comment not found")
    comment = dict(rows[0])
    mine = bool(profile_id) and _text(comment.get("profile_id")) == profile_id
    if not (mine or can_moderate_comments(kind)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can delete only your own comments")
    _table("school_feed_comments").delete().eq("school_id", school_id).eq("id", comment_id).execute()
    return {"message": "Comment deleted"}


# ── example posts ─────────────────────────────────────────────────────────────

EXAMPLE_POSTS: dict[str, list[dict[str, Any]]] = {
    "staff": [
        {
            "category": "meeting",
            "title": "Staff meeting on Saturday, 4:00 PM",
            "body": "All teaching and non-teaching staff please gather in the conference room. Agenda: test series schedule, "
                    "attendance review and parent-teacher meeting plan. Please bring your batch registers.",
            "theme": "indigo",
            "is_pinned": True,
        },
        {
            "category": "circular",
            "title": "Timetable for next week is live",
            "body": "The timetable for the coming week has been published. Teachers, please check your periods in Time Table "
                    "→ Teacher Schedule and tell the office about any clash by Friday.",
            "theme": "sky",
        },
        {
            "category": "notice",
            "title": "Submit monthly attendance reports",
            "body": "Class teachers are requested to complete the attendance of their batches and download the monthly report "
                    "before the 5th of every month.",
            "theme": "amber",
        },
        {
            "category": "achievement",
            "title": "Thank you, team!",
            "body": "Last week's unit test went smoothly in every batch. Thank you to all invigilators and the exam cell for the "
                    "excellent coordination. 👏",
            "theme": "emerald",
        },
    ],
    "students": [
        {
            "category": "test_series",
            "title": "JEE & NEET Test Series 2027 — Registrations open",
            "body": "Full-syllabus and chapter-wise tests every Sunday, with All-India rank and detailed analysis. "
                    "Register at the office counter or ask your class teacher.",
            "theme": "rose",
            "is_pinned": True,
        },
        {
            "category": "coming_soon",
            "title": "Coming soon: Crash Course for Boards",
            "body": "A 45-day crash course for Physics, Chemistry, Maths and Biology starts next month. Watch this space for "
                    "batch timings. 🚀",
            "theme": "violet",
        },
        {
            "category": "motivation",
            "title": "“Success is the sum of small efforts, repeated day in and day out.”",
            "body": "One chapter a day, one test a week. Keep going — your hard work will show. 💪",
            "theme": "emerald",
        },
        {
            "category": "holiday",
            "title": "Institute closed on Sunday",
            "body": "The institute will remain closed this Sunday. Online doubt classes will run as usual from 10:00 AM.",
            "theme": "amber",
        },
        {
            "category": "achievement",
            "title": "Congratulations to our toppers! 🎉",
            "body": "Well done to every student who scored above 90% in the monthly test. Keep up the great work!",
            "theme": "sky",
        },
    ],
}


def add_example_posts(school_id: str, audience: str, *, kind: str, profile_id: str, author_name: str) -> dict[str, Any]:
    """Fill an empty feed with sample posts (marked as examples) so the school sees how it looks."""
    if audience not in AUDIENCES:
        raise HTTPException(status_code=400, detail="Unknown feed")
    if kind != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the office can add example posts")
    existing = (
        _table("school_feed_posts").select("id").eq("school_id", school_id).eq("audience", audience)
        .eq("is_example", True).limit(1).execute().data or []
    )
    if existing:
        return {"added": 0, "message": "Example posts are already in this feed"}
    added = 0
    # Oldest first, so the first example ends up at the top of the feed.
    for example in reversed(EXAMPLE_POSTS[audience]):
        create_post(
            school_id,
            {**example, "audience": audience},
            kind=kind,
            profile_id=profile_id,
            author_name=author_name,
            is_example=True,
        )
        added += 1
    return {"added": added, "message": f"{added} example posts added"}
