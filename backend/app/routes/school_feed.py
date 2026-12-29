"""School Feed routes: Office Feed (staff) and Student Feed (students and parents).

The rules of who may see, post, like and comment live in app/services/school_feed.py.
"""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from app.middleware.auth import get_authenticated_actor_context, get_authenticated_user
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User, UserRole
from app.services import school_feed as feed
from app.services.bulk_action_requests import is_platform_admin_user
from app.services.supabase_admin import get_supabase_admin_client

router = APIRouter(prefix="/api/school-feed", tags=["School Feed"])


class FeedMediaItem(BaseModel):
    storage_path: str
    file_name: Optional[str] = None
    content_type: Optional[str] = None
    kind: Optional[str] = None


class FeedPostCreate(BaseModel):
    audience: str
    category: Optional[str] = None
    title: Optional[str] = Field(default=None, max_length=200)
    body: Optional[str] = Field(default=None, max_length=feed.MAX_BODY)
    media: list[FeedMediaItem] = Field(default_factory=list)
    batch_ids: list[str] = Field(default_factory=list)
    theme: Optional[str] = None
    is_pinned: bool = False
    comments_enabled: bool = True


class FeedPostUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    body: Optional[str] = Field(default=None, max_length=feed.MAX_BODY)
    category: Optional[str] = None
    is_pinned: Optional[bool] = None
    comments_enabled: Optional[bool] = None


class FeedCommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=feed.MAX_COMMENT)


class FeedExamplesCreate(BaseModel):
    audience: str


def _text(value: Any) -> str:
    return str(value or "").strip()


def _role_key(user: User) -> str:
    return _text(getattr(user, "role_key", "")).lower()


def _is_admin(user: User) -> bool:
    if is_platform_admin_user(user):
        return True
    return getattr(user, "role", None) == UserRole.ADMIN or _role_key(user) == "school_admin"


def _is_student(user: User) -> bool:
    return _text(getattr(user, "user_type", "")).lower() == "student" or _role_key(user) == "student"


def _is_parent(user: User) -> bool:
    if _role_key(user) == "parent":
        return True
    role_metadata = getattr(user, "role_metadata", None)
    if isinstance(role_metadata, dict) and _text(role_metadata.get("role_key")).lower() == "parent":
        return True
    permissions = getattr(user, "permissions", None)
    if isinstance(permissions, (list, tuple, set)):
        granted = [_text(item).lower() for item in permissions]
    else:
        granted = [item.strip() for item in _text(permissions).lower().split(",")]
    return "edupay.parent_portal" in granted


class FeedViewer:
    def __init__(self, school_id: str, kind: str, profile_id: str, name: str, batch_ids: list[str] | None):
        self.school_id = school_id
        self.kind = kind
        self.profile_id = profile_id
        self.name = name
        # None for admin and staff (they see every post); the batches a student or parent may see otherwise.
        self.batch_ids = batch_ids


def _student_batch_ids(school_id: str, profile_id: str) -> list[str]:
    if not profile_id:
        return []
    rows = (
        get_supabase_admin_client().table("students").select("batch_id")
        .eq("school_id", school_id).eq("profile_id", profile_id).eq("is_active", True).limit(5).execute().data or []
    )
    return sorted({_text(row.get("batch_id")) for row in rows if _text(row.get("batch_id"))})


def _parent_batch_ids(school_id: str, profile_id: str, email: str | None) -> list[str]:
    from app.services.supabase_lms import _list_parent_linked_students

    try:
        children = _list_parent_linked_students(school_id, profile_id or None, email)
    except HTTPException:
        children = []
    return sorted({_text(child.get("batch_id")) for child in children if _text(child.get("batch_id"))})


def _display_name(school_id: str, kind: str, profile_id: str, fallback: str) -> str:
    """The name shown on posts and comments; never an e-mail address.

    The office posts in the school's name; everyone else under their profile name.
    """
    client = get_supabase_admin_client()
    if kind == "admin":
        rows = client.table("schools").select("name").eq("id", school_id).limit(1).execute().data or []
        if rows and _text(rows[0].get("name")):
            return _text(rows[0].get("name"))
    if profile_id:
        try:
            rows = (
                client.table("profiles").select("full_name,display_name").eq("id", profile_id).limit(1).execute().data or []
            )
        except Exception:
            rows = []
        if rows:
            name = _text(rows[0].get("full_name")) or _text(rows[0].get("display_name"))
            if name and "@" not in name:
                return name
    if fallback and "@" not in fallback:
        return fallback
    return feed.role_label(kind)


