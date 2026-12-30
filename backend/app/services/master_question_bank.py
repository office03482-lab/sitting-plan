"""Import questions from the Master Question Bank into a school's Question Bank.

Works only while the platform admin has switched the school's "question_bank" connection on
(school_integrations) and the Question Bank still accepts the school's key. Imported questions
land as drafts; pictures are copied into this app's storage so they keep working even if the
connection is switched off later. A question is never imported twice into the same school
(metadata.master_qb.id).
"""

from __future__ import annotations

import re
from typing import Any
from uuid import uuid4

import httpx
from fastapi import HTTPException

from app.services import school_integrations
from app.services.supabase_admin import get_supabase_admin_client

PROVIDER = "question_bank"
TIMEOUT_SECONDS = 75.0
MAX_IMPORT = 50
MAX_PICTURE_BYTES = 5 * 1024 * 1024
PICTURE_BUCKET = "online-test-images"
PICTURE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}
QB_TYPES = (
    "MCQ_SINGLE_CORRECT", "MCQ_MULTIPLE_CORRECT", "NUMERICAL", "INTEGER_TYPE",
    "ASSERTION_REASON", "MATCH_THE_FOLLOWING", "TRUE_FALSE", "SUBJECTIVE",
)
QB_DIFFICULTIES = ("EASY", "MEDIUM", "HARD")
# The stored key is URL-encoded ("%2F"), so a real link never has another "/" or "..".
_PICTURE_LINK = re.compile(r"/api/(?:question-assets/file/[^\s\"'()<>?/]+|pdf-assets/\d+/file)")


def _client():
    return get_supabase_admin_client()


# ─── Talking to the Question Bank ──────────────────────────────────────────


def _connection(school_id: str) -> dict[str, Any]:
    connection = school_integrations.active_connection(school_id, PROVIDER)
    if not connection:
        raise HTTPException(status_code=409, detail="The Master Question Bank is not switched on for this school.")
    return connection


def _refusal(response: httpx.Response) -> HTTPException:
    code = ""
    try:
        code = str((response.json().get("error") or {}).get("code") or "")
    except Exception:
        pass
    if code == "CLIENT_DISABLED":
        return HTTPException(status_code=409, detail="The Master Question Bank has switched this school's connection off.")
    if response.status_code in (401, 403):
        return HTTPException(status_code=409, detail="The Master Question Bank did not accept this school's key. Ask the platform admin to check the connection.")
    if response.status_code == 404:
        return HTTPException(status_code=404, detail="Not found in the Master Question Bank.")
    if response.status_code == 429:
        return HTTPException(status_code=429, detail="The Master Question Bank is busy. Try again in a minute.")
    return HTTPException(status_code=502, detail="The Master Question Bank answered with an error. Try again later.")


def _get(connection: dict[str, Any], path: str, params: dict[str, Any] | None = None) -> httpx.Response:
    try:
        response = httpx.get(
            f"{connection['base_url']}{path}",
            params={key: value for key, value in (params or {}).items() if value not in (None, "")},
            headers={"x-api-key": connection["api_key"], "Accept": "application/json"},
            timeout=TIMEOUT_SECONDS,
            follow_redirects=False,
        )
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="The Master Question Bank did not answer in time. It may be waking up; try again.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Could not reach the Master Question Bank.") from exc
    if response.status_code >= 400:
        raise _refusal(response)
    if path != "/api/v1/assets" and "json" not in response.headers.get("content-type", "").lower():
        raise HTTPException(status_code=502, detail="The saved Question Bank link is its website, not its server. Ask the platform admin to save the backend link.")
    return response


def status(school_id: str) -> dict[str, Any]:
    return {"enabled": school_integrations.active_connection(school_id, PROVIDER) is not None}


