import { describe, expect, it } from 'vitest';
import { isSchoolAdminUser } from '@/contexts/AuthProvider';

describe('isSchoolAdminUser (school dashboard is for the school admin only)', () => {
  it('allows the school admin', () => {
    expect(isSchoolAdminUser({ role: 'admin', role_key: 'school_admin' } as any)).toBe(true);
  });
  it('does not allow the main (platform) admin', () => {
    expect(isSchoolAdminUser({ role: 'admin', role_key: 'platform_admin' } as any)).toBe(false);
  });
  it('does not allow teachers, staff, students or parents', () => {
    for (const role of ['teacher', 'staff', 'student', 'parent']) {
      expect(isSchoolAdminUser({ role, role_key: role } as any)).toBe(false);
    }
  });
  it('does not allow a signed-out user', () => {
    expect(isSchoolAdminUser(null)).toBe(false);
  });
});