def get_feed_viewer(
    tenant: TenantContext = Depends(get_tenant_context),
    user: User = Depends(get_authenticated_user),
    actor: dict = Depends(get_authenticated_actor_context),
) -> FeedViewer:
    school_id = tenant.school_id
    if not school_id:
        raise HTTPException(status_code=400, detail="Choose a school first")
    kind = feed.viewer_kind(is_admin=_is_admin(user), is_student=_is_student(user), is_parent=_is_parent(user))
    profile_id = _text(actor.get("profile_id"))
    if profile_id == "0":
        profile_id = ""
    name = _display_name(school_id, kind, profile_id, _text(actor.get("name")) or _text(getattr(user, "full_name", "")))
    batch_ids: list[str] | None = None
    if kind == "student":
        batch_ids = _student_batch_ids(school_id, profile_id)
    elif kind == "parent":
        batch_ids = _parent_batch_ids(school_id, profile_id, getattr(user, "email", None))
    return FeedViewer(school_id, kind, profile_id, name, batch_ids)


@router.get("/posts")
def api_list_posts(
    audience: str = Query("students"),
    category: Optional[str] = Query(None),
    before: Optional[str] = Query(None),
    limit: int = Query(feed.PAGE_SIZE, ge=1, le=30),
    viewer: FeedViewer = Depends(get_feed_viewer),
):
    return feed.list_posts(
        viewer.school_id,
        audience,
        kind=viewer.kind,
        profile_id=viewer.profile_id,
        batch_ids=viewer.batch_ids,
        category=_text(category).lower() or None,
        before=_text(before) or None,
        limit=limit,
    )


@router.get("/me")
def api_feed_rights(viewer: FeedViewer = Depends(get_feed_viewer)):
    """What this login may do in each feed (the menu uses it)."""
    return {
        "kind": viewer.kind,
        "feeds": {
            audience: {**feed.viewer_rights(audience, viewer.kind), "can_view": feed.can_view(audience, viewer.kind)}
            for audience in feed.AUDIENCES
        },
    }


@router.post("/media")
async def api_upload_media(
    file: UploadFile = File(...),
    viewer: FeedViewer = Depends(get_feed_viewer),
):
    if viewer.kind not in ("admin", "staff"):
        raise HTTPException(status_code=403, detail="Only the school's staff can add files to posts")
    return await feed.upload_media(viewer.school_id, file)


@router.post("/posts")
def api_create_post(payload: FeedPostCreate, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.create_post(
        viewer.school_id,
        payload.model_dump(),
        kind=viewer.kind,
        profile_id=viewer.profile_id,
        author_name=viewer.name,
    )


@router.patch("/posts/{post_id}")
def api_update_post(post_id: str, payload: FeedPostUpdate, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.update_post(
        viewer.school_id, post_id, payload.model_dump(exclude_none=True), kind=viewer.kind, profile_id=viewer.profile_id
    )


@router.delete("/posts/{post_id}")
def api_delete_post(post_id: str, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.delete_post(viewer.school_id, post_id, kind=viewer.kind, profile_id=viewer.profile_id)


@router.post("/posts/{post_id}/like")
def api_toggle_like(post_id: str, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.toggle_like(
        viewer.school_id, post_id, kind=viewer.kind, profile_id=viewer.profile_id, batch_ids=viewer.batch_ids
    )


@router.get("/posts/{post_id}/comments")
def api_list_comments(post_id: str, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.list_comments(
        viewer.school_id, post_id, kind=viewer.kind, profile_id=viewer.profile_id, batch_ids=viewer.batch_ids
    )


@router.post("/posts/{post_id}/comments")
def api_add_comment(post_id: str, payload: FeedCommentCreate, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.add_comment(
        viewer.school_id,
        post_id,
        payload.body,
        kind=viewer.kind,
        profile_id=viewer.profile_id,
        author_name=viewer.name,
        batch_ids=viewer.batch_ids,
    )


@router.delete("/comments/{comment_id}")
def api_delete_comment(comment_id: str, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.delete_comment(viewer.school_id, comment_id, kind=viewer.kind, profile_id=viewer.profile_id)


@router.post("/examples")
def api_add_examples(payload: FeedExamplesCreate, viewer: FeedViewer = Depends(get_feed_viewer)):
    return feed.add_example_posts(
        viewer.school_id, payload.audience, kind=viewer.kind, profile_id=viewer.profile_id, author_name=viewer.name
    )