def taxonomy(school_id: str) -> dict[str, Any]:
    data = _get(_connection(school_id), "/api/v1/taxonomy").json()

    # question_count: published questions in each (sent by newer Question Banks; None otherwise).
    def pick(rows: Any, *keys: str) -> list[dict[str, Any]]:
        return [
            {**{key: row.get(key) for key in keys}, "name": str(row.get("name")).strip(), "question_count": row.get("question_count")}
            for row in (rows or [])
            if isinstance(row, dict) and str(row.get("name") or "").strip()
        ]

    counts = data.get("questionCounts") if isinstance(data.get("questionCounts"), dict) else {}

    def count_map(value: Any) -> dict[str, int] | None:
        if not isinstance(value, dict):
            return None
        return {str(key): int(number) for key, number in value.items() if isinstance(number, (int, float))}

    def count_rows(value: Any) -> list[dict[str, Any]] | None:
        if not isinstance(value, list):
            return None
        return [
            {
                "subject_id": row.get("subjectId"),
                "chapter_id": row.get("chapterId"),
                "topic_id": row.get("topicId"),
                "difficulty": str(row.get("difficulty") or ""),
                "type": str(row.get("questionType") or ""),
                "count": int(row.get("count") or 0),
            }
            for row in value
            if isinstance(row, dict) and isinstance(row.get("count"), (int, float))
        ]

    return {
        "subjects": pick(data.get("subjects"), "id", "code", "name"),
        "chapters": pick(data.get("chapters"), "id", "code", "name", "subject_id"),
        "topics": pick(data.get("topics"), "id", "code", "name", "chapter_id"),
        "difficulty_counts": count_map(counts.get("difficulty")),
        "type_counts": count_map(counts.get("questionType")),
        # Every subject/chapter/topic/difficulty/type combination with its count (newer
        # Question Banks), so the page counts difficulties and types within the chosen filters.
        "count_rows": count_rows(counts.get("rows")),
    }


def _imported_ids(school_id: str, master_ids: list[str]) -> dict[str, str]:
    """master question id -> this school's question id, for questions already imported."""
    if not master_ids:
        return {}
    rows = list(
        _client()
        .table("qb_questions")
        .select("id,metadata")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .in_("metadata->master_qb->>id", master_ids)
        .execute()
        .data
        or []
    )
    found: dict[str, str] = {}
    for row in rows:
        metadata = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
        master = metadata.get("master_qb") if isinstance(metadata.get("master_qb"), dict) else {}
        if master.get("id"):
            found[str(master["id"])] = str(row.get("id"))
    return found


def search(school_id: str, filters: dict[str, Any]) -> dict[str, Any]:
    params = {
        "subject": filters.get("subject"),
        "chapter": filters.get("chapter"),
        "topic": filters.get("topic"),
        "difficulty": filters.get("difficulty") if filters.get("difficulty") in QB_DIFFICULTIES else None,
        "questionType": filters.get("question_type") if filters.get("question_type") in QB_TYPES else None,
        "search": (filters.get("search") or "").strip()[:200] or None,
        "page": max(1, int(filters.get("page") or 1)),
        "pageSize": min(50, max(1, int(filters.get("page_size") or 20))),
    }
    data = _get(_connection(school_id), "/api/v1/questions", params).json()
    items = [item for item in (data.get("items") or []) if isinstance(item, dict)]
    imported = _imported_ids(school_id, [str(item.get("id")) for item in items if item.get("id") is not None])
    return {
        "items": [
            {
                "id": item.get("id"),
                "code": item.get("code"),
                # In full: passage text, laid-out text and tables (newer Question Banks send them).
                "question": _prompt_text(item),
                "figures": int(item.get("figures") or 0),
                # Label and text only (the Question Bank never sends which one is correct here).
                "options": [
                    {"label": str(option.get("label") or ""), "text": str(option.get("text") or "")}
                    for option in (item.get("options") or [])
                    if isinstance(option, dict)
                ],
                "type": item.get("type"),
                "difficulty": item.get("difficulty"),
                "subject": (item.get("subject") or {}).get("name"),
                "chapter": (item.get("chapter") or {}).get("name"),
                "topic": (item.get("topic") or {}).get("name"),
                "imported_question_id": imported.get(str(item.get("id"))),
            }
            for item in items
        ],
        "pagination": data.get("pagination") or {"page": 1, "pageSize": len(items), "total": len(items), "totalPages": 1},
    }


def _detail(connection: dict[str, Any], master_id: int) -> dict[str, Any]:
    return _get(connection, f"/api/v1/questions/{int(master_id)}").json()


