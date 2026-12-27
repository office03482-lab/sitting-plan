"""Batch Management: counts read every student (Supabase sends at most 1000 rows per request)."""
from __future__ import annotations

from types import SimpleNamespace

from app.services import supabase_admin, supabase_batches

SCHOOL = "s1"


class PagedTable:
    """Answers like Supabase: never more than 1000 rows in one response."""

    def __init__(self, rows):
        self.rows, self.filters, self.window, self.ordered = rows, [], None, False

    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self.filters.append((col, val))
        return self

    def order(self, *_a, **_k):
        self.ordered = True
        return self

    def range(self, start, end):
        self.window = (start, end)
        return self

    def execute(self):
        hit = [r for r in self.rows if all(str(r.get(c)) == str(v) for c, v in self.filters)]
        start, end = self.window or (0, 999)
        return SimpleNamespace(data=hit[start : min(end + 1, start + 1000)])


def test_fetch_all_reads_past_the_first_thousand_rows():
    rows = [{"id": f"st{i:05d}", "school_id": SCHOOL} for i in range(2350)]
    client = SimpleNamespace(table=lambda _name: PagedTable(rows))
    got = supabase_admin.fetch_all(client, "students", select="id", filters={"school_id": SCHOOL})
    assert len(got) == 2350 and len({r["id"] for r in got}) == 2350


def test_batch_counts_include_every_student(monkeypatch):
    students = [{"id": f"st{i}", "school_id": SCHOOL, "batch_id": "b1" if i % 2 else "b2", "class_name": None} for i in range(1500)]
    client = SimpleNamespace(table=lambda _name: PagedTable(students))
    monkeypatch.setattr(supabase_batches, "get_supabase_admin_client", lambda: client)
    counts = supabase_batches._load_batch_counts(
        SCHOOL, [{"id": "b1", "name": "A", "category": "batch"}, {"id": "b2", "name": "B", "category": "batch"}]
    )
    assert counts == {"b1": 750, "b2": 750}
