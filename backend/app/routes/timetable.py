"""Timetable management routes (Supabase-native)."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time as time_type
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.middleware.auth import get_authenticated_actor_context, require_permissions
from app.middleware.tenant_context import TenantContext, get_tenant_context
from app.models import User, UserRole
from app.schemas import (
    ConflictCheckResponse,
    DayOfWeek,
    TimetableEntryCreate,
    TimetableEntryResponse,
    TimetableEntryUpdate,
    TimetableView,
)
from app.services.supabase_admin import get_supabase_admin_client, ilike_contains
from app.services.scope_engine import (
    PermissionScopeContext,
    build_scope_context,
    ensure_school_wide_scope,
)
from app.services.supabase_timetable import (
    check_batch_conflicts as check_batch_conflicts_supabase,
    check_room_conflicts as check_room_conflicts_supabase,
    check_teacher_conflicts as check_teacher_conflicts_supabase,
    _date_ranges_overlap,
    _ensure_system_staff_member as ensure_system_staff_member,
    create_timetable_entry as create_timetable_entry_supabase,
    delete_all_timetable_entries as delete_all_timetable_entries_supabase,
    delete_timetable_entry as delete_timetable_entry_supabase,
    get_timetable_entry as get_timetable_entry_supabase,
    list_active_subject_names,
    list_timetable_entries as list_timetable_entries_supabase,
    normalize_time_value,
    update_timetable_entry as update_timetable_entry_supabase,
)
from app.utils.dashboard_tracing import begin_dashboard_request, finish_dashboard_request
from app.utils.spreadsheet_safety import neutralize_workbook, safe_csv_dict, safe_csv_row

router = APIRouter()
utility_router = APIRouter()

DAYS_ORDER = [
    DayOfWeek.MONDAY,
    DayOfWeek.TUESDAY,
    DayOfWeek.WEDNESDAY,
    DayOfWeek.THURSDAY,
    DayOfWeek.FRIDAY,
    DayOfWeek.SATURDAY,
    DayOfWeek.SUNDAY,
]
DAYS_LABELS = {day.value: day.value.capitalize() for day in DAYS_ORDER}
EXPORT_GROUPINGS = {"day", "teacher", "room", "batch"}
SESSION_MODE_FILTERS = {"all", "offline", "online", "merged"}
BREAK_TEACHER_NAME = "__BREAK_SESSION__"
SELF_STUDY_TEACHER_NAME = "__SELF_STUDY_SESSION__"
DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
DAY_SORT_INDEX = {name: index for index, name in enumerate(DAY_NAMES)}


def get_day_of_week_from_date(date_str: str) -> str:
    parts = date_str[:10].split("-")
    d = date(int(parts[0]), int(parts[1]), int(parts[2]))
    return DAY_NAMES[d.weekday()]


def normalize_day_name(value: Any) -> str | None:
    """'Monday', 'monday ', 'Mon' -> 'monday'; anything else -> None."""
    text = str(value or "").strip().lower()
    if len(text) < 3:
        return None
    for name in DAY_NAMES:
        if name == text or name.startswith(text):
            return name
    return None


def parse_excel_date(value: Any) -> str | None:
    """An Excel date cell or text like 2026-01-05 / 05-01-2026 / 05/01/2026 -> 'YYYY-MM-DD'."""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    text = str(value or "").strip()[:10]
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d.%m.%Y"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    return None


_UPLOAD_WORKERS = 6


def _row_error_order(message: str) -> tuple[int, str]:
    head = message.split(":", 1)[0]
    number = head[4:] if head.startswith("Row ") else ""
    return (int(number) if number.isdigit() else 10**9, message)


def _sheet_clash(payload: dict[str, Any], accepted: list[tuple[int, dict[str, Any]]]) -> str | None:
    """Teacher, room or batch clash with an earlier row of the same sheet."""
    batches = {b.strip().lower() for b in str(payload.get("class_name") or "").split(",") if b.strip()}
    for row_number, other in accepted:
        if other["day_of_week"] != payload["day_of_week"]:
            continue
        if not (payload["start_time"] < other["end_time"] and other["start_time"] < payload["end_time"]):
            continue
        if not _date_ranges_overlap(payload.get("start_date"), payload.get("end_date"), other.get("start_date"), other.get("end_date")):
            continue
        if payload.get("teacher_id") and payload.get("teacher_id") == other.get("teacher_id"):
            return f"Teacher is also in row {row_number} of this sheet at the same time"
        if payload.get("room_id") and payload.get("room_id") == other.get("room_id"):
            return f"Room is also used in row {row_number} of this sheet at the same time"
        other_batches = {b.strip().lower() for b in str(other.get("class_name") or "").split(",") if b.strip()}
        if batches & other_batches:
            return f"Batch already has row {row_number} of this sheet at the same time"
    return None


def _excel_session_type(teacher_cell: str) -> str:
    """A Teacher cell of BREAK or SELF STUDY makes the row a break or self study slot."""
    key = " ".join(str(teacher_cell or "").replace("-", " ").upper().split())
    if key in {"BREAK", "BREAK TIME", "LUNCH", "LUNCH BREAK"}:
        return "break_time"
    if key in {"SELF STUDY", "SELFSTUDY"}:
        return "self_study"
    return "regular_class"


def parse_excel_time(value: Any) -> str | None:
    """An Excel time cell or text like 9:00, 09:00:00, 9:00 AM -> 'HH:MM'."""
    if isinstance(value, datetime):
        return value.strftime("%H:%M")
    if isinstance(value, time_type):
        return value.strftime("%H:%M")
    if isinstance(value, (int, float)) and 0 <= float(value) < 1:
        minutes = int(round(float(value) * 24 * 60))
        return f"{minutes // 60:02d}:{minutes % 60:02d}"
    text = " ".join(str(value or "").strip().upper().split())
    if not text:
        return None
    for fmt in ("%H:%M", "%H:%M:%S", "%I:%M %p", "%I:%M%p", "%I %p", "%I%p", "%I:%M:%S %p"):
        try:
            return datetime.strptime(text, fmt).strftime("%H:%M")
        except ValueError:
            continue
    return None


def require_timetable_view_scope(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, str] = Depends(get_authenticated_actor_context),
    user: User = Depends(require_permissions("timetable.view", "timetable")),
) -> PermissionScopeContext:
    school_id = tenant.school_id
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=school_id,
        permission_key="timetable.view",
        include_staff=True,
        # A student's (or a parent's) login sees the classes of their own batch.
        include_students=True,
    )


def require_timetable_manage_scope(
    tenant: TenantContext = Depends(get_tenant_context),
    actor: dict[str, str] = Depends(get_authenticated_actor_context),
    user: User = Depends(require_permissions("timetable.manage", "timetable")),
) -> PermissionScopeContext:
    school_id = tenant.school_id
    return build_scope_context(
        user=user,
        actor=actor,
        school_id=school_id,
        permission_key="timetable.manage",
        include_staff=True,
    )


def _student_batch_labels(school_id: str, student_ids: list[str]) -> list[str]:
    """Batch names of the given students, written like timetable batches ("Class | Section")."""
    from app.services.supabase_admin import get_supabase_admin_client

    ids = [str(item).strip() for item in student_ids if str(item).strip()]
    if not ids:
        return []
    client = get_supabase_admin_client()
    students = list(
        client.table("students").select("id,batch_id,class_name,section").eq("school_id", school_id).in_("id", ids[:200]).execute().data or []
    )
    batch_ids = sorted({str(row.get("batch_id")) for row in students if row.get("batch_id")})
    batch_names: dict[str, str] = {}
    if batch_ids:
        for row in list(client.table("batches").select("id,name").in_("id", batch_ids).execute().data or []):
            batch_names[str(row.get("id"))] = str(row.get("name") or "").strip()
    labels: list[str] = []
    for row in students:
        label = batch_names.get(str(row.get("batch_id") or ""), "")
        if not label:
            class_name = str(row.get("class_name") or "").strip()
            section = str(row.get("section") or "").strip()
            label = f"{class_name} | {section}" if class_name and section else class_name
        if label and label not in labels:
            labels.append(label)
    return labels


def _filter_rows_for_scope(rows: list[dict[str, Any]], context: PermissionScopeContext) -> list[dict[str, Any]]:
    if context.is_school_wide:
        return rows
    staff_member_id = str(context.staff_member_id or "").strip()
    if not staff_member_id:
        labels = _student_batch_labels(context.school_id, context.student_ids) if context.student_ids else []
        if not labels:
            return []
        from app.services.supabase_timetable import _batch_sets_overlap

        return [row for row in rows if any(_batch_sets_overlap(row.get("class_name"), label) for label in labels)]
    return [
        row
        for row in rows
        if str(row.get("teacher_id") or row.get("staff_member_id") or "").strip() == staff_member_id
    ]


def _enforce_scope_teacher_access(context: PermissionScopeContext, teacher_id: str | None, detail: str) -> None:
    if context.is_school_wide:
        return
    if not context.staff_member_id or str(teacher_id or "").strip() != str(context.staff_member_id).strip():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def _enforce_scope_entry_access(context: PermissionScopeContext, entry: dict[str, Any], detail: str) -> None:
    if context.is_school_wide:
        return
    _enforce_scope_teacher_access(
        context,
        str(entry.get("teacher_id") or entry.get("staff_member_id") or "").strip() or None,
        detail,
    )


def format_time_label(time_value: str) -> str:
    parsed = datetime.strptime(time_value, "%H:%M")
    return parsed.strftime("%I:%M %p")


def format_time_range(start_time: str, end_time: str) -> str:
    return f"{format_time_label(start_time)} TO {format_time_label(end_time)}"


def format_session_type(value: str | None) -> str:
    mapping = {
        "regular_class": "Regular Class",
        "break_time": "Break Time",
        "doubt_session": "Doubt Session",
        "extra_class": "Extra Class",
        "self_study": "Self Study",
    }
    return mapping.get(value or "regular_class", "Regular Class")


def is_break_entry(entry: TimetableView) -> bool:
    subject_value = (entry.subject or "").strip().lower()
    return entry.session_type == "break_time" or subject_value == "break time"


def is_self_study_entry(entry: TimetableView) -> bool:
    subject_value = (entry.subject or "").strip().lower()
    return entry.session_type == "self_study" or subject_value == "self study"


def is_no_teacher_session(session_type: str | None, subject: str | None = None) -> bool:
    normalized_type = (session_type or "").strip().lower()
    normalized_subject = (subject or "").strip().lower()
    return normalized_type in {"break_time", "self_study"} or normalized_subject in {"break time", "self study"}


def build_subject_label(entry: TimetableView) -> str:
    if is_break_entry(entry):
        return "BREAK TIME"
    return (entry.subject or "").strip()


def build_location_label(entry: TimetableView) -> str:
    if is_break_entry(entry):
        return "BREAK TIME"
    return entry.room_name or "-"


def build_teacher_label(entry: TimetableView) -> str:
    if is_break_entry(entry):
        return "BREAK TIME"
    if is_self_study_entry(entry):
        return "SELF STUDY"
    return entry.teacher_name or ""


def build_mode_type_label(entry: TimetableView) -> str:
    if is_break_entry(entry):
        return "BREAK TIME"
    return "Online" if entry.session_mode == "online" else "Offline"


def normalize_session_mode_filter(session_mode_filter: str | None) -> str:
    value = (session_mode_filter or "all").strip().lower()
    return value if value in SESSION_MODE_FILTERS else "all"


def _export_date_label(range_start: str | None, range_end: str | None) -> str:
    """'28 Dec 2026' for one day, '28 Dec 2026 - 03 Jan 2027' for a week, '' without dates."""
    def fmt(value: str | None) -> str:
        try:
            return datetime.strptime(str(value)[:10], "%Y-%m-%d").strftime("%d %b %Y")
        except (TypeError, ValueError):
            return ""
    start, end = fmt(range_start), fmt(range_end)
    if start and end and start != end:
        return f"{start} - {end}"
    return start or end


def _date_of_weekday(range_start: str | None, day_value: str) -> str:
    """The date of a week day inside the exported week (the week starts on range_start's Monday)."""
    try:
        start = datetime.strptime(str(range_start)[:10], "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return ""
    from datetime import timedelta
    monday = start - timedelta(days=start.weekday())
    return (monday + timedelta(days=DAY_SORT_INDEX.get(day_value, 0))).strftime("%d %b %Y")


def build_export_title(view_by: str, session_mode_filter: str) -> str:
    if session_mode_filter == "merged":
        return f"TIMETABLE EXPORT - MERGED ONLINE/OFFLINE - {view_by.upper()} WISE"
    if session_mode_filter in {"online", "offline"}:
        return f"TIMETABLE EXPORT - {session_mode_filter.upper()} - {view_by.upper()} WISE"
    return f"TIMETABLE EXPORT - {view_by.upper()} WISE"


def split_batch_names(class_name: str) -> list[str]:
    values = [(item or "").strip() for item in (class_name or "").split(",")]
    return [item for item in values if item]


def build_timetable_view(entry: dict[str, Any]) -> TimetableView:
    view = TimetableView(
        id=entry.get("id"),
        day_of_week=entry.get("day_of_week"),
        start_time=entry.get("start_time"),
        end_time=entry.get("end_time"),
        class_name=entry.get("class_name") or "",
        subject=entry.get("subject") or "",
        teacher_name=entry.get("teacher_name") or "",
        teacher_id=entry.get("teacher_id"),
        room_id=entry.get("room_id"),
        room_name=entry.get("room_name") or "",
        session_mode=entry.get("session_mode") or "offline",
        session_type=entry.get("session_type") or "regular_class",
        extra_class_scope=entry.get("extra_class_scope"),
        online_platform=entry.get("online_platform"),
        online_link=entry.get("online_link"),
        online_provider=entry.get("online_provider"),
        meeting_link=entry.get("meeting_link"),
        meeting_id=entry.get("meeting_id"),
        meeting_password=entry.get("meeting_password"),
        recording_url=entry.get("recording_url"),
        notes=entry.get("notes"),
        start_date=entry.get("start_date") or None,
        end_date=entry.get("end_date") or None,
    )
    if is_break_entry(view):
        view.teacher_name = "BREAK TIME"
    elif is_self_study_entry(view):
        view.teacher_name = "SELF STUDY"
    return view


def build_timetable_response(entry: dict[str, Any]) -> TimetableEntryResponse:
    response = TimetableEntryResponse(
        id=entry.get("id"),
        teacher_id=entry.get("teacher_id"),
        room_id=entry.get("room_id"),
        school_id=entry.get("school_id"),
        day_of_week=entry.get("day_of_week"),
        start_time=entry.get("start_time"),
        end_time=entry.get("end_time"),
        class_name=entry.get("class_name") or "",
        subject=entry.get("subject") or "",
        is_active=entry.get("is_active", True),
        created_at=entry.get("created_at"),
        updated_at=entry.get("updated_at"),
        teacher_name=entry.get("teacher_name") or "",
        room_name=entry.get("room_name") or "",
        session_mode=entry.get("session_mode") or "offline",
        session_type=entry.get("session_type") or "regular_class",
        extra_class_scope=entry.get("extra_class_scope"),
        online_platform=entry.get("online_platform"),
        online_link=entry.get("online_link"),
        online_provider=entry.get("online_provider"),
        meeting_link=entry.get("meeting_link"),
        meeting_id=entry.get("meeting_id"),
        meeting_password=entry.get("meeting_password"),
        recording_url=entry.get("recording_url"),
        notes=entry.get("notes"),
        start_date=entry.get("start_date") or None,
        end_date=entry.get("end_date") or None,
    )
    session_type = response.session_type or ""
    subject = (response.subject or "").strip().lower()
    if session_type == "break_time" or subject == "break time":
        response.teacher_name = "Break Time"
    elif session_type == "self_study" or subject == "self study":
        response.teacher_name = "Self Study"
    return response


def coerce_timetable_views(entries: list[dict[str, Any] | TimetableView]) -> list[TimetableView]:
    normalized: list[TimetableView] = []
    for entry in entries:
        if isinstance(entry, TimetableView):
            normalized.append(entry)
        else:
            normalized.append(TimetableView(**entry))
    return normalized


def group_entries_for_export(entries: list[TimetableView], view_by: str, session_mode_filter: str = "all") -> list[dict[str, Any]]:
    grouped: dict[str, list[TimetableView]] = defaultdict(list)
    titles: dict[str, str] = {}
    normalized_mode_filter = normalize_session_mode_filter(session_mode_filter)

    for entry in entries:
        entry_mode = (entry.session_mode or "offline").upper()
        prefix = f"{entry_mode} | " if normalized_mode_filter == "merged" else ""
        mode_key_prefix = f"{entry.session_mode or 'offline'}::" if normalized_mode_filter == "merged" else ""

        if view_by == "teacher":
            teacher_label = entry.teacher_name or "NO TEACHER"
            key = f"{mode_key_prefix}{teacher_label}"
            title = f"{prefix}{teacher_label.upper()}"
        elif view_by == "room":
            room_label = entry.room_name or "NO ROOM"
            key = f"{mode_key_prefix}{room_label}"
            title = f"{prefix}{room_label.upper()}"
        elif view_by == "batch":
            key = f"{mode_key_prefix}{entry.class_name}"
            title = f"{prefix}{entry.class_name.upper()}"
        else:
            key = f"{entry.session_mode or 'offline'}-{entry.day_of_week.value}" if normalized_mode_filter == "merged" else entry.day_of_week.value
            title = f"{prefix}{DAYS_LABELS[entry.day_of_week.value].upper()} TIMETABLE"

        grouped[key].append(entry)
        titles[key] = title

    def section_sort_key(key: str) -> tuple[Any, ...]:
        # Day-wise sections follow the week (Monday first), not the alphabet.
        if view_by not in {"teacher", "room", "batch"}:
            first = grouped[key][0]
            mode = (first.session_mode or "offline") if normalized_mode_filter == "merged" else ""
            return (mode, DAY_SORT_INDEX.get(first.day_of_week.value, 99))
        return (key.casefold(),)

    sections: list[dict[str, Any]] = []
    for key in sorted(grouped.keys(), key=section_sort_key):
        section_entries = sorted(
            grouped[key],
            key=lambda item: (
                DAY_SORT_INDEX.get(item.day_of_week.value, 99),
                normalize_time_value(item.start_time),
                (item.class_name or "").lower(),
                (item.teacher_name or "").lower(),
            ),
        )
        sections.append({
            "key": key,
            "title": titles[key],
            "entries": section_entries,
        })
    return sections


def create_timetable_excel(entries: list[TimetableView], view_by: str, session_mode_filter: str = "all") -> BytesIO:
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Timetable Export"
    worksheet.freeze_panes = "A2"

    thin = Side(style="thin", color="1E3A8A")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    title_fill = PatternFill("solid", fgColor="00A3E0")
    time_fill = PatternFill("solid", fgColor="F4C542")
    row_fill = PatternFill("solid", fgColor="E8FF72")

    worksheet.merge_cells("A1:G1")
    worksheet["A1"] = build_export_title(view_by, normalize_session_mode_filter(session_mode_filter))
    worksheet["A1"].font = Font(size=16, bold=True, color="FFFFFF")
    worksheet["A1"].fill = title_fill
    worksheet["A1"].alignment = Alignment(horizontal="center", vertical="center")

    row_cursor = 3
    sections = group_entries_for_export(entries, view_by, session_mode_filter)
    for section in sections:
        worksheet.merge_cells(start_row=row_cursor, start_column=1, end_row=row_cursor, end_column=7)
        cell = worksheet.cell(row=row_cursor, column=1)
        cell.value = section["title"]
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = title_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border
        row_cursor += 1

        headers = ["TIMINGS", "DAY", "BATCH / CLASS", "TEACHER", "SUBJECT", "MODE TYPE", "ROOM"]
        for col_index, header in enumerate(headers, start=1):
            header_cell = worksheet.cell(row=row_cursor, column=col_index)
            header_cell.value = header
            header_cell.font = Font(bold=True)
            header_cell.fill = time_fill if col_index == 1 else title_fill
            header_cell.alignment = Alignment(horizontal="center", vertical="center")
            header_cell.border = border
        row_cursor += 1

        for entry in section["entries"]:
            values = [
                format_time_range(entry.start_time, entry.end_time),
                DAYS_LABELS[entry.day_of_week.value],
                entry.class_name,
                build_teacher_label(entry),
                build_subject_label(entry),
                build_mode_type_label(entry),
                build_location_label(entry),
            ]
            for col_index, value in enumerate(values, start=1):
                data_cell = worksheet.cell(row=row_cursor, column=col_index)
                data_cell.value = value
                data_cell.fill = time_fill if col_index == 1 else row_fill
                data_cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                data_cell.border = border
            row_cursor += 1

        row_cursor += 1

    widths = {"A": 22, "B": 14, "C": 28, "D": 26, "E": 24, "F": 16, "G": 18}
    for column, width in widths.items():
        worksheet.column_dimensions[column].width = width

    buffer = BytesIO()
    neutralize_workbook(workbook)
    workbook.save(buffer)
    buffer.seek(0)
    return buffer


def create_timetable_pdf(
    entries: list[TimetableView],
    view_by: str,
    session_mode_filter: str = "all",
    range_start: str | None = None,
    range_end: str | None = None,
) -> BytesIO:
    from reportlab.lib.units import inch
    from reportlab.platypus import Paragraph, Table, TableStyle, Spacer, KeepTogether
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_LEFT
    from reportlab.lib.styles import ParagraphStyle
    from app.utils.pdf_base import (
        ReportPdfBuilder,
        build_shared_styles,
        NAVY, SLATE_700, SLATE_500, SLATE_300, SLATE_200, SLATE_100, SLATE_50,
        WHITE, DARK_TEXT, MEDIUM_TEXT,
        make_paragraph, safe_pdf_text, fmt_timestamp,
    )

    buffer = BytesIO()
    cm = 0.35 * inch
    builder = ReportPdfBuilder(
        buffer,
        pagesize=landscape(A4),
        left_margin=cm, right_margin=cm,
        top_margin=1.2 * inch,
        bottom_margin=0.7 * inch,
        title="Timetable Export",
        author="Sitting Plan System",
    )

    pw, ph = landscape(A4)

    def _timetable_header(canv, ctx):
        canv.setFillColor(NAVY)
        canv.setFont("Helvetica-Bold", 14)
        canv.drawString(cm, ph - 22, "TIMETABLE")
        canv.setFillColor(SLATE_700)
        canv.setFont("Helvetica", 9)
        canv.drawString(cm, ph - 38, safe_pdf_text(ctx.get("title", "")))
        canv.setFillColor(SLATE_500)
        canv.setFont("Helvetica", 7.5)
        canv.drawString(cm, ph - 50, f"Generated: {fmt_timestamp()}")
        canv.setStrokeColor(SLATE_300)
        canv.setLineWidth(0.5)
        canv.line(cm, ph - 56, pw - cm, ph - 56)

    styles = build_shared_styles()
    title_text = build_export_title(view_by, normalize_session_mode_filter(session_mode_filter))

    # Custom section style (flat text color, no bg — B&W friendly)
    section_heading = ParagraphStyle(
        "TTSection",
        fontName="Helvetica-Bold",
        fontSize=10.5,
        leading=13,
        textColor=NAVY,
        spaceBefore=8,
        spaceAfter=4,
    )

    # Time column style - light slate bg (B&W friendly)
    time_style = ParagraphStyle(
        "TTTime",
        parent=styles["table_body_center"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10,
    )

    date_label = _export_date_label(range_start, range_end)
    if date_label:
        title_text = f"{title_text} ({date_label})"
    builder.add_title(title_text)
    builder.add_spacer(0.08 * inch)

    cell_style = ParagraphStyle("TTCell", parent=styles["table_body_center"], fontSize=8.5, leading=10.5)
    bold_cell_style = ParagraphStyle("TTCellBold", parent=cell_style, fontName="Helvetica-Bold")

    def cell(text: Any, bold: bool = False) -> Any:
        return Paragraph(safe_pdf_text(str(text or "-")), bold_cell_style if bold else cell_style)

    sections = group_entries_for_export(entries, view_by, session_mode_filter)
    if not sections:
        builder.add_small_note("No timetable entries found for the selected criteria.")
        return builder.build(header_context={"title": title_text})

    for section in sections:
        section_title = str(section["title"])
        if view_by == "day" and range_start and section["entries"]:
            day_date = _date_of_weekday(range_start, section["entries"][0].day_of_week.value)
            if day_date:
                section_title = f"{section_title} - {day_date}"
        heading = Paragraph(safe_pdf_text(section_title), section_heading)
        header_row = ["TIMINGS", "DAY", "BATCH / CLASS", "TEACHER", "SUBJECT", "MODE", "ROOM"]
        table_rows: list[list[Any]] = [header_row]
        break_rows: list[int] = []
        for entry in section["entries"]:
            if is_break_entry(entry):
                break_rows.append(len(table_rows))
                table_rows.append([
                    cell(format_time_range(entry.start_time, entry.end_time), bold=True),
                    cell(DAYS_LABELS[entry.day_of_week.value]),
                    cell(entry.class_name),
                    cell("BREAK", bold=True), "", "", "",
                ])
                continue
            table_rows.append([
                cell(format_time_range(entry.start_time, entry.end_time), bold=True),
                cell(DAYS_LABELS[entry.day_of_week.value]),
                cell(entry.class_name, bold=True),
                cell(build_teacher_label(entry), bold=True),
                cell(build_subject_label(entry)),
                cell(build_mode_type_label(entry)),
                cell(build_location_label(entry)),
            ])

        # Long batch names wrap inside their cell instead of running over the next column.
        table = Table(table_rows, colWidths=[112, 56, 196, 140, 90, 54, 122], repeatRows=1)
        style_commands: list[tuple] = [
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("TEXTCOLOR", (0, 0), (-1, 0), WHITE),
            ("BACKGROUND", (0, 1), (0, -1), SLATE_50),
            ("BACKGROUND", (1, 1), (-1, -1), WHITE),
            ("ROWBACKGROUNDS", (1, 2), (-1, -1), [WHITE, SLATE_50]),
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, 0), 8.5),
            ("GRID", (0, 0), (-1, -1), 0.4, SLATE_200),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
            ("TOPPADDING", (0, 0), (-1, 0), 7),
            ("TOPPADDING", (0, 1), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 1), (-1, -1), 4),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ]
        for row_index in break_rows:
            style_commands += [
                ("SPAN", (3, row_index), (6, row_index)),
                ("BACKGROUND", (1, row_index), (-1, row_index), SLATE_100),
            ]
        table.setStyle(TableStyle(style_commands))
        # Heading and table are not kept on one page: a long day would then leave a
        # blank page behind the title. The table repeats its header on every page.
        builder.add_keep_together([heading, Spacer(1, 2)])
        builder.add_table(table)
        builder.add_spacer(0.12 * inch)

    return builder.build(header_context={"title": title_text})