def preview(school_id: str, master_id: int) -> dict[str, Any]:
    detail = _detail(_connection(school_id), master_id)
    converted = convert(detail, picture_url=lambda link: link)
    imported = _imported_ids(school_id, [str(master_id)])
    return {
        **converted,
        "master_id": detail.get("id"),
        "code": detail.get("code"),
        "imported_question_id": imported.get(str(master_id)),
        # Picture links of the Question Bank, loaded through /picture for the preview.
        "picture_links": _picture_links(detail),
    }


def picture(school_id: str, link: str) -> tuple[bytes, str]:
    if not _PICTURE_LINK.fullmatch(_canonical(link)):
        raise HTTPException(status_code=400, detail="This is not a Question Bank picture link.")
    response = _get(_connection(school_id), "/api/v1/assets", {"path": _canonical(link)})
    content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in PICTURE_TYPES or len(response.content) > MAX_PICTURE_BYTES:
        raise HTTPException(status_code=415, detail="This picture cannot be used.")
    return response.content, content_type


# ─── Turning a Question Bank question into one of ours ────────────────────


def _canonical(link: str) -> str:
    return re.sub(r"^https?://[^/]+", "", str(link or "").strip()).split("?")[0]


def _table_text(rows: list[list[str]]) -> str:
    return "\n".join(" | ".join(str(cell).strip() for cell in row) for row in rows if any(str(cell).strip() for cell in row))


def _picture_links(detail: dict[str, Any]) -> list[str]:
    links: list[str] = []
    for block in detail.get("contentBlocks") or []:
        if isinstance(block, dict) and block.get("type") == "IMAGE" and block.get("url"):
            links.append(_canonical(block["url"]))
    for item in detail.get("pictures") or []:
        if isinstance(item, dict) and item.get("url"):
            links.append(_canonical(item["url"]))
    for link in (detail.get("passage") or {}).get("images") or []:
        links.append(_canonical(link))
    seen: set[str] = set()
    return [link for link in links if _PICTURE_LINK.fullmatch(link) and not (link in seen or seen.add(link))]


def _answer_labels(answer: Any) -> list[str]:
    if isinstance(answer, dict):
        answer = [answer]
    if not isinstance(answer, list):
        return []
    return [str(item.get("label")).strip() for item in answer if isinstance(item, dict) and item.get("label") is not None]


def _number(text: Any) -> str | None:
    value = str(text or "").strip().replace("\u2212", "-").replace(",", "")
    return value if re.fullmatch(r"-?\d+(?:\.\d+)?", value) else None


def _prompt_text(detail: dict[str, Any]) -> str:
    """Question text: the laid-out blocks when there are any (tables, match the following),
    otherwise the plain question text. Passage text goes first, once per question."""
    parts: list[str] = []
    passage = detail.get("passage") if isinstance(detail.get("passage"), dict) else None
    if passage and str(passage.get("text") or "").strip():
        title = str(passage.get("title") or "").strip()
        parts.append(f"{title or 'Passage'}:\n{str(passage['text']).strip()}")
    blocks = [block for block in (detail.get("contentBlocks") or []) if isinstance(block, dict)]
    body_parts: list[str] = []
    for block in blocks:
        if block.get("type") == "TEXT" and str(block.get("text") or "").strip():
            body_parts.append(str(block["text"]).strip())
        elif block.get("type") == "TABLE" and block.get("rows"):
            body_parts.append(_table_text(block["rows"]))
    body = "\n\n".join(body_parts) if body_parts else str(detail.get("question") or "").strip()
    parts.append(body)
    return "\n\n".join(part for part in parts if part).strip()


