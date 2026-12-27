"""Room names keep single spaces and stay unique; fee inserts read the inserted row without .select().single()."""
import pytest
from fastapi import HTTPException

from app.services import supabase_edupay, supabase_rooms


class _Result:
    def __init__(self, data):
        self.data = data


class _Rooms:
    def __init__(self, rows):
        self.rows = rows

    def table(self, _name):
        return self

    def select(self, *_a):
        return self

    def eq(self, *_a):
        return self

    def execute(self):
        return _Result(self.rows)


def test_room_name_spaces_are_collapsed():
    assert supabase_rooms._room_name("  BLOCK  A -   201 ") == "BLOCK A - 201"


def test_room_name_duplicates_ignore_spacing_and_case(monkeypatch):
    monkeypatch.setattr(supabase_rooms, "get_supabase_admin_client", lambda: _Rooms([{"id": "r1", "name": "BLOCK  A -   201"}]))
    with pytest.raises(HTTPException):
        supabase_rooms._ensure_unique_room_name("s", "block a - 201")
    supabase_rooms._ensure_unique_room_name("s", "BLOCK A - 201", exclude_id="r1")  # renaming itself is fine
    supabase_rooms._ensure_unique_room_name("s", "BLOCK A - 202")


def test_inserted_row_reads_list_or_dict():
    assert supabase_edupay._inserted_row(_Result([{"id": 1}])) == {"id": 1}
    assert supabase_edupay._inserted_row(_Result({"id": 2})) == {"id": 2}
    assert supabase_edupay._inserted_row(_Result([])) is None
