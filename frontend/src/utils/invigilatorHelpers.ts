import type { Teacher } from '../types';

export type StaffType = 'teaching' | 'non_teaching';

export const assignmentAssigneeId = (assigneeKey: string) =>
  String(assigneeKey ?? '').trim().replace(/^(inv-|teach-)/, '');

export const teacherStaffCode = (teacher: Pick<Teacher, 'id' | 'employee_code'>) => {
  const code = (teacher.employee_code || '').trim();
  return code || `TCH-${teacher.id}`;
};

export const isTeachingMirrorInvigilator = (staff: {
  staff_id?: string | null;
  designation?: string | null;
}) =>
  /^TCH-\d+$/i.test((staff.staff_id || '').trim()) ||
  (staff.designation || '').trim().toLowerCase() === 'teacher';

export const isKnownTeachingStaffCode = (
  staffId: string | undefined,
  teachingStaff: Array<Pick<Teacher, 'id' | 'employee_code'>>
) => {
  const code = (staffId || '').trim().toLowerCase();
  if (!code) return false;
  return teachingStaff.some((teacher) => {
    const current = teacherStaffCode(teacher).trim().toLowerCase();
    const legacy = `TCH-${String(teacher.id)}`.trim().toLowerCase();
    return code === current || code === legacy;
  });
};

export const resolveTeachingAssigneeId = (
  teacher: Pick<Teacher, 'id' | 'employee_code'>,
  invigilators: Array<{ id: string | number; staff_id?: string | null }>
) => {
  const teacherId = String(teacher.id).trim();
  const codes = new Set([
    teacherStaffCode(teacher).trim().toLowerCase(),
    `TCH-${teacherId}`.trim().toLowerCase(),
  ]);
  const existing = invigilators.find((item) =>
    codes.has((item.staff_id || '').trim().toLowerCase())
  );
  return existing ? String(existing.id) : teacherId;
};

export const shouldLoadRoomAssignmentFallback = (
  assignmentsResultStatus: PromiseSettledResult<unknown>['status']
) => assignmentsResultStatus === 'rejected';
