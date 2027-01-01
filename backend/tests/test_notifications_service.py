"""Notifications: service lifecycle against an in-memory Supabase-shaped fake."""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import uuid

import pytest
from fastapi import HTTPException

from app.modules.notifications import authz, events, push, repository, rules, service
from app.modules.notifications import config as cfg

SCHOOL = "11111111-1111-4111-8111-111111111111"
OTHER_SCHOOL = "99999999-9999-4999-8999-999999999999"
ADMIN = "22222222-2222-4222-8222-222222222222"
TEACHER = "33333333-3333-4333-8333-333333333333"
STUDENT = "44444444-4444-4444-8444-444444444444"
PARENT = "55555555-5555-4555-8555-555555555555"
INACTIVE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
BATCH = "66666666-6666-4666-8666-666666666666"
STUDENT_ROW = "77777777-7777-4777-8777-777777777777"
GUARDIAN_ROW = "88888888-8888-4888-8888-888888888888"
ACTOR = {"profile_id": ADMIN, "name": "Asha Admin"}

P256DH = rules.b64url_encode(b"\x04" + b"\x03" * 64)
AUTH = rules.b64url_encode(b"\x04" * 16)


# ── in-memory Supabase-shaped fake ────────────────────────────────────────────

class _Result:
    def __init__(self, data, count=None):
        self.data = data
        self.count = count


class _Query:
    def __init__(self, db, table_key):
        self.db = db
        self.table_key = table_key
        self._filters = []
        self._select = "*"
        self._count_mode = None
        self._order = None
        self._order_desc = False
        self._limit = None
        self._range = None
        self._op = "select"
        self._payload = None
        self._conflict = None

    def select(self, columns="*", count=None):
        self._select = columns
        self._count_mode = count
        return self

    def eq(self, col, val):
        self._filters.append(lambda row: row.get(col) == val)
        return self

    def in_(self, col, values):
        wanted = list(values)
        self._filters.append(lambda row: row.get(col) in wanted)
        return self

    def lt(self, col, val):
        self._filters.append(lambda row: row.get(col) is not None and row.get(col) < val)
        return self

    def lte(self, col, val):
        self._filters.append(lambda row: row.get(col) is not None and row.get(col) <= val)
        return self

    def order(self, col, desc=False):
        self._order = col
        self._order_desc = bool(desc)
        return self

    def limit(self, value):
        self._limit = value
        return self

    def range(self, start, end):
        self._range = (start, end)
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

    def delete(self):
        self._op = "delete"
        return self

    def _rows(self):
        return self.db.tables.setdefault(self.table_key, [])

    def _matches(self, row):
        return all(predicate(row) for predicate in self._filters)

    @staticmethod
    def _now():
        return datetime.now(timezone.utc).isoformat()

    def _prepare(self, raw):
        row = deepcopy(raw)
        if "id" not in row:
            row["id"] = str(uuid.uuid4())
        if self.table_key in {
            "notification_campaigns",
            "notification_recipients",
            "notification_preferences",
            "notification_push_subscriptions",
            "notification_delivery_logs",
            "notification_templates",
            "notification_audit_logs",
            "notification_events",
        }:
            row.setdefault("created_at", self._now())
        if self.table_key in {"notification_campaigns", "notification_templates", "notification_preferences"}:
            row.setdefault("updated_at", self._now())
        return row

    def execute(self):
        rows = self._rows()
        if self._op == "insert":
            inserted = []
            for raw in self._payload:
                row = self._prepare(raw)
                if self.table_key == "notification_push_settings":
                    if any(existing.get("id") == row.get("id") for existing in rows):
                        raise RuntimeError("duplicate key value violates unique constraint")
                rows.append(row)
                inserted.append(deepcopy(row))
            return _Result(inserted)
        if self._op == "upsert":
            conflict_cols = [col.strip() for col in str(self._conflict or "").split(",") if col.strip()]
            saved = []
            for raw in self._payload:
                row = deepcopy(raw)
                existing = None
                if conflict_cols:
                    for candidate in rows:
                        if all(candidate.get(col) == row.get(col) for col in conflict_cols):
                            existing = candidate
                            break
                if existing is not None:
                    existing.update(row)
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
                    updated.append(deepcopy(row))
            return _Result(updated)
        if self._op == "delete":
            self.db.tables[self.table_key] = [row for row in rows if not self._matches(row)]
            return _Result([])

        matched = [deepcopy(row) for row in rows if self._matches(row)]
        total = len(matched)
        if self._order:
            matched.sort(
                key=lambda row: (
                    row.get(self._order) is None,
                    row.get(self._order) if row.get(self._order) is not None else "",
                ),
                reverse=self._order_desc,
            )
        if self._range is not None:
            start, end = self._range
            matched = matched[start : end + 1]
        if self._limit is not None:
            matched = matched[: self._limit]
        if self.table_key == "notification_recipients" and "notification_campaigns" in str(self._select or ""):
            campaigns = {row.get("id"): row for row in self.db.tables.get("notification_campaigns", [])}
            for row in matched:
                campaign = campaigns.get(row.get("notification_id")) or {}
                row["notification_campaigns"] = {
                    key: campaign.get(key)
                    for key in ("title", "body", "priority", "action_url", "published_at", "created_by_name")
                }
        return _Result(matched, total if self._count_mode == "exact" else None)


