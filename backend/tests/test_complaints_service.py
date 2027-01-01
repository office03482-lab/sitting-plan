"""Complaints & Suggestions: service workflows against an in-memory Supabase-shaped fake."""

from __future__ import annotations

import base64
from copy import deepcopy
from datetime import datetime, timezone
import re
import uuid

import pytest
from fastapi import HTTPException

from app.models import UserRole
from app.modules.complaints import config as cfg, service

SCHOOL = "11111111-1111-4111-8111-111111111111"
OTHER_SCHOOL = "99999999-9999-4999-8999-999999999999"
ADMIN = "22222222-2222-4222-8222-222222222222"
TEACHER = "33333333-3333-4333-8333-333333333333"
TEACHER2 = "33333333-3333-4333-8333-333333333334"
STUDENT_PROFILE = "44444444-4444-4444-8444-444444444444"
STUDENT2_PROFILE = "44444444-4444-4444-8444-444444444445"
STUDENT_ROW = "55555555-5555-4555-8555-555555555555"
STUDENT_ROW2 = "55555555-5555-4555-8555-555555555556"
PARENT = "66666666-6666-4666-8666-666666666666"
GUARDIAN_ROW = "77777777-7777-4777-8777-777777777777"


class _Result:
    def __init__(self, data, count=None):
        self.data = data
        self.count = count


class _NotProxy:
    def __init__(self, query):
        self.query = query

    def is_(self, col, val):
        self.query._filters.append(lambda row: not self.query._is_match(row.get(col), val))
        return self.query


