"""About Us page: saved per school, safe links only, school details read from Branding."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from app.schemas.school_self_service import SchoolAboutPayload
from app.services import school_about


class _Query:
    def __init__(self, store: "_Store", table: str):
        self.store = store
        self.table = table
        self.filters: dict[str, Any] = {}
        self.op = "select"
        self.values: dict[str, Any] = {}

    def select(self, *_a, **_k):
        self.op = "select"
        return self

    def update(self, values):
        self.op = "update"
        self.values = values
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def limit(self, *_a):
        return self

    def execute(self):
        rows = self.store.tables.setdefault(self.table, [])
        matched = [row for row in rows if all(row.get(k) == v for k, v in self.filters.items())]
        self.store.calls.append((self.table, self.op, dict(self.filters)))
        if self.op == "update":
            for row in matched:
                row.update(self.values)

        class _R:
            data = [dict(row) for row in matched]

        return _R()


class _Store:
    def __init__(self):
        self.tables: dict[str, list[dict[str, Any]]] = {
            "school_self_service_profiles": [
                {"school_id": "A", "metadata": {}, "branding": {"tagline": "Learn well"}},
                {"school_id": "B", "metadata": {"about": {"introduction": "School B intro"}}, "branding": {}},
            ]
        }
        self.calls: list[tuple[str, str, dict[str, Any]]] = []


@pytest.fixture
def store(monkeypatch):
    s = _Store()
    sss = school_about.sss
    monkeypatch.setattr(sss, "_public_table", lambda name: _Query(s, name))
    monkeypatch.setattr(
        sss,
        "_upsert_profile_row",
        lambda school_id, actor_profile_id=None: next(
            dict(r) for r in s.tables["school_self_service_profiles"] if r["school_id"] == school_id
        ),
    )
    monkeypatch.setattr(
        sss,
        "_load_school_row",
        lambda school_id: {"id": school_id, "name": f"School {school_id}", "contact_phone": "9800000000", "metadata": {}},
    )
    monkeypatch.setattr(sss, "_list_assets", lambda school_id: [])
    monkeypatch.setattr(sss, "_record_audit", lambda *a, **k: None)
    return s


def test_new_school_gets_empty_page_with_every_part_shown(store):
    data = school_about.get_about("A")
    assert data["about"]["introduction"] == ""
    assert all(data["about"]["show"].values())
    assert data["school"]["school_name"] == "School A"
    assert data["school"]["tagline"] == "Learn well"
    assert data["school"]["phone"] == "9800000000"


def test_saving_one_school_never_touches_another(store):
    school_about.update_about("A", {"introduction": "School A intro", "facilities": ["Library", " ", "Lab"]}, actor_profile_id="p1")
    assert school_about.get_about("A")["about"]["introduction"] == "School A intro"
    assert school_about.get_about("A")["about"]["facilities"] == ["Library", "Lab"]
    assert school_about.get_about("B")["about"]["introduction"] == "School B intro"
    updates = [c for c in store.calls if c[1] == "update"]
    assert updates and all(c[2].get("school_id") == "A" for c in updates)


def test_saving_part_of_the_page_keeps_the_rest(store):
    school_about.update_about("B", {"vision": "Every child reads"}, actor_profile_id=None)
    about = school_about.get_about("B")["about"]
    assert about["introduction"] == "School B intro"
    assert about["vision"] == "Every child reads"


def test_hidden_parts_are_remembered(store):
    school_about.update_about("A", {"show": {"gallery": False, "social": False}}, actor_profile_id=None)
    show = school_about.get_about("A")["about"]["show"]
    assert show["gallery"] is False and show["social"] is False and show["introduction"] is True


def test_unknown_keys_are_not_saved(store):
    school_about.update_about("A", {"introduction": "Hi", "is_admin": True}, actor_profile_id=None)
    row = next(r for r in store.tables["school_self_service_profiles"] if r["school_id"] == "A")
    assert "is_admin" not in row["metadata"]["about"]


@pytest.mark.parametrize("bad", ["javascript:alert(1)", "data:text/html,hi", "ftp://x.com/a"])
def test_unsafe_links_are_refused(bad):
    with pytest.raises(ValidationError):
        SchoolAboutPayload(map_link=bad)
    with pytest.raises(ValidationError):
        SchoolAboutPayload(social={"facebook": bad})
    with pytest.raises(ValidationError):
        SchoolAboutPayload(gallery=[{"url": bad}])


def test_links_without_https_get_it_added():
    payload = SchoolAboutPayload(map_link="maps.google.com/?q=school", social={"instagram": "instagram.com/school"})
    assert payload.map_link == "https://maps.google.com/?q=school"
    assert payload.social.instagram == "https://instagram.com/school"


def test_short_whatsapp_number_is_refused():
    with pytest.raises(ValidationError):
        SchoolAboutPayload(social={"whatsapp": "12345"})
    assert SchoolAboutPayload(social={"whatsapp": "+91 98000 00000"}).social.whatsapp == "+91 98000 00000"
