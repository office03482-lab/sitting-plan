"""Master Question Bank import: question shapes, pictures, never twice, only when switched on."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from fastapi import HTTPException

from app.services import master_question_bank as mqb

FIG = "/api/question-assets/file/pdf-image-assets%2F1%2Ffig.png"
OPT_C = "/api/question-assets/file/pdf-image-assets%2F1%2Fopt-c.png"


def _detail(**overrides: Any) -> dict[str, Any]:
    base = {
        "id": 131,
        "code": "QB-000095",
        "version": 2,
        "question": "Match the following:",
        "type": "MATCH_THE_FOLLOWING",
        "difficulty": "MEDIUM",
        "options": [{"label": "1", "text": "A-R; B-Q"}, {"label": "2", "text": "A-Q; B-R"}, {"label": "3", "text": "A-P; B-S"}],
        "answer": {"label": "2", "text": "A-Q; B-R"},
        "subject": {"code": "PHY", "name": "Physics"},
        "chapter": {"code": "AC", "name": "Alternating Current"},
        "topic": {"code": "LCR", "name": "LCR circuit"},
        "metadata": {"marks": 4, "negativeMarks": 1, "estimatedTimeMinutes": 2},
        "contentBlocks": [
            {"type": "TEXT", "text": "Match the following:"},
            {"type": "TABLE", "rows": [["Column I", "Column II"], ["A) Impedance", "P) R"]], "headerRows": 1},
            {"type": "IMAGE", "url": FIG},
        ],
        "pictures": [{"url": FIG, "scope": "QUESTION", "optionLabel": None}],
        "explanation": "At resonance Z = R.",
    }
    base.update(overrides)
    return base


def test_match_question_keeps_table_answer_marks_and_figure():
    stored: list[str] = []

    def picture_url(link):
        stored.append(link)
        return f"https://cdn.example/{len(stored)}.png"

    out = mqb.convert(_detail(), picture_url)
    assert out["question_type"] == "single_choice"
    assert out["prompt_text"] == "Match the following:\n\nColumn I | Column II\nA) Impedance | P) R"
    assert [o["id"] for o in out["option_items"]] == ["option_1", "option_2", "option_3"]
    assert out["answer_key"] == {"correct_option_id": "option_2"}
    assert out["marks"] == 4 and out["negative_marks"] == 1 and out["estimated_time_seconds"] == 120
    assert out["question_image_url"] == "https://cdn.example/1.png" and stored == [FIG]
    assert (out["subject"], out["chapter"], out["topic"]) == ("Physics", "Alternating Current", "LCR circuit")
    assert out["status"] == "draft" and out["difficulty_level"] == "medium"
    assert out["notes"] == []


def test_option_picture_goes_on_its_option():
    detail = _detail(
        type="MCQ_SINGLE_CORRECT",
        options=[{"label": "A", "text": "1"}, {"label": "B", "text": "2"}, {"label": "C", "text": ""}],
        answer={"label": "C", "text": ""},
        contentBlocks=[],
        pictures=[{"url": OPT_C, "scope": "OPTION", "optionLabel": "C"}],
    )
    out = mqb.convert(detail, lambda link: "https://cdn.example/c.png" if link == OPT_C else None)
    assert out["option_items"][2]["image_url"] == "https://cdn.example/c.png"
    assert out["option_items"][2]["label"] == "C"  # an option with only a picture keeps its letter
    assert out["question_image_url"] is None
    assert out["answer_key"] == {"correct_option_id": "option_3"}


def test_multiple_correct_numeric_and_subjective():
    multi = mqb.convert(
        _detail(type="MCQ_MULTIPLE_CORRECT", answer=[{"label": "1", "text": ""}, {"label": "3", "text": ""}], contentBlocks=[], pictures=[]),
        lambda link: None,
    )
    assert multi["question_type"] == "multiple_choice"
    assert multi["answer_key"] == {"correct_option_ids": ["option_1", "option_3"]}

    numeric = mqb.convert(_detail(type="NUMERICAL", options=[], answer=None, answerText="2.5", contentBlocks=[], pictures=[]), lambda link: None)
    assert numeric["question_type"] == "numeric" and numeric["answer_key"] == {"expected_value": "2.5"}

    ranged = mqb.convert(_detail(type="INTEGER_TYPE", options=[], answer=None, answerText="4 to 6", contentBlocks=[], pictures=[]), lambda link: None)
    assert ranged["question_type"] == "short_answer" and ranged["answer_key"] == {"accepted_values": ["4 to 6"]}

    subjective = mqb.convert(_detail(type="SUBJECTIVE", options=[], answer=None, contentBlocks=[], pictures=[], question="Explain."), lambda link: None)
    assert subjective["question_type"] == "long_answer" and subjective["option_items"] == []


def test_missing_answer_is_noted():
    out = mqb.convert(_detail(answer=None, contentBlocks=[], pictures=[]), lambda link: None)
    assert out["answer_key"] == {"correct_option_id": ""}
    assert any("no answer key" in note for note in out["notes"])


def test_passage_text_comes_first():
    out = mqb.convert(
        _detail(contentBlocks=[], pictures=[], question="Q1 of the passage", passage={"title": "Passage 1", "text": "Read this.", "images": []}),
        lambda link: None,
    )
    assert out["prompt_text"] == "Passage 1:\nRead this.\n\nQ1 of the passage"


# ─── Import: only when switched on, never twice, this school only ─────────


class _Insert:
    def __init__(self, store, table):
        self.store, self.table, self.filters, self.values, self.op = store, table, {}, None, "select"

    def select(self, *_a):
        return self

    def insert(self, values):
        self.op, self.values = "insert", values
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def in_(self, key, values):
        self.filters[key] = set(values)
        return self

    def execute(self):
        rows = self.store.rows

        class R:
            data: list = []

        if self.op == "insert":
            row = {**self.values, "id": f"q{len(rows) + 1}"}
            rows.append(row)
            R.data = [row]
            return R()
        ids = self.filters.get("metadata->master_qb->>id", set())
        R.data = [
            r for r in rows
            if r["school_id"] == self.filters.get("school_id") and str(r["metadata"]["master_qb"]["id"]) in ids
        ]
        return R()


class _Db:
    def __init__(self):
        self.rows: list[dict[str, Any]] = []

    def table(self, name):
        assert name == "qb_questions"
        return _Insert(self, name)


@pytest.fixture
def setup(monkeypatch):
    db = _Db()
    monkeypatch.setattr(mqb, "_client", lambda: db)
    monkeypatch.setattr(
        mqb.school_integrations,
        "active_connection",
        lambda school_id, provider: {"base_url": "https://qb.example", "api_key": "k"} if school_id == "A" else None,
    )
    calls: list[str] = []

    def fake_get(connection, path, params=None):
        calls.append(path)
        if path.startswith("/api/v1/questions/"):
            master_id = int(path.rsplit("/", 1)[1])
            if master_id == 404:
                raise HTTPException(status_code=404, detail="Not found in the Master Question Bank.")
            return httpx.Response(200, json=_detail(id=master_id, contentBlocks=[], pictures=[]))
        raise AssertionError(path)

    monkeypatch.setattr(mqb, "_get", fake_get)
    return db, calls


def test_import_refused_when_switched_off(setup):
    with pytest.raises(HTTPException) as err:
        mqb.import_questions("B", [1], "teacher")
    assert err.value.status_code == 409


def test_import_saves_drafts_once_per_school(setup):
    db, _ = setup
    first = mqb.import_questions("A", [7, 8, 8], "teacher")
    assert [item["master_id"] for item in first["imported"]] == [7, 8]
    assert all(row["school_id"] == "A" and row["status"] == "draft" for row in db.rows)
    assert db.rows[0]["metadata"]["master_qb"]["id"] == "7"

    again = mqb.import_questions("A", [7, 9, 404], "teacher")
    assert [item["master_id"] for item in again["imported"]] == [9]
    assert [item["master_id"] for item in again["skipped"]] == [7]
    assert [item["master_id"] for item in again["failed"]] == [404]
    assert len(db.rows) == 3


def test_import_limits(setup):
    with pytest.raises(HTTPException):
        mqb.import_questions("A", [], "teacher")
    with pytest.raises(HTTPException):
        mqb.import_questions("A", list(range(1, mqb.MAX_IMPORT + 2)), "teacher")


def test_only_question_bank_picture_links_are_fetched(setup):
    for link in ["/etc/passwd", "https://evil.example/a.png", "/api/question-assets/file/../x"]:
        with pytest.raises(HTTPException) as err:
            mqb.picture("A", link)
        assert err.value.status_code == 400


def test_switched_off_by_question_bank_gives_clear_message():
    response = httpx.Response(403, json={"error": {"code": "CLIENT_DISABLED"}})
    assert "switched this school's connection off" in mqb._refusal(response).detail