class _Query:
    def __init__(self, db, table_key):
        self.db = db
        self.table_key = table_key
        self._filters = []
        self._orders = []
        self._start = None
        self._end = None
        self._limit = None
        self._count_mode = None
        self._op = "select"
        self._payload = None
        self._conflict = None

    def select(self, columns="*", count=None):
        self._count_mode = count
        return self

    @staticmethod
    def _is_match(value, wanted):
        if wanted == "null":
            wanted = None
        return value is wanted

    def eq(self, col, val):
        self._filters.append(lambda row: row.get(col) == val)
        return self

    def in_(self, col, values):
        wanted = list(values)
        self._filters.append(lambda row: row.get(col) in wanted)
        return self

    def is_(self, col, val):
        self._filters.append(lambda row: self._is_match(row.get(col), val))
        return self

    @property
    def not_(self):
        return _NotProxy(self)

    def gte(self, col, val):
        self._filters.append(lambda row: row.get(col) is not None and row.get(col) >= val)
        return self

    def lte(self, col, val):
        self._filters.append(lambda row: row.get(col) is not None and row.get(col) <= val)
        return self

    def lt(self, col, val):
        self._filters.append(lambda row: row.get(col) is not None and row.get(col) < val)
        return self

    @staticmethod
    def _split_expression(value):
        parts = []
        depth = 0
        start = 0
        for index, char in enumerate(value):
            if char == "(":
                depth += 1
            elif char == ")":
                depth -= 1
            elif char == "," and depth == 0:
                parts.append(value[start:index])
                start = index + 1
        parts.append(value[start:])
        return [part.strip() for part in parts if part.strip()]

    @classmethod
    def _expression_predicate(cls, expression):
        expression = expression.strip()
        if expression.startswith("and(") and expression.endswith(")"):
            children = [
                cls._expression_predicate(part)
                for part in cls._split_expression(expression[4:-1])
            ]
            return lambda row: all(child(row) for child in children)
        if expression.startswith("or(") and expression.endswith(")"):
            children = [
                cls._expression_predicate(part)
                for part in cls._split_expression(expression[3:-1])
            ]
            return lambda row: any(child(row) for child in children)
        field, operator, value = expression.split(".", 2)
        if operator == "ilike":
            pattern = "^" + re.escape(value).replace(r"\*", ".*") + "$"
            regex = re.compile(pattern, re.IGNORECASE)
            return lambda row: regex.match(str(row.get(field) or "")) is not None
        if operator == "eq":
            return lambda row: str(row.get(field) or "") == value
        if operator == "lt":
            return lambda row: row.get(field) is not None and str(row.get(field) or "") < value
        if operator == "in":
            values = {item.strip() for item in value.strip("()").split(",") if item.strip()}
            return lambda row: str(row.get(field) or "") in values
        raise NotImplementedError(f"Unsupported or_ operator: {operator}")

    def or_(self, expression):
        predicates = [
            self._expression_predicate(part)
            for part in self._split_expression(expression)
        ]
        self._filters.append(lambda row: any(predicate(row) for predicate in predicates))
        return self

    def order(self, col, desc=False):
        self._orders.append((col, bool(desc)))
        return self

    def range(self, start, end):
        self._start, self._end = start, end
        return self

    def limit(self, value):
        self._limit = value
        return self

    def insert(self, rows):
        self._op = "insert"
        self._payload = rows if isinstance(rows, list) else [rows]
        return self

    def upsert(self, rows, on_conflict=None):
        self._op = "upsert"
        self._payload = rows if isinstance(rows, list) else [rows]
        self._conflict = on_conflict
        return self

    def update(self, changes):
        self._op = "update"
        self._payload = dict(changes)
        return self

    def _rows(self):
        return self.db.tables.setdefault(self.table_key, [])

    @staticmethod
    def _now():
        return datetime.now(timezone.utc).isoformat()

    def _matches(self, row):
        return all(predicate(row) for predicate in self._filters)

    def _prepare(self, raw):
        row = deepcopy(raw)
        if "id" not in row or not row.get("id"):
            row["id"] = str(uuid.uuid4())
        now = self._now()
        if self.table_key == "complaint_tickets":
            row.setdefault("created_at", now)
            row.setdefault("updated_at", now)
            row.setdefault("last_activity_at", row["created_at"])
            row.setdefault("metadata", {})
            if not row.get("reference_no"):
                self.db.ref_seq += 1
                prefix = "SUG" if row.get("ticket_type") == "suggestion" else "CMP"
                row["reference_no"] = f"{prefix}-{now[:10].replace('-', '')}-{self.db.ref_seq:06d}"
        elif self.table_key == "complaint_messages":
            row.setdefault("created_at", now)
        elif self.table_key == "complaint_attachments":
            row.setdefault("created_at", now)
        elif self.table_key == "complaint_history":
            row.setdefault("created_at", now)
            row.setdefault("metadata", {})
        elif self.table_key == "complaint_audit_logs":
            row.setdefault("created_at", now)
            row.setdefault("metadata", {})
        elif self.table_key == "complaint_staff_permissions":
            row.setdefault("created_at", now)
            row.setdefault("updated_at", now)
        return row

    def execute(self):
        rows = self._rows()
        if self._op == "insert":
            inserted = []
            for raw in self._payload:
                row = self._prepare(raw)
                if self.table_key == "complaint_tickets":
                    if any(existing.get("reference_no") == row.get("reference_no") for existing in rows):
                        raise RuntimeError("duplicate reference")
                rows.append(row)
                inserted.append(deepcopy(row))
            return _Result(inserted)
        if self._op == "upsert":
            conflict_cols = [c.strip() for c in str(self._conflict or "").split(",") if c.strip()]
            saved = []
            for raw in self._payload:
                row = deepcopy(raw)
                existing = next(
                    (
                        candidate
                        for candidate in rows
                        if conflict_cols and all(candidate.get(col) == row.get(col) for col in conflict_cols)
                    ),
                    None,
                )
                if existing is not None:
                    existing.update(row)
                    existing["updated_at"] = self._now()
                    saved.append(deepcopy(existing))
                else:
                    prepared = self._prepare(row)
                    rows.append(prepared)
                    saved.append(deepcopy(prepared))
            return _Result(saved)
        if self._op == "update":
            updated = []
            for row in rows:
                if self._matches(row):
                    row.update(deepcopy(self._payload))
                    if self.table_key in {"complaint_tickets", "complaint_staff_permissions"}:
                        row["updated_at"] = self._now()
                    updated.append(deepcopy(row))
            return _Result(updated)

        matched = [deepcopy(row) for row in rows if self._matches(row)]
        total = len(matched)
        for col, desc in reversed(self._orders):
            matched.sort(
                key=lambda row: (row.get(col) is None, row.get(col) or ""),
                reverse=desc,
            )
        if self._start is not None and self._end is not None:
            matched = matched[self._start : self._end + 1]
        if self._limit is not None:
            matched = matched[: self._limit]
        return _Result(matched, total if self._count_mode == "exact" else None)


