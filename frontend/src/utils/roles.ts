/**
 * One rule for reading a user's role, the same as the backend (backend/app/utils/roles.py)
 * and the database (roles.base_role_key).
 *
 * Access Control and Portal Access give every user their own role row
 * (role_key "managed_<id>") so each user can carry their own permissions; the role the
 * admin chose is in that row's metadata. A managed row never stands for platform admin.
 */

export const SCHOOL_ASSIGNABLE_ROLES = ['school_admin', 'teacher', 'staff', 'store_manager', 'viewer'] as const;
const MANAGED_ROLE_VALUES: readonly string[] = [...SCHOOL_ASSIGNABLE_ROLES, 'student', 'parent'];
const LEGACY_TO_ROLE: Record<string, string> = { admin: 'school_admin', teacher: 'teacher', store_manager: 'store_manager', viewer: 'viewer' };

const normalize = (value: unknown) => String(value ?? '').trim().toLowerCase();

export function effectiveRoleKey(roleKey: unknown, metadata?: Record<string, unknown> | null): string {
  const raw = normalize(roleKey);
  if (!raw.startsWith('managed_')) return raw;
  if (metadata && typeof metadata === 'object') {
    const selected = normalize(metadata.role_key);
    if (MANAGED_ROLE_VALUES.includes(selected)) return selected;
    const legacy = LEGACY_TO_ROLE[normalize(metadata.legacy_role)];
    if (legacy) return legacy;
  }
  return 'viewer';
}
