"""Inventory: own subjects (academic subjects untouched), safe unit/entry types, fresh dashboard."""
import pytest
from fastapi import HTTPException

from app.services import supabase_inventory as inv

SUBJECT_ID = "11111111-1111-1111-1111-111111111111"
SET_ID = "22222222-2222-2222-2222-222222222222"


class _Resp:
    def __init__(self, data):
        self.data = data


class _AnyQuery:
    """Accepts any query-builder chain and returns no rows."""

    def __getattr__(self, _name):
        return lambda *_a, **_k: self

    def execute(self):
        return _Resp([])


def _no_public_tables(monkeypatch):
    def refuse(name):
        if name != "profiles":
            raise AssertionError(f"inventory must not touch public.{name}")
        return _AnyQuery()

    monkeypatch.setattr(inv, "_public_t", refuse)


def test_unit_types_are_stored_in_a_form_the_database_accepts():
    assert inv._db_unit_type("book") == "book"
    assert inv._db_unit_type("notebook") == "copy"
    assert inv._db_unit_type("material") == "unit"
    assert inv._db_unit_type("other") == "unit"


def test_new_material_keeps_its_unit_name_subject_and_zero_threshold(monkeypatch):
    saved = {}
    monkeypatch.setattr(inv, "_client", lambda: _AnyQuery())
    monkeypatch.setattr(inv, "_select_subject", lambda _s, sid: {"id": sid, "name": "Physics", "category_code": "SUBJ|x"})
    monkeypatch.setattr(inv, "_insert_and_return", lambda _t, row: saved.setdefault("row", {**row, "id": "m1"}))
    _no_public_tables(monkeypatch)

    result = inv.create_material("s", {
        "name": "HC Verma", "subject_id": SUBJECT_ID, "unit_type": "notebook", "low_stock_threshold": 0,
    })

    row = saved["row"]
    assert row["unit_type"] == "copy"
    assert row["subject_id"] is None  # the academic subject column is never used
    assert row["metadata"]["subject_category_id"] == SUBJECT_ID
    assert row["low_stock_threshold"] == 0
    assert result["unit_type"] == "notebook"
    assert result["subject_id"] == SUBJECT_ID
    assert result["low_stock_threshold"] == 0


def test_deleting_an_inventory_subject_never_touches_academic_subjects(monkeypatch):
    deleted = []
    monkeypatch.setattr(inv, "_select_subject", lambda _s, sid: {"id": sid, "name": "Physics", "category_code": "SUBJ|x"})
    monkeypatch.setattr(inv, "_materials_of_subject", lambda *_a: [])
    monkeypatch.setattr(inv, "list_sets", lambda *_a, **_k: [])
    monkeypatch.setattr(inv, "_delete_row", lambda table, rid, _s, *a: deleted.append((table, rid)))
    _no_public_tables(monkeypatch)

    inv.delete_subject("s", SUBJECT_ID)
    assert deleted == [("material_categories", SUBJECT_ID)]


def test_a_subject_with_sets_or_materials_is_not_deleted(monkeypatch):
    monkeypatch.setattr(inv, "_select_subject", lambda _s, sid: {"id": sid, "category_code": "SUBJ|x"})
    monkeypatch.setattr(inv, "_delete_row", lambda *_a: pytest.fail("must not delete"))
    monkeypatch.setattr(inv, "_materials_of_subject", lambda *_a: [{"id": "m1"}])
    with pytest.raises(HTTPException) as err:
        inv.delete_subject("s", SUBJECT_ID)
    assert err.value.status_code == 400

    monkeypatch.setattr(inv, "_materials_of_subject", lambda *_a: [])
    monkeypatch.setattr(inv, "list_sets", lambda *_a, **_k: [{"id": SET_ID}])
    with pytest.raises(HTTPException) as err:
        inv.delete_subject("s", SUBJECT_ID)
    assert err.value.status_code == 400


def test_subjects_are_not_listed_as_sets(monkeypatch):
    categories = [
        {"id": SUBJECT_ID, "name": "Physics", "category_code": "SUBJ|SUBJ-physics-1", "parent_category_id": None},
        {"id": SET_ID, "name": "PCB", "category_code": f"SET|{SUBJECT_ID}|SET-pcb-1", "parent_category_id": None},
        {"id": "v1", "name": "Volume 1", "category_code": "VOL|1|VOL-1", "parent_category_id": SET_ID},
    ]
    monkeypatch.setattr(inv, "_list_category_rows", lambda *_a, **_k: categories)

    sets = inv.list_sets("s")
    assert [row["id"] for row in sets] == [SET_ID]
    assert sets[0]["subject_name"] == "Physics"
    assert [row["id"] for row in inv.list_subjects("s")] == [SUBJECT_ID]


def test_unknown_stock_in_type_is_refused_before_saving(monkeypatch):
    monkeypatch.setattr(inv, "_insert_and_return", lambda *_a: pytest.fail("must not save"))
    with pytest.raises(HTTPException) as err:
        inv.create_stock_in("s", {
            "supplier_id": "sup", "material_id": "mat", "quantity_received": 5, "entry_type": "incoming_material",
        })
    assert err.value.status_code == 400


def test_stock_change_refreshes_the_dashboard(monkeypatch):
    inv._inventory_dashboard_cache["s"] = (10**12, {"total_books_in_inventory": 0})
    monkeypatch.setattr(inv, "_select_one", lambda *_a: {"id": "m1", "current_stock": 0})
    monkeypatch.setattr(inv, "_calculate_material_stock", lambda *_a: {"current_stock": 5, "total_distributed": 0})
    monkeypatch.setattr(inv, "_client", lambda: _AnyQuery())

    inv._sync_material_stock("s", "m1")
    assert "s" not in inv._inventory_dashboard_cache