class _Schema:
    def __init__(self, db, name):
        self.db = db
        self.name = name

    def table(self, table_name):
        return _Query(self.db, f"{self.name}.{table_name}")


class FakeClient:
    def __init__(self):
        self.tables = {}
        self.ref_seq = 0

    def table(self, name):
        return _Query(self, name)

    def schema(self, name):
        return _Schema(self, name)


def _profile(profile_id, name, email):
    return {"id": profile_id, "full_name": name, "display_name": "", "email": email, "is_active": True}


def _membership(profile_id, role_key, metadata=None):
    return {
        "school_id": SCHOOL,
        "profile_id": profile_id,
        "is_active": True,
        "status": "active",
        "roles": [{"role_key": role_key, "metadata": metadata or {}, "is_active": True}],
    }


def seed_client() -> FakeClient:
    client = FakeClient()
    client.tables["profiles"] = [
        _profile(ADMIN, "Asha Admin", "admin@school.test"),
        _profile(TEACHER, "Tina Teacher", "tina@school.test"),
        _profile(TEACHER2, "Tom Teacher", "tom@school.test"),
        _profile(STUDENT_PROFILE, "Sam Student", "sam@school.test"),
        _profile(STUDENT2_PROFILE, "Sally Student", "sally@school.test"),
        _profile(PARENT, "Pia Parent", "pia@school.test"),
    ]
    client.tables["school_memberships"] = [
        _membership(ADMIN, "school_admin"),
        _membership(TEACHER, "managed_1", {"role_key": "teacher"}),
        _membership(TEACHER2, "teacher"),
        _membership(STUDENT_PROFILE, "student"),
        _membership(STUDENT2_PROFILE, "student"),
        _membership(PARENT, "parent"),
    ]
    client.tables["students"] = [
        {
            "id": STUDENT_ROW,
            "school_id": SCHOOL,
            "profile_id": STUDENT_PROFILE,
            "full_name": "Sam Student",
            "is_active": True,
        },
        {
            "id": STUDENT_ROW2,
            "school_id": SCHOOL,
            "profile_id": STUDENT2_PROFILE,
            "full_name": "Sally Student",
            "is_active": True,
        },
    ]
    client.tables["academic.guardians"] = [
        {
            "id": GUARDIAN_ROW,
            "school_id": SCHOOL,
            "profile_id": PARENT,
            "full_name": "Pia Parent",
            "is_active": True,
        }
    ]
    client.tables["academic.student_guardians"] = [
        {
            "id": "link-1",
            "school_id": SCHOOL,
            "student_id": STUDENT_ROW,
            "guardian_id": GUARDIAN_ROW,
            "can_receive_notifications": False,
        }
    ]
    return client


def actor(profile_id, name, role, email=""):
    return {"profile_id": profile_id, "name": name, "role": role, "email": email, "user_id": "1"}


def make_user(role_key, role=UserRole.VIEWER, name="Test User"):
    return type(
        "User",
        (),
        {
            "id": 1,
            "role": role,
            "role_key": role_key,
            "full_name": name,
            "username": role_key,
            "email": f"{role_key}@school.test",
            "profile_id": None,
        },
    )()


ADMIN_ACTOR = actor(ADMIN, "Asha Admin", "school_admin", "admin@school.test")
TEACHER_ACTOR = actor(TEACHER, "Tina Teacher", "teacher", "tina@school.test")
TEACHER2_ACTOR = actor(TEACHER2, "Tom Teacher", "teacher", "tom@school.test")
STUDENT_ACTOR = actor(STUDENT_PROFILE, "Sam Student", "student", "sam@school.test")
STUDENT2_ACTOR = actor(STUDENT2_PROFILE, "Sally Student", "student", "sally@school.test")
PARENT_ACTOR = actor(PARENT, "Pia Parent", "parent", "pia@school.test")

ADMIN_USER = make_user("school_admin", UserRole.ADMIN, "Asha Admin")
TEACHER_USER = make_user("teacher", UserRole.TEACHER, "Tina Teacher")
TEACHER2_USER = make_user("teacher", UserRole.TEACHER, "Tom Teacher")
STUDENT_USER = make_user("student", UserRole.VIEWER, "Sam Student")
STUDENT2_USER = make_user("student", UserRole.VIEWER, "Sally Student")
PARENT_USER = make_user("parent", UserRole.VIEWER, "Pia Parent")