@router.post("", response_model=TimetableEntryResponse)
def create_timetable_entry(
    entry: TimetableEntryCreate,
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_manage_scope),
):
    school_id = tenant.school_id
    _enforce_scope_teacher_access(scope_context, str(entry.teacher_id) if entry.teacher_id else None, "You can only create timetable entries for your assigned timetable scope")
    result = create_timetable_entry_supabase(school_id, entry.model_dump())
    return build_timetable_response(result)


@router.get("", response_model=list[TimetableView])
async def list_timetable_entries(
    tenant: TenantContext = Depends(get_tenant_context),
    day_of_week: DayOfWeek | None = None,
    teacher_id: str | int | None = None,
    class_name: str | None = None,
    room_id: str | int | None = None,
    reference_date: date | None = Query(default=None),
    range_start: date | None = Query(default=None, description="With range_end: entries that run on any day in between"),
    range_end: date | None = Query(default=None),
    scope_context: PermissionScopeContext = Depends(require_timetable_view_scope),
):
    school_id = tenant.school_id
    if teacher_id and not scope_context.is_school_wide:
        _enforce_scope_teacher_access(scope_context, str(teacher_id), "You can only view your assigned timetable")
    rows = await asyncio.get_event_loop().run_in_executor(
        None,
        lambda: list_timetable_entries_supabase(
            school_id,
            day_of_week=day_of_week.value if day_of_week else None,
            teacher_id=str(teacher_id) if teacher_id else None,
            class_name=class_name,
            room_id=str(room_id) if room_id else None,
            reference_date=reference_date.isoformat() if reference_date else None,
            range_start=range_start.isoformat() if range_start else None,
            range_end=range_end.isoformat() if range_end else None,
        ),
    )
    rows = _filter_rows_for_scope(rows, scope_context)
    return [build_timetable_view(r) for r in rows]


