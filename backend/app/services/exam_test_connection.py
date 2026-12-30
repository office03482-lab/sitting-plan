"""Exam Test connection of a school: send students, assign tests, bring results, one-click sign-in.

Works only while the platform admin has switched the school's "exam_test" connection on
(school_integrations) AND Exam Test's own "Sitting Plan connection" switch is on. The school's
code (schools.school_code) goes with every request: Exam Test puts it in front of the roll
numbers and batch names it makes for this school, so schools never clash there.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import HTTPException

from app.services import school_integrations
from app.services.supabase_admin import get_supabase_admin_client

PROVIDER = "exam_test"
TIMEOUT_SECONDS = 90.0
_PAGE = 1000
_CHUNK = 150


def _client():
    return get_supabase_admin_client()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _all_rows(build) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    start = 0
    while True:
        page = list(build().range(start, start + _PAGE - 1).execute().data or [])
        rows.extend(dict(row) for row in page)
        if len(page) < _PAGE:
            return rows
        start += _PAGE


# ─── Talking to Exam Test ──────────────────────────────────────────────────


def school_code(school_id: str) -> str:
    rows = list(_client().table("schools").select("school_code").eq("id", school_id).limit(1).execute().data or [])
    code = re.sub(r"[^A-Za-z0-9]", "", str((rows[0] if rows else {}).get("school_code") or "")).upper()[:12]
    if len(code) < 2:
        raise HTTPException(status_code=409, detail="This school has no school code. The platform admin must set one before using Exam Test.")
    return code


def _connection(school_id: str) -> dict[str, Any]:
    connection = school_integrations.active_connection(school_id, PROVIDER)
    if not connection:
        raise HTTPException(status_code=409, detail="Exam Test is not switched on for this school.")
    return connection


def _refusal(response: httpx.Response) -> HTTPException:
    detail: Any = None
    try:
        detail = response.json().get("detail")
    except Exception:
        pass
    if isinstance(detail, dict) and detail.get("code") == "CONNECTION_OFF":
        return HTTPException(status_code=409, detail="Exam Test has switched the Sitting Plan connection off.")
    if response.status_code in (401, 403):
        return HTTPException(status_code=409, detail="Exam Test did not accept this school's key. Ask the platform admin to check the connection.")
    if response.status_code == 404:
        return HTTPException(status_code=404, detail=str(detail) if isinstance(detail, str) else "Not found in Exam Test.")
    if response.status_code == 422:
        return HTTPException(status_code=422, detail="Exam Test could not read what was sent. Check the school code and student details.")
    return HTTPException(status_code=502, detail="Exam Test answered with an error. Try again later.")


def _call(connection: dict[str, Any], method: str, path: str, *, params: dict[str, Any] | None = None, json: Any = None) -> Any:
    try:
        response = httpx.request(
            method,
            f"{connection['base_url']}{path}",
            params=params,
            json=json,
            headers={"X-Integration-Key": connection["api_key"], "Accept": "application/json"},
            timeout=TIMEOUT_SECONDS,
            follow_redirects=False,
        )
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="Exam Test did not answer in time. It may be waking up; try again.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Could not reach Exam Test.") from exc
    if response.status_code >= 400:
        raise _refusal(response)
    if "json" not in response.headers.get("content-type", "").lower():
        raise HTTPException(status_code=502, detail="The saved Exam Test link is its website, not its server. Ask the platform admin to save the backend link.")
    return response.json()


def status(school_id: str) -> dict[str, Any]:
    return {"enabled": school_integrations.active_connection(school_id, PROVIDER) is not None}


# ─── Staff ────────────────────────────────────────────────────────────────


def list_batches(school_id: str) -> list[dict[str, Any]]:
    """The school's batches with how many active students each has."""
    batches = _all_rows(
        lambda: _client().table("batches").select("id,name,class_name,section,academic_session")
        .eq("school_id", school_id).eq("is_active", True).order("name").order("id")
    )
    students = _all_rows(
        lambda: _client().table("students").select("id,batch_id")
        .eq("school_id", school_id).eq("is_active", True).order("id")
    )
    counts: dict[str, int] = {}
    for row in students:
        if row.get("batch_id"):
            counts[str(row["batch_id"])] = counts.get(str(row["batch_id"]), 0) + 1
    return [{**row, "student_count": counts.get(str(row["id"]), 0)} for row in batches]