def _small_attachment(name="note.txt", content=b"hello"):
    return {
        "file_name": name,
        "mime_type": "text/plain",
        "data_base64": base64.b64encode(content).decode("ascii"),
    }


@pytest.fixture(autouse=True)
def notifications(monkeypatch):
    calls = []

    def fake_notify(
        client,
        school_id,
        profile_ids,
        *,
        title,
        body,
        action_url,
        priority="normal",
        actor_profile_id="",
        actor_name="Complaint Desk",
    ):
        calls.append(
            {
                "school_id": school_id,
                "profile_ids": sorted(profile_ids),
                "title": title,
                "body": body,
                "action_url": action_url,
                "priority": priority,
                "actor_profile_id": actor_profile_id,
                "actor_name": actor_name,
            }
        )

    monkeypatch.setattr(service, "_notify", fake_notify)
    return calls


def _create_complaint(client, *, ticket_type="complaint", category="academic", priority="medium", **extra):
    payload = {
        "ticket_type": ticket_type,
        "title": "Fee receipt not received" if ticket_type == "complaint" else "Add a study hour",
        "description": "Please look into this request in detail.",
        "category": category,
        "priority": priority,
    }
    payload.update(extra)
    return service.create_ticket(
        SCHOOL,
        payload,
        actor=STUDENT_ACTOR,
        user=STUDENT_USER,
        client=client,
    )


def test_create_own_complaint_with_attachment_and_audit(notifications):
    client = seed_client()
    detail = _create_complaint(client, student_id=STUDENT_ROW, attachments=[_small_attachment()])

    assert detail["reference_no"].startswith("CMP-")
    assert detail["ticket_type"] == "complaint"
    assert detail["status"] == "open"
    assert detail["submitted_by_profile_id"] == STUDENT_PROFILE
    assert detail["student_id"] == STUDENT_ROW
    assert detail["student_name"] == "Sam Student"
    assert detail["is_overdue"] is False
    assert detail["allowed_next_statuses"] == ["in_progress", "resolved", "closed"]
    assert detail["messages"] == []
    assert len(detail["attachments"]) == 1
    assert detail["attachments"][0]["download_url"].startswith("/api/complaints/attachments/")
    assert [h["action"] for h in detail["history"]] == ["ticket.created"]
    assert len(client.tables["complaint_audit_logs"]) == 1
    assert notifications[-1]["profile_ids"] == [ADMIN]
    assert notifications[-1]["title"].startswith("New complaint:")
    assert notifications[-1]["action_url"] == f"/complaints/admin?ticket={detail['id']}"

    mine = service.list_my_tickets(SCHOOL, STUDENT_PROFILE, client=client)
    assert mine["has_more"] is False
    assert [item["id"] for item in mine["items"]] == [detail["id"]]
    assert service.list_my_tickets(SCHOOL, STUDENT_PROFILE, ticket_type="suggestion", client=client)["items"] == []

    with pytest.raises(HTTPException) as exc:
        _create_complaint(client, student_id=STUDENT_ROW2)
    assert exc.value.status_code == 403


def test_parent_child_link_validation_ignores_notification_preference():
    client = seed_client()
    linked = service.create_ticket(
        SCHOOL,
        {
            "ticket_type": "complaint",
            "title": "Bus timing",
            "description": "The morning bus is consistently late.",
            "category": "transport",
            "priority": "high",
            "student_id": STUDENT_ROW,
        },
        actor=PARENT_ACTOR,
        user=PARENT_USER,
        client=client,
    )
    assert linked["student_id"] == STUDENT_ROW
    assert linked["student_name"] == "Sam Student"
    assert linked["submitted_by_role"] == "parent"

    with pytest.raises(HTTPException) as exc:
        service.create_ticket(
            SCHOOL,
            {
                "ticket_type": "complaint",
                "title": "Not my child",
                "description": "Trying to attach another student.",
                "category": "academic",
                "student_id": STUDENT_ROW2,
            },
            actor=PARENT_ACTOR,
            user=PARENT_USER,
            client=client,
        )
    assert exc.value.status_code == 403

    with pytest.raises(HTTPException) as exc:
        service.create_ticket(
            SCHOOL,
            {
                "ticket_type": "complaint",
                "title": "Admin linked student",
                "description": "Administrators must not link a student.",
                "category": "academic",
                "student_id": STUDENT_ROW,
            },
            actor=ADMIN_ACTOR,
            user=ADMIN_USER,
            client=client,
        )
    assert exc.value.status_code == 400

    meta = service.get_meta(SCHOOL, actor=PARENT_ACTOR, user=PARENT_USER, client=client)
    assert meta["children"] == [{"id": STUDENT_ROW, "full_name": "Sam Student"}]
    assert meta["can_manage"] is False


