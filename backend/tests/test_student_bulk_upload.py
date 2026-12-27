"""Student bulk upload: column matching, dates, and saving in groups."""
from __future__ import annotations

from io import BytesIO

import openpyxl

from app.utils.excel import parse_student_excel


def _sheet(headers, *rows) -> bytes:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_mobile_number_column_is_the_students_phone_not_the_fathers():
    students, errors = parse_student_excel(
        _sheet(["Admission ID", "First Name", "Class", "Mobile Number", "Father Mobile Number"], ["A1", "Asha", "10th", "9800000001", "9800000002"])
    )
    assert not errors
    assert students[0]["phone"] == "9800000001" and students[0]["father_mobile"] == "9800000002"


def test_dates_in_common_formats_are_read_and_a_bad_date_names_the_row():
    students, errors = parse_student_excel(
        _sheet(
            ["ADMISSION ID", "FIRST NAME", "CLASS", "DATE OF BIRTH"],
            ["A1", "Asha", "10th", "15/08/2009"],
            ["A2", "Bina", "10th", "15 Aug 2009"],
            ["A3", "Chetan", "10th", "sometime"],
        )
    )
    assert [s["dob"] for s in students] == ["2009-08-15", "2009-08-15"]
    assert len(errors) == 1 and errors[0]["row"] == 4 and "DATE OF BIRTH" in errors[0]["error"]


def test_missing_required_columns_are_explained_in_english():
    students, errors = parse_student_excel(_sheet(["Name", "Phone"], ["Asha", "1"]))
    assert not students
    assert "Missing column(s)" in errors[0]["error"] and "Admission ID is used as the roll number" in errors[0]["error"]


def test_name_parts_are_kept_for_the_edit_form():
    from app.routes.students import build_student_import_metadata

    students, _ = parse_student_excel(
        _sheet(["ADMISSION ID", "FIRST NAME", "MIDDLE NAME", "LAST NAME", "CLASS"], ["A1", "Asha", "Rani", "Verma", "10th"])
    )
    metadata = build_student_import_metadata(students[0], "10th")
    assert (metadata["first_name"], metadata["middle_name"], metadata["last_name"]) == ("Asha", "Rani", "Verma")


def test_the_template_uploads_no_example_students_and_examples_parse():
    from app.utils.excel import create_student_excel_template

    data = create_student_excel_template().getvalue()
    students, errors = parse_student_excel(data)
    assert students == [] and "No students found" in errors[0]["error"]
    workbook = openpyxl.load_workbook(BytesIO(data))
    assert workbook.sheetnames == ["Student Upload", "Instructions", "Example"]
    assert workbook["Example"].cell(row=2, column=2).value == "ADM-1001"


def test_the_upload_sheet_is_read_even_when_another_sheet_was_open():
    from app.utils.excel import create_student_excel_template

    workbook = openpyxl.load_workbook(BytesIO(create_student_excel_template().getvalue()))
    upload = workbook["Student Upload"]
    headers = [cell.value for cell in upload[1]]
    row = [""] * len(headers)
    row[headers.index("ADMISSION ID")], row[headers.index("FIRST NAME")], row[headers.index("CLASS")] = "Z1", "Zoya", "10th"
    upload.append(row)
    workbook.active = workbook.sheetnames.index("Example")
    buffer = BytesIO()
    workbook.save(buffer)
    students, errors = parse_student_excel(buffer.getvalue())
    assert [s["admission_id"] for s in students] == ["Z1"] and not errors