def convert(detail: dict[str, Any], picture_url) -> dict[str, Any]:
    """The payload of qb_questions for one Question Bank question.

    picture_url(link) gives the link to store for a Question Bank picture (the copied file's
    public URL on import; None leaves the picture out).
    """
    notes: list[str] = []
    qb_type = str(detail.get("type") or "").upper()
    options = [item for item in (detail.get("options") or []) if isinstance(item, dict)]

    prompt_text = _prompt_text(detail)
    passage = detail.get("passage") if isinstance(detail.get("passage"), dict) else None
    blocks = [block for block in (detail.get("contentBlocks") or []) if isinstance(block, dict)]

    # Pictures: the first figure of the question (or of its passage) is the question picture;
    # a picture tied to an option goes on that option.
    question_pictures: list[str] = []
    option_pictures: dict[str, str] = {}
    for block in blocks:
        if block.get("type") == "IMAGE" and block.get("url"):
            question_pictures.append(_canonical(block["url"]))
    for item in detail.get("pictures") or []:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        link = _canonical(item["url"])
        scope = str(item.get("scope") or "QUESTION").upper()
        if scope == "OPTION" and item.get("optionLabel"):
            option_pictures.setdefault(str(item["optionLabel"]).strip().upper(), link)
        elif scope == "QUESTION" and link not in question_pictures:
            question_pictures.append(link)
    if passage:
        question_pictures.extend(_canonical(link) for link in passage.get("images") or [] if _canonical(link) not in question_pictures)
    question_image_url = None
    for link in question_pictures:
        stored = picture_url(link)
        if stored:
            question_image_url = stored
            break
    if len(question_pictures) > 1:
        notes.append("has more than one figure; only the first is shown")

    option_items: list[dict[str, Any]] = []
    for index, option in enumerate(options):
        text = str(option.get("text") or "").strip()
        label = str(option.get("label") or "").strip()
        item: dict[str, Any] = {"id": f"option_{index + 1}", "label": text or label, "value": text or label}
        link = option_pictures.get(label.upper())
        if link:
            stored = picture_url(link)
            if stored:
                item["image_url"] = stored
        option_items.append(item)
    label_to_id = {str(option.get("label") or "").strip().upper(): option_items[index]["id"] for index, option in enumerate(options)}
    correct_ids = [label_to_id[label.upper()] for label in _answer_labels(detail.get("answer")) if label.upper() in label_to_id]
    answer_text = str(detail.get("answerText") or "").strip()

    if qb_type == "MCQ_MULTIPLE_CORRECT" and len(option_items) >= 2:
        question_type, answer_key = "multiple_choice", {"correct_option_ids": correct_ids}
    elif qb_type in ("NUMERICAL", "INTEGER_TYPE") and _number(answer_text) is not None:
        question_type, answer_key = "numeric", {"expected_value": _number(answer_text)}
    elif qb_type in ("NUMERICAL", "INTEGER_TYPE"):
        question_type, answer_key = "short_answer", {"accepted_values": [answer_text] if answer_text else []}
    elif len(option_items) >= 2 and qb_type != "SUBJECTIVE":
        question_type, answer_key = "single_choice", {"correct_option_id": correct_ids[0] if correct_ids else ""}
    else:
        question_type, answer_key = "long_answer", {"accepted_values": [answer_text] if answer_text else []}
        option_items = []
    if question_type in ("single_choice", "multiple_choice") and not correct_ids:
        notes.append("has no answer key; add it before using the question")
    if question_type == "short_answer" and not answer_text:
        notes.append("has no answer; add it before using the question")

    metadata_in = detail.get("metadata") if isinstance(detail.get("metadata"), dict) else {}
    marks = metadata_in.get("marks")
    negative = metadata_in.get("negativeMarks")
    minutes = metadata_in.get("estimatedTimeMinutes")
    difficulty = str(detail.get("difficulty") or "MEDIUM").lower()
    return {
        "question_code": None,
        "subject": (detail.get("subject") or {}).get("name"),
        "chapter": (detail.get("chapter") or {}).get("name"),
        "topic": (detail.get("topic") or {}).get("name"),
        "sub_topic": (detail.get("subTopic") or {}).get("name") if isinstance(detail.get("subTopic"), dict) else None,
        "question_type": question_type,
        "difficulty_level": difficulty if difficulty in ("easy", "medium", "hard") else "medium",
        "prompt_text": prompt_text or "(No question text)",
        "option_items": option_items,
        "answer_key": answer_key,
        "explanation": (str(detail.get("explanation") or "").strip() or None),
        "solution": (str(detail.get("solution") or "").strip() or None),
        "hints": (str(detail.get("hint") or "").strip() or None),
        "marks": float(marks) if isinstance(marks, (int, float)) and marks > 0 else 1,
        "negative_marks": float(negative) if isinstance(negative, (int, float)) and negative >= 0 else 0,
        "estimated_time_seconds": int(minutes * 60) if isinstance(minutes, (int, float)) and minutes > 0 else 120,
        "language": "en",
        "question_image_url": question_image_url,
        "source_name": "Master Question Bank",
        "status": "draft",
        "notes": notes,
    }