@router.get("/count")
async def get_timetable_entries_count(
    response: Response,
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_view_scope),
):
    school_id = tenant.school_id
    trace = begin_dashboard_request("timetable_count", school_id)
    response.headers["X-Dashboard-Request-Id"] = str(trace["request_id"])
    try:
        entries = await asyncio.to_thread(list_timetable_entries_supabase, school_id)
        entries = _filter_rows_for_scope(entries, scope_context)
        finish_dashboard_request(trace, cache_status="service_cache_possible", execution_path="list_and_filter")
        return len(entries)
    except Exception as exc:
        finish_dashboard_request(trace, cache_status="service_cache_possible", execution_path="error", error=str(exc)[:200])
        raise


def filter_rows_for_export(
    rows: list[dict[str, Any]],
    *,
    batch_name: str | None = None,
    session_mode_filter: str = "all",
) -> list[dict[str, Any]]:
    """Keep the rows the screen shows: the exact batch picked and, for Online/Offline only, that mode."""
    wanted_batch = (batch_name or "").strip().casefold()
    mode_filter = normalize_session_mode_filter(session_mode_filter)
    kept: list[dict[str, Any]] = []
    for row in rows:
        if wanted_batch and wanted_batch not in {name.casefold() for name in split_batch_names(str(row.get("class_name") or ""))}:
            continue
        if mode_filter in {"online", "offline"} and (row.get("session_mode") or "offline") != mode_filter:
            continue
        kept.append(row)
    return kept


