"""Hostel allocation: bed labels are never shared, auto room fills rooms in natural order."""
import pytest
from fastapi import HTTPException

from app.services import supabase_hostel_requests as hostel
from app.services import supabase_hostels


class _Resp:
    def __init__(self, data):
        self.data = data


class _Query:
    """Filters rows of one in-memory table by the .eq() calls made on it."""

    def __init__(self, rows):
        self.rows = rows
        self.filters: list[tuple[str, object]] = []

    def select(self, *_a, **_k):
        return self

    def eq(self, column, value):
        self.filters.append((column, value))
        return self

    def order(self, *_a, **_k):
        return self

    def execute(self):
        return _Resp([row for row in self.rows if all(row.get(c) == v for c, v in self.filters)])


def _with_tables(monkeypatch, **tables):
    monkeypatch.setattr(hostel, "_table", lambda name: _Query(tables.get(name, [])))


def _allocation(bed, room="r1"):
    return {"school_id": "s", "hostel_room_id": room, "allocation_status": "active", "is_active": True, "bed_label": bed}


def test_the_lowest_free_bed_is_given(monkeypatch):
    # Bed 1 has left, Bed 2 is still taken: the next student gets Bed 1, not a second "Bed 2".
    _with_tables(monkeypatch, hostel_allocations=[_allocation("Bed 2")])
    assert hostel._next_free_bed_label("s", "r1") == "Bed 1"


def test_beds_of_other_rooms_and_ended_stays_do_not_count(monkeypatch):
    ended = {**_allocation("Bed 1"), "allocation_status": "moved", "is_active": False}
    _with_tables(monkeypatch, hostel_allocations=[ended, _allocation("Bed 1", room="r2"), _allocation("Bed 2")])
    assert hostel._next_free_bed_label("s", "r1") == "Bed 1"
    _with_tables(monkeypatch, hostel_allocations=[_allocation("Bed 1"), _allocation("Bed 2")])
    assert hostel._next_free_bed_label("s", "r1") == "Bed 3"


def _room(number, occupied, total=2):
    return {"id": number, "school_id": "s", "hostel_id": "h", "is_active": True, "room_number": number, "occupied_beds": occupied, "total_beds": total}


def test_auto_room_fills_rooms_in_natural_order(monkeypatch):
    rooms = [_room("Room 10", 0), _room("Room 2", 0), _room("Room 1", 2)]
    _with_tables(monkeypatch, hostel_rooms=rooms)
    # A text sort put "Room 10" before "Room 2".
    assert hostel._pick_room_or_raise("s", "h")["room_number"] == "Room 2"


def test_a_full_hostel_is_refused(monkeypatch):
    _with_tables(monkeypatch, hostel_rooms=[_room("Room 1", 2)])
    with pytest.raises(HTTPException) as error:
        hostel._pick_room_or_raise("s", "h")
    assert error.value.status_code == 400


# ---- Rooms: duplicate numbers, deleted rooms, bed counts ----


class _RoomTable:
    def __init__(self, rows):
        self.rows = rows
        self.inserted: list[dict] = []
        self.updated: list[dict] = []
        self._filters: list = []
        self._pending_update = None

    def schema(self, _n):
        return self

    def table(self, _n):
        self._filters = []
        self._pending_update = None
        return self

    def select(self, *_a, **_k):
        return self

    def eq(self, column, value):
        self._filters.append((column, value))
        return self

    def limit(self, _n):
        return self

    def insert(self, row):
        self.inserted.append(row)
        self._pending_update = ("insert", row)
        return self

    def update(self, data):
        self._pending_update = ("update", data)
        return self

    def execute(self):
        matching = [r for r in self.rows if all(r.get(c) == v for c, v in self._filters)]
        if self._pending_update and self._pending_update[0] == "insert":
            return _Resp([{**self._pending_update[1], "id": "new"}])
        if self._pending_update and self._pending_update[0] == "update":
            for row in matching:
                row.update(self._pending_update[1])
            self.updated.append(self._pending_update[1])
        return _Resp(matching)


def _hostel_rows(*rooms):
    hostel_row = {"id": "h", "school_id": "s"}
    return [hostel_row, *rooms]


def test_a_room_number_already_in_the_hostel_is_refused_clearly(monkeypatch):
    table = _RoomTable(_hostel_rows({"id": "r1", "school_id": "s", "hostel_id": "h", "room_number": "Room 1", "is_active": True}))
    monkeypatch.setattr(supabase_hostels, "get_supabase_admin_client", lambda: table)
    with pytest.raises(HTTPException) as error:
        supabase_hostels.add_room("s", "h", {"room_number": "Room 1", "total_beds": 2})
    assert error.value.status_code == 409 and "already exists" in error.value.detail
    assert not table.inserted


def test_adding_a_deleted_room_again_brings_it_back(monkeypatch):
    deleted = {"id": "r3", "school_id": "s", "hostel_id": "h", "room_number": "Room 3", "is_active": False, "total_beds": 2}
    table = _RoomTable(_hostel_rows(deleted))
    monkeypatch.setattr(supabase_hostels, "get_supabase_admin_client", lambda: table)
    room = supabase_hostels.add_room("s", "h", {"room_number": "Room 3", "total_beds": 4})
    assert room["id"] == "r3" and room["is_active"] and room["total_beds"] == 4
    assert not table.inserted


def test_a_room_needs_at_least_one_bed(monkeypatch):
    table = _RoomTable(_hostel_rows())
    monkeypatch.setattr(supabase_hostels, "get_supabase_admin_client", lambda: table)
    with pytest.raises(HTTPException) as error:
        supabase_hostels.add_room("s", "h", {"room_number": "Room Z", "total_beds": 0})
    assert error.value.status_code == 400
    assert supabase_hostels.add_room("s", "h", {"room_number": "Room Y"})["total_beds"] == 2