class _Schema:
    def __init__(self, db, schema):
        self.db = db
        self.schema = schema

    def table(self, name):
        return _Query(self.db, f"{self.schema}.{name}")


class FakeClient:
    def __init__(self):
        self.tables = {}

    def table(self, name):
        return _Query(self, name)

    def schema(self, name):
        return _Schema(self, name)


class FakeGateway:
    def __init__(self, results=None):
        self.calls = []
        self._results = list(results or [])

    def send(self, subscription, payload, *, urgency="normal", ttl=3600, keys):
        self.calls.append(
            {
                "subscription": dict(subscription),
                "payload": deepcopy(payload),
                "urgency": urgency,
                "ttl": ttl,
                "keys": keys,
            }
        )
        if self._results:
            result = self._results.pop(0)
            return result(subscription, payload) if callable(result) else result
        return push.PushResult(ok=True, status_code=201)


def seed_client() -> FakeClient:
    client = FakeClient()
    client.tables["profiles"] = [
        {"id": ADMIN, "full_name": "Asha Admin", "display_name": "", "email": "admin@school.test", "is_active": True},
        {"id": TEACHER, "full_name": "Tina Teacher", "display_name": "", "email": "teacher@school.test", "is_active": True},
        {"id": STUDENT, "full_name": "Sam Student", "display_name": "", "email": "student@school.test", "is_active": True},
        {"id": PARENT, "full_name": "Pia Parent", "display_name": "", "email": "parent@school.test", "is_active": True},
    ]
    client.tables["school_memberships"] = [
        {
            "id": "m-admin",
            "school_id": SCHOOL,
            "profile_id": ADMIN,
            "is_active": True,
            "status": "active",
            "roles": [{"role_key": "school_admin", "metadata": {}, "is_active": True}],
        },
        {
            "id": "m-teacher",
            "school_id": SCHOOL,
            "profile_id": TEACHER,
            "is_active": True,
            "status": "active",
            "roles": [{"role_key": "managed_1", "metadata": {"role_key": "teacher"}, "is_active": True}],
        },
    ]
    client.tables["students"] = [
        {
            "id": STUDENT_ROW,
            "school_id": SCHOOL,
            "profile_id": STUDENT,
            "full_name": "Sam Student",
            "batch_id": BATCH,
            "is_active": True,
        }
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
            "id": "sg-1",
            "school_id": SCHOOL,
            "student_id": STUDENT_ROW,
            "guardian_id": GUARDIAN_ROW,
            "can_receive_notifications": True,
        }
    ]
    client.tables["batches"] = [
        {"id": BATCH, "school_id": SCHOOL, "name": "Batch A", "batch_code": "A", "is_active": True}
    ]
    return client