@router.get("/subjects")
async def list_timetable_subjects(
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_view_scope),
) -> list[str]:
    """Active subject names, offered as suggestions in the timetable form."""
    return await asyncio.to_thread(list_active_subject_names, tenant.school_id)


@router.get("/export")
def export_timetable(
    export_format: str = Query(..., pattern="^(excel|pdf)$"),
    view_by: str = Query(default="day", pattern="^(day|teacher|room|batch)$"),
    session_mode_filter: str = Query(default="all", pattern="^(all|offline|online|merged)$"),
    tenant: TenantContext = Depends(get_tenant_context),
    day_of_week: DayOfWeek | None = Query(default=None),
    teacher_id: str | int | None = Query(default=None),
    room_id: str | int | None = Query(default=None),
    batch_name: str | None = Query(default=None),
    range_start: date | None = Query(default=None, description="Export only entries that run between these dates"),
    range_end: date | None = Query(default=None),
    scope_context: PermissionScopeContext = Depends(require_timetable_view_scope),
):
    school_id = tenant.school_id
    if teacher_id and not scope_context.is_school_wide:
        _enforce_scope_teacher_access(scope_context, str(teacher_id), "You can only export your assigned timetable")
    rows = _filter_rows_for_scope(list_timetable_entries_supabase(
        school_id,
        day_of_week=day_of_week.value if day_of_week else None,
        teacher_id=str(teacher_id) if teacher_id else None,
        class_name=batch_name or None,
        room_id=str(room_id) if room_id else None,
        range_start=range_start.isoformat() if range_start else None,
        range_end=range_end.isoformat() if range_end else None,
    ), scope_context)
    rows = filter_rows_for_export(rows, batch_name=batch_name, session_mode_filter=session_mode_filter)
    entries = coerce_timetable_views([build_timetable_view(row) for row in rows])
    if not entries:
        raise HTTPException(status_code=404, detail="No timetable entries found for export")

    if export_format == "excel":
        buffer = create_timetable_excel(entries, view_by, session_mode_filter)
        filename = f"timetable-{session_mode_filter}-{view_by}-wise.xlsx"
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        buffer = create_timetable_pdf(
            entries,
            view_by,
            session_mode_filter,
            range_start=range_start.isoformat() if range_start else None,
            range_end=range_end.isoformat() if range_end else None,
        )
        filename = f"timetable-{session_mode_filter}-{view_by}-wise.pdf"
        media_type = "application/pdf"

    return StreamingResponse(
        buffer,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{entry_id}", response_model=TimetableEntryResponse)
def get_timetable_entry(
    entry_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_view_scope),
):
    school_id = tenant.school_id
    result = get_timetable_entry_supabase(school_id, entry_id)
    _enforce_scope_entry_access(scope_context, result, "You can only view timetable entries in your assigned scope")
    return build_timetable_response(result)


