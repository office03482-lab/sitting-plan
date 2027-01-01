"""Parent Portal Service - simplified data aggregation for parent-facing views."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from fastapi import HTTPException

from app.services.supabase_admin import get_supabase_admin_client
from app.services.supabase_lms import (
    _assignment_reaches_student,
    _course_visible_to_student,
    _list_parent_linked_students,
    _load_module_map,
    _serialize_assignment,
    _serialize_submission,
    get_progress_dashboard,
    list_assignments,
)
from app.services.supabase_online_tests import list_results, list_tests

ATTENDANCE_SCHEMA = "attendance"
ACADEMIC_SCHEMA = "academic"
LMS_SCHEMA = "lms"
SCHEDULING_SCHEMA = "scheduling"

MODULE_KEY = "parent_portal"
ATTENDANCE_WINDOW_DAYS = 365


def _client():
    return get_supabase_admin_client()


def _public_table(name: str):
    return _client().table(name)


def _schema_table(schema: str, name: str):
    return _client().schema(schema).table(name)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _today() -> date:
    return _now().date()


def _normalize(value: Any) -> str:
    return str(value or "").strip()


def _safe_float(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _safe_int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _safe_percentage(numerator: float, denominator: float) -> float:
    if denominator <= 0:
        return 0.0
    return round((numerator / denominator) * 100, 2)


def _parse_iso_datetime(value: Any) -> datetime | None:
    text = _normalize(value)
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _parse_iso_date(value: Any) -> date | None:
    parsed = _parse_iso_datetime(value)
    return parsed.date() if parsed else None


def _resolve_parent_students(school_id: str, profile_id: str | None, user_email: str | None) -> list[dict[str, Any]]:
    linked = _list_parent_linked_students(school_id, profile_id, user_email)
    if not linked:
        raise HTTPException(status_code=404, detail="No linked students found for this parent")
    return linked


def _get_student(school_id: str, student_id: str) -> dict[str, Any]:
    rows = list(
        _public_table("students")
        .select("id,school_id,full_name,class_name,section,batch_id,roll_number,guardian_name,guardian_phone")
        .eq("school_id", school_id)
        .eq("id", student_id)
        .eq("is_active", True)
        .limit(1)
        .execute()
        .data or []
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Student not found")
    return dict(rows[0])


# â”€â”€â”€ Batched Loaders â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def _batch_load_attendance(school_id: str, student_ids: list[str], *, days: int = 365) -> dict[str, list[dict[str, Any]]]:
    if not student_ids:
        return {}
    start = (_today() - timedelta(days=max(days, 1) - 1)).isoformat()
    rows = list(
        _schema_table(ATTENDANCE_SCHEMA, "student_attendance")
        .select("student_id,attendance_date,status")
        .eq("school_id", school_id)
        .in_("student_id", student_ids)
        .gte("attendance_date", start)
        .execute()
        .data or []
    )
    result: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        sid = _normalize(r.get("student_id"))
        if sid:
            result[sid].append(dict(r))
    return dict(result)


def _batch_load_fees(school_id: str, student_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Fee status per student from EduPay (finance.fee_assignments), the same records and the
    same outstanding / status rules Fee Management uses, so both screens show one number."""
    if not student_ids:
        return {}
    from app.services.supabase_edupay import _calculate_assignment_status, _outstanding_amount

    try:
        rows: list[dict[str, Any]] = []
        for start in range(0, len(student_ids), 200):
            rows.extend(
                dict(row)
                for row in list(
                    _schema_table("finance", "fee_assignments")
                    .select("student_id,due_date,amount_due,amount_paid,discount_amount,late_fee_applied,status,is_active")
                    .eq("school_id", school_id)
                    .eq("is_active", True)
                    .in_("student_id", student_ids[start:start + 200])
                    .execute()
                    .data or []
                )
            )
    except Exception:
        return {}

    by_student: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        sid = _normalize(row.get("student_id"))
        if sid:
            by_student[sid].append(row)

    result: dict[str, dict[str, Any]] = {}
    for sid, items in by_student.items():
        due = round(sum(float(_outstanding_amount(item)) for item in items), 2)
        paid = round(sum(_safe_float(item.get("amount_paid")) for item in items), 2)
        total = round(due + paid, 2)
        open_items = sorted(
            [item for item in items if _calculate_assignment_status(item) != "paid"],
            key=lambda item: _normalize(item.get("due_date")) or "9999-12-31",
        )
        result[sid] = {
            "total_fee": total,
            "paid_amount": paid,
            "due_amount": due,
            "status": _calculate_assignment_status(open_items[0]) if open_items else "paid",
            "due_date": _normalize(open_items[0].get("due_date")) if open_items else "",
            "payment_percentage": _safe_percentage(paid, total) if total > 0 else 0.0,
        }
    return result


