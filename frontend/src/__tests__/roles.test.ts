import { describe, expect, it } from 'vitest';
import { effectiveRoleKey } from '../utils/roles';

describe('effectiveRoleKey', () => {
  it('reads a managed role as the role chosen for it', () => {
    expect(effectiveRoleKey('managed_abc', { role_key: 'teacher' })).toBe('teacher');
    expect(effectiveRoleKey('managed_abc', { role_key: 'parent' })).toBe('parent');
    expect(effectiveRoleKey('managed_abc', { legacy_role: 'admin' })).toBe('school_admin');
    expect(effectiveRoleKey('managed_abc', null)).toBe('viewer');
  });

  it('never reads platform admin from a managed role', () => {
    expect(effectiveRoleKey('managed_abc', { role_key: 'platform_admin' })).toBe('viewer');
  });

  it('keeps a system role as it is', () => {
    expect(effectiveRoleKey('teacher', { role_key: 'school_admin' })).toBe('teacher');
    expect(effectiveRoleKey('platform_admin')).toBe('platform_admin');
  });
});