@router.put("/{entry_id}", response_model=TimetableEntryResponse)
def update_timetable_entry(
    entry_id: str,
    entry_update: TimetableEntryUpdate,
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_manage_scope),
):
    school_id = tenant.school_id
    current = get_timetable_entry_supabase(school_id, entry_id)
    _enforce_scope_entry_access(scope_context, current, "You can only update timetable entries in your assigned scope")
    next_teacher_id = str(entry_update.teacher_id) if entry_update.teacher_id else str(current.get("teacher_id") or "")
    _enforce_scope_teacher_access(scope_context, next_teacher_id, "You can only assign timetable entries to yourself")
    result = update_timetable_entry_supabase(school_id, entry_id, entry_update.model_dump(exclude_unset=True))
    return build_timetable_response(result)


@router.delete("/{entry_id}")
def delete_timetable_entry(
    entry_id: str,
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_manage_scope),
):
    school_id = tenant.school_id
    current = get_timetable_entry_supabase(school_id, entry_id)
    _enforce_scope_entry_access(scope_context, current, "You can only delete timetable entries in your assigned scope")
    return delete_timetable_entry_supabase(school_id, entry_id)


@router.delete("")
def delete_all_timetable_entries(
    tenant: TenantContext = Depends(get_tenant_context),
    is_admin: bool = Query(default=False),
    scope_context: PermissionScopeContext = Depends(require_timetable_manage_scope),
):
    school_id = tenant.school_id
    ensure_school_wide_scope(scope_context, "Only school-wide timetable access can bulk delete timetable entries")
    if not is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only admin can delete all timetable entries")
    return delete_all_timetable_entries_supabase(school_id)


