/**
 * Add Student form field  <->  saved detail name.
 * The saved names are the same ones the Excel import uses, so the server keeps
 * hand-added and imported students the same way.
 */
export const STUDENT_DETAIL_FIELDS = [
  ['admissionId', 'admission_no'],
  ['dob', 'date_of_birth'],
  ['gender', 'gender'],
  ['motherName', 'mother_name'],
  ['guardianName', 'guardian_name'],
  ['guardianMobile', 'guardian_phone'],
  ['firstName', 'first_name'],
  ['middleName', 'middle_name'],
  ['lastName', 'last_name'],
  ['localName', 'local_name'],
  ['ageAsOfToday', 'age_as_of_today'],
  ['program', 'program'],
  ['course', 'course'],
  ['admissionDate', 'admission_date'],
  ['admissionType', 'admission_type'],
  ['feeSchedule', 'fee_schedule'],
  ['tcNumber', 'tc_number'],
  ['previousSchool', 'previous_school'],
  ['previousExam', 'previous_exam'],
  ['previousBoard', 'previous_board'],
  ['previousPercentage', 'previous_percentage'],
  ['previousTotalMarks', 'previous_total_marks'],
  ['previousAverage', 'previous_average'],
  ['fatherMobile', 'father_mobile'],
  ['fatherOccupation', 'father_occupation'],
  ['motherMobile', 'mother_mobile'],
  ['motherOccupation', 'mother_occupation'],
  ['category', 'category'],
  ['subCategory', 'sub_category'],
  ['siblingName', 'sibling_name'],
  ['siblingSchool', 'sibling_school'],
  ['guardianRelation', 'guardian_relation'],
  ['guardianAddress', 'guardian_address'],
  ['emergencyName', 'emergency_name'],
  ['emergencyMobile', 'emergency_mobile'],
  ['priorityContact', 'priority_contact'],
  ['address1', 'address_line_1'],
  ['address2', 'address_line_2'],
  ['city', 'city'],
  ['state', 'state'],
  ['country', 'country'],
  ['pincode', 'pincode'],
  ['region', 'region'],
  ['availingMessFacility', 'availing_mess_facility'],
  ['pickupEnabled', 'pickup_enabled'],
  ['dropEnabled', 'drop_enabled'],
  ['transportMonth', 'transport_month'],
  ['transportRoute', 'transport_route'],
  ['transportStop', 'transport_stop'],
] as const;

const CHOICE_FIELDS: Record<string, readonly string[]> = {
  gender: ['male', 'female'],
  course: ['neet', 'jee_main', 'advance', 'ssb'],
  program: ['medical', 'non_medical'],
  priorityContact: ['father', 'mother', 'guardian'],
  admissionType: ['old', 'new'],
  availingMessFacility: ['yes', 'no'],
};

export type StudentDetailFormKey = (typeof STUDENT_DETAIL_FIELDS)[number][0];
export type StudentDetails = Record<string, string | boolean | null>;

/** Form values -> details sent to the server (blank text is sent as null so it is cleared). */
export function formToStudentDetails(form: Record<StudentDetailFormKey, unknown>): StudentDetails {
  const details: StudentDetails = {};
  for (const [formKey, detailKey] of STUDENT_DETAIL_FIELDS) {
    const value = form[formKey];
    if (typeof value === 'boolean') {
      details[detailKey] = value;
    } else {
      const text = String(value ?? '').trim();
      details[detailKey] = text || null;
    }
  }
  return details;
}

/** Saved details -> form values, only for the details that are filled in. */
export function studentDetailsToForm(details?: Record<string, unknown> | null): Partial<Record<StudentDetailFormKey, string | boolean>> {
  const values: Partial<Record<StudentDetailFormKey, string | boolean>> = {};
  if (!details) return values;
  for (const [formKey, detailKey] of STUDENT_DETAIL_FIELDS) {
    const value = details[detailKey];
    if (value === null || value === undefined || value === '') continue;
    if (formKey === 'pickupEnabled' || formKey === 'dropEnabled') {
      values[formKey] = value === true || String(value).toLowerCase() === 'true' || String(value).toLowerCase() === 'yes';
    } else if (formKey in CHOICE_FIELDS) {
      // Drop-downs only take one of their own options (imported text may differ in case).
      const choice = String(value).trim().toLowerCase();
      if (CHOICE_FIELDS[formKey as keyof typeof CHOICE_FIELDS].includes(choice)) values[formKey] = choice;
    } else if (formKey === 'dob' || formKey === 'admissionDate') {
      values[formKey] = String(value).slice(0, 10);
    } else {
      values[formKey] = String(value);
    }
  }
  return values;
}

/** Saved details -> readable text for display (Yes/No for switches), keyed like the form. */
export function studentDetailsForDisplay(details?: Record<string, unknown> | null): Partial<Record<StudentDetailFormKey, string>> {
  const values: Partial<Record<StudentDetailFormKey, string>> = {};
  if (!details) return values;
  for (const [formKey, detailKey] of STUDENT_DETAIL_FIELDS) {
    const value = details[detailKey];
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'boolean') {
      values[formKey] = value ? 'Yes' : 'No';
    } else if (formKey === 'dob' || formKey === 'admissionDate') {
      values[formKey] = String(value).slice(0, 10);
    } else {
      values[formKey] = String(value);
    }
  }
  return values;
}