def test_parent_child_links_support_email_and_student_metadata(notifications):
    client = seed_client()
    guardian = client.tables["academic.guardians"][0]
    guardian["profile_id"] = None
    guardian["email"] = "PIA@SCHOOL.TEST"

    meta = service.get_meta(SCHOOL, actor=PARENT_ACTOR, user=PARENT_USER, client=client)
    assert meta["children"] == [{"id": STUDENT_ROW, "full_name": "Sam Student"}]

    linked = service.create_ticket(
        SCHOOL,
        {
            "ticket_type": "complaint",
            "title": "Bus timing",
            "description": "The morning bus is consistently late.",
            "category": "transport",
            "priority": "medium",
            "student_id": STUDENT_ROW,
        },
        actor=PARENT_ACTOR,
        user=PARENT_USER,
        client=client,
    )
    assert linked["student_id"] == STUDENT_ROW

    metadata_client = seed_client()
    metadata_client.tables["academic.guardians"] = []
    metadata_client.tables["academic.student_guardians"] = []
    metadata_client.tables["students"][1]["metadata"] = {"guardian_profile_ids": [PARENT]}

    metadata_meta = service.get_meta(
        SCHOOL, actor=PARENT_ACTOR, user=PARENT_USER, client=metadata_client
    )
    assert metadata_meta["children"] == [{"id": STUDENT_ROW2, "full_name": "Sally Student"}]

    metadata_client.tables["students"][1]["metadata"] = {"parent_email": "PIA@SCHOOL.TEST"}
    metadata_meta = service.get_meta(
        SCHOOL, actor=PARENT_ACTOR, user=PARENT_USER, client=metadata_client
    )
    assert metadata_meta["children"] == [{"id": STUDENT_ROW2, "full_name": "Sally Student"}]

    linked = service.create_ticket(
        SCHOOL,
        {
            "ticket_type": "complaint",
            "title": "Classroom projector",
            "description": "The projector does not turn on.",
            "category": "academic",
            "priority": "medium",
            "student_id": STUDENT_ROW2,
        },
        actor=PARENT_ACTOR,
        user=PARENT_USER,
        client=metadata_client,
    )
    assert linked["student_id"] == STUDENT_ROW2

    with pytest.raises(HTTPException) as exc:
        service.create_ticket(
            SCHOOL,
            {
                "ticket_type": "complaint",
                "title": "Not my child",
                "description": "Trying to attach another student.",
                "category": "academic",
                "priority": "medium",
                "student_id": STUDENT_ROW,
            },
            actor=PARENT_ACTOR,
            user=PARENT_USER,
            client=metadata_client,
        )
    assert exc.value.status_code == 403


