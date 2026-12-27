import { describe, expect, it } from 'vitest';
import { formToStudentDetails, studentDetailsToForm } from '@/utils/studentDetails';

describe('Add Student form details', () => {
  it('sends every detail with the import names, blanks as null', () => {
    const details = formToStudentDetails({
      admissionId: ' ADM-1 ',
      dob: '2009-05-14',
      gender: 'female',
      address1: 'Main Road',
      city: '',
      pickupEnabled: true,
    } as any);
    expect(details.admission_no).toBe('ADM-1');
    expect(details.date_of_birth).toBe('2009-05-14');
    expect(details.address_line_1).toBe('Main Road');
    expect(details.city).toBeNull();
    expect(details.pickup_enabled).toBe(true);
  });

  it('fills the form back from saved details', () => {
    const form = studentDetailsToForm({
      admission_no: 'ADM-1',
      date_of_birth: '2009-05-14T00:00:00',
      gender: 'Female',
      course: 'NEET',
      priority_contact: 'someone',
      father_mobile: '9811111111',
      drop_enabled: 'yes',
      city: null,
    });
    expect(form.admissionId).toBe('ADM-1');
    expect(form.dob).toBe('2009-05-14');
    expect(form.gender).toBe('female');
    expect(form.course).toBe('neet');
    expect(form.priorityContact).toBeUndefined();
    expect(form.fatherMobile).toBe('9811111111');
    expect(form.dropEnabled).toBe(true);
    expect('city' in form).toBe(false);
  });
});
