"""
Question Bank Taxonomy Service — Supabase CRUD for hierarchical taxonomy.
All operations use the Supabase PostgREST client.
"""
from __future__ import annotations

import re
from typing import Any
from uuid import UUID

from postgrest.exceptions import APIError as PostgrestAPIError

from app.services.supabase_admin import get_supabase_admin_client


def _client():
    return get_supabase_admin_client()


def _normalize_search_fragment(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    # PostgREST `or(...)` filters break on reserved punctuation and wildcard-heavy
    # pasted text. Keep duplicate-search deterministic by reducing the search
    # term to a safe alphanumeric fragment.
    text = re.sub(r"[^0-9A-Za-z\s-]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:80]


def _normalized_text(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"[^0-9a-z\s]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _matches_search(row: dict[str, Any], search: Any) -> bool:
    normalized_search = _normalized_text(search)
    if not normalized_search:
        return True
    tokens = [token for token in normalized_search.split() if token]
    if not tokens:
        return True
    haystacks = [
        _normalized_text(row.get("prompt_text")),
        _normalized_text(row.get("question_code")),
    ]
    searchable = " ".join(part for part in haystacks if part)
    return all(token in searchable for token in tokens)


# ─── Exam Types ──────────────────────────────────────────────

def list_exam_types(school_id: str) -> list[dict[str, Any]]:
    resp = _client().table("qb_exam_types").select("*").eq("school_id", school_id).eq("is_active", True).order("display_order").execute()
    return resp.data or []


def create_exam_type(school_id: str, name: str, slug: str, display_order: int = 0) -> dict[str, Any]:
    resp = _client().table("qb_exam_types").insert({
        "school_id": school_id, "name": name, "slug": slug, "display_order": display_order,
    }).execute()
    return resp.data[0] if resp.data else {}


# ─── Taxonomy Nodes ──────────────────────────────────────────

def list_taxonomy_nodes(school_id: str, exam_type_slug: str | None = None, node_type: str | None = None, parent_id: str | None = None) -> list[dict[str, Any]]:
    q = _client().table("qb_taxonomy_nodes").select("*").eq("school_id", school_id).eq("is_active", True)
    if exam_type_slug:
        q = q.eq("exam_type_slug", exam_type_slug)
    if node_type:
        q = q.eq("node_type", node_type)
    if parent_id:
        q = q.eq("parent_id", parent_id)
    elif parent_id is None and node_type == "subject":
        q = q.is_("parent_id", "null")
    resp = q.order("display_order").execute()
    return resp.data or []


def create_taxonomy_node(school_id: str, name: str, node_type: str, exam_type_slug: str = "custom", parent_id: str | None = None, display_order: int = 0) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "school_id": school_id, "name": name, "node_type": node_type,
        "exam_type_slug": exam_type_slug, "display_order": display_order,
    }
    if parent_id:
        payload["parent_id"] = parent_id
    resp = _client().table("qb_taxonomy_nodes").insert(payload).execute()
    return resp.data[0] if resp.data else {}


def delete_taxonomy_node(node_id: str, school_id: str) -> bool:
    try:
        _client().table("qb_taxonomy_nodes").update({"is_active": False}).eq("id", node_id).eq("school_id", school_id).execute()
        return True
    except PostgrestAPIError:
        return False


# ─── Tags ────────────────────────────────────────────────────

def list_tags(school_id: str) -> list[dict[str, Any]]:
    resp = _client().table("qb_tags").select("*").eq("school_id", school_id).eq("is_active", True).order("name").execute()
    return resp.data or []


def create_tag(school_id: str, name: str, slug: str, color: str = "#6b7280", icon: str | None = None) -> dict[str, Any]:
    resp = _client().table("qb_tags").insert({
        "school_id": school_id, "name": name, "slug": slug, "color": color, "icon": icon,
    }).execute()
    return resp.data[0] if resp.data else {}


# ─── Sources ─────────────────────────────────────────────────

def list_sources(school_id: str) -> list[dict[str, Any]]:
    resp = _client().table("qb_sources").select("*").eq("school_id", school_id).eq("is_active", True).order("name").execute()
    return resp.data or []


def create_source(school_id: str, name: str, source_type: str = "self") -> dict[str, Any]:
    resp = _client().table("qb_sources").insert({
        "school_id": school_id, "name": name, "source_type": source_type,
    }).execute()
    return resp.data[0] if resp.data else {}


# ─── Questions (Enhanced QB) ─────────────────────────────────

_PAGE_SIZE = 1000


def _question_query(school_id: str, filters: dict[str, Any] | None):
    q = _client().table("qb_questions").select("*").eq("school_id", school_id).eq("is_active", True)
    if filters:
        for key in ("exam_type_slug", "subject", "chapter", "topic", "difficulty_level", "question_type", "status"):
            if filters.get(key):
                q = q.eq(key, filters[key])
    return q.order("created_at", desc=True).order("id", desc=False)


def _read_range(school_id: str, filters: dict[str, Any] | None, start: int, count: int) -> list[dict[str, Any]]:
    """Rows start..start+count-1; Supabase returns at most 1000 rows per request."""
    rows: list[dict[str, Any]] = []
    position = max(start, 0)
    remaining = max(count, 0)
    while remaining > 0:
        size = min(remaining, _PAGE_SIZE)
        page = [dict(row) for row in list(_question_query(school_id, filters).range(position, position + size - 1).execute().data or [])]
        rows.extend(page)
        if len(page) < size:
            break
        position += size
        remaining -= size
    return rows


def _all_questions(school_id: str, filters: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    return _read_range(school_id, filters, 0, 10**9)


def list_questions(school_id: str, filters: dict[str, Any] | None = None, skip: int = 0, limit: int = 50) -> list[dict[str, Any]]:
    search_value = (filters or {}).get("search")
    if search_value:
        # Search runs over every question, not only the newest few hundred.
        matched = [row for row in _all_questions(school_id, filters) if _matches_search(row, search_value)]
        return matched[skip : skip + limit]
    return _read_range(school_id, filters, skip, limit)


def get_question(question_id: str, school_id: str) -> dict[str, Any] | None:
    # .single() raises when no row matches, which turned a missing question into a server error.
    try:
        rows = list(
            _client().table("qb_questions").select("*").eq("id", question_id).eq("school_id", school_id)
            .eq("is_active", True).limit(1).execute().data or []
        )
    except PostgrestAPIError:
        return None
    return dict(rows[0]) if rows else None


def find_duplicate_question(
    school_id: str,
    prompt_text: str,
    *,
    exclude_question_id: str | None = None,
) -> dict[str, Any] | None:
    normalized_candidate = _normalized_text(prompt_text)
    if not normalized_candidate:
        return None

    rows = _all_questions(school_id)
    for row in rows:
        row_id = str(row.get("id") or "").strip()
        if exclude_question_id and row_id == exclude_question_id:
            continue
        if _normalized_text(row.get("prompt_text")) == normalized_candidate:
            return row
    return None


def create_question(school_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    payload["school_id"] = school_id
    resp = _client().table("qb_questions").insert(payload).execute()
    return resp.data[0] if resp.data else {}


def update_question(question_id: str, school_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    resp = _client().table("qb_questions").update(payload).eq("id", question_id).eq("school_id", school_id).execute()
    return resp.data[0] if resp.data else None


def soft_delete_question(question_id: str, school_id: str) -> bool:
    from datetime import datetime, timezone
    try:
        _client().table("qb_questions").update({
            "is_active": False, "deleted_at": datetime.now(timezone.utc).isoformat()
        }).eq("id", question_id).eq("school_id", school_id).execute()
        return True
    except PostgrestAPIError:
        return False


# ─── Version History ─────────────────────────────────────────

def create_version(question_id: str, school_id: str, snapshot: dict[str, Any], version: int, changed_by: str | None = None, change_summary: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "question_id": question_id, "school_id": school_id,
        "version": version, "snapshot": snapshot,
    }
    if changed_by:
        payload["changed_by"] = changed_by
    if change_summary:
        payload["change_summary"] = change_summary
    resp = _client().table("qb_question_versions").insert(payload).execute()
    return resp.data[0] if resp.data else {}


def list_versions(question_id: str, school_id: str, limit: int = 20) -> list[dict[str, Any]]:
    resp = _client().table("qb_question_versions").select("*").eq("question_id", question_id).eq("school_id", school_id).order("version", desc=True).limit(limit).execute()
    return resp.data or []


def get_version(version_id: str, question_id: str, school_id: str) -> dict[str, Any] | None:
    """A saved version of this question in this school only."""
    try:
        rows = list(
            _client().table("qb_question_versions").select("*").eq("id", version_id)
            .eq("question_id", question_id).eq("school_id", school_id).limit(1).execute().data or []
        )
    except PostgrestAPIError:
        return None
    return dict(rows[0]) if rows else None


# ─── Edit History (Audit Log) ────────────────────────────────

def log_history(question_id: str, school_id: str, action: str, field_changed: str | None = None, old_value: Any = None, new_value: Any = None, performed_by: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "question_id": question_id, "school_id": school_id, "action": action,
    }
    if field_changed:
        payload["field_changed"] = field_changed
    if old_value is not None:
        payload["old_value"] = old_value
    if new_value is not None:
        payload["new_value"] = new_value
    if performed_by:
        payload["performed_by"] = performed_by
    resp = _client().table("qb_question_history").insert(payload).execute()
    return resp.data[0] if resp.data else {}


def list_history(question_id: str, school_id: str, limit: int = 50) -> list[dict[str, Any]]:
    resp = _client().table("qb_question_history").select("*").eq("question_id", question_id).eq("school_id", school_id).order("created_at", desc=True).limit(limit).execute()
    return resp.data or []


# ─── Excel Import ────────────────────────────────────────────

def import_questions_workbook(school_id: str, file_bytes: bytes) -> dict[str, Any]:
    """Add questions from an .xlsx sheet to this Question Bank (the list the Question Bank page shows).

    Columns: Question, Option A-D, Correct Answer, Difficulty, Subject, Chapter, Topic,
    Explanation, Marks, Negative Marks. Every row is checked before anything is saved;
    a question already in the bank (same text) is skipped, not added twice.
    """
    from io import BytesIO

    from fastapi import HTTPException
    from openpyxl import load_workbook

    from app.services.supabase_online_tests import _question_bank_import_row_to_payload

    try:
        workbook = load_workbook(filename=BytesIO(file_bytes), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001 - any unreadable file is the same error for the user
        raise HTTPException(status_code=400, detail="The file could not be read. Upload an .xlsx file.") from exc
    sheet = workbook.active
    header_row = next(sheet.iter_rows(min_row=1, max_row=1, values_only=True), None)
    if not header_row:
        raise HTTPException(status_code=400, detail="The sheet is empty")
    headers = [str(value or "").strip() for value in header_row]
    missing = sorted({"Question", "Correct Answer"} - set(headers))
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing required columns: {', '.join(missing)}")

    payloads: list[dict[str, Any]] = []
    for row_index, values in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if not any(value not in (None, "") for value in values):
            continue
        row = {headers[index]: values[index] for index in range(min(len(headers), len(values)))}
        try:
            payloads.append(_question_bank_import_row_to_payload(row))
        except HTTPException as exc:
            raise HTTPException(status_code=400, detail=f"Row {row_index}: {exc.detail}") from exc
        except (TypeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=f"Row {row_index}: Marks and Negative Marks must be numbers") from exc
    if not payloads:
        raise HTTPException(status_code=400, detail="No questions found in the sheet")

    existing = {_normalized_text(row.get("prompt_text")) for row in _all_questions(school_id)}
    rows_to_insert: list[dict[str, Any]] = []
    skipped = 0
    for payload in payloads:
        key = _normalized_text(payload.get("prompt_text"))
        if not key or key in existing:
            skipped += 1
            continue
        existing.add(key)
        metadata = dict(payload.get("metadata") or {})
        rows_to_insert.append(
            {
                "school_id": school_id,
                "exam_type_slug": "custom",
                "subject": payload.get("subject"),
                "chapter": payload.get("chapter"),
                "topic": payload.get("topic"),
                "question_type": payload.get("question_type"),
                "difficulty_level": payload.get("difficulty_level"),
                "prompt_text": payload.get("prompt_text"),
                "option_items": payload.get("option_items") or [],
                "answer_key": payload.get("answer_key") or {},
                "explanation": payload.get("explanation"),
                "marks": payload.get("marks"),
                "negative_marks": payload.get("negative_marks"),
                "question_image_url": metadata.get("question_image_url"),
                "status": "draft",
                "metadata": metadata,
            }
        )
    created = 0
    for start in range(0, len(rows_to_insert), 200):
        batch = rows_to_insert[start : start + 200]
        _client().table("qb_questions").insert(batch).execute()
        created += len(batch)
    return {"created_count": created, "skipped_count": skipped}