def _batch_load_test_results(school_id: str, student_ids: list[str], limit: int = 50) -> dict[str, list[dict[str, Any]]]:
    if not student_ids:
        return {}
    rows = list(
        _public_table("online_test_test_results")
        .select("*")
        .eq("school_id", school_id)
        .in_("student_id", student_ids)
        .is_("deleted_at", "null")
        .order("created_at", desc=True)
        .limit(max(len(student_ids) * limit, 200))
        .execute()
        .data or []
    )
    rows = [dict(r) for r in rows]
    test_ids = sorted({_normalize(r.get("test_id")) for r in rows if _normalize(r.get("test_id"))})
    tests_map: dict[str, dict[str, Any]] = {}
    if test_ids:
        test_rows = list(
            _public_table("online_test_tests")
            .select("id,title,subject_id")
            .eq("school_id", school_id)
            .in_("id", test_ids)
            .execute()
            .data or []
        )
        tests_map = {_normalize(t.get("id")): dict(t) for t in test_rows}
    subject_ids = sorted({_normalize(t.get("subject_id")) for t in tests_map.values() if _normalize(t.get("subject_id"))})
    subjects_map: dict[str, str] = {}
    if subject_ids:
        subject_rows = list(
            _public_table("subjects")
            .select("id,name")
            .in_("id", subject_ids)
            .execute()
            .data or []
        )
        subjects_map = {_normalize(s.get("id")): _normalize(s.get("name")) for s in subject_rows}

    result: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        sid = _normalize(r.get("student_id"))
        if not sid:
            continue
        test_row = tests_map.get(_normalize(r.get("test_id")), {})
        metadata = r.get("metadata") if isinstance(r.get("metadata"), dict) else {}
        r["test_title"] = _normalize(test_row.get("title")) or _normalize(metadata.get("test_title")) or _normalize(r.get("test_title"))
        r["subject"] = subjects_map.get(_normalize(test_row.get("subject_id")), "") or _normalize(metadata.get("subject")) or _normalize(r.get("subject"))
        result[sid].append(r)
    return dict(result)


