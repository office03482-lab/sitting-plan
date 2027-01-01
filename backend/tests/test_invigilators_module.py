"""Invigilator module: UUID validation, duplicate reporting, and safe fallbacks."""
import pytest
from fastapi import HTTPException

from app.services import supabase_invigilators

SCHOOL_ID = "2a427cb2-4194-43ba-9e4a-f2558c508162"
ROOM_A = "6ac3e652-bf96-4732-a593-eb54667c476d"
ROOM_B = "6ae36d4a-80f2-4c09-a3e6-a41540f8c0b9"
INVIGILATOR_ID = "727a7090-69ec-4bdd-a30b-0fb351170ef0"
EXAM_ID = "0e1e9a3e-4d4e-4d7a-9f0e-6c8c1a2b3c4d"


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, db, table_name):
        self.db = db
        self.table_name = table_name
        self.mode = "select"
        self.payload = None
        self.filters = []
        self.limit_n = None

    def select(self, *_a, **_k):
        return self

    def eq(self, column, value):
        self.filters.append((column, "eq", value))
        return self

    def neq(self, column, value):
        self.filters.append((column, "neq", value))
        return self

    def in_(self, column, values):
        self.filters.append((column, "in", list(values)))
        return self

    def order(self, *_a, **_k):
        return self

    def range(self, *_a):
        return self

    def limit(self, n):
        self.limit_n = n
        return self

    def insert(self, row):
        self.mode = "insert"
        self.payload = row
        return self

    def update(self, payload):
        self.mode = "update"
        self.payload = payload
        return self

    def _matches(self, row):
        for column, op, value in self.filters:
            actual = row.get(column)
            if op == "eq" and str(actual) != str(value):
                return False
            if op == "neq" and str(actual) == str(value):
                return False
            if op == "in" and str(actual) not in {str(v) for v in value}:
                return False
        return True

    def execute(self):
        table = self.db.tables.setdefault(self.table_name, [])
        if self.mode == "insert":
            row = dict(self.payload)
            row.setdefault("id", self.db.next_id())
            table.append(row)
            self.db.queries.append((self.table_name, "insert", dict(row)))
            return _Result([row])
        if self.mode == "update":
            updated = []
            for row in table:
                if self._matches(row):
                    row.update(self.payload)
                    updated.append(dict(row))
            self.db.queries.append((self.table_name, "update", dict(self.payload)))
            return _Result(updated)
        rows = [dict(row) for row in table if self._matches(row)]
        if self.limit_n is not None:
            rows = rows[: self.limit_n]
        self.db.queries.append((self.table_name, "select", list(self.filters)))
        return _Result(rows)


class _FakeSupabase:
    def __init__(self, tables=None):
        self.tables = {
            name: [dict(row) for row in rows] for name, rows in (tables or {}).items()
        }
        self.queries = []
        self._id_seq = 0

    def next_id(self):
        self._id_seq += 1
        return f"00000000-0000-4000-8000-{self._id_seq:012d}"

    def table(self, name):
        return _Query(self, name)

    def schema(self, _name):
        return self


class _NoDb:
    def table(self, _name):
        raise AssertionError("database must not be queried for invalid input")

    def schema(self, _name):
        raise AssertionError("database must not be queried for invalid input")


def _base_tables():
    return {
        "rooms": [
            {"id": ROOM_A, "school_id": SCHOOL_ID, "name": "BLOCK A - 201"},
            {"id": ROOM_B, "school_id": SCHOOL_ID, "name": "ROOM 602"},
        ],
        "staff_members": [
            {
                "id": INVIGILATOR_ID,
                "school_id": SCHOOL_ID,
                "staff_type": "invigilator",
                "employee_code": "NT-727",
                "full_name": "Non Teaching Staff",
                "is_active": True,
            }
        ],
        "invigilator_assignments": [],
    }


@pytest.fixture(autouse=True)
def _stable_assignment_table(monkeypatch):
    monkeypatch.setattr(
        supabase_invigilators,
        "_preferred_invigilator_assignment_table",
        "invigilator_assignments",
    )


