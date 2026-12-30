"""The student's dashboard header (institute, batch, roll number) reaches the page:
the response model must not drop it."""
from app.schemas import LmsProgressDashboardResponse


def test_progress_response_keeps_the_student_header():
    body = {
        "viewer_mode": "student",
        "progress_items": [],
        "enrolled_courses": [],
        "insights": {"weak_chapters": [], "recommended_lessons": [], "recommended_tests": [], "revision_suggestions": []},
        "student_dashboard": {
            "student_id": "s-1",
            "student_name": "Bhuvan",
            "school_name": "ASPIRE IIT & MEDICAL",
            "batch_name": "11th SSB Non-Medical | A",
            "class_name": "11th SSB Non-Medical",
            "section": "A",
            "roll_number": "1023",
        },
        "child_dashboards": [],
    }
    out = LmsProgressDashboardResponse.model_validate(body).model_dump()["student_dashboard"]
    assert out["school_name"] == "ASPIRE IIT & MEDICAL"
    assert out["batch_name"] == "11th SSB Non-Medical | A"
    assert out["roll_number"] == "1023"