@router.post("/check-conflict", response_model=ConflictCheckResponse)
def check_conflict(
    teacher_id: str | int = Body(...),
    day_of_week: DayOfWeek = Body(...),
    start_time: str = Body(...),
    end_time: str = Body(...),
    room_id: str | int | None = Body(default=None),
    class_name: str | None = Body(default=None),
    exclude_entry_id: str | int = Body(default=None),
    start_date: str | None = Body(default=None),
    end_date: str | None = Body(default=None),
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_manage_scope),
):
    school_id = tenant.school_id
    _enforce_scope_teacher_access(scope_context, str(teacher_id), "You can only validate conflicts for your assigned timetable")
    conflicts = check_teacher_conflicts_supabase(
        school_id,
        str(teacher_id),
        day_of_week.value,
        start_time,
        end_time,
        exclude_entry_id=str(exclude_entry_id) if exclude_entry_id else None,
        start_date=start_date,
        end_date=end_date,
    )
    if conflicts:
        return ConflictCheckResponse(
            has_conflict=True,
            conflicting_entries=[
                get_timetable_entry_supabase(school_id, str(c["id"]))
                for c in conflicts
            ],
            message="Conflict detected: Teacher is already assigned during this time slot",
        )
    if room_id:
        room_conflicts = check_room_conflicts_supabase(
            school_id,
            str(room_id),
            day_of_week.value,
            start_time,
            end_time,
            exclude_entry_id=str(exclude_entry_id) if exclude_entry_id else None,
            start_date=start_date,
            end_date=end_date,
        )
        if room_conflicts:
            return ConflictCheckResponse(
                has_conflict=True,
                conflicting_entries=[
                    get_timetable_entry_supabase(school_id, str(c["id"]))
                    for c in room_conflicts
                ],
                message="Conflict detected: Room is already assigned during this time slot",
            )
    if class_name:
        batch_conflicts = check_batch_conflicts_supabase(
            school_id,
            class_name,
            day_of_week.value,
            start_time,
            end_time,
            exclude_entry_id=str(exclude_entry_id) if exclude_entry_id else None,
            start_date=start_date,
            end_date=end_date,
        )
        if batch_conflicts:
            return ConflictCheckResponse(
                has_conflict=True,
                conflicting_entries=[
                    get_timetable_entry_supabase(school_id, str(c["id"]))
                    for c in batch_conflicts
                ],
                message="Conflict detected: Batch/Class already has a timetable entry during this time slot",
            )
    return ConflictCheckResponse(has_conflict=False, message="No conflicts detected")