def add_subscription(client, profile_id, suffix):
    return service.save_push_subscription(
        SCHOOL,
        profile_id,
        {
            "endpoint": f"https://fcm.googleapis.com/fcm/send/{suffix}",
            "keys": {"p256dh": P256DH, "auth": AUTH},
            "device_label": "Test device",
        },
        client=client,
    )


def make_campaign(client, **overrides):
    payload = {
        "title": "School notice",
        "body": "Please read this notice.",
        "category": "general",
        "priority": "normal",
        "audience": {"scope": "school"},
    }
    payload.update(overrides)
    return service.create_campaign(SCHOOL, payload, actor=ACTOR, client=client)


@pytest.fixture(autouse=True)
def _isolated(monkeypatch):
    monkeypatch.setattr(cfg, "read_env_value", lambda key: "")
    service.reset_rate_limits()
    service.reset_scheduler_state()
    yield
    service.reset_rate_limits()
    service.reset_scheduler_state()


# ── tests ─────────────────────────────────────────────────────────────────────

def test_publish_creates_inbox_and_delivers_push():
    client = seed_client()
    gateway = FakeGateway()
    add_subscription(client, STUDENT, "student-device")
    service.update_preferences(
        SCHOOL,
        TEACHER,
        [{"category": "general", "in_app_enabled": True, "push_enabled": False}],
        client=client,
    )

    campaign = make_campaign(client, title="School closed", action_url="/notifications")
    assert campaign["status"] == "draft"
    published = service.publish_campaign(SCHOOL, campaign["id"], actor=ACTOR, client=client, gateway=gateway)
    assert published["status"] == "published"
    assert published["recipient_count"] == 4
    assert published["push_sent_count"] == 1
    assert published["push_failed_count"] == 0
    assert published["published_at"]

    assert len(gateway.calls) == 1
    call = gateway.calls[0]
    assert call["subscription"]["profile_id"] == STUDENT
    assert call["payload"]["title"] == "School closed"
    assert call["payload"]["data"]["notification_id"] == campaign["id"]
    assert call["payload"]["data"]["url"] == "/notifications"
    assert call["urgency"] == "normal"

    for profile in (ADMIN, TEACHER, STUDENT, PARENT):
        inbox = service.list_inbox(SCHOOL, profile, client=client)
        assert len(inbox["items"]) == 1
        assert inbox["unread_count"] == 1
        item = inbox["items"][0]
        assert item["title"] == "School closed"
        assert item["is_read"] is False
        assert item["sender_name"] == "Asha Admin"
        assert item["action_url"] == "/notifications"

    logs = client.tables["notification_delivery_logs"]
    teacher_push = [row for row in logs if row["profile_id"] == TEACHER and row["channel"] == "web_push"]
    assert teacher_push and teacher_push[0]["status"] == "skipped"
    admin_push = [row for row in logs if row["profile_id"] == ADMIN and row["channel"] == "web_push"]
    assert admin_push[0]["status"] == "skipped" and "No active push subscription" in admin_push[0]["error"]
    student_push = [row for row in logs if row["profile_id"] == STUDENT and row["channel"] == "web_push"]
    assert student_push[0]["status"] == "sent" and student_push[0]["delivered_at"]

    student_item = service.list_inbox(SCHOOL, STUDENT, client=client)["items"][0]
    read = service.mark_read(SCHOOL, STUDENT, student_item["id"], client=client)
    assert read["is_read"] is True and read["unread_count"] == 0
    with pytest.raises(HTTPException) as error:
        service.mark_read(SCHOOL, TEACHER, student_item["id"], client=client)
    assert error.value.status_code == 404
    assert len(service.list_inbox(SCHOOL, TEACHER, client=client, unread_only=True)["items"]) == 1
    marked = service.mark_all_read(SCHOOL, TEACHER, client=client)
    assert marked["updated"] == 1 and marked["unread_count"] == 0
    assert service.get_unread_count(SCHOOL, STUDENT, client=client)["unread_count"] == 0

    # Publishing a second time is rejected and does not create duplicate rows.
    with pytest.raises(HTTPException) as error:
        service.publish_campaign(SCHOOL, campaign["id"], actor=ACTOR, client=client, gateway=gateway)
    assert error.value.status_code == 409
    assert len(client.tables["notification_campaigns"]) == 1