@pytest.mark.parametrize(
    "call",
    [
        lambda: supabase_invigilators.create_room_assignment(
            SCHOOL_ID, {"room_id": "abc", "invigilator_id": INVIGILATOR_ID}
        ),
        lambda: supabase_invigilators.create_room_assignment(
            SCHOOL_ID, {"room_id": ROOM_A, "invigilator_id": "not-a-uuid"}
        ),
        lambda: supabase_invigilators.create_room_assignment(
            SCHOOL_ID, {"room_id": ROOM_A, "invigilator_id": "727"}
        ),
        lambda: supabase_invigilators.create_room_assignment(
            SCHOOL_ID,
            {"room_id": ROOM_A, "invigilator_id": INVIGILATOR_ID, "exam_id": "exam-1"},
        ),
        lambda: supabase_invigilators.create_room_assignment(
            "nonexistent-school", {"room_id": ROOM_A, "invigilator_id": INVIGILATOR_ID}
        ),
        lambda: supabase_invigilators.get_invigilator(SCHOOL_ID, "not-a-uuid"),
        lambda: supabase_invigilators.get_room_assignments("nonexistent-school"),
        lambda: supabase_invigilators.get_room_assignments(SCHOOL_ID, room_id="abc"),
        lambda: supabase_invigilators.get_room_assignments(SCHOOL_ID, invigilator_id="727"),
        lambda: supabase_invigilators.get_room_invigilators(SCHOOL_ID, "abc"),
        lambda: supabase_invigilators.update_room_assignment(SCHOOL_ID, "bad-id", {"notes": "x"}),
        lambda: supabase_invigilators.delete_room_assignment(SCHOOL_ID, "bad-id"),
        lambda: supabase_invigilators.delete_all_room_assignments("bad-school"),
        lambda: supabase_invigilators.list_invigilators("bad-school"),
    ],
)
def test_malformed_uuids_return_400_before_hitting_the_database(monkeypatch, call):
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: _NoDb())
    with pytest.raises(HTTPException) as exc_info:
        call()
    assert exc_info.value.status_code == 400
    assert "valid UUID" in str(exc_info.value.detail)


def test_missing_required_ids_still_returns_400(monkeypatch):
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: _NoDb())
    with pytest.raises(HTTPException) as exc_info:
        supabase_invigilators.create_room_assignment(SCHOOL_ID, {"room_id": ROOM_A})
    assert exc_info.value.status_code == 400
    assert exc_info.value.detail == "room_id and invigilator_id are required"


def test_create_room_assignment_accepts_full_uuids(monkeypatch):
    db = _FakeSupabase(_base_tables())
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    created = supabase_invigilators.create_room_assignment(
        SCHOOL_ID,
        {
            "room_id": ROOM_A,
            "invigilator_id": INVIGILATOR_ID,
            "notes": "Main gate",
        },
    )

    assert created["room_id"] == ROOM_A
    assert created["invigilator_id"] == INVIGILATOR_ID
    assert created["notes"] == "Main gate"
    inserted = [
        row
        for name, op, row in db.queries
        if name == "invigilator_assignments" and op == "insert"
    ]
    assert len(inserted) == 1
    assert inserted[0]["staff_member_id"] == INVIGILATOR_ID
    assert inserted[0]["room_id"] == ROOM_A


def test_unknown_room_and_invigilator_return_404(monkeypatch):
    db = _FakeSupabase(_base_tables())
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    with pytest.raises(HTTPException) as room_exc:
        supabase_invigilators.create_room_assignment(
            SCHOOL_ID,
            {"room_id": "11111111-1111-4111-8111-111111111111", "invigilator_id": INVIGILATOR_ID},
        )
    assert room_exc.value.status_code == 404
    assert room_exc.value.detail == "Room not found"

    with pytest.raises(HTTPException) as inv_exc:
        supabase_invigilators.create_room_assignment(
            SCHOOL_ID,
            {"room_id": ROOM_A, "invigilator_id": "22222222-2222-4222-8222-222222222222"},
        )
    assert inv_exc.value.status_code == 404
    assert inv_exc.value.detail == "Invigilator not found"


def test_duplicate_assignment_reports_room_name_not_uuid(monkeypatch):
    tables = _base_tables()
    tables["invigilator_assignments"] = [
        {
            "id": "33333333-3333-4333-8333-333333333333",
            "school_id": SCHOOL_ID,
            "room_id": ROOM_A,
            "staff_member_id": INVIGILATOR_ID,
            "assignment_role": "invigilator",
            "is_active": True,
        }
    ]
    db = _FakeSupabase(tables)
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    with pytest.raises(HTTPException) as exc_info:
        supabase_invigilators.create_room_assignment(
            SCHOOL_ID, {"room_id": ROOM_B, "invigilator_id": INVIGILATOR_ID}
        )
    assert exc_info.value.status_code == 400
    assert exc_info.value.detail == "This invigilator is already assigned to room BLOCK A - 201"
    assert not [
        q for q in db.queries if q[0] == "invigilator_assignments" and q[1] == "insert"
    ]


def test_existing_assignment_in_same_room_can_be_updated(monkeypatch):
    tables = _base_tables()
    tables["invigilator_assignments"] = [
        {
            "id": "33333333-3333-4333-8333-333333333333",
            "school_id": SCHOOL_ID,
            "room_id": ROOM_A,
            "staff_member_id": INVIGILATOR_ID,
            "assignment_role": "invigilator",
            "notes": "Old",
            "is_active": True,
        }
    ]
    db = _FakeSupabase(tables)
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    updated = supabase_invigilators.create_room_assignment(
        SCHOOL_ID,
        {"room_id": ROOM_A, "invigilator_id": INVIGILATOR_ID, "notes": "Updated"},
    )
    assert updated["id"] == "33333333-3333-4333-8333-333333333333"
    assert updated["notes"] == "Updated"