def _store_picture(school_id: str, connection: dict[str, Any], link: str, cache: dict[str, str | None]) -> str | None:
    if link in cache:
        return cache[link]
    stored: str | None = None
    try:
        response = _get(connection, "/api/v1/assets", {"path": link})
        content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
        if content_type in PICTURE_TYPES and 0 < len(response.content) <= MAX_PICTURE_BYTES:
            path = f"{school_id}/master-question-bank/{uuid4().hex}.{PICTURE_TYPES[content_type]}"
            storage = _client().storage.from_(PICTURE_BUCKET)
            storage.upload(path=path, file=response.content, file_options={"content-type": content_type, "upsert": "false"})
            stored = storage.get_public_url(path).rstrip("?")
    except HTTPException:
        stored = None
    except Exception:
        stored = None
    cache[link] = stored
    return stored


PAPER_TARGETS = ("offline", "online")


def _for_paper(payload: dict[str, Any], target: str) -> dict[str, Any]:
    """A converted question as an offline exam paper or online test question (no ids of the paper)."""
    question_type = payload["question_type"]
    if target == "offline" and question_type == "single_choice":
        question_type = "mcq"  # the offline paper's name for a single-correct question
    explanation = "\n\n".join(part for part in (payload.get("explanation"), payload.get("solution")) if part) or None
    return {
        "question_type": question_type,
        "difficulty_level": payload["difficulty_level"],
        "prompt_text": payload["prompt_text"],
        "option_items": payload["option_items"],
        "answer_key": payload["answer_key"],
        "explanation": explanation,
        "marks": payload["marks"],
        "negative_marks": payload["negative_marks"],
        "metadata": {
            "subject": payload.get("subject"),
            "chapter": payload.get("chapter"),
            "topic": payload.get("topic"),
            "source": "Master Question Bank",
            **({"question_image_url": payload["question_image_url"]} if payload.get("question_image_url") else {}),
        },
    }


def prepare_questions(school_id: str, master_ids: list[int], target: str) -> dict[str, Any]:
    """Master questions made ready to go into one offline exam paper or online test.

    Nothing is saved here and nothing goes into the school's own Question Bank: the page adds
    each question to the paper or test (its own copy, so the paper and its results stay when the
    connection is switched off). Figures are copied to this app's storage, so the paper still
    shows them then.
    """
    if target not in PAPER_TARGETS:
        raise HTTPException(status_code=400, detail="Choose an offline exam paper or an online test.")
    ids: list[int] = []
    for value in master_ids:
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number > 0 and number not in ids:
            ids.append(number)
    if not ids:
        raise HTTPException(status_code=400, detail="Choose at least one question.")
    if len(ids) > MAX_IMPORT:
        raise HTTPException(status_code=400, detail=f"Add at most {MAX_IMPORT} questions at a time.")
    connection = _connection(school_id)
    prepared: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    pictures: dict[str, str | None] = {}

    for master_id in ids:
        try:
            detail = _detail(connection, master_id)
        except HTTPException as exc:
            if exc.status_code == 404:
                failed.append({"master_id": master_id, "reason": "No longer in the Master Question Bank"})
                continue
            # The connection itself failed: stop and say why, keeping what is ready.
            failed.append({"master_id": master_id, "reason": str(exc.detail)})
            break
        missing: list[str] = []

        def picture_url(link: str) -> str | None:
            stored = _store_picture(school_id, connection, link, pictures)
            if not stored:
                missing.append(link)
            return stored

        payload = convert(detail, picture_url)
        notes = payload.pop("notes")
        if missing:
            notes.append("a figure could not be copied")
        question = _for_paper(payload, target)
        question["metadata"]["master_qb"] = {
            "id": str(detail.get("id")),
            "code": detail.get("code"),
            "version": detail.get("version"),
        }
        if notes:
            question["metadata"]["import_notes"] = notes
        prepared.append({"master_id": master_id, "code": detail.get("code"), "notes": notes, "question": question})

    return {"prepared": prepared, "failed": failed}