def _school_batches(school_id: str, batch_ids: list[str]) -> list[dict[str, Any]]:
    wanted = [str(item) for item in dict.fromkeys(batch_ids) if str(item).strip()]
    if not wanted:
        raise HTTPException(status_code=400, detail="Choose at least one batch.")
    if len(wanted) > 200:
        raise HTTPException(status_code=400, detail="Choose at most 200 batches at a time.")
    rows = list(
        _client().table("batches").select("id,name,class_name,academic_session")
        .eq("school_id", school_id).in_("id", wanted).execute().data or []
    )
    if len(rows) != len(wanted):
        raise HTTPException(status_code=404, detail="A chosen batch was not found in this school.")
    return rows


def sync_students(school_id: str, batch_ids: list[str]) -> dict[str, Any]:
    """Send the chosen batches and their active students to Exam Test (made once, updated after)."""
    batches = _school_batches(school_id, batch_ids)
    ids = [str(row["id"]) for row in batches]
    students: list[dict[str, Any]] = []
    for start in range(0, len(ids), _CHUNK):
        chunk = ids[start:start + _CHUNK]
        students.extend(_all_rows(
            lambda chunk=chunk: _client().table("students")
            .select("id,roll_number,full_name,father_name,phone,guardian_phone,batch_id")
            .eq("school_id", school_id).eq("is_active", True).in_("batch_id", chunk).order("id")
        ))
    without_roll = [row for row in students if not str(row.get("roll_number") or "").strip()]
    payload = {
        "school_code": school_code(school_id),
        "batches": [
            {
                "external_id": str(row["id"]),
                "name": str(row.get("name") or "Batch")[:100],
                "class_name": (str(row.get("class_name") or "")[:60] or None),
                "academic_session": (str(row.get("academic_session") or "")[:30] or None),
            }
            for row in batches
        ],
        "students": [
            {
                "external_id": str(row["id"]),
                "roll_number": str(row["roll_number"]).strip()[:36],
                "name": str(row.get("full_name") or "Student")[:120],
                "father_name": (str(row.get("father_name") or "")[:120] or None),
                "mobile": (str(row.get("phone") or row.get("guardian_phone") or "")[:30] or None),
                "batch_external_id": str(row["batch_id"]),
            }
            for row in students
            if str(row.get("roll_number") or "").strip()
        ],
    }
    if len(payload["students"]) > 2000:
        raise HTTPException(status_code=400, detail="Send at most 2000 students at a time. Choose fewer batches.")
    answer = _call(_connection(school_id), "POST", "/integrations/sitting-plan/students/sync", json=payload)
    names = {str(row["id"]): row.get("full_name") for row in students}
    skipped = [
        {"name": names.get(str(item.get("external_id")), "Student"), "reason": item.get("reason")}
        for item in ((answer.get("students") or {}).get("skipped") or [])
    ]
    skipped.extend({"name": row.get("full_name") or "Student", "reason": "No roll number"} for row in without_roll)
    return {
        "batches": answer.get("batches") or {},
        "students": {
            "created": (answer.get("students") or {}).get("created", 0),
            "updated": (answer.get("students") or {}).get("updated", 0),
            "skipped": skipped,
        },
    }


def list_tests(school_id: str) -> list[dict[str, Any]]:
    return _call(_connection(school_id), "GET", "/integrations/sitting-plan/tests", params={"school_code": school_code(school_id)})


def assign_test(school_id: str, test_id: int, batch_ids: list[str]) -> dict[str, Any]:
    batches = _school_batches(school_id, batch_ids)
    answer = _call(
        _connection(school_id),
        "POST",
        f"/integrations/sitting-plan/tests/{int(test_id)}/assign",
        json={"school_code": school_code(school_id), "batch_external_ids": [str(row["id"]) for row in batches]},
    )
    not_synced = {str(item) for item in answer.get("not_synced") or []}
    return {
        "assigned": answer.get("assigned", 0),
        "already": answer.get("already", 0),
        "batches_not_sent": [row.get("name") for row in batches if str(row["id"]) in not_synced],
    }