def test_urgent_and_emergency_bypass_preferences_and_preferences_api():
    client = seed_client()
    gateway = FakeGateway()
    add_subscription(client, TEACHER, "teacher-device")
    add_subscription(client, ADMIN, "admin-device")
    service.update_preferences(
        SCHOOL,
        TEACHER,
        [{"category": "general", "in_app_enabled": False, "push_enabled": False}],
        client=client,
    )

    normal = make_campaign(client, title="Normal notice")
    published = service.publish_campaign(SCHOOL, normal["id"], actor=ACTOR, client=client, gateway=gateway)
    assert published["recipient_count"] == 3
    assert service.list_inbox(SCHOOL, TEACHER, client=client)["items"] == []
    assert len(gateway.calls) == 1

    urgent = make_campaign(client, title="Urgent notice", priority="urgent")
    published_urgent = service.publish_campaign(
        SCHOOL, urgent["id"], actor=ACTOR, client=client, gateway=gateway
    )
    assert published_urgent["recipient_count"] == 4
    assert published_urgent["push_sent_count"] == 2
    assert len(gateway.calls) == 3
    assert all(call["urgency"] == "high" for call in gateway.calls[1:])
    teacher_recipient = [
        row for row in client.tables["notification_recipients"] if row["profile_id"] == TEACHER
    ][-1]
    assert teacher_recipient["in_app_enabled"] is True and teacher_recipient["push_enabled"] is True

    emergency = make_campaign(client, title="Emergency", category="emergency")
    published_emergency = service.publish_campaign(
        SCHOOL, emergency["id"], actor=ACTOR, client=client, gateway=gateway
    )
    assert published_emergency["recipient_count"] == 4
    assert published_emergency["push_sent_count"] == 2

    preferences = service.get_preferences(SCHOOL, TEACHER, client=client)["preferences"]
    assert [item["category"] for item in preferences] == list(cfg.CATEGORIES)
    general = next(item for item in preferences if item["category"] == "general")
    assert general["in_app_enabled"] is False and general["push_enabled"] is False
    emergency_pref = next(item for item in preferences if item["category"] == "emergency")
    assert emergency_pref["locked"] is True and emergency_pref["in_app_enabled"] and emergency_pref["push_enabled"]

    updated = service.update_preferences(
        SCHOOL,
        TEACHER,
        [{"category": "emergency", "in_app_enabled": False, "push_enabled": False}],
        client=client,
    )
    emergency_pref = next(item for item in updated["preferences"] if item["category"] == "emergency")
    assert emergency_pref["in_app_enabled"] and emergency_pref["push_enabled"]
    with pytest.raises(HTTPException) as error:
        service.update_preferences(SCHOOL, TEACHER, [], client=client)
    assert error.value.status_code == 400

    # Turning the category off for everyone blocks a non-urgent notification.
    rows = []
    for profile in (ADMIN, TEACHER, STUDENT, PARENT):
        rows.append(
            {
                "school_id": SCHOOL,
                "profile_id": profile,
                "category": "general",
                "in_app_enabled": False,
                "push_enabled": False,
            }
        )
    repository.upsert_preferences(client, rows)
    blocked = make_campaign(client, title="Blocked")
    with pytest.raises(HTTPException) as error:
        service.publish_campaign(SCHOOL, blocked["id"], actor=ACTOR, client=client, gateway=gateway)
    assert error.value.status_code == 400
    assert repository.get_campaign(client, SCHOOL, blocked["id"])["status"] == "draft"