@utility_router.get("/template")
def download_timetable_template():
    wb = Workbook()
    ws = wb.active
    ws.title = "Timetable Template"
    headers = ["Date", "Day", "Teacher", "Batch/Class", "Subject", "Start Time", "End Time", "Room", "Mode"]
    header_fill = PatternFill(start_color="4472C4", end_color="4472C4", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for col, header in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col, value=header)
        cell.fill = header_fill
        cell.font = header_font
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 12
    ws.column_dimensions["C"].width = 25
    ws.column_dimensions["D"].width = 20
    ws.column_dimensions["E"].width = 20
    ws.column_dimensions["F"].width = 14
    ws.column_dimensions["G"].width = 14
    ws.column_dimensions["H"].width = 20
    ws.column_dimensions["I"].width = 12
    stream = BytesIO()
    neutralize_workbook(wb)
    wb.save(stream)
    stream.seek(0)
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=timetable_template.xlsx"},
    )


@utility_router.post("/upload")
async def upload_timetable_excel(
    file: UploadFile = File(...),
    only_this_date: bool = Query(False, description="Each row runs only on its own date, not every week"),
    tenant: TenantContext = Depends(get_tenant_context),
    scope_context: PermissionScopeContext = Depends(require_timetable_manage_scope),
):
    school_id = tenant.school_id
    ensure_school_wide_scope(scope_context, "Only school-wide timetable access can import timetable workbooks")
    if not str(file.filename or "").lower().endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Only .xlsx Excel files are supported. Save the file as .xlsx and try again.")
    contents = await file.read()
    try:
        wb = load_workbook(BytesIO(contents))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read the Excel file: {e}")
    ws = wb.active
    try:
        rows = list(ws.iter_rows(min_row=2, values_only=True))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read the rows of the Excel file: {e}")
    created = []
    errors = []
    supabase = get_supabase_admin_client()
    teacher_cache: dict[str, tuple[str | None, str | None]] = {}
    room_cache: dict[str, str | None] = {}
    teacher_subject_cache: dict[str, str] = {}

    try:
        try:
            acad = get_supabase_admin_client()
            assignments_resp = (
                acad.schema("academic").table("staff_subject_assignments")
                .select("staff_member_id, subject_id")
                .eq("school_id", school_id)
                .eq("is_active", True)
                .execute()
            )
            for a in (assignments_resp.data or []):
                sm_id = str(a.get("staff_member_id") or "")
                subj_id = str(a.get("subject_id") or "")
                if sm_id and subj_id:
                    teacher_subject_cache[sm_id] = subj_id
        except Exception as e:
            errors.append(f"Subject assignments load failed: {e}")

        subject_name_cache: dict[str, str] = {}
        try:
            subjects_resp = (
                supabase.table("subjects")
                .select("id, name")
                .eq("school_id", school_id)
                .execute()
            )
            for s in (subjects_resp.data or []):
                subject_name_cache[str(s.get("id"))] = str(s.get("name") or "")
        except Exception as e:
            errors.append(f"Subjects load failed: {e}")

        # Only teaching staff can take a class: a partial name must never land on
        # someone else (for example "Yogendra Meena" on a director "Yogendra Kumar Meena").
        teacher_rows: list[dict[str, Any]] | None = None

        def _name_key(value: Any) -> str:
            return " ".join(str(value or "").lower().split())

        def resolve_teacher_id(name: str) -> tuple[str | None, str | None]:
            nonlocal teacher_rows
            key = _name_key(name)
            if not key:
                return None, None
            if key in teacher_cache:
                return teacher_cache[key]
            if teacher_rows is None:
                response = (
                    supabase.table("staff_members")
                    .select("id, full_name")
                    .eq("school_id", school_id)
                    .eq("staff_type", "teaching")
                    .eq("is_active", True)
                    .execute()
                )
                teacher_rows = [row for row in (response.data or []) if isinstance(row, dict)]
            exact = [row for row in teacher_rows if _name_key(row.get("full_name")) == key]
            matches = exact or [row for row in teacher_rows if key in _name_key(row.get("full_name"))]
            if len(matches) == 1:
                result: tuple[str | None, str | None] = (str(matches[0]["id"]), None)
            elif matches:
                names = ", ".join(sorted(str(row.get("full_name")) for row in matches)[:4])
                result = (None, f"Teacher '{name}' matches more than one teacher ({names}); write the full name")
            else:
                result = (None, f"Teacher '{name}' was not found in the teacher list")
            teacher_cache[key] = result
            return result

        def resolve_room_id(name: str) -> str | None:
            if not name or not name.strip():
                return None
            name_key = name.strip().lower()
            if name_key in room_cache:
                return room_cache[name_key]
            response = (
                supabase.table("rooms")
                .select("id")
                # "BLOCK A - 201" also finds "BLOCK  A -   201": spacing differences do not matter.
                .ilike("name", ilike_contains(name, loose_spaces=True))
                .eq("school_id", school_id)
                .limit(1)
                .execute()
            )
            data = response.data if isinstance(response.data, list) else []
            result = str(data[0]["id"]) if data else None
            room_cache[name_key] = result
            return result

        payloads: list[tuple[int, dict[str, Any]]] = []
        for idx, row in enumerate(rows, 2):
            raw_values = (tuple(row) + (None,) * 9)[:9]
            if all(value is None or str(value).strip() == "" for value in raw_values):
                continue  # blank line in the sheet
            raw_date, _, _, _, _, raw_start, raw_end, _, _ = raw_values
            date_val, day_val, teacher_name, batch_val, subject_val, _, _, room_name, mode_val = (
                (str(v).strip() if v is not None else "") for v in raw_values
            )
            start_time = parse_excel_time(raw_start)
            end_time = parse_excel_time(raw_end)
            session_type = _excel_session_type(teacher_name)
            if session_type != "regular_class" and batch_val and start_time and end_time and raw_date not in (None, ""):
                parsed_date = parse_excel_date(raw_date)
                if not parsed_date:
                    errors.append(f"Row {idx}: Date '{date_val}' is not a valid date (use YYYY-MM-DD or DD-MM-YYYY)")
                    continue
                if end_time <= start_time:
                    errors.append(f"Row {idx}: End Time must be after Start Time")
                    continue
                break_room_id = resolve_room_id(room_name) if room_name else None
                if room_name and not break_room_id:
                    errors.append(f"Row {idx}: Room '{room_name}' was not found in the room list")
                    continue
                payloads.append((idx, {
                    "teacher_id": None,
                    "room_id": break_room_id,
                    "school_id": school_id,
                    "day_of_week": (normalize_day_name(day_val) if day_val else None) or get_day_of_week_from_date(parsed_date),
                    "start_time": start_time,
                    "end_time": end_time,
                    "class_name": batch_val,
                    "subject": "Break Time" if session_type == "break_time" else "Self Study",
                    "session_mode": "offline",
                    "session_type": session_type,
                    "start_date": parsed_date,
                    "end_date": parsed_date if only_this_date else None,
                }))
                continue
            if not teacher_name or not batch_val or raw_start in (None, "") or raw_end in (None, ""):
                errors.append(f"Row {idx}: Teacher, Batch/Class, Start Time and End Time are required")
                continue
            if not start_time or not end_time:
                errors.append(f"Row {idx}: Start Time and End Time must be times like 09:00 or 9:00 AM")
                continue
            if end_time <= start_time:
                errors.append(f"Row {idx}: End Time must be after Start Time")
                continue
            if raw_date in (None, ""):
                errors.append(f"Row {idx}: Date is required")
                continue
            parsed_date = parse_excel_date(raw_date)
            if not parsed_date:
                errors.append(f"Row {idx}: Date '{date_val}' is not a valid date (use YYYY-MM-DD or DD-MM-YYYY)")
                continue
            date_val = parsed_date

            teacher_id, teacher_error = resolve_teacher_id(teacher_name)
            if not teacher_id:
                errors.append(f"Row {idx}: {teacher_error}")
                continue
            room_id = resolve_room_id(room_name) if room_name else None
            if room_name and not room_id:
                errors.append(f"Row {idx}: Room '{room_name}' was not found in the room list")
                continue
            if day_val:
                day_of_week = normalize_day_name(day_val)
                if not day_of_week:
                    errors.append(f"Row {idx}: Day '{day_val}' is not a week day name")
                    continue
            else:
                day_of_week = get_day_of_week_from_date(date_val)

            if not subject_val or subject_val.strip() == "":
                detected_subject_id = teacher_subject_cache.get(teacher_id)
                if detected_subject_id:
                    subject_val = subject_name_cache.get(detected_subject_id, "General")
                else:
                    try:
                        teacher_info = (
                            supabase.table("staff_members")
                            .select("department")
                            .eq("id", teacher_id)
                            .single()
                            .execute()
                        )
                        dept = (teacher_info.data or {}).get("department") or ""
                        subject_val = dept if dept.strip() else "General"
                    except Exception:
                        subject_val = "General"

            payloads.append((idx, {
                "teacher_id": teacher_id,
                "room_id": room_id,
                "school_id": school_id,
                "day_of_week": day_of_week,
                "start_time": start_time,
                "end_time": end_time,
                "class_name": batch_val,
                "subject": subject_val or "General",
                "session_mode": "online" if mode_val.strip().lower() == "online" else "offline",
                "session_type": "regular_class",
                "start_date": date_val,
                "end_date": date_val if only_this_date else None,
            }))

        # Clashes between rows of the same sheet are found here, so the rows that are
        # left can be saved side by side; each save still checks the saved timetable.
        accepted: list[tuple[int, dict[str, Any]]] = []
        for row_number, p in payloads:
            clash = _sheet_clash(p, accepted)
            if clash:
                errors.append(f"Row {row_number}: {clash}")
            else:
                accepted.append((row_number, p))

        for session_type in sorted({p["session_type"] for _, p in accepted} & {"break_time", "self_study"}):
            ensure_system_staff_member(school_id, session_type)  # once, before the parallel saves

        row_errors: dict[int, str] = {}

        def _save(item: tuple[int, dict[str, Any]]):
            row_number, p = item
            try:
                return row_number, create_timetable_entry_supabase(school_id, p)
            except HTTPException as e:
                row_errors[row_number] = f"Row {row_number}: {e.detail}"
            except Exception as e:
                row_errors[row_number] = f"Row {row_number}: {str(e)}"
            return row_number, None

        with ThreadPoolExecutor(max_workers=_UPLOAD_WORKERS) as pool:
            results = sorted(pool.map(_save, accepted), key=lambda pair: pair[0])
        created.extend(result for _, result in results if result is not None)
        errors.extend(row_errors[key] for key in sorted(row_errors))
        errors.sort(key=_row_error_order)

    except Exception as e:
        errors.append(f"Upload processing failed: {e}")

    return {
        "created": len(created),
        "errors": errors,
        "entries": created,
    }
