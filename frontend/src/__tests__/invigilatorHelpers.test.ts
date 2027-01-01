import { describe, expect, it } from 'vitest';
import {
  assignmentAssigneeId,
  isKnownTeachingStaffCode,
  isTeachingMirrorInvigilator,
  resolveTeachingAssigneeId,
  shouldLoadRoomAssignmentFallback,
  teacherStaffCode,
} from '../utils/invigilatorHelpers';

const TEACHER_UUID = '5507369e-3a44-42f0-ae8d-9861f80c9762';
const INVIGILATOR_UUID = '727a7090-69ec-4bdd-a30b-0fb351170ef0';

describe('invigilator assignment helpers', () => {
  it('keeps non-teaching UUIDs intact instead of truncating them with parseInt', () => {
    expect(assignmentAssigneeId(`inv-${INVIGILATOR_UUID}`)).toBe(INVIGILATOR_UUID);
    expect(assignmentAssigneeId(`inv-${INVIGILATOR_UUID}`)).not.toBe('727');
  });

  it('keeps teaching UUIDs intact so the teacher lookup succeeds', () => {
    expect(assignmentAssigneeId(`teach-${TEACHER_UUID}`)).toBe(TEACHER_UUID);
    expect(assignmentAssigneeId(TEACHER_UUID)).toBe(TEACHER_UUID);
  });

  it('prefers the real employee_code for teaching staff and falls back to the legacy code', () => {
    expect(
      teacherStaffCode({ id: TEACHER_UUID, employee_code: 'TCH-20261227134452522874' })
    ).toBe('TCH-20261227134452522874');
    expect(teacherStaffCode({ id: TEACHER_UUID, employee_code: '  ' })).toBe(`TCH-${TEACHER_UUID}`);
    expect(
      teacherStaffCode({ id: TEACHER_UUID, employee_code: 'EMP2200050' })
    ).toBe('EMP2200050');
  });

  it('recognises teaching mirror invigilators by employee code or designation', () => {
    expect(
      isTeachingMirrorInvigilator({ staff_id: 'TCH-20261227134452522874', designation: 'Teacher' })
    ).toBe(true);
    expect(isTeachingMirrorInvigilator({ staff_id: 'EMP2200050', designation: 'Teacher' })).toBe(
      true
    );
    expect(isTeachingMirrorInvigilator({ staff_id: 'NT-727', designation: 'Peon' })).toBe(false);
  });

  it('keeps assignments visible for teachers mapped by employee_code or legacy TCH-id', () => {
    const teachers = [
      { id: TEACHER_UUID, employee_code: 'TCH-20261227134452522874' },
      { id: '7cbc0b5c-2b98-4318-bb82-2b26adbb9932', employee_code: 'EMP2200041' },
    ];
    expect(isKnownTeachingStaffCode('TCH-20261227134452522874', teachers)).toBe(true);
    expect(isKnownTeachingStaffCode('emp2200041', teachers)).toBe(true);
    expect(isKnownTeachingStaffCode(`TCH-${TEACHER_UUID}`, teachers)).toBe(true);
    expect(isKnownTeachingStaffCode('NT-727', teachers)).toBe(false);
    expect(isKnownTeachingStaffCode('', teachers)).toBe(false);
  });

  it('assigns a teacher directly by staff member id when no invigilator mirror exists', () => {
    expect(
      resolveTeachingAssigneeId(
        { id: TEACHER_UUID, employee_code: 'EMP2200050' },
        [{ id: INVIGILATOR_UUID, staff_id: 'EMP2300010' }]
      )
    ).toBe(TEACHER_UUID);
  });

  it('reuses existing mirror invigilator mappings by employee_code or legacy code', () => {
    expect(
      resolveTeachingAssigneeId(
        { id: TEACHER_UUID, employee_code: 'EMP2200050' },
        [{ id: INVIGILATOR_UUID, staff_id: 'emp2200050' }]
      )
    ).toBe(INVIGILATOR_UUID);
    expect(
      resolveTeachingAssigneeId(
        { id: TEACHER_UUID, employee_code: 'EMP2200050' },
        [{ id: INVIGILATOR_UUID, staff_id: `TCH-${TEACHER_UUID}` }]
      )
    ).toBe(INVIGILATOR_UUID);
  });

  it('only falls back to per-room requests when the assignments request failed', () => {
    expect(shouldLoadRoomAssignmentFallback('rejected')).toBe(true);
    expect(shouldLoadRoomAssignmentFallback('fulfilled')).toBe(false);
  });
});