def test_audience_scopes_and_validation():
    client = seed_client()
    from app.modules.notifications import audience as audience_service

    school_all = audience_service.resolve_audience(
        client, SCHOOL, rules.normalize_audience({"scope": "school"})
    )
    assert [item["profile_id"] for item in school_all] == sorted([ADMIN, TEACHER, STUDENT, PARENT])
    roles_map = {item["profile_id"]: item["role_key"] for item in school_all}
    assert roles_map[ADMIN] == "school_admin" and roles_map[TEACHER] == "teacher"
    assert roles_map[STUDENT] == "student" and roles_map[PARENT] == "parent"

    teachers = audience_service.resolve_audience(
        client, SCHOOL, rules.normalize_audience({"scope": "roles", "roles": ["teacher"]})
    )
    assert [item["profile_id"] for item in teachers] == [TEACHER]

    parents = audience_service.resolve_audience(
        client, SCHOOL, rules.normalize_audience({"scope": "roles", "roles": ["parent"]})
    )
    assert [item["profile_id"] for item in parents] == [PARENT]

    in_batch = audience_service.resolve_audience(
        client, SCHOOL, rules.normalize_audience({"scope": "batches", "batch_ids": [BATCH]})
    )
    assert [item["profile_id"] for item in in_batch] == sorted([STUDENT, PARENT])
    assert {item["role_key"] for item in in_batch} == {"student", "parent"}

    chosen = audience_service.resolve_audience(
        client,
        SCHOOL,
        rules.normalize_audience({"scope": "users", "profile_ids": [PARENT, STUDENT]}),
    )
    assert [item["profile_id"] for item in chosen] == sorted([STUDENT, PARENT])

    with pytest.raises(HTTPException) as error:
        audience_service.resolve_audience(
            client,
            SCHOOL,
            rules.normalize_audience({"scope": "users", "profile_ids": [str(uuid.uuid4())]}),
        )
    assert error.value.status_code == 400
    with pytest.raises(HTTPException) as error:
        audience_service.resolve_audience(
            client,
            SCHOOL,
            rules.normalize_audience({"scope": "batches", "batch_ids": [str(uuid.uuid4())]}),
        )
    assert error.value.status_code == 400

    # Inactive profiles are not recipients.
    client.tables["profiles"].append(
        {"id": INACTIVE, "full_name": "Inactive User", "display_name": "", "email": "x@school.test", "is_active": False}
    )
    client.tables["school_memberships"].append(
        {
            "id": "m-inactive",
            "school_id": SCHOOL,
            "profile_id": INACTIVE,
            "is_active": True,
            "status": "active",
            "roles": [{"role_key": "teacher", "metadata": {}, "is_active": True}],
        }
    )
    still = audience_service.resolve_audience(client, SCHOOL, rules.normalize_audience({"scope": "school"}))
    assert INACTIVE not in {item["profile_id"] for item in still}

    # Guardian who cannot receive notifications is skipped.
    client.tables["academic.student_guardians"][0]["can_receive_notifications"] = False
    without_parent = audience_service.resolve_audience(
        client, SCHOOL, rules.normalize_audience({"scope": "batches", "batch_ids": [BATCH]})
    )
    assert [item["profile_id"] for item in without_parent] == [STUDENT]