def fetch_results(school_id: str) -> dict[str, Any]:
    """Bring this school's released Exam Test results here (new and changed ones)."""
    rows = _call(_connection(school_id), "GET", "/integrations/sitting-plan/results", params={"school_code": school_code(school_id)})
    rows = [row for row in rows or [] if isinstance(row, dict)]
    # Keep only students of this school (Exam Test sends only these; checked again here).
    ids = sorted({str(row.get("student_external_id")) for row in rows if row.get("student_external_id")})
    ours: set[str] = set()
    for start in range(0, len(ids), _CHUNK):
        chunk = ids[start:start + _CHUNK]
        ours.update(str(r["id"]) for r in (_client().table("students").select("id").eq("school_id", school_id).in_("id", chunk).execute().data or []))
    now = _now()
    payload = [
        {
            "school_id": school_id,
            "provider": PROVIDER,
            "external_test_id": str(row.get("test_id")),
            "test_name": str(row.get("test_name") or "")[:200],
            "test_code": row.get("test_code"),
            "subject": row.get("subject"),
            "test_date": row.get("test_date"),
            "student_id": str(row["student_external_id"]),
            "marks_obtained": row.get("marks_obtained"),
            "max_marks": row.get("max_marks"),
            "percentage": row.get("percentage"),
            "correct": row.get("correct"),
            "incorrect": row.get("incorrect"),
            "unattempted": row.get("unattempted"),
            "time_taken_seconds": row.get("time_taken_seconds"),
            "released_at": row.get("released_at"),
            "synced_at": now,
        }
        for row in rows
        if str(row.get("student_external_id")) in ours and row.get("test_id") is not None
    ]
    for start in range(0, len(payload), 500):
        _client().table("external_exam_results").upsert(
            payload[start:start + 500], on_conflict="school_id,provider,external_test_id,student_id"
        ).execute()
    return {"results": len(payload), "tests": len({item["external_test_id"] for item in payload}), "synced_at": now}


# ─── Student ─────────────────────────────────────────────────────────────


def _student_id(school_id: str, profile_id: str) -> str:
    rows = list(
        _client().table("students").select("id").eq("school_id", school_id).eq("profile_id", profile_id)
        .eq("is_active", True).limit(1).execute().data or []
    )
    if not rows:
        raise HTTPException(status_code=403, detail="Your login is not linked to a student record.")
    return str(rows[0]["id"])


def student_tests(school_id: str, profile_id: str) -> dict[str, Any]:
    """The student's Exam Test tests; an empty list when the connection is off."""
    if not school_integrations.active_connection(school_id, PROVIDER):
        return {"enabled": False, "tests": []}
    student_id = _student_id(school_id, profile_id)
    try:
        tests = _call(
            _connection(school_id), "GET", f"/integrations/sitting-plan/students/{student_id}/tests",
            params={"school_code": school_code(school_id)},
        )
    except HTTPException as exc:
        # The student's page must not break when Exam Test is asleep or switched off.
        return {"enabled": True, "tests": [], "message": str(exc.detail)}
    return {"enabled": True, "tests": tests or []}


def login_link(school_id: str, profile_id: str, return_url: str | None = None) -> dict[str, Any]:
    student_id = _student_id(school_id, profile_id)
    body: dict[str, Any] = {"school_code": school_code(school_id), "student_external_id": student_id}
    if return_url:
        body["return_url"] = return_url
    answer = _call(_connection(school_id), "POST", "/integrations/sitting-plan/login-link", json=body)
    url = str(answer.get("url") or "")
    if not url.startswith(("https://", "http://localhost", "http://127.0.0.1")):
        raise HTTPException(status_code=502, detail="Exam Test sent a link that cannot be opened.")
    return {"url": url}