def test_room_assignments_list_hydrates_relations(monkeypatch):
    tables = _base_tables()
    tables["invigilator_assignments"] = [
        {
            "id": "33333333-3333-4333-8333-333333333333",
            "school_id": SCHOOL_ID,
            "room_id": ROOM_A,
            "staff_member_id": INVIGILATOR_ID,
            "assignment_role": "invigilator",
            "is_active": True,
        }
    ]
    db = _FakeSupabase(tables)
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    rows = supabase_invigilators.get_room_assignments(SCHOOL_ID, room_id=ROOM_A)
    assert len(rows) == 1
    assert rows[0]["room"]["name"] == "BLOCK A - 201"
    assert rows[0]["invigilator"]["staff_id"] == "NT-727"


def test_missing_invigilator_returns_404(monkeypatch):
    db = _FakeSupabase(_base_tables())
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)
    with pytest.raises(HTTPException) as exc_info:
        supabase_invigilators.get_invigilator(
            SCHOOL_ID, "22222222-2222-4222-8222-222222222222"
        )
    assert exc_info.value.status_code == 404


def test_delete_assignments_route_is_not_shadowed_by_invigilator_route(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.middleware.tenant_context import TenantContext
    from app.routes import invigilators as invigilator_routes

    called = {}

    def fake_delete_all(school_id):
        called["delete_all"] = school_id
        return {"message": "All invigilator assignments removed successfully", "deleted_count": 2}

    def fake_delete_one(school_id, invigilator_id):
        called["delete_one"] = (school_id, invigilator_id)
        return {"message": "Invigilator deleted successfully"}

    monkeypatch.setattr(invigilator_routes, "delete_all_room_assignments", fake_delete_all)
    monkeypatch.setattr(invigilator_routes, "delete_invigilator", fake_delete_one)

    app = FastAPI()
    app.include_router(invigilator_routes.router)
    app.dependency_overrides[invigilator_routes.get_tenant_context] = lambda: TenantContext(
        school_id=SCHOOL_ID
    )
    client = TestClient(app)

    response = client.delete("/api/invigilators/assignments", params={"school_id": SCHOOL_ID})
    assert response.status_code == 200
    assert response.json()["deleted_count"] == 2
    assert called.get("delete_all") == SCHOOL_ID
    assert "delete_one" not in called

    response = client.delete(
        f"/api/invigilators/{INVIGILATOR_ID}", params={"school_id": SCHOOL_ID}
    )
    assert response.status_code == 200
    assert called.get("delete_one") == (SCHOOL_ID, INVIGILATOR_ID)


TEACHER_ID = "44444444-4444-4444-8444-444444444444"


def _tables_with_teacher():
    tables = _base_tables()
    tables["staff_members"].append(
        {
            "id": TEACHER_ID,
            "school_id": SCHOOL_ID,
            "staff_type": "teaching",
            "employee_code": "EMP2200050",
            "full_name": "Animesh Sharma",
            "department": "Physics",
            "designation": "Teacher",
            "is_active": True,
        }
    )
    return tables


def test_teaching_staff_can_be_assigned_and_is_hydrated(monkeypatch):
    db = _FakeSupabase(_tables_with_teacher())
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    created = supabase_invigilators.create_room_assignment(
        SCHOOL_ID, {"room_id": ROOM_A, "invigilator_id": TEACHER_ID}
    )
    assert created["invigilator_id"] == TEACHER_ID

    rows = supabase_invigilators.get_room_assignments(SCHOOL_ID, room_id=ROOM_A)
    assert rows[0]["invigilator_id"] == TEACHER_ID
    assert rows[0]["invigilator"]["name"] == "Animesh Sharma"
    assert rows[0]["invigilator"]["staff_id"] == "EMP2200050"


def test_create_invigilator_rejects_staff_id_used_by_teaching_staff(monkeypatch):
    db = _FakeSupabase(_tables_with_teacher())
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    with pytest.raises(HTTPException) as exc_info:
        supabase_invigilators.create_invigilator(
            SCHOOL_ID,
            {"staff_id": "EMP2200050", "name": "Duplicate Teacher"},
        )
    assert exc_info.value.status_code == 400
    assert "already exists" in str(exc_info.value.detail)
    assert not [
        q for q in db.queries if q[0] == "staff_members" and q[1] == "insert"
    ]


def test_update_invigilator_rejects_staff_id_used_by_teaching_staff(monkeypatch):
    db = _FakeSupabase(_tables_with_teacher())
    monkeypatch.setattr(supabase_invigilators, "get_supabase_admin_client", lambda: db)

    with pytest.raises(HTTPException) as exc_info:
        supabase_invigilators.update_invigilator(
            SCHOOL_ID, INVIGILATOR_ID, {"staff_id": "EMP2200050"}
        )
    assert exc_info.value.status_code == 400
    assert "already exists" in str(exc_info.value.detail)
    assert not [
        q for q in db.queries if q[0] == "staff_members" and q[1] == "update"
    ]