def test_assignment_staff_access_reply_and_revoke(notifications):
    client = seed_client()
    ticket = _create_complaint(client)
    ticket_id = ticket["id"]
    notifications.clear()

    assigned = service.assign_ticket(
        SCHOOL,
        ticket_id,
        TEACHER,
        actor=ADMIN_ACTOR,
        user=ADMIN_USER,
        client=client,
    )
    assert assigned["assigned_to_profile_id"] == TEACHER
    assert assigned["assigned_to_name"] == "Tina Teacher"
    assert assigned["status"] == "in_progress"
    assert assigned["assigned_by_profile_id"] == ADMIN
    assert sorted(h["action"] for h in assigned["history"]) == ["status_changed", "ticket.assigned", "ticket.created"]
    permission = client.tables["complaint_staff_permissions"][0]
    assert permission["profile_id"] == TEACHER
    assert permission["can_handle"] is True
    assert permission["revoked_at"] is None
    assert any(call["title"].startswith("New complaint assigned:") for call in notifications)
    assert any(call["title"].startswith("Your complaint is being handled") for call in notifications)

    teacher_detail = service.get_ticket_detail(
        SCHOOL, ticket_id, actor=TEACHER_ACTOR, user=TEACHER_USER, client=client
    )
    assert teacher_detail["id"] == ticket_id

    with pytest.raises(HTTPException) as exc:
        service.get_ticket_detail(SCHOOL, ticket_id, actor=TEACHER2_ACTOR, user=TEACHER2_USER, client=client)
    assert exc.value.status_code == 404

    assigned_list = service.list_assigned_tickets(SCHOOL, TEACHER, client=client)
    assert [item["id"] for item in assigned_list["items"]] == [ticket_id]

    notifications.clear()
    reply = service.add_message(
        SCHOOL,
        ticket_id,
        {"body": "We are checking this with the accounts desk."},
        actor=TEACHER_ACTOR,
        user=TEACHER_USER,
        client=client,
    )
    assert reply["message"]["author_type"] == "staff"
    assert reply["message"]["author_role"] == "teacher"
    assert reply["ticket"]["status"] == "in_progress"
    assert any(call["profile_ids"] == [STUDENT_PROFILE] and call["title"].startswith("Support replied") for call in notifications)
    assert any(call["profile_ids"] == [ADMIN] and call["title"].startswith("Staff reply") for call in notifications)

    revoked = service.set_staff_permission(
        SCHOOL,
        TEACHER,
        False,
        actor=ADMIN_ACTOR,
        user=ADMIN_USER,
        client=client,
    )
    assert revoked["unassigned_count"] == 1
    assert revoked["permission"]["can_handle"] is False
    assert revoked["permission"]["revoked_at"] is not None

    after = client.tables["complaint_tickets"][0]
    assert after["assigned_to_profile_id"] is None
    assert after["assigned_to_name"] == ""
    with pytest.raises(HTTPException) as exc:
        service.get_ticket_detail(SCHOOL, ticket_id, actor=TEACHER_ACTOR, user=TEACHER_USER, client=client)
    assert exc.value.status_code == 404
    with pytest.raises(HTTPException) as exc:
        service.list_assigned_tickets(SCHOOL, TEACHER, client=client)
    assert exc.value.status_code == 403

    staff = service.list_staff(SCHOOL, client=client)
    by_id = {item["profile_id"]: item for item in staff["items"]}
    assert set(by_id) == {TEACHER, TEACHER2}
    assert by_id[TEACHER]["can_handle"] is False
    assert by_id[TEACHER]["active_assigned_count"] == 0

    with pytest.raises(HTTPException) as exc:
        service.assign_ticket(SCHOOL, ticket_id, STUDENT_PROFILE, actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert exc.value.status_code == 400


def test_status_transitions_and_notifications(notifications):
    client = seed_client()
    ticket = _create_complaint(client)
    ticket_id = ticket["id"]
    notifications.clear()

    with pytest.raises(HTTPException) as exc:
        service.update_status(SCHOOL, ticket_id, "bogus", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert exc.value.status_code == 400

    in_progress = service.update_status(
        SCHOOL, ticket_id, "in_progress", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client
    )
    assert in_progress["status"] == "in_progress"
    assert in_progress["resolved_at"] is None
    assert notifications[-1]["profile_ids"] == [STUDENT_PROFILE]
    assert "In Progress" in notifications[-1]["title"]

    resolved = service.update_status(
        SCHOOL, ticket_id, "resolved", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client
    )
    assert resolved["status"] == "resolved"
    assert resolved["resolved_at"] is not None
    assert resolved["closed_at"] is None
    assert notifications[-1]["priority"] == "high"

    closed = service.update_status(
        SCHOOL, ticket_id, "closed", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client
    )
    assert closed["status"] == "closed"
    assert closed["closed_at"] is not None
    assert closed["allowed_next_statuses"] == []

    with pytest.raises(HTTPException) as exc:
        service.update_status(SCHOOL, ticket_id, "open", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert exc.value.status_code == 409

    history_actions = [h["action"] for h in closed["history"]]
    assert history_actions.count("status_changed") == 3
    assert len(client.tables["complaint_audit_logs"]) == 4

    suggestion = _create_complaint(client, ticket_type="suggestion", category="events")
    sid = suggestion["id"]
    assert suggestion["reference_no"].startswith("SUG-")
    assert suggestion["status"] == "submitted"

    reviewed = service.update_status(SCHOOL, sid, "under_review", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    accepted = service.update_status(SCHOOL, sid, "accepted", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    implemented = service.update_status(SCHOOL, sid, "implemented", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert reviewed["status"] == "under_review"
    assert accepted["status"] == "accepted"
    assert implemented["status"] == "implemented"
    assert implemented["resolved_at"] is not None
    with pytest.raises(HTTPException) as exc:
        service.update_status(SCHOOL, sid, "rejected", actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert exc.value.status_code == 409


def test_messages_attachment_limits_download_and_privacy(notifications):
    client = seed_client()
    ticket = _create_complaint(client, attachments=[_small_attachment("first.txt", b"first")])
    ticket_id = ticket["id"]
    attachment_id = ticket["attachments"][0]["id"]

    downloaded = service.get_attachment_file(
        SCHOOL, attachment_id, actor=STUDENT_ACTOR, user=STUDENT_USER, client=client
    )
    assert downloaded["content"] == b"first"
    assert downloaded["file_name"] == "first.txt"
    assert downloaded["mime_type"] == "text/plain"

    with pytest.raises(HTTPException) as exc:
        service.get_ticket_detail(SCHOOL, ticket_id, actor=STUDENT2_ACTOR, user=STUDENT2_USER, client=client)
    assert exc.value.status_code == 404
    with pytest.raises(HTTPException) as exc:
        service.get_attachment_file(SCHOOL, attachment_id, actor=STUDENT2_ACTOR, user=STUDENT2_USER, client=client)
    assert exc.value.status_code == 404

    with pytest.raises(HTTPException) as exc:
        service.add_message(
            SCHOOL,
            ticket_id,
            {"body": "Too many files", "attachments": [_small_attachment(f"f{i}.txt") for i in range(cfg.MAX_ATTACHMENTS)]},
            actor=STUDENT_ACTOR,
            user=STUDENT_USER,
            client=client,
        )
    assert exc.value.status_code == 400

    notifications.clear()
    admin_reply = service.add_message(
        SCHOOL,
        ticket_id,
        {"body": "We have started reviewing this.", "attachments": [_small_attachment("review.txt", b"review")]},
        actor=ADMIN_ACTOR,
        user=ADMIN_USER,
        client=client,
    )
    assert admin_reply["message"]["author_type"] == "admin"
    assert admin_reply["ticket"]["status"] == "in_progress"
    assert len(admin_reply["message"]["attachments"]) == 1
    assert admin_reply["message"]["attachments"][0]["file_name"] == "review.txt"
    assert any(call["profile_ids"] == [STUDENT_PROFILE] and call["title"].startswith("School replied") for call in notifications)

    student_reply = service.add_message(
        SCHOOL,
        ticket_id,
        {"body": "Thanks, adding one more detail.", "attachments": [_small_attachment("detail.txt", b"detail")]},
        actor=STUDENT_ACTOR,
        user=STUDENT_USER,
        client=client,
    )
    assert student_reply["message"]["author_type"] == "submitter"
    assert student_reply["ticket"]["status"] == "in_progress"
    assert any(call["profile_ids"] == [ADMIN] and call["title"].startswith("New reply") for call in notifications)

    detail = service.get_ticket_detail(SCHOOL, ticket_id, actor=STUDENT_ACTOR, user=STUDENT_USER, client=client)
    assert len(detail["messages"]) == 2
    assert len(detail["attachments"]) == 3
    assert [msg["author_type"] for msg in detail["messages"]] == ["admin", "submitter"]
    assert [h["action"] for h in detail["history"]].count("message.added") == 2


def test_admin_listing_filters_summary_and_staff_permissions(notifications):
    client = seed_client()
    complaint = _create_complaint(
        client,
        priority="urgent",
        description="Broken laboratory faucet leaking near the sink.",
    )
    suggestion = _create_complaint(client, ticket_type="suggestion", category="facilities")

    listing = service.list_admin_tickets(SCHOOL, client=client)
    assert {item["id"] for item in listing["items"]} == {complaint["id"], suggestion["id"]}
    summary = listing["summary"]
    assert summary["total"] == 2
    assert summary["complaints"] == 1
    assert summary["suggestions"] == 1
    assert summary["unassigned"] == 2
    assert summary["open"] == 1
    assert summary["submitted"] == 1
    assert summary["overdue"] == 0

    only_complaints = service.list_admin_tickets(SCHOOL, ticket_type="complaint", client=client)
    assert [item["id"] for item in only_complaints["items"]] == [complaint["id"]]

    only_suggestions = service.list_admin_tickets(SCHOOL, ticket_type="suggestion", client=client)
    assert [item["id"] for item in only_suggestions["items"]] == [suggestion["id"]]

    searched = service.list_admin_tickets(SCHOOL, search="laboratory", client=client)
    assert [item["id"] for item in searched["items"]] == [complaint["id"]]

    with pytest.raises(HTTPException) as exc:
        service.list_admin_tickets(SCHOOL, ticket_type="complaint", status="submitted", client=client)
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc:
        service.list_admin_tickets(SCHOOL, ticket_type="grievance", client=client)
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc:
        service.list_admin_tickets(SCHOOL, priority="extreme", client=client)
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc:
        service.list_admin_tickets(SCHOOL, category="events", ticket_type="complaint", client=client)
    assert exc.value.status_code == 400

    staff = service.list_staff(SCHOOL, client=client)
    assert {item["profile_id"] for item in staff["items"]} == {TEACHER, TEACHER2}
    assert all(item["can_handle"] is False for item in staff["items"])

    granted = service.set_staff_permission(
        SCHOOL,
        TEACHER2,
        True,
        actor=ADMIN_ACTOR,
        user=ADMIN_USER,
        client=client,
    )
    assert granted["permission"]["can_handle"] is True
    assert granted["permission"]["permission_active"] is True
    assert client.tables["complaint_staff_permissions"][0]["granted_by_name"] == "Asha Admin"

    with pytest.raises(HTTPException) as exc:
        service.list_assigned_tickets(
            SCHOOL,
            TEACHER2,
            ticket_type="complaint",
            status="submitted",
            client=client,
        )
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc:
        service.list_assigned_tickets(
            SCHOOL,
            TEACHER2,
            ticket_type="grievance",
            client=client,
        )
    assert exc.value.status_code == 400

    with pytest.raises(HTTPException) as exc:
        service.set_staff_permission(
            SCHOOL, STUDENT_PROFILE, True, actor=ADMIN_ACTOR, user=ADMIN_USER, client=client
        )
    assert exc.value.status_code == 400

    admin_meta = service.get_meta(SCHOOL, actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert admin_meta["can_manage"] is True
    assert admin_meta["profile_id"] == ADMIN
    assert admin_meta["ticket_types"] == ["complaint", "suggestion"]
    assert admin_meta["max_attachments"] == cfg.MAX_ATTACHMENTS


def test_take_over_audit_and_tenant_isolation(notifications):
    client = seed_client()
    ticket = _create_complaint(client)
    notifications.clear()
    taken = service.take_over_ticket(
        SCHOOL, ticket["id"], actor=ADMIN_ACTOR, user=ADMIN_USER, client=client
    )
    assert taken["assigned_to_profile_id"] == ADMIN
    assert taken["status"] == "in_progress"
    assert any(call["profile_ids"] == [STUDENT_PROFILE] for call in notifications)
    actions = [h["action"] for h in taken["history"]]
    assert "ticket.taken_over" in actions
    assert "status_changed" in actions

    # Same ticket id under another school is never visible.
    visible = service.get_ticket_detail(SCHOOL, ticket["id"], actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert visible["id"] == ticket["id"]
    with pytest.raises(HTTPException) as exc:
        service.get_ticket_detail(OTHER_SCHOOL, ticket["id"], actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert exc.value.status_code == 404
    with pytest.raises(HTTPException) as exc:
        service.unassign_ticket(OTHER_SCHOOL, ticket["id"], actor=ADMIN_ACTOR, user=ADMIN_USER, client=client)
    assert exc.value.status_code == 404