def _batch_load_enrolled_courses(school_id: str, students: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    if not students:
        return {}
    course_rows = list(
        _public_table("lms_courses")
        .select("*")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .is_("deleted_at", "null")
        .execute()
        .data or []
    )
    courses = [dict(row) for row in course_rows]
    course_ids = [_normalize(c.get("id")) for c in courses if _normalize(c.get("id"))]
    modules_by_course = _load_module_map(school_id, course_ids) if course_ids else {}
    course_info = []
    for course in courses:
        cid = _normalize(course.get("id"))
        lessons = [
            lesson
            for module in modules_by_course.get(cid, [])
            for lesson in list(module.get("lessons") or [])
        ]
        course_info.append({
            "id": cid,
            "title": _normalize(course.get("title")) or "Course",
            "lesson_ids": sorted({_normalize(l.get("id")) for l in lessons if _normalize(l.get("id"))}),
            "total_lessons": len(lessons),
            "raw": course,
        })
    result: dict[str, list[dict[str, Any]]] = {}
    for student in students:
        sid = _normalize(student.get("id"))
        if not sid:
            continue
        result[sid] = [
            {k: v for k, v in info.items() if k != "raw"}
            for info in course_info
            if _course_visible_to_student(info["raw"], student)
        ]
    return result


def _batch_load_assignments_for_students(school_id: str, students: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    if not students:
        return {}
    course_rows = list(
        _public_table("lms_courses")
        .select("*")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .is_("deleted_at", "null")
        .execute()
        .data or []
    )
    courses = [dict(row) for row in course_rows]
    live_course_ids = {_normalize(c.get("id")) for c in courses if _normalize(c.get("id"))}
    course_titles = {_normalize(c.get("id")): _normalize(c.get("title")) or "Course" for c in courses}

    assignment_rows = list(
        _public_table("lms_assignments")
        .select("*")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .in_("status", ["published", "closed"])
        .is_("deleted_at", "null")
        .execute()
        .data or []
    )
    serialized_assignments = [
        _serialize_assignment(dict(row))
        for row in assignment_rows
        if _normalize(row.get("course_id")) in live_course_ids
    ]
    assignment_ids = [_normalize(a.get("id")) for a in serialized_assignments if _normalize(a.get("id"))]
    student_ids = [_normalize(s.get("id")) for s in students if _normalize(s.get("id"))]
    submissions_map: dict[tuple[str, str], dict[str, Any]] = {}
    if student_ids and assignment_ids:
        submission_rows = list(
            _public_table("lms_assignment_submissions")
            .select("*")
            .eq("school_id", school_id)
            .in_("student_id", student_ids)
            .in_("assignment_id", assignment_ids)
            .is_("deleted_at", "null")
            .execute()
            .data or []
        )
        for row in submission_rows:
            key = (_normalize(row.get("student_id")), _normalize(row.get("assignment_id")))
            submissions_map[key] = _serialize_submission(dict(row))

    result: dict[str, list[dict[str, Any]]] = {}
    for student in students:
        sid = _normalize(student.get("id"))
        if not sid:
            continue
        visible_course_ids = {_normalize(c.get("id")) for c in courses if _course_visible_to_student(c, student)}
        items = []
        for assignment in serialized_assignments:
            if _normalize(assignment.get("course_id")) not in visible_course_ids:
                continue
            if not _assignment_reaches_student(assignment, student):
                continue
            item = dict(assignment)
            item["course_name"] = course_titles.get(_normalize(item.get("course_id")), "")
            item["submission"] = submissions_map.get((sid, _normalize(item.get("id"))))
            items.append(item)
        result[sid] = items
    return result


def _batch_load_progress(school_id: str, student_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
    if not student_ids:
        return {}
    rows = list(
        _public_table("lms_student_progress")
        .select("*")
        .eq("school_id", school_id)
        .in_("student_id", student_ids)
        .is_("deleted_at", "null")
        .order("updated_at", desc=True)
        .execute()
        .data or []
    )
    result: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        sid = _normalize(r.get("student_id"))
        if sid:
            result[sid].append(dict(r))
    return dict(result)


def _batch_load_revisions(school_id: str, student_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
    if not student_ids:
        return {}
    rows = list(
        _public_table("lms_student_revision_tracker")
        .select("*")
        .eq("school_id", school_id)
        .in_("student_id", student_ids)
        .is_("deleted_at", "null")
        .execute()
        .data or []
    )
    result: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        sid = _normalize(r.get("student_id"))
        if sid:
            result[sid].append(dict(r))
    return dict(result)


def _batch_load_submissions(school_id: str, student_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
    if not student_ids:
        return {}
    rows = list(
        _public_table("lms_assignment_submissions")
        .select("*")
        .eq("school_id", school_id)
        .in_("student_id", student_ids)
        .execute()
        .data or []
    )
    result: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        sid = _normalize(r.get("student_id"))
        if sid:
            result[sid].append(dict(r))
    return dict(result)


def _batch_load_assignments(school_id: str) -> list[dict[str, Any]]:
    try:
        rows = list(
            _public_table("lms_assignments")
            .select("*")
            .eq("school_id", school_id)
            .in_("status", ["published", "closed"])
            .is_("deleted_at", "null")
            .execute()
            .data or []
        )
        return [dict(r) for r in rows]
    except Exception:
        return []


def _load_shared_courses(school_id: str) -> list[dict[str, Any]]:
    try:
        rows = list(
            _public_table("lms_courses")
            .select("*")
            .eq("school_id", school_id)
            .eq("is_active", True)
            .execute()
            .data or []
        )
        return [dict(r) for r in rows]
    except Exception:
        return []


def _load_shared_tests(school_id: str) -> list[dict[str, Any]]:
    rows = list(
        _public_table("online_test_tests")
        .select("*")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .in_("status", ["published", "in_progress"])
        .is_("deleted_at", "null")
        .execute()
        .data or []
    )
    tests = [dict(r) for r in rows]
    subject_ids = sorted({_normalize(t.get("subject_id")) for t in tests if _normalize(t.get("subject_id"))})
    subjects_map: dict[str, str] = {}
    if subject_ids:
        subject_rows = list(
            _public_table("subjects")
            .select("id,name")
            .in_("id", subject_ids)
            .execute()
            .data or []
        )
        subjects_map = {_normalize(s.get("id")): _normalize(s.get("name")) for s in subject_rows}
    for test in tests:
        test["subject"] = subjects_map.get(_normalize(test.get("subject_id")), _normalize(test.get("subject")))
    return tests


def _assignments_for_student(student: dict[str, Any], school_id: str | None = None) -> list[dict[str, Any]]:
    """The child's own assignments: only courses meant for the child (batch / class / picked),
    each with the child's submission and grade, exactly as the student's dashboard counts them.
    The school-wide list counted every assignment of the school as pending for every child."""
    school_id = _normalize(school_id) or _normalize(student.get("school_id"))
    if not school_id:
        return []
    return list_assignments(school_id, student=student)


def _first_present(*values: Any) -> Any:
    for value in values:
        if value is not None:
            return value
    return None


def _classify_assignments(assignments: list[dict[str, Any]]) -> dict[str, Any]:
    items = []
    pending = submitted = graded = late = 0
    for assignment in assignments or []:
        submission = assignment.get("submission")
        submission_dict = submission if isinstance(submission, dict) else {}
        has_submission = bool(submission) or bool(_normalize(assignment.get("submitted_at")))
        score = None
        if submission_dict.get("score_awarded") is not None:
            score = submission_dict.get("score_awarded")
        elif assignment.get("grade") is not None:
            score = assignment.get("grade")
        elif assignment.get("score_awarded") is not None:
            score = assignment.get("score_awarded")
        has_grade = score is not None
        due_raw = _normalize(assignment.get("due_at") or assignment.get("due_date"))
        submitted_raw = _normalize(submission_dict.get("submitted_at") or assignment.get("submitted_at"))
        due_dt = _parse_iso_datetime(due_raw)
        submitted_dt = _parse_iso_datetime(submitted_raw)
        if has_submission and due_dt and submitted_dt:
            is_late = submitted_dt > due_dt
        elif has_submission and due_dt and not submitted_raw:
            is_late = due_dt.date() < _today()
        else:
            is_late = False

        status = "pending"
        if has_grade:
            status = "graded"
            graded += 1
        elif has_submission:
            status = "late" if is_late else "submitted"
            if is_late:
                late += 1
            else:
                submitted += 1
        else:
            pending += 1
        max_grade = _first_present(assignment.get("max_grade"), assignment.get("max_score"))
        items.append({
            "id": _normalize(assignment.get("id")),
            "title": _normalize(assignment.get("title")) or "Assignment",
            "course_name": _normalize(assignment.get("course_name") or ""),
            "due_date": due_raw,
            "status": status,
            "grade": score,
            "max_grade": max_grade,
            "submitted_at": submitted_raw,
        })
    return {
        "items": items,
        "summary": {
            "pending": pending,
            "submitted": submitted,
            "graded": graded,
            "late": late,
            "total": len(items),
        },
    }


def _map_test_result(row: dict[str, Any]) -> dict[str, Any]:
    score = _safe_float(_first_present(row.get("score_obtained"), row.get("score"), row.get("marks"), 0) or 0)
    total = _safe_float(_first_present(row.get("max_score"), row.get("total_marks"), row.get("total"), 0) or 0)
    raw_percentage = _first_present(row.get("percentage"), row.get("percentage_score"))
    percentage = _safe_percentage(score, total) if raw_percentage is None and total > 0 else _safe_float(raw_percentage or 0)
    rank = _safe_int(_first_present(row.get("rank_in_batch"), row.get("rank_in_school"), row.get("rank"), 0) or 0)
    return {
        "id": _normalize(row.get("id") or row.get("test_id") or ""),
        "title": _normalize(row.get("test_title") or row.get("title") or "Test"),
        "subject": _normalize(row.get("subject") or row.get("subject_name") or ""),
        "score": score,
        "total_marks": total,
        "percentage": round(percentage, 2),
        "rank": rank,
        "completed_at": _normalize(
            row.get("completed_at") or row.get("published_at") or row.get("created_at") or ""
        ),
    }


def _build_course_progress_items(
    progress_items: list[dict[str, Any]],
    enrolled_courses: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    if enrolled_courses is None:
        return [
            {
                "course_name": _normalize(p.get("course_name") or p.get("title") or "Course"),
                "watch_percentage": _safe_float(p.get("watch_percentage") or 0),
                "completed_lessons": _safe_int(p.get("completed_lessons") or p.get("lessons_completed") or 0),
                "total_lessons": _safe_int(p.get("total_lessons") or 0),
            }
            for p in progress_items
        ]
    by_course: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in progress_items:
        by_course[_normalize(item.get("course_id"))].append(item)
    courses = []
    for course in enrolled_courses:
        cid = _normalize(course.get("id"))
        rows = by_course.get(cid, [])
        total_lessons = _safe_int(course.get("total_lessons"))
        if rows:
            watches = [
                _safe_float(_first_present(row.get("watch_percentage"), row.get("course_completion_percentage"), 0))
                for row in rows
            ]
            watch_percentage = round(sum(watches) / max(len(watches), 1), 2)
            completed_from_rows = len([
                row for row in rows
                if row.get("is_completed") or row.get("completed_at")
                or _safe_float(row.get("watch_percentage")) >= 100
            ])
            completed_from_field = sum(_safe_int(row.get("lessons_completed")) for row in rows)
            completed_lessons = max(completed_from_rows, completed_from_field)
            if total_lessons > 0:
                completed_lessons = min(completed_lessons, total_lessons)
        else:
            watch_percentage = 0.0
            completed_lessons = 0
        courses.append({
            "course_name": _normalize(course.get("title")) or "Course",
            "watch_percentage": watch_percentage,
            "completed_lessons": completed_lessons,
            "total_lessons": total_lessons,
        })
    return courses


# â”€â”€â”€ Dashboard (Phase 1) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_dashboard(school_id: str, *, profile_id: str | None, user_email: str | None) -> dict[str, Any]:
    try:
        linked = _resolve_parent_students(school_id, profile_id, user_email)
    except HTTPException as exc:
        if exc.status_code == 404 and str(exc.detail or "").strip().lower() == "no linked students found for this parent":
            return {
                "role": "parent",
                "children_count": 0,
                "academic_health_score": 0,
                "risk_level": "low",
                "children": [],
                "generated_at": _now().isoformat(),
            }
        raise
    return get_dashboard_for_students(school_id, linked)


def get_dashboard_for_students(school_id: str, linked: list[dict[str, Any]], *, role: str = "parent") -> dict[str, Any]:
    """Dashboard cards for the given students (a parent's linked children, or the one
    student an admin picked in the Parent Portal search)."""
    student_ids = [_normalize(s.get("id")) for s in linked if _normalize(s.get("id"))]
    attendance_by_student = _batch_load_attendance(school_id, student_ids, days=ATTENDANCE_WINDOW_DAYS)
    fee_by_student = _batch_load_fees(school_id, student_ids)
    assignments_by_student = _batch_load_assignments_for_students(school_id, linked)
    test_results = _batch_load_test_results(school_id, student_ids, limit=5)
    progress_by_student = _batch_load_progress(school_id, student_ids)
    courses_by_student = _batch_load_enrolled_courses(school_id, linked)
    shared_tests = _load_shared_tests(school_id)

    children = []
    for student in linked:
        sid = _normalize(student.get("id"))
        children.append(_build_child_dashboard_from_batch(
            school_id, student,
            attendance_rows=attendance_by_student.get(sid, []),
            fee_data=fee_by_student.get(sid),
            all_assignments=assignments_by_student.get(sid, []),
            test_results_list=test_results.get(sid, []),
            progress_items=progress_by_student.get(sid, []),
            shared_tests=shared_tests,
            enrolled_courses=courses_by_student.get(sid, []),
        ))

    return {
        "role": role,
        "academic_health_score": 0,
        "risk_level": "low",
        "children": children,
        "children_count": len(children),
        "generated_at": _now().isoformat(),
    }


def _build_child_dashboard_from_batch(
    school_id: str,
    student: dict[str, Any],
    *,
    attendance_rows: list[dict[str, Any]],
    fee_data: dict[str, Any] | None,
    all_assignments: list[dict[str, Any]],
    test_results_list: list[dict[str, Any]],
    progress_items: list[dict[str, Any]],
    shared_tests: list[dict[str, Any]],
    enrolled_courses: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"
    class_name = _normalize(student.get("class_name")) or ""
    section = _normalize(student.get("section")) or ""

    total = len(attendance_rows)
    present = len([r for r in attendance_rows if _normalize(r.get("status")).lower() == "present"])
    absent = total - present
    att_pct = _safe_percentage(present, total) if total > 0 else None

    fee_status = fee_data or {"total_fee": 0, "paid_amount": 0, "due_amount": 0, "status": "unavailable", "due_date": None, "payment_percentage": 0}

    student_assignments = all_assignments
    assignment_data = _classify_assignments(student_assignments)
    summary = assignment_data["summary"]
    submitted_count = summary["submitted"] + summary["graded"] + summary["late"]

    batch_id = _normalize(student.get("batch_id")) or None
    upcoming = _get_upcoming_tests_from_shared(shared_tests, batch_id)

    latest_result = test_results_list[0] if test_results_list else None
    latest_test = None
    if latest_result:
        mapped = _map_test_result(latest_result)
        latest_test = {
            "title": mapped["title"],
            "score": mapped["score"],
            "total": mapped["total_marks"],
            "percentage": mapped["percentage"],
            "rank": mapped["rank"],
        }

    course_items = _build_course_progress_items(progress_items, enrolled_courses)
    course_watch_pcts = [_safe_float(p.get("watch_percentage") or 0) for p in course_items]
    course_progress = round(
        sum(course_watch_pcts) / max(len(course_watch_pcts), 1), 1
    ) if course_watch_pcts else None

    return {
        "student_id": sid,
        "student_name": sname,
        "class_name": class_name,
        "section": section,
        "attendance_percentage": att_pct,
        "present_days": present,
        "absent_days": absent,
        "total_days": total,
        "learning_score": course_progress,
        "pending_assignments": summary["pending"],
        "submitted_assignments": submitted_count,
        "upcoming_tests": [_simplify_test(t) for t in upcoming[:5]],
        "latest_test_result": latest_test,
        "fee_status": fee_status,
    }


# â”€â”€â”€ Fee Status â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

_FEE_TABLE_CANDIDATES = [
    ("public", "student_fees"),
]


def _get_fee_status(school_id: str, student_id: str) -> dict[str, Any]:
    for schema, table in _FEE_TABLE_CANDIDATES:
        try:
            if schema == "public":
                query = _public_table(table)
            else:
                query = _client().schema(schema).table(table)
            rows = list(
                query
                .select("id,total_fee,paid_amount,due_amount,due_date,status")
                .eq("school_id", school_id)
                .eq("student_id", student_id)
                .order("due_date", desc=True)
                .limit(1)
                .execute()
                .data or []
            )
            if rows:
                r = dict(rows[0])
                total = _safe_float(r.get("total_fee") or r.get("total_amount") or 0)
                paid = _safe_float(r.get("paid_amount") or 0)
                due = _safe_float(r.get("due_amount") or 0)
                return {
                    "total_fee": total,
                    "paid_amount": paid,
                    "due_amount": due,
                    "status": _normalize(r.get("status")) or "unknown",
                    "due_date": _normalize(r.get("due_date")),
                    "payment_percentage": _safe_percentage(paid, max(total, 1)),
                }
        except Exception:
            continue
    return {"total_fee": 0, "paid_amount": 0, "due_amount": 0, "status": "unavailable", "due_date": None, "payment_percentage": 0}


# â”€â”€â”€ Upcoming Tests â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def _filter_upcoming_tests(tests: list[dict[str, Any]], batch_id: str | None) -> list[dict[str, Any]]:
    now = _now()
    upcoming = []
    for test in tests or []:
        test_batch_id = _normalize(test.get("batch_id"))
        if test_batch_id and test_batch_id != _normalize(batch_id):
            continue
        starts = _parse_iso_datetime(test.get("starts_at"))
        if starts and starts >= now:
            upcoming.append((starts, test))
    upcoming.sort(key=lambda item: item[0])
    return [test for _, test in upcoming[:10]]


def _get_upcoming_tests(school_id: str, batch_id: str | None) -> list[dict[str, Any]]:
    tests = list_tests(school_id, student_batch_id=batch_id, limit=100) if batch_id else list_tests(school_id, limit=100)
    return _filter_upcoming_tests(
        [t for t in tests if _normalize(t.get("status")) in {"published", "in_progress"}],
        batch_id,
    )


def _get_upcoming_tests_from_shared(shared_tests: list[dict[str, Any]], batch_id: str | None) -> list[dict[str, Any]]:
    return _filter_upcoming_tests(shared_tests, batch_id)


def _simplify_test(t: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": _normalize(t.get("id")),
        "title": _normalize(t.get("title")) or "Untitled Test",
        "subject": _normalize(t.get("subject") or t.get("subject_name") or ""),
        "starts_at": _normalize(t.get("starts_at")),
        "duration_minutes": _safe_int(t.get("duration_minutes") or t.get("duration") or 0),
        "total_marks": _safe_float(t.get("total_marks") or t.get("total") or 0),
    }


# â”€â”€â”€ Academic Progress (Phase 2) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_academic_progress(school_id: str, *, profile_id: str | None, user_email: str | None, student_id: str | None = None) -> dict[str, Any]:
    linked = _resolve_parent_students(school_id, profile_id, user_email)
    if student_id:
        linked = [s for s in linked if _normalize(s.get("id")) == student_id]
    if not linked:
        return {"children": []}

    student_ids = [_normalize(s.get("id")) for s in linked if _normalize(s.get("id"))]
    assignments_by_student = _batch_load_assignments_for_students(school_id, linked)
    progress_by_student = _batch_load_progress(school_id, student_ids)
    revisions_by_student = _batch_load_revisions(school_id, student_ids)
    courses_by_student = _batch_load_enrolled_courses(school_id, linked)
    test_results = _batch_load_test_results(school_id, student_ids, limit=50)
    analytics_by_student = _get_students_analytics_data(school_id, student_ids)

    children = [_build_academic_progress_from_batch(
        school_id,
        s,
        assignments_by_student.get(_normalize(s.get("id")), []),
        progress_by_student.get(_normalize(s.get("id")), []),
        test_results.get(_normalize(s.get("id")), []),
        analytics=analytics_by_student.get(_normalize(s.get("id"))),
        enrolled_courses=courses_by_student.get(_normalize(s.get("id")), []),
        revision_items=revisions_by_student.get(_normalize(s.get("id")), []),
    ) for s in linked]
    return {"children": children}


def _build_academic_progress_from_batch(
    school_id: str,
    student: dict[str, Any],
    all_assignments: list[dict[str, Any]],
    progress_items: list[dict[str, Any]],
    test_results_list: list[dict[str, Any]],
    analytics: dict[str, Any] | None = None,
    *,
    enrolled_courses: list[dict[str, Any]] | None = None,
    revision_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"

    courses = _build_course_progress_items(progress_items, enrolled_courses)
    assignment_data = _classify_assignments(all_assignments)
    summary = assignment_data["summary"]
    total_assignments = summary["total"]
    completed = summary["submitted"] + summary["graded"] + summary["late"]
    graded = summary["graded"]
    assignment_completion = _safe_percentage(completed, total_assignments) if total_assignments else 0.0

    revisions = list(revision_items or [])
    revision_summary = {
        "total_revisions": len(revisions),
        "completed_revisions": len([
            r for r in revisions
            if r.get("is_completed") or _normalize(r.get("status")).lower() == "completed"
        ]),
    }

    analytics = analytics or _get_student_analytics_data(school_id, sid)
    weak = list(analytics.get("weak_topics") or [])[:5]
    strong = list(analytics.get("strong_topics") or [])[:5]

    return {
        "student_id": sid,
        "student_name": sname,
        "course_progress": {
            "overall_percentage": round(
                sum(p["watch_percentage"] for p in courses) / max(len(courses), 1), 1
            ) if courses else 0.0,
            "courses": courses,
            "total_courses": len(courses),
        },
        "assignment_completion": {
            "total": total_assignments,
            "completed": completed,
            "graded": graded,
            "completion_percentage": assignment_completion,
        },
        "revision_tracker": revision_summary,
        "weak_topics": weak,
        "strong_topics": strong,
    }


def _get_student_analytics_data(school_id: str, student_id: str) -> dict[str, Any]:
    try:
        from app.services.supabase_analytics import get_student_analytics
        return get_student_analytics(school_id, student_id)
    except Exception:
        return {}


def _get_students_analytics_data(school_id: str, student_ids: list[str]) -> dict[str, dict[str, Any]]:
    try:
        from app.services.supabase_analytics import get_student_analytics_batch
        return get_student_analytics_batch(school_id, student_ids)
    except Exception:
        return {}


# â”€â”€â”€ Attendance Center (Phase 3) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_attendance_center(school_id: str, *, profile_id: str | None, user_email: str | None, student_id: str | None = None) -> dict[str, Any]:
    linked = _resolve_parent_students(school_id, profile_id, user_email)
    if student_id:
        linked = [s for s in linked if _normalize(s.get("id")) == student_id]
    if not linked:
        return {"children": []}

    student_ids = [_normalize(s.get("id")) for s in linked if _normalize(s.get("id"))]
    attendance_by_student = _batch_load_attendance(school_id, student_ids, days=365)

    children = [_build_attendance_from_batch(s, attendance_by_student.get(_normalize(s.get("id")), [])) for s in linked]
    return {"children": children}


def _build_attendance_from_batch(student: dict[str, Any], all_rows: list[dict[str, Any]]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"

    month_start = _today().replace(day=1)
    month_rows = [r for r in all_rows if (_parse_iso_date(r.get("attendance_date")) or _today()) >= month_start]

    total = len(all_rows)
    present = len([r for r in all_rows if _normalize(r.get("status")).lower() == "present"])
    absent = total - present
    att_pct = _safe_percentage(present, total) if total > 0 else None
    month_present = len([r for r in month_rows if _normalize(r.get("status")).lower() == "present"])

    monthly = _build_monthly_breakdown(all_rows)

    return {
        "student_id": sid,
        "student_name": sname,
        "overall": {
            "total_days": total,
            "present_days": present,
            "absent_days": absent,
            "attendance_percentage": att_pct,
        },
        "current_month": {
            "total_days": len(month_rows),
            "present_days": month_present,
            "absent_days": len(month_rows) - month_present,
            "attendance_percentage": _safe_percentage(month_present, len(month_rows)) if month_rows else None,
        },
        "monthly_breakdown": monthly,
        "trend": _build_attendance_trend(all_rows),
    }


def _build_monthly_breakdown(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_month: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        d = _parse_iso_date(r.get("attendance_date"))
        if d:
            key = f"{d.year}-{d.month:02d}"
            by_month[key].append(r)
    result = []
    for month_key in sorted(by_month.keys()):
        month_rows = by_month[month_key]
        present = len([r for r in month_rows if _normalize(r.get("status")).lower() == "present"])
        total = len(month_rows)
        result.append({
            "month": month_key,
            "total_days": total,
            "present_days": present,
            "absent_days": total - present,
            "attendance_percentage": _safe_percentage(present, max(total, 1)),
        })
    return result[-12:]


def _build_attendance_trend(rows: list[dict[str, Any]]) -> dict[str, Any]:
    by_month = _build_monthly_breakdown(rows)
    percentages = [m["attendance_percentage"] for m in by_month[-6:]]
    improvement = None
    if len(percentages) >= 2:
        diff = percentages[-1] - percentages[-2]
        if diff > 2:
            improvement = "improving"
        elif diff < -2:
            improvement = "declining"
        else:
            improvement = "stable"
    return {
        "monthly_percentages": percentages,
        "trend": improvement or "insufficient_data",
    }


# â”€â”€â”€ Online Test Results (Phase 4) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_test_results(school_id: str, *, profile_id: str | None, user_email: str | None, student_id: str | None = None) -> dict[str, Any]:
    linked = _resolve_parent_students(school_id, profile_id, user_email)
    if student_id:
        linked = [s for s in linked if _normalize(s.get("id")) == student_id]
    if not linked:
        return {"children": []}

    student_ids = [_normalize(s.get("id")) for s in linked if _normalize(s.get("id"))]
    test_results = _batch_load_test_results(school_id, student_ids, limit=50)

    children = [_build_test_results_from_batch(s, test_results.get(_normalize(s.get("id")), [])) for s in linked]
    return {"children": children}


def _build_test_results_from_batch(student: dict[str, Any], results: list[dict[str, Any]]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"

    tests = [_map_test_result(r) for r in results]
    percentages = [t["percentage"] for t in tests]
    avg_percentage = round(sum(percentages) / max(len(percentages), 1), 1) if percentages else 0.0

    improvement = None
    if len(percentages) >= 2:
        recent = sum(percentages[-3:]) / min(len(percentages[-3:]), 3)
        earlier = sum(percentages[:-3]) / max(len(percentages[:-3]), 1) if len(percentages) > 3 else percentages[0] if percentages else 0
        diff = recent - earlier
        if diff > 3:
            improvement = "improving"
        elif diff < -3:
            improvement = "declining"
        else:
            improvement = "stable"

    best_rank = min((t["rank"] for t in tests if t["rank"] > 0), default=None)

    return {
        "student_id": sid,
        "student_name": sname,
        "recent_tests": tests[:10],
        "average_percentage": avg_percentage,
        "best_rank": best_rank,
        "total_tests": len(tests),
        "improvement_trend": improvement or "insufficient_data",
        "percentage_history": percentages,
    }


# â”€â”€â”€ Assignments (Phase 5) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_assignments(school_id: str, *, profile_id: str | None, user_email: str | None, student_id: str | None = None) -> dict[str, Any]:
    linked = _resolve_parent_students(school_id, profile_id, user_email)
    if student_id:
        linked = [s for s in linked if _normalize(s.get("id")) == student_id]
    if not linked:
        return {"children": []}

    assignments_by_student = _batch_load_assignments_for_students(school_id, linked)
    children = [
        _build_assignments_from_batch(s, assignments_by_student.get(_normalize(s.get("id")), []))
        for s in linked
    ]
    return {"children": children}


def _build_assignments_from_batch(student: dict[str, Any], all_assignments: list[dict[str, Any]]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"
    assignment_data = _classify_assignments(all_assignments)
    return {
        "student_id": sid,
        "student_name": sname,
        "summary": assignment_data["summary"],
        "assignments": assignment_data["items"],
    }


# â”€â”€â”€ Alerts (Phase 6) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_alerts(school_id: str, *, profile_id: str | None, user_email: str | None, student_id: str | None = None) -> dict[str, Any]:
    linked = _resolve_parent_students(school_id, profile_id, user_email)
    if student_id:
        linked = [s for s in linked if _normalize(s.get("id")) == student_id]
    if not linked:
        return {"children": []}

    student_ids = [_normalize(s.get("id")) for s in linked if _normalize(s.get("id"))]
    attendance_by_student = _batch_load_attendance(school_id, student_ids, days=ATTENDANCE_WINDOW_DAYS)
    fee_by_student = _batch_load_fees(school_id, student_ids)
    test_results = _batch_load_test_results(school_id, student_ids, limit=10)
    assignments_by_student = _batch_load_assignments_for_students(school_id, linked)
    shared_tests = _load_shared_tests(school_id)

    children = []
    for s in linked:
        sid = _normalize(s.get("id"))
        children.append(_build_alerts_from_batch(
            school_id, s,
            attendance_rows=attendance_by_student.get(sid, []),
            test_results_list=test_results.get(sid, []),
            assignments=assignments_by_student.get(sid, []),
            shared_tests=shared_tests,
            fee_data=fee_by_student.get(sid) or {},
        ))

    return {"children": children}


def _build_alerts_from_batch(
    school_id: str,
    student: dict[str, Any],
    *,
    attendance_rows: list[dict[str, Any]],
    test_results_list: list[dict[str, Any]],
    assignments: list[dict[str, Any]],
    shared_tests: list[dict[str, Any]],
    fee_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"

    alerts = []

    total = len(attendance_rows)
    present = len([r for r in attendance_rows if _normalize(r.get("status")).lower() == "present"])
    att_pct = _safe_percentage(present, total) if total > 0 else None
    if att_pct is not None and att_pct < 75:
        alerts.append({
            "type": "low_attendance",
            "severity": "critical" if att_pct < 60 else "warning",
            "title": "Low Attendance",
            "message": f"Attendance is {att_pct:.0f}% - below the recommended 75% threshold.",
            "value": att_pct,
        })

    if test_results_list:
        mapped_results = [_map_test_result(r) for r in test_results_list]
        avg = round(sum(item["percentage"] for item in mapped_results) / len(mapped_results), 1)
        if avg < 50:
            alerts.append({
                "type": "low_performance",
                "severity": "critical" if avg < 35 else "warning",
                "title": "Low Performance",
                "message": f"Average test score is {avg}% - needs improvement.",
                "value": avg,
            })

    assignment_data = _classify_assignments(assignments)
    missed_count = assignment_data["summary"]["pending"]
    if missed_count:
        alerts.append({
            "type": "missed_assignments",
            "severity": "warning",
            "title": "Missed Assignments",
            "message": f"{missed_count} assignment{'s' if missed_count > 1 else ''} still need{'s' if missed_count == 1 else ''} submission.",
            "value": missed_count,
        })

    batch_id = _normalize(student.get("batch_id"))
    upcoming = _get_upcoming_tests_from_shared(shared_tests, batch_id or None)
    if upcoming:
        next_test = upcoming[0]
        alerts.append({
            "type": "upcoming_test",
            "severity": "info",
            "title": "Upcoming Test",
            "message": f"'{next_test.get('title')}' is scheduled soon.",
            "value": _normalize(next_test.get("starts_at")),
        })

    if fee_data is not None:
        fee_status = fee_data
    else:
        fee_status = _get_fee_status(school_id, sid)
    if fee_status.get("due_amount", 0) > 0:
        alerts.append({
            "type": "fee_due",
            "severity": "warning",
            "title": "Fee Due",
            "message": f"Rs. {_safe_float(fee_status.get('due_amount')):.0f} fee payment is pending.",
            "value": _safe_float(fee_status.get("due_amount")),
        })

    return {
        "student_id": sid,
        "student_name": sname,
        "alerts": alerts,
        "total_alerts": len(alerts),
    }


# â”€â”€â”€ Children List (Phase 7) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def get_children(school_id: str, *, profile_id: str | None, user_email: str | None) -> list[dict[str, Any]]:
    linked = _resolve_parent_students(school_id, profile_id, user_email)
    return [
        {
            "student_id": _normalize(s.get("id")),
            "student_name": _normalize(s.get("full_name")) or "Student",
            "class_name": _normalize(s.get("class_name")) or "",
            "section": _normalize(s.get("section")) or "",
            "roll_number": _normalize(s.get("roll_number")) or "",
        }
        for s in linked
    ]


# â”€â”€â”€ Legacy individual student functions (kept for backward compat) â”€â”€

def _load_attendance_rows(school_id: str, student_id: str, *, days: int = 365) -> list[dict[str, Any]]:
    start = (_today() - timedelta(days=max(days, 1) - 1)).isoformat()
    try:
        rows = list(
            _schema_table(ATTENDANCE_SCHEMA, "student_attendance")
            .select("attendance_date,status")
            .eq("school_id", school_id)
            .eq("student_id", student_id)
            .gte("attendance_date", start)
            .execute()
            .data or []
        )
    except Exception:
        return []
    return [dict(r) for r in rows]


def _build_child_dashboard(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    att_rows = _load_attendance_rows(school_id, sid, days=ATTENDANCE_WINDOW_DAYS)
    fee_status = _get_fee_status(school_id, sid)
    all_assignments = list_assignments(school_id, student=student)
    results = list_results(school_id, student_id=sid, limit=5)
    progress = get_progress_dashboard(school_id, student=student)
    progress_items = list(progress.get("progress_items") or [])
    batch_id = _normalize(student.get("batch_id")) or None
    shared_tests = _load_shared_tests(school_id) if batch_id else []
    enrolled_courses = _batch_load_enrolled_courses(school_id, [student]).get(sid, [])
    return _build_child_dashboard_from_batch(
        school_id,
        student,
        attendance_rows=att_rows,
        fee_data=fee_status,
        all_assignments=all_assignments,
        test_results_list=results,
        progress_items=progress_items,
        shared_tests=shared_tests,
        enrolled_courses=enrolled_courses,
    )


def _build_recommendations(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    sname = _normalize(student.get("full_name")) or "Student"

    try:
        dash = _build_child_dashboard(school_id, student)
        att = _build_attendance(school_id, student)
        assign = _build_assignments(school_id, student)
        test = _build_test_results(school_id, student)
        academic = _build_academic_progress(school_id, student)
    except Exception:
        return {
            "student_id": sid,
            "student_name": sname,
            "recommendations": ["Recommendation data is unavailable right now. Please try again."],
        }

    recs = []

    if dash.get("attendance_percentage", 100) < 75:
        recs.append("Encourage regular attendance - missing school affects learning continuity.")
    if dash.get("learning_score", 100) < 60:
        recs.append("Review course progress and help your child catch up on lessons.")
    if dash.get("pending_assignments", 0) > 2:
        recs.append(f"Your child has {dash.get('pending_assignments')} pending assignments. A study schedule may help.")
    if test.get("average_percentage", 100) < 50:
        recs.append("Consider extra practice in weak subjects to improve test scores.")
    if (dash.get("fee_status") or {}).get("due_amount", 0) > 0:
        recs.append(f"Fee payment of Rs. {_safe_float((dash.get('fee_status') or {}).get('due_amount', 0)):.0f} is due.")
    if dash.get("absent_days", 0) > 10:
        recs.append("Frequent absences may impact learning. A consistent routine helps.")
    if not recs:
        recs.append("Your child is doing well! Keep supporting their learning journey.")

    weak = list(academic.get("weak_topics") or [])
    if weak:
        recs.append(f"Focus areas: {', '.join(weak[:3])}.")

    return {
        "student_id": sid,
        "student_name": sname,
        "recommendations": recs,
    }


# â”€â”€â”€ Legacy individual student functions (kept for backward compat from route) â”€â”€

def _build_attendance(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    return _build_attendance_from_batch(
        student,
        _load_attendance_rows(school_id, sid, days=ATTENDANCE_WINDOW_DAYS),
    )


def _build_test_results(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    return _build_test_results_from_batch(student, list_results(school_id, student_id=sid, limit=50))


def _build_assignments(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    return _build_assignments_from_batch(student, list_assignments(school_id, student=student))


def _build_academic_progress(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    progress = get_progress_dashboard(school_id, student=student)
    progress_items = list(progress.get("progress_items") or [])
    revision_items = list(progress.get("revision_tracker") or []) or list(progress.get("revision_activities") or [])
    return _build_academic_progress_from_batch(
        school_id,
        student,
        list_assignments(school_id, student=student),
        progress_items,
        [],
        analytics=_get_student_analytics_data(school_id, _normalize(student.get("id"))),
        revision_items=revision_items,
    )


def _build_alerts(school_id: str, student: dict[str, Any]) -> dict[str, Any]:
    sid = _normalize(student.get("id"))
    attendance_rows = _load_attendance_rows(school_id, sid, days=ATTENDANCE_WINDOW_DAYS)
    test_results_list = list_results(school_id, student_id=sid, limit=10)
    assignments = list_assignments(school_id, student=student)
    batch_id = _normalize(student.get("batch_id")) or None
    shared_tests = _load_shared_tests(school_id) if batch_id else []
    fee_data = _get_fee_status(school_id, sid)
    return _build_alerts_from_batch(
        school_id,
        student,
        attendance_rows=attendance_rows,
        test_results_list=test_results_list,
        assignments=assignments,
        shared_tests=shared_tests,
        fee_data=fee_data,
    )