def test_campaign_states_schedule_update_cancel_and_due_processing():
    client = seed_client()
    gateway = FakeGateway()
    add_subscription(client, STUDENT, "student-device")

    future = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    scheduled = make_campaign(client, title="Later", scheduled_for=future)
    assert scheduled["status"] == "scheduled" and scheduled["scheduled_for"]

    edited = service.update_campaign(
        SCHOOL,
        scheduled["id"],
        {"title": "Later edited"},
        actor=ACTOR,
        client=client,
    )
    assert edited["title"] == "Later edited" and edited["status"] == "scheduled"

    draft_again = service.update_campaign(
        SCHOOL,
        scheduled["id"],
        {"clear_schedule": True},
        actor=ACTOR,
        client=client,
    )
    assert draft_again["status"] == "draft" and draft_again["scheduled_for"] is None

    past = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    rescheduled = service.update_campaign(
        SCHOOL,
        scheduled["id"],
        {"scheduled_for": past},
        actor=ACTOR,
        client=client,
    )
    assert rescheduled["status"] == "scheduled"

    result = service.process_due_notifications(client=client, gateway=gateway)
    assert scheduled["id"] in result["published"]
    assert repository.get_campaign(client, SCHOOL, scheduled["id"])["status"] == "published"
    assert len(gateway.calls) == 1

    published = repository.get_campaign(client, SCHOOL, scheduled["id"])
    with pytest.raises(HTTPException) as error:
        service.update_campaign(SCHOOL, published["id"], {"title": "No"}, actor=ACTOR, client=client)
    assert error.value.status_code == 409
    with pytest.raises(HTTPException) as error:
        service.cancel_campaign(SCHOOL, published["id"], actor=ACTOR, client=client)
    assert error.value.status_code == 409
    with pytest.raises(HTTPException) as error:
        service.publish_campaign(SCHOOL, published["id"], actor=ACTOR, client=client, gateway=gateway)
    assert error.value.status_code == 409

    draft = make_campaign(client, title="Draft to cancel")
    with pytest.raises(HTTPException) as error:
        service.retry_campaign(SCHOOL, draft["id"], actor=ACTOR, client=client, gateway=gateway)
    assert error.value.status_code == 409
    cancelled = service.cancel_campaign(SCHOOL, draft["id"], actor=ACTOR, client=client)
    assert cancelled["status"] == "cancelled" and cancelled["cancelled_at"]
    with pytest.raises(HTTPException) as error:
        service.publish_campaign(SCHOOL, draft["id"], actor=ACTOR, client=client, gateway=gateway)
    assert error.value.status_code == 409

    with pytest.raises(HTTPException) as error:
        make_campaign(client, category="spam")
    assert error.value.status_code == 400
    with pytest.raises(HTTPException) as error:
        make_campaign(client, audience={"scope": "users", "profile_ids": []})
    assert error.value.status_code == 400
    with pytest.raises(HTTPException) as error:
        service.get_campaign(SCHOOL, "not-a-uuid", client=client)
    assert error.value.status_code == 404

    listed = service.list_campaigns(SCHOOL, client=client)
    assert listed["items"] and listed["items"][0]["school_id"] == SCHOOL
    with pytest.raises(HTTPException) as error:
        service.list_campaigns(SCHOOL, status_filter="weird", client=client)
    assert error.value.status_code == 400

    options = service.audience_options(SCHOOL, client=client)
    assert "teacher" in options["roles"] and "student" in options["roles"]
    assert options["batches"][0]["id"] == BATCH
    assert options["categories"] == list(cfg.CATEGORIES)


def test_push_failure_retry_and_gone_deactivation():
    client = seed_client()
    failing_gateway = FakeGateway(
        [
            push.PushResult(ok=False, status_code=500, error="Push service returned HTTP 500", gone=False),
            push.PushResult(ok=True, status_code=201),
        ]
    )
    add_subscription(client, STUDENT, "student-device")

    campaign = make_campaign(client, title="Fee reminder", category="fees")
    published = service.publish_campaign(
        SCHOOL, campaign["id"], actor=ACTOR, client=client, gateway=failing_gateway
    )
    assert published["push_sent_count"] == 0 and published["push_failed_count"] == 1

    subscription = client.tables["notification_push_subscriptions"][0]
    assert subscription["is_active"] is True and subscription["failure_count"] == 1
    failed_log = next(
        row
        for row in client.tables["notification_delivery_logs"]
        if row["channel"] == "web_push" and row["profile_id"] == STUDENT
    )
    assert failed_log["status"] == "failed" and "500" in failed_log["error"]
    assert failed_log["attempt_count"] == 1

    retried = service.retry_campaign(
        SCHOOL, campaign["id"], actor=ACTOR, client=client, gateway=failing_gateway
    )
    assert retried["status"] == "published"
    assert retried["retry_result"]["sent"] == 1 and retried["retry_result"]["failed"] == 0
    assert retried["push_sent_count"] == 1 and retried["push_failed_count"] == 0
    assert subscription["failure_count"] == 0 and subscription["last_success_at"]
    assert len(failing_gateway.calls) == 2

    gone_gateway = FakeGateway([push.PushResult(ok=False, status_code=410, error="Push service returned HTTP 410", gone=True)])
    second = make_campaign(client, title="Gone device")
    published_gone = service.publish_campaign(
        SCHOOL, second["id"], actor=ACTOR, client=client, gateway=gone_gateway
    )
    assert published_gone["push_failed_count"] == 1
    assert subscription["is_active"] is False


