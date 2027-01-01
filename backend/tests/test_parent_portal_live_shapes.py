"""Regression tests for Parent Portal fixes against real Supabase serialized shapes."""
from pathlib import Path
import sys

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.services import parent_portal_service as pps
from app.services import supabase_parent_intelligence as spi


def _student():
    return {"id": "stu-1", "school_id": "school-1", "full_name": "Alice", "class_name": "10", "section": "A", "batch_id": "batch-1"}


class TestTestResultMapping:
    def test_maps_online_test_result_shape(self):
        row = {
            "id": "r1",
            "test_title": "Physics Test",
            "subject": "Physics",
            "score_obtained": 5.0,
            "max_score": 6.0,
            "percentage": 83.33,
            "rank_in_batch": 1,
            "published_at": "2026-06-17T03:49:02+00:00",
        }
        mapped = pps._map_test_result(row)
        assert mapped == {
            "id": "r1",
            "title": "Physics Test",
            "subject": "Physics",
            "score": 5.0,
            "total_marks": 6.0,
            "percentage": 83.33,
            "rank": 1,
            "completed_at": "2026-06-17T03:49:02+00:00",
        }

    def test_zero_score_is_preserved_and_average_includes_zero(self):
        rows = [
            {"id": "r1", "test_title": "Zero Test", "score_obtained": 0.0, "max_score": 10.0, "percentage": 0.0, "rank_in_school": 4},
            {"id": "r2", "test_title": "Good Test", "score_obtained": 8.0, "max_score": 10.0, "percentage": 80.0, "rank_in_batch": 2},
        ]
        built = pps._build_test_results_from_batch(_student(), rows)
        assert built["total_tests"] == 2
        assert built["average_percentage"] == 40.0
        assert built["recent_tests"][0]["score"] == 0.0
        assert built["recent_tests"][0]["rank"] == 4
        assert built["best_rank"] == 2


class TestAssignmentClassification:
    def test_live_nested_submission_submitted_ungraded_is_not_pending(self):
        assignments = [{
            "id": "a1",
            "title": "test",
            "course_name": "Mathematics 101",
            "due_at": None,
            "max_score": 100.0,
            "submission": {
                "id": "s1",
                "status": "submitted",
                "score_awarded": None,
                "submitted_at": "2026-12-28T16:52:15+00:00",
            },
        }]
        data = pps._classify_assignments(assignments)
        assert data["summary"] == {"pending": 0, "submitted": 1, "graded": 0, "late": 0, "total": 1}
        item = data["items"][0]
        assert item["status"] == "submitted"
        assert item["course_name"] == "Mathematics 101"
        assert item["submitted_at"] == "2026-12-28T16:52:15+00:00"
        assert item["max_grade"] == 100.0

    def test_graded_nested_submission_and_late_submission(self):
        assignments = [
            {
                "id": "a1",
                "title": "Graded",
                "due_at": "2026-07-01T10:00:00+00:00",
                "max_score": 10,
                "submission": {"id": "s1", "score_awarded": 9.0, "submitted_at": "2026-07-01T09:00:00+00:00"},
            },
            {
                "id": "a2",
                "title": "Late",
                "due_at": "2026-07-01T10:00:00+00:00",
                "max_score": 10,
                "submission": {"id": "s2", "score_awarded": None, "submitted_at": "2026-07-02T09:00:00+00:00"},
            },
            {"id": "a3", "title": "Pending", "due_at": "2026-07-01T10:00:00+00:00", "max_score": 10, "submission": None},
        ]
        data = pps._classify_assignments(assignments)
        assert data["summary"] == {"pending": 1, "submitted": 0, "graded": 1, "late": 1, "total": 3}
        statuses = {item["title"]: item["status"] for item in data["items"]}
        assert statuses == {"Graded": "graded", "Late": "late", "Pending": "pending"}

    def test_dashboard_pending_matches_assignments_summary(self, monkeypatch):
        monkeypatch.setattr(pps, "_get_fee_status", lambda school_id, student_id: {"total_fee": 0, "paid_amount": 0, "due_amount": 0, "status": "paid", "due_date": "", "payment_percentage": 0})
        assignments = [{
            "id": "a1",
            "title": "test",
            "due_at": None,
            "max_score": 100,
            "submission": {"id": "s1", "score_awarded": None, "submitted_at": "2026-12-28T16:52:15+00:00"},
        }]
        dashboard = pps._build_child_dashboard_from_batch(
            "school-1",
            _student(),
            attendance_rows=[],
            fee_data={"total_fee": 0, "paid_amount": 0, "due_amount": 0, "status": "paid", "due_date": "", "payment_percentage": 0},
            all_assignments=assignments,
            test_results_list=[],
            progress_items=[],
            shared_tests=[],
            enrolled_courses=[],
        )
        built = pps._build_assignments_from_batch(_student(), assignments)
        assert dashboard["pending_assignments"] == built["summary"]["pending"] == 0
        assert dashboard["submitted_assignments"] == built["summary"]["submitted"] == 1


class TestAttendanceNoData:
    def test_no_attendance_returns_none_percentages_and_no_false_alert(self):
        built = pps._build_attendance_from_batch(_student(), [])
        assert built["overall"]["attendance_percentage"] is None
        assert built["current_month"]["attendance_percentage"] is None
        alerts = pps._build_alerts_from_batch(
            "school-1",
            _student(),
            attendance_rows=[],
            test_results_list=[],
            assignments=[],
            shared_tests=[],
            fee_data={},
        )
        assert alerts["alerts"] == []
        assert alerts["total_alerts"] == 0


