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


# ─── Prepare for a paper: only when switched on, never into the school Question Bank ─────────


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


def test_prepare_refused_when_switched_off(setup):
    with pytest.raises(HTTPException) as err:
        mqb.prepare_questions("B", [1], "offline")
    assert err.value.status_code == 409


def test_prepare_never_writes_to_the_school_question_bank(setup):
    db, _ = setup
    result = mqb.prepare_questions("A", [7, 8, 8, 404], "offline")
    assert [item["master_id"] for item in result["prepared"]] == [7, 8]
    assert [item["master_id"] for item in result["failed"]] == [404]
    assert db.rows == []  # nothing saved in qb_questions
    question = result["prepared"][0]["question"]
    assert question["metadata"]["master_qb"]["id"] == "7"
    assert question["metadata"]["source"] == "Master Question Bank"
    assert "school_id" not in question and "status" not in question


def test_prepare_uses_each_paper_kind_of_question_type(setup):
    offline = mqb.prepare_questions("A", [7], "offline")["prepared"][0]["question"]
    online = mqb.prepare_questions("A", [7], "online")["prepared"][0]["question"]
    assert online["question_type"] == "single_choice"
    assert offline["question_type"] == "mcq"


def test_prepare_limits(setup):
    with pytest.raises(HTTPException):
        mqb.prepare_questions("A", [], "offline")
    with pytest.raises(HTTPException):
        mqb.prepare_questions("A", list(range(1, mqb.MAX_IMPORT + 2)), "offline")
    with pytest.raises(HTTPException):
        mqb.prepare_questions("A", [7], "question_bank")


def test_copying_into_the_school_question_bank_is_gone():
    assert not hasattr(mqb, "import_questions")


def test_only_question_bank_picture_links_are_fetched(setup):
    for link in ["/etc/passwd", "https://evil.example/a.png", "/api/question-assets/file/../x"]:
        with pytest.raises(HTTPException) as err:
            mqb.picture("A", link)
        assert err.value.status_code == 400


def test_switched_off_by_question_bank_gives_clear_message():
    response = httpx.Response(403, json={"error": {"code": "CLIENT_DISABLED"}})
    assert "switched this school's connection off" in mqb._refusal(response).detail


def test_taxonomy_passes_question_counts_and_trims_names(monkeypatch):
    monkeypatch.setattr(
        mqb.school_integrations, "active_connection", lambda school_id, provider: {"base_url": "https://qb.example", "api_key": "k"}
    )
    body = {
        "subjects": [{"id": 1, "code": "PHY", "name": "Physics", "question_count": 64}],
        "chapters": [{"id": 5, "code": None, "name": "Optics", "subject_id": 1, "question_count": 0}],
        "topics": [{"id": 9, "code": None, "name": "Aromaticity ", "chapter_id": 5, "question_count": 0}],
        "questionCounts": {"difficulty": {"MEDIUM": 840}, "questionType": {"NUMERICAL": 38}},
    }
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json=body))
    tax = mqb.taxonomy("A")
    assert tax["subjects"][0]["question_count"] == 64
    assert tax["chapters"][0]["question_count"] == 0
    assert tax["topics"][0]["name"] == "Aromaticity"
    assert tax["difficulty_counts"] == {"MEDIUM": 840}
    assert tax["type_counts"] == {"NUMERICAL": 38}

    # An older Question Bank sends no counts: nothing breaks.
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json={"subjects": [{"id": 1, "name": "Physics"}]}))
    old = mqb.taxonomy("A")
    assert old["subjects"][0]["question_count"] is None
    assert old["difficulty_counts"] is None


def test_search_lists_option_text_without_answers(monkeypatch):
    monkeypatch.setattr(
        mqb.school_integrations, "active_connection", lambda school_id, provider: {"base_url": "https://qb.example", "api_key": "k"}
    )
    monkeypatch.setattr(mqb, "_imported_ids", lambda school_id, ids: {})
    item = {"id": 7, "code": "Q7", "question": "Speed of light?", "type": "MCQ_SINGLE_CORRECT", "difficulty": "MEDIUM",
            "options": [{"label": "A", "text": "$3\\times10^8$"}, {"label": "B", "text": "1"}],
            "subject": {"name": "Physics"}, "chapter": {"name": "Optics"}, "topic": {"name": "Light"}}
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json={"items": [item]}))
    result = mqb.search("A", {})
    assert result["items"][0]["options"] == [{"label": "A", "text": "$3\\times10^8$"}, {"label": "B", "text": "1"}]


def test_list_shows_the_whole_question_and_counts_its_figures(monkeypatch):
    monkeypatch.setattr(
        mqb.school_integrations, "active_connection", lambda school_id, provider: {"base_url": "https://qb.example", "api_key": "k"}
    )
    monkeypatch.setattr(mqb, "_imported_ids", lambda school_id, ids: {})
    item = {
        "id": 8, "code": "Q8", "question": "Match the following:", "type": "MATCH_THE_FOLLOWING", "difficulty": "MEDIUM",
        "contentBlocks": [
            {"type": "TEXT", "text": "Match the following:"},
            {"type": "TABLE", "rows": [["Column I", "Column II"], ["A) Force", "P) N"]]},
        ],
        "passage": {"title": None, "text": "Read this."},
        "figures": 2,
        "options": [], "subject": {"name": "Physics"}, "chapter": {"name": "Optics"}, "topic": {"name": "Light"},
    }
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json={"items": [item]}))
    listed = mqb.search("A", {})["items"][0]
    assert listed["question"] == "Passage:\nRead this.\n\nMatch the following:\n\nColumn I | Column II\nA) Force | P) N"
    assert listed["figures"] == 2
    # An older Question Bank (plain text only) still lists the question.
    old = {**item, "contentBlocks": None, "passage": None, "figures": None}
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json={"items": [old]}))
    assert mqb.search("A", {})["items"][0]["question"] == "Match the following:"


def test_taxonomy_passes_count_rows(monkeypatch):
    monkeypatch.setattr(
        mqb.school_integrations, "active_connection", lambda school_id, provider: {"base_url": "https://qb.example", "api_key": "k"}
    )
    body = {
        "subjects": [{"id": 1, "name": "Physics", "question_count": 2}],
        "questionCounts": {"rows": [{"subjectId": 1, "chapterId": 5, "topicId": 9, "difficulty": "MEDIUM", "questionType": "MATCH_THE_FOLLOWING", "count": 2}]},
    }
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json=body))
    assert mqb.taxonomy("A")["count_rows"] == [
        {"subject_id": 1, "chapter_id": 5, "topic_id": 9, "difficulty": "MEDIUM", "type": "MATCH_THE_FOLLOWING", "count": 2}
    ]
    monkeypatch.setattr(mqb, "_get", lambda connection, path, params=None: httpx.Response(200, json={"subjects": []}))
    assert mqb.taxonomy("A")["count_rows"] is None
