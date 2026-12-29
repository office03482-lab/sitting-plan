"""School Feed: who may see, post, comment and manage; files and batch targeting."""

import pytest
from fastapi import HTTPException

from app.services import school_feed as feed

SCHOOL = "2a427cb2-0000-4000-8000-000000000001"
BATCH_A = "7742f2b1-0000-4000-8000-00000000000a"
BATCH_B = "7742f2b1-0000-4000-8000-00000000000b"


def test_viewer_kind_order():
    assert feed.viewer_kind(is_admin=True, is_student=False, is_parent=True) == "admin"
    assert feed.viewer_kind(is_admin=False, is_student=True, is_parent=False) == "student"
    assert feed.viewer_kind(is_admin=False, is_student=False, is_parent=True) == "parent"
    assert feed.viewer_kind(is_admin=False, is_student=False, is_parent=False) == "staff"


def test_office_feed_is_only_for_admin_and_staff():
    assert feed.can_view("staff", "admin") and feed.can_view("staff", "staff")
    assert not feed.can_view("staff", "student") and not feed.can_view("staff", "parent")
    assert feed.can_post("staff", "staff") and feed.can_post("staff", "admin")
    with pytest.raises(HTTPException) as error:
        feed.require_view("staff", "student")
    assert error.value.status_code == 403


def test_student_feed_rules():
    for kind in ("admin", "staff", "student", "parent"):
        assert feed.can_view("students", kind)
    assert feed.can_post("students", "admin")
    assert not feed.can_post("students", "staff")
    assert feed.can_comment("students", "student")
    assert not feed.can_comment("students", "parent")


def test_manage_post():
    staff_post = {"audience": "staff", "created_by": "p1"}
    student_post = {"audience": "students", "created_by": "p1"}
    assert feed.can_manage_post(staff_post, "admin", "x")
    assert feed.can_manage_post(staff_post, "staff", "p1")
    assert not feed.can_manage_post(staff_post, "staff", "p2")
    assert not feed.can_manage_post(student_post, "staff", "p1")
    assert not feed.can_manage_post(staff_post, "staff", "")


def test_clean_media_keeps_only_this_schools_files():
    good = feed._clean_media(SCHOOL, [{"storage_path": f"{SCHOOL}/abc-poster.png", "file_name": "poster.png", "url": "https://signed"}])
    assert good == [{"kind": "image", "storage_path": f"{SCHOOL}/abc-poster.png", "file_name": "poster.png", "content_type": ""}]
    for bad in ("other-school/abc.png", f"{SCHOOL}/../x.png", f"{SCHOOL}/sub/x.png"):
        with pytest.raises(HTTPException):
            feed._clean_media(SCHOOL, [{"storage_path": bad}])


def test_media_kind():
    assert feed._media_kind("video/mp4", "a.mp4") == "video"
    assert feed._media_kind("application/pdf", "a.pdf") == "pdf"
    assert feed._media_kind("application/octet-stream", "a.JPG") == "image"


def test_student_cannot_open_another_batchs_post(monkeypatch):
    post = {"id": "p", "audience": "students", "batch_ids": [BATCH_B]}
    monkeypatch.setattr(feed, "_get_post", lambda school_id, post_id: dict(post))
    with pytest.raises(HTTPException) as error:
        feed._get_visible_post(SCHOOL, "p", kind="student", batch_ids=[BATCH_A])
    assert error.value.status_code == 404
    assert feed._get_visible_post(SCHOOL, "p", kind="student", batch_ids=[BATCH_B])["id"] == "p"
    # A post for every student, and staff who see everything.
    monkeypatch.setattr(feed, "_get_post", lambda school_id, post_id: {**post, "batch_ids": []})
    assert feed._get_visible_post(SCHOOL, "p", kind="parent", batch_ids=[])["id"] == "p"
    monkeypatch.setattr(feed, "_get_post", lambda school_id, post_id: dict(post))
    assert feed._get_visible_post(SCHOOL, "p", kind="staff", batch_ids=None)["id"] == "p"


def test_parent_cannot_comment(monkeypatch):
    monkeypatch.setattr(feed, "_get_post", lambda school_id, post_id: {"id": "p", "audience": "students", "batch_ids": []})
    with pytest.raises(HTTPException) as error:
        feed.add_comment(SCHOOL, "p", "hi", kind="parent", profile_id="u1", author_name="P", batch_ids=[])
    assert error.value.status_code == 403


def test_staff_cannot_post_in_student_feed():
    with pytest.raises(HTTPException) as error:
        feed.create_post(SCHOOL, {"audience": "students", "body": "hello"}, kind="staff", profile_id="u", author_name="T")
    assert error.value.status_code == 403


def test_batch_filter_query():
    calls = []

    class Query:
        def eq(self, *args):
            calls.append(("eq", args))
            return self

        def or_(self, text):
            calls.append(("or", text))
            return self

    feed._apply_batch_filter(Query(), None)
    assert calls == []
    feed._apply_batch_filter(Query(), [])
    assert calls[-1] == ("eq", ("batch_ids", "{}"))
    feed._apply_batch_filter(Query(), [BATCH_A, "not-a-uuid"])
    assert calls[-1] == ("or", f"batch_ids.eq.{{}},batch_ids.ov.{{{BATCH_A}}}")