def test_push_subscriptions_validation_pruning_and_unsubscribe():
    client = seed_client()
    invalid_endpoint = "https://evil.example/push"
    with pytest.raises(HTTPException) as error:
        service.save_push_subscription(
            SCHOOL,
            STUDENT,
            {"endpoint": invalid_endpoint, "keys": {"p256dh": P256DH, "auth": AUTH}},
            client=client,
        )
    assert error.value.status_code == 400
    with pytest.raises(HTTPException) as error:
        service.save_push_subscription(
            SCHOOL,
            STUDENT,
            {
                "endpoint": "https://fcm.googleapis.com/fcm/send/abc",
                "keys": {"p256dh": "bad", "auth": AUTH},
            },
            client=client,
        )
    assert error.value.status_code == 400
    with pytest.raises(HTTPException) as error:
        service.save_push_subscription(
            SCHOOL,
            "",
            {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": P256DH, "auth": AUTH}},
            client=client,
        )
    assert error.value.status_code == 403

    first = add_subscription(client, STUDENT, "device-1")
    assert first["subscription"]["is_active"] is True and first["subscription_count"] == 1
    saved = add_subscription(client, STUDENT, "device-2")
    assert saved["subscription_count"] == 2

    # Re-registering the same endpoint keeps one row.
    again = add_subscription(client, STUDENT, "device-1")
    assert again["subscription_count"] == 2

    # Another user cannot deactivate someone else's endpoint.
    other = service.remove_push_subscription(
        SCHOOL, TEACHER, "https://fcm.googleapis.com/fcm/send/device-1", client=client
    )
    assert other["unsubscribed"] is False
    removed = service.remove_push_subscription(
        SCHOOL, STUDENT, "https://fcm.googleapis.com/fcm/send/device-1", client=client
    )
    assert removed["unsubscribed"] is True
    inactive = [
        row
        for row in client.tables["notification_push_subscriptions"]
        if row["endpoint"].endswith("/device-1")
    ][0]
    assert inactive["is_active"] is False

    # Only ten active subscriptions per user are kept.
    for index in range(12):
        add_subscription(client, PARENT, f"parent-{index}")
    active_parent = [
        row
        for row in client.tables["notification_push_subscriptions"]
        if row["profile_id"] == PARENT and row["is_active"]
    ]
    assert len(active_parent) == cfg.MAX_PUSH_SUBSCRIPTIONS_PER_USER

    # VAPID public key is generated once and persisted.
    public_key = service.get_push_public_key(client=client)
    assert len(rules.b64url_decode(public_key["public_key"])) == 65
    again_key = service.get_push_public_key(client=client)
    assert again_key["public_key"] == public_key["public_key"]
    assert len(client.tables["notification_push_settings"]) == 1


def test_events_are_idempotent_and_validate_input():
    client = seed_client()
    gateway = FakeGateway()
    add_subscription(client, STUDENT, "student-device")

    payload = {
        "event_type": "fee.reminder",
        "idempotency_key": "fee-2027-01-sam",
        "payload": {
            "student_name": "Sam",
            "amount": "500",
            "due_date": "2027-01-10",
            "profile_ids": [STUDENT],
        },
    }
    first = events.ingest_event(SCHOOL, payload, actor=ACTOR, client=client, gateway=gateway)
    assert first["duplicate"] is False
    assert first["event"]["status"] == "processed"
    assert first["notification"]["status"] == "published"
    assert first["notification"]["recipient_count"] == 1
    assert first["notification"]["title"] == "Fee payment reminder"
    assert first["notification"]["push_sent_count"] == 1
    assert "Sam" in first["notification"]["body"]

    second = events.ingest_event(SCHOOL, payload, actor=ACTOR, client=client, gateway=gateway)
    assert second["duplicate"] is True and second["notification"] is None
    assert second["event"]["id"] == first["event"]["id"]
    assert len(client.tables["notification_campaigns"]) == 1
    assert len(gateway.calls) == 1

    with pytest.raises(HTTPException) as error:
        events.ingest_event(
            SCHOOL,
            {"event_type": "fee.reminder", "idempotency_key": "no-audience", "payload": {"student_name": "Sam"}},
            actor=ACTOR,
            client=client,
            gateway=gateway,
        )
    assert error.value.status_code == 400
    failed = repository.get_event(client, SCHOOL, "no-audience")
    assert failed["status"] == "failed"

    with pytest.raises(HTTPException) as error:
        events.ingest_event(
            SCHOOL,
            {"event_type": "unknown.event", "idempotency_key": "unknown-1", "payload": {"profile_ids": [STUDENT]}},
            actor=ACTOR,
            client=client,
            gateway=gateway,
        )
    assert error.value.status_code == 400
    assert repository.get_event(client, SCHOOL, "unknown-1")["status"] == "failed"

    with pytest.raises(HTTPException) as error:
        events.ingest_event(
            SCHOOL,
            {"event_type": "meeting.scheduled", "idempotency_key": "", "payload": {}},
            actor=ACTOR,
            client=client,
            gateway=gateway,
        )
    assert error.value.status_code == 400


def test_templates_audit_and_rate_limit():
    client = seed_client()
    created = service.create_template(
        SCHOOL,
        {
            "name": "Holiday notice",
            "category": "events",
            "priority": "normal",
            "title": "Holiday",
            "body": "School is closed tomorrow.",
            "action_url": "/notifications",
        },
        actor=ACTOR,
        client=client,
    )
    assert created["name"] == "Holiday notice" and created["category"] == "events"
    listed = service.list_templates(SCHOOL, client=client)
    assert len(listed["items"]) == 1
    with pytest.raises(HTTPException) as error:
        service.create_template(
            SCHOOL,
            {
                "name": " holiday NOTICE ",
                "category": "general",
                "priority": "normal",
                "title": "x",
                "body": "y",
            },
            actor=ACTOR,
            client=client,
        )
    assert error.value.status_code == 409
    updated = service.update_template(
        SCHOOL,
        created["id"],
        {"title": "Holiday tomorrow"},
        actor=ACTOR,
        client=client,
    )
    assert updated["title"] == "Holiday tomorrow"
    with pytest.raises(HTTPException) as error:
        service.update_template(SCHOOL, "not-a-uuid", {"title": "x"}, actor=ACTOR, client=client)
    assert error.value.status_code == 404
    with pytest.raises(HTTPException) as error:
        service.create_template(
            SCHOOL,
            {"name": "", "category": "general", "priority": "normal", "title": "x", "body": "y"},
            actor=ACTOR,
            client=client,
        )
    assert error.value.status_code == 400

    campaign = make_campaign(client)
    service.publish_campaign(SCHOOL, campaign["id"], actor=ACTOR, client=client, gateway=FakeGateway())
    audit = service.list_audit_logs(SCHOOL, client=client)
    actions = [row["action"] for row in audit["items"]]
    assert "campaign.created" in actions and "campaign.published" in actions
    assert "template.created" in actions and "template.updated" in actions
    filtered = service.list_audit_logs(SCHOOL, action="campaign.published", client=client)
    assert len(filtered["items"]) == 1 and filtered["items"][0]["target_id"] == campaign["id"]

    limit, _window = cfg.RATE_LIMITS["subscription"]
    for _ in range(limit):
        service.check_rate_limit("subscription", "limit-test")
    with pytest.raises(HTTPException) as error:
        service.check_rate_limit("subscription", "limit-test")
    assert error.value.status_code == 429
    service.reset_rate_limits()
    service.check_rate_limit("subscription", "limit-test")


def test_authorization_helper_smoke():
    user = type("U", (), {"role": None, "role_key": "teacher", "permissions": ""})()
    assert authz.can_manage_notifications(user) is False
    user.permissions = "settings"
    assert authz.can_manage_notifications(user) is True
