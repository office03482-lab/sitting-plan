"""Exam Reports: every online test and offline exam of one school with its results in one list.

Read only. The numbers come from the saved result rows (online_test_test_results and
exam_exam_results); cancelled or deleted results are left out. "Pass rate" is shown only
when the exam has pass marks (the result rows then carry metadata.passed).
"""

from __future__ import annotations

from typing import Any, Callable

from app.services.supabase_admin import get_supabase_admin_client

_PAGE = 1000
_CHUNK = 150


def _client():
    return get_supabase_admin_client()


def _all_rows(build: Callable[[], Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    start = 0
    while True:
        page = list(build().range(start, start + _PAGE - 1).execute().data or [])
        rows.extend(dict(row) for row in page)
        if len(page) < _PAGE:
            return rows
        start += _PAGE


def _num(value: Any) -> float | None:
    try:
        return None if value is None or value == "" else float(value)
    except (TypeError, ValueError):
        return None


def _results_for(table: str, id_column: str, school_id: str, ids: list[str], skip_status: str | None) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    columns = f"id,{id_column},score_obtained,max_score,percentage,metadata"
    if skip_status is not None:
        columns += ",status"
    for start in range(0, len(ids), _CHUNK):
        chunk = ids[start:start + _CHUNK]
        rows = _all_rows(
            lambda chunk=chunk: _client()
            .table(table)
            .select(columns)
            .eq("school_id", school_id)
            .in_(id_column, chunk)
            .is_("deleted_at", "null")
            .order("id")
        )
        for row in rows:
            if skip_status is not None and str(row.get("status") or "") == skip_status:
                continue
            if row.get("metadata") is not None and not isinstance(row.get("metadata"), dict):
                row["metadata"] = {}
            grouped.setdefault(str(row.get(id_column)), []).append(row)
    return grouped


def summarize(results: list[dict[str, Any]]) -> dict[str, Any]:
    scores = [s for s in (_num(r.get("score_obtained")) for r in results) if s is not None]
    percentages = []
    for row in results:
        pct = _num(row.get("percentage"))
        if pct is None:
            score, max_score = _num(row.get("score_obtained")), _num(row.get("max_score"))
            if score is not None and max_score:
                pct = score / max_score * 100
        if pct is not None:
            percentages.append(pct)
    judged = [(r.get("metadata") or {}).get("passed") for r in results]
    judged = [value for value in judged if isinstance(value, bool)]
    return {
        "students": len(results),
        "average_percentage": round(sum(percentages) / len(percentages), 2) if percentages else None,
        "highest_score": max(scores) if scores else None,
        "lowest_score": min(scores) if scores else None,
        "pass_rate": round(sum(1 for value in judged if value) / len(judged) * 100, 2) if judged else None,
    }


def _exam_test_items(school_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Tests taken in the Exam Test app (results brought in with "Get results")."""
    rows = _all_rows(
        lambda: _client()
        .table("external_exam_results")
        .select("id,external_test_id,test_name,test_code,test_date,marks_obtained,max_marks,percentage")
        .eq("school_id", school_id)
        .eq("provider", "exam_test")
        .order("id")
    )
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(str(row.get("external_test_id")), []).append(row)
    items = []
    results: list[dict[str, Any]] = []
    for test_id, group in grouped.items():
        shaped = [
            {"score_obtained": r.get("marks_obtained"), "max_score": r.get("max_marks"), "percentage": r.get("percentage"), "metadata": {}}
            for r in group
        ]
        results.extend(shaped)
        first = group[0]
        items.append({
            "source": "exam_test",
            "id": test_id,
            "title": first.get("test_name") or "Exam Test test",
            "code": first.get("test_code"),
            "batch_name": None,
            "date": first.get("test_date"),
            "status": "released",
            "total_marks": _num(first.get("max_marks")),
            "result_id": None,
            **summarize(shaped),
        })
    return items, results


def list_exam_reports(
    school_id: str,
    in_scope: Callable[[dict[str, Any]], bool],
    include_exam_test: bool = False,
) -> dict[str, Any]:
    """in_scope(exam_row) decides what this viewer may see (teachers: their own batches).

    Exam Test results carry no batch here, so only school-wide viewers see them.
    """
    batches = {
        str(row.get("id")): row.get("name")
        for row in _all_rows(lambda: _client().table("batches").select("id,name").eq("school_id", school_id).order("id"))
    }

    online = [
        row for row in _all_rows(
            lambda: _client()
            .table("online_test_tests")
            .select("id,title,test_code,batch_id,created_by_profile_id,status,total_marks,starts_at,published_at,created_at")
            .eq("school_id", school_id)
            .is_("deleted_at", "null")
            .order("id")
        )
        if in_scope(row)
    ]
    offline = [
        row for row in _all_rows(
            lambda: _client()
            .table("exam_exams")
            .select("id,title,exam_code,batch_id,created_by_profile_id,status,total_marks,exam_date,published_at,created_at")
            .eq("school_id", school_id)
            .is_("deleted_at", "null")
            .order("id")
        )
        if in_scope(row)
    ]

    online_results = _results_for("online_test_test_results", "test_id", school_id, [str(r["id"]) for r in online], "cancelled")
    offline_results = _results_for("exam_exam_results", "exam_id", school_id, [str(r["id"]) for r in offline], None)

    items: list[dict[str, Any]] = []
    for row in online:
        test_id = str(row["id"])
        items.append({
            "source": "online",
            "id": test_id,
            "title": row.get("title") or "Untitled test",
            "code": row.get("test_code"),
            "batch_name": batches.get(str(row.get("batch_id"))) if row.get("batch_id") else None,
            "date": row.get("starts_at") or row.get("published_at") or row.get("created_at"),
            "status": row.get("status"),
            "total_marks": _num(row.get("total_marks")),
            # The online Results page opens from one result and lists the whole test.
            "result_id": str(online_results[test_id][0]["id"]) if online_results.get(test_id) else None,
            **summarize(online_results.get(test_id, [])),
        })
    for row in offline:
        exam_id = str(row["id"])
        items.append({
            "source": "offline",
            "id": exam_id,
            "title": row.get("title") or "Untitled exam",
            "code": row.get("exam_code"),
            "batch_name": batches.get(str(row.get("batch_id"))) if row.get("batch_id") else None,
            "date": row.get("exam_date") or row.get("published_at") or row.get("created_at"),
            "status": row.get("status"),
            "total_marks": _num(row.get("total_marks")),
            "result_id": None,
            **summarize(offline_results.get(exam_id, [])),
        })
    external_results: list[dict[str, Any]] = []
    if include_exam_test:
        external_items, external_results = _exam_test_items(school_id)
        items.extend(external_items)
    items.sort(key=lambda item: str(item.get("date") or ""), reverse=True)

    all_results = (
        [r for group in online_results.values() for r in group]
        + [r for group in offline_results.values() for r in group]
        + external_results
    )
    overall = summarize(all_results)
    return {
        "items": items,
        "totals": {
            "exams": len(items),
            "exams_with_results": sum(1 for item in items if item["students"]),
            "results": overall["students"],
            "average_percentage": overall["average_percentage"],
        },
    }
