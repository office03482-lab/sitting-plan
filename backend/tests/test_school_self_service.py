"""School self-service: cleared fields stay cleared, domains can be removed, attendance rules are live."""
from app.services import school_self_service as ss


class _Resp:
    def __init__(self, data):
        self.data = data


class _Table:
    """Records update() payloads; select chains return the given rows."""

    def __init__(self, rows=None, sink=None):
        self.rows = rows or []
        self.sink = sink if sink is not None else []

    def select(self, *_a, **_k):
        return self

    def update(self, payload):
        self.sink.append(payload)
        return self

    def eq(self, *_a):
        return self

    def limit(self, *_a):
        return self

    def execute(self):
        return _Resp(self.rows)


SCHOOL = {
    "id": "s",
    "name": "Aspire",
    "contact_email": "old@school.test",
    "contact_phone": "999",
    "timezone": "Asia/Kolkata",
    "metadata": {"app_settings": {"website": "https://old.test", "address": "Old road"}, "branding": {}},
}


def test_a_field_cleared_in_branding_is_cleared_on_the_school_too(monkeypatch):
    writes = []
    monkeypatch.setattr(ss, "_load_school_row", lambda _sid: dict(SCHOOL))
    monkeypatch.setattr(ss, "_public_table", lambda _name: _Table(sink=writes))

    # The merged branding still carries the old values (they come from the school row);
    # the admin sent website and email empty.
    shown = {"school_name": "Aspire", "website": "https://old.test", "address": "Old road", "email": "old@school.test", "phone": "999"}
    ss._sync_school_row("s", branding=shown, preferences={}, sent={"website": "", "email": "", "address": "Old road"})

    saved = writes[-1]
    assert saved["metadata"]["app_settings"]["website"] == ""
    assert saved["metadata"]["app_settings"]["address"] == "Old road"
    assert saved["contact_email"] is None
    assert saved["contact_phone"] == "999"  # not sent, so kept


def test_without_sent_fields_the_old_values_are_kept(monkeypatch):
    writes = []
    monkeypatch.setattr(ss, "_load_school_row", lambda _sid: dict(SCHOOL))
    monkeypatch.setattr(ss, "_public_table", lambda _name: _Table(sink=writes))
    ss._sync_school_row("s", branding={"school_name": "Aspire", "email": ""}, preferences={})
    assert writes[-1]["contact_email"] == "old@school.test"


def test_removing_the_domain_stops_it_naming_the_school(monkeypatch):
    writes = []
    school = {**SCHOOL, "metadata": {"school_domain": "portal.old.test"}}
    monkeypatch.setattr(ss, "_update_profile_section", lambda *_a, **_k: {})
    monkeypatch.setattr(ss, "_load_school_row", lambda _sid: dict(school))
    monkeypatch.setattr(ss, "_public_table", lambda _name: _Table(sink=writes))
    monkeypatch.setattr(ss, "get_school_self_service_profile", lambda *_a, **_k: {})

    ss.update_school_domain_settings("s", {"custom_domain": "", "subdomain": ""}, actor_profile_id=None)
    assert writes[-1]["metadata"]["school_domain"] is None


def test_portal_settings_show_the_attendance_settings_in_use(monkeypatch):
    live = [{"minimum_attendance_threshold": 80, "working_hours_start": "08:30:00", "working_hours_end": "15:00:00"}]
    monkeypatch.setattr(ss, "_schema_table", lambda *_a: _Table(rows=live))
    rules = ss._with_live_attendance_settings("s", {"minimum_attendance_threshold": 75})
    assert rules == {"minimum_attendance_threshold": 80, "working_hours_start": "08:30", "working_hours_end": "15:00"}

    monkeypatch.setattr(ss, "_schema_table", lambda *_a: _Table(rows=[]))
    assert ss._with_live_attendance_settings("s", {"minimum_attendance_threshold": 75}) == {"minimum_attendance_threshold": 75}