class TestCourseProgress:
    def test_only_enrolled_active_courses_are_reported_and_progress_aggregated(self):
        progress_items = [
            {"course_id": "c1", "lesson_id": "l1", "watch_percentage": 100, "lessons_completed": 1, "is_completed": True},
            {"course_id": "c1", "lesson_id": "l2", "watch_percentage": 50, "lessons_completed": 0, "is_completed": False},
            {"course_id": "deleted", "lesson_id": "l9", "watch_percentage": 100, "lessons_completed": 1, "is_completed": True},
        ]
        enrolled = [
            {"id": "c1", "title": "Active Course", "total_lessons": 3},
            {"id": "c2", "title": "No Progress Course", "total_lessons": 2},
        ]
        built = pps._build_course_progress_items(progress_items, enrolled)
        assert built == [
            {"course_name": "Active Course", "watch_percentage": 75.0, "completed_lessons": 1, "total_lessons": 3},
            {"course_name": "No Progress Course", "watch_percentage": 0.0, "completed_lessons": 0, "total_lessons": 2},
        ]

    def test_learning_score_none_when_no_active_courses(self):
        dashboard = pps._build_child_dashboard_from_batch(
            "school-1",
            _student(),
            attendance_rows=[],
            fee_data={"total_fee": 0, "paid_amount": 0, "due_amount": 0, "status": "paid", "due_date": "", "payment_percentage": 0},
            all_assignments=[],
            test_results_list=[],
            progress_items=[{"course_name": "Deleted", "watch_percentage": 100}],
            shared_tests=[],
            enrolled_courses=[],
        )
        assert dashboard["learning_score"] is None
        assert dashboard["attendance_percentage"] is None


class TestParentIntelligencePersistence:
    def _patch_payload_dependencies(self, monkeypatch):
        monkeypatch.setattr(spi, "get_student_analytics", lambda school_id, student_id: {})
        monkeypatch.setattr(spi, "get_progress_dashboard", lambda school_id, *, student: {"progress_items": [], "revision_tracker": []})
        monkeypatch.setattr(spi, "list_assignments", lambda school_id, *, student: [])
        monkeypatch.setattr(spi, "_load_recent_timetable_rows", lambda school_id, student: [])
        monkeypatch.setattr(spi, "list_tests", lambda school_id, *, student_batch_id=None, limit=10: [])
        monkeypatch.setattr(spi, "_load_study_plans", lambda school_id, student_id, *, days=30: [])
        monkeypatch.setattr(spi, "_load_hostel_status", lambda school_id, student_id: None)
        monkeypatch.setattr(spi, "_load_discipline_records", lambda school_id, student_id: [])

    def test_payload_does_not_persist_by_default_and_skips_attendance_alert_without_data(self, monkeypatch):
        self._patch_payload_dependencies(monkeypatch)

        def boom(*args, **kwargs):
            raise AssertionError("persistence must not run when persist is False")

        monkeypatch.setattr(spi, "_replace_parent_insights", boom)
        monkeypatch.setattr(spi, "_replace_parent_alerts", boom)
        monkeypatch.setattr(spi, "_upsert_student_risk_score", boom)
        payload = spi._student_parent_payload(
            "school-1",
            _student(),
            parent_profile_id=None,
            _attendance_rows=[],
            _live_rows=[],
            _result_rows=[],
            _study_plans=[],
            _discipline_rows=[],
            _hostel_status=None,
        )
        assert payload["attendance_summary"]["total_days"] == 0
        assert payload["attendance_summary"]["attendance_percentage"] is None
        assert payload["attendance_score"] is None
        assert "low_attendance" not in payload["risk_factors"]
        assert all(alert["alert_type"] != "attendance_warning" for alert in payload["alerts"])

    def test_payload_persists_only_when_requested(self, monkeypatch):
        self._patch_payload_dependencies(monkeypatch)
        calls = []
        monkeypatch.setattr(spi, "_replace_parent_insights", lambda *a, **k: calls.append("insights"))
        monkeypatch.setattr(spi, "_replace_parent_alerts", lambda *a, **k: calls.append("alerts"))
        monkeypatch.setattr(spi, "_upsert_student_risk_score", lambda *a, **k: calls.append("risk"))
        spi._student_parent_payload(
            "school-1",
            _student(),
            parent_profile_id=None,
            _attendance_rows=[],
            _live_rows=[],
            _result_rows=[],
            _study_plans=[],
            _discipline_rows=[],
            _hostel_status=None,
            persist=True,
        )
        assert calls == ["insights", "alerts", "risk"]


class TestRouteGuards:
    def test_admin_routes_return_empty_without_student_selection(self):
        import inspect
        from app.routes import parent_portal as routes
        for fn in [
            routes.api_get_dashboard,
            routes.api_get_academic_progress,
            routes.api_get_attendance,
            routes.api_get_test_results,
            routes.api_get_assignments,
            routes.api_get_fees,
            routes.api_get_alerts,
            routes.api_get_parent_insights,
            routes.api_get_parent_risk_scores,
        ]:
            source = inspect.getsource(fn)
            assert "_is_admin_view(scope_context, user)" in source, fn.__name__
            assert "not student_id" in source, fn.__name__
