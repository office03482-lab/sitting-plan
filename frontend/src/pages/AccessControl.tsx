import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Pencil } from 'lucide-react';
import { apiService } from '@services/api';
import { useAuth } from '@/contexts/AuthProvider';
import { useAuthStore } from '@store/auth';
import type { RolePowerUser, Teacher } from '@types';

type UserRole =
  | 'platform_admin'
  | 'school_admin'
  | 'teacher'
  | 'staff'
  | 'student'
  | 'parent'
  | 'store_manager'
  | 'viewer';
type UserType = 'teaching' | 'non_teaching' | 'student';

type PowerModule = {
  key: string;
  label: string;
  sections: Array<{ key: string; label: string }>;
};

type UserFormState = {
  username: string;
  password: string;
  full_name: string;
  role: UserRole;
  user_type: UserType;
  permissions: string[];
  /** The teacher record this login belongs to (required for the Teacher role). */
  staff_member_id: string;
};

const ROLE_LABELS: Record<string, string> = {
  platform_admin: 'Platform Admin',
  school_admin: 'School Admin',
  teacher: 'Teacher',
  staff: 'Staff',
  student: 'Student',
  parent: 'Parent',
  store_manager: 'Store Manager',
  viewer: 'Viewer',
};

// Access Control makes staff logins for this school. Student and parent logins come from
// Portal Access; platform admins are not made here.
const ROLE_OPTIONS: Array<{ value: UserRole; label: string }> = (
  ['school_admin', 'teacher', 'staff', 'store_manager', 'viewer'] as UserRole[]
).map((value) => ({ value, label: ROLE_LABELS[value] }));

const USER_TYPE_LABELS: Record<UserType, string> = {
  teaching: 'Teaching',
  non_teaching: 'Non-Teaching',
  student: 'Student',
};

const deriveUserTypeFromRole = (role: UserRole): UserType => {
  if (role === 'teacher') return 'teaching';
  if (role === 'student') return 'student';
  return 'non_teaching';
};

// Passwords are never kept in the browser: an old copy from earlier versions is removed.
const LEGACY_PASSWORD_CACHE_KEY = 'role_power_plain_passwords';

const makeModuleLabel = (key: string): string =>
  key
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const getNormalizedPermissions = (values: string[], modules: PowerModule[]) => {
  const next = new Set(values);

  modules.forEach((module) => {
    const sectionKeys = module.sections.map((section) => section.key);
    if (!sectionKeys.length) return;
    const selectedSectionCount = sectionKeys.filter((key) => next.has(key)).length;
    if (selectedSectionCount > 0 && selectedSectionCount < sectionKeys.length) {
      next.delete(module.key);
    }
  });

  return Array.from(next);
};

const initialForm: UserFormState = {
  username: '',
  password: '',
  full_name: '',
  role: 'teacher',
  user_type: deriveUserTypeFromRole('teacher'),
  permissions: ['timetable'],
  staff_member_id: '',
};

/**
 * Role and, for a teacher, the teacher record the login belongs to: the timetable and the
 * teacher's own views find their data through that link, never by matching names.
 */
function RoleFields({
  form,
  onChange,
  teachers,
  compact = false,
}: {
  form: UserFormState;
  onChange: (next: UserFormState) => void;
  teachers: Teacher[];
  compact?: boolean;
}) {
  const field = compact ? 'rounded-xl border border-slate-300 px-3 py-2 text-sm' : 'rounded-2xl border border-slate-300 px-4 py-3 text-sm';
  const isTeacher = form.role === 'teacher';
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <label className="grid gap-1 text-xs font-semibold text-slate-600">
        Role
        <select
          value={form.role}
          onChange={(event) => {
            const role = event.target.value as UserRole;
            onChange({ ...form, role, user_type: deriveUserTypeFromRole(role), staff_member_id: role === 'teacher' ? form.staff_member_id : '' });
          }}
          className={field}
        >
          {ROLE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {isTeacher ? (
        <label className="grid gap-1 text-xs font-semibold text-slate-600">
          Teacher record
          <select
            value={form.staff_member_id}
            onChange={(event) => onChange({ ...form, staff_member_id: event.target.value })}
            className={field}
            required
          >
            <option value="">Choose the teacher…</option>
            {teachers.map((teacher) => {
              const id = String(teacher.id);
              const taken = Boolean(teacher.has_login) && id !== form.staff_member_id;
              return (
                <option key={id} value={id} disabled={taken}>
                  {teacher.name}{teacher.subject ? ` · ${teacher.subject}` : ''}{taken ? ' (has a login)' : ''}
                </option>
              );
            })}
          </select>
          <span className="font-normal text-slate-500">
            {teachers.length === 0 ? 'No teachers yet: add the teacher in Teacher Management first.' : 'The timetable assigned to this teacher shows in their login.'}
          </span>
        </label>
      ) : (
        <p className="self-end text-xs text-slate-500">{USER_TYPE_LABELS[form.user_type]} login</p>
      )}
    </div>
  );
}

const toArray = <T,>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (Array.isArray((value as { data?: unknown } | null)?.data)) {
    return (value as { data: T[] }).data;
  }
  return [];
};

const normalizePermissions = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item || '').trim())
      .filter(Boolean);
  }

  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
};

const normalizeRolePowerUser = (value: any): RolePowerUser => ({
  ...value,
  permissions: normalizePermissions(value?.permissions),
});

const getRequestErrorMessage = (error: any, fallback: string) =>
  error?.response?.data?.detail || error?.response?.data?.error || error?.message || fallback;

function PermissionEditor({
  permissions,
  onChange,
  expandedModules,
  setExpandedModules,
  modules,
}: {
  permissions: string[];
  onChange: (permissions: string[]) => void;
  expandedModules: Record<string, boolean>;
  setExpandedModules: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  modules: PowerModule[];
}) {
  const toggleModuleExpansion = (moduleKey: string) => {
    setExpandedModules((prev) => ({ ...prev, [moduleKey]: !prev[moduleKey] }));
  };

  const toggleModulePermission = (module: PowerModule) => {
    const moduleSelected = permissions.includes(module.key);
    const sectionKeys = module.sections.map((item) => item.key);

    if (moduleSelected) {
      onChange(getNormalizedPermissions(permissions.filter((item) => item !== module.key && !sectionKeys.includes(item)), modules));
      return;
    }

    const next = new Set(permissions);
    next.add(module.key);
    sectionKeys.forEach((key) => next.add(key));
    onChange(getNormalizedPermissions(Array.from(next), modules));
  };

  const toggleSectionPermission = (sectionKey: string) => {
    const exists = permissions.includes(sectionKey);
    const next = new Set(permissions);
    if (exists) {
      next.delete(sectionKey);
    } else {
      next.add(sectionKey);
    }
    onChange(getNormalizedPermissions(Array.from(next), modules));
  };

  return (
    <div className="rounded-2xl border border-slate-300 p-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Assign Powers</p>
      <div className="mt-3 space-y-3">
        {modules.map((module) => {
          const moduleSelected = permissions.includes(module.key);
          const expanded = expandedModules[module.key] ?? false;
          return (
            <div key={module.key} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={moduleSelected}
                    onChange={() => toggleModulePermission(module)}
                  />
                  {module.label}
                </label>
                {module.sections.length ? (
                  <button
                    type="button"
                    onClick={() => toggleModuleExpansion(module.key)}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    Sections
                    <ChevronDown className={`h-3 w-3 transition ${expanded ? 'rotate-180' : ''}`} />
                  </button>
                ) : null}
              </div>
              {expanded && module.sections.length ? (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {module.sections.map((section) => (
                    <label key={section.key} className="inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={permissions.includes(section.key)}
                          onChange={() => toggleSectionPermission(section.key)}
                        />
                      {section.label}
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function AccessControl() {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const user = useAuthStore((state) => state.user);
  const isPlatformAdmin = user?.role_key === 'platform_admin';
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const [users, setUsers] = useState<RolePowerUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [createForm, setCreateForm] = useState<UserFormState>(initialForm);
  const [editForm, setEditForm] = useState<UserFormState>(initialForm);
  const [editingUserId, setEditingUserId] = useState<string | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedCreateModules, setExpandedCreateModules] = useState<Record<string, boolean>>({
    timetable: true,
    attendance: true,
  });
  const [expandedEditModules, setExpandedEditModules] = useState<Record<string, boolean>>({
    timetable: true,
    attendance: true,
  });
  useEffect(() => {
    localStorage.removeItem(LEGACY_PASSWORD_CACHE_KEY);
  }, []);
  const [powerModules, setPowerModules] = useState<PowerModule[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);

  const loadTeachers = async () => {
    if (!canRunRequests || !user?.school_id) return;
    try {
      const response = await apiService.listTeachers(user.school_id, 0, 1000);
      setTeachers(toArray<Teacher>(response?.data));
    } catch {
      setTeachers([]);
    }
  };

  const buildLabelsMap = (modules: PowerModule[]): Record<string, string> => {
    const map: Record<string, string> = {};
    modules.forEach((mod) => {
      map[mod.key] = mod.label;
      mod.sections.forEach((sec) => {
        map[sec.key] = `${mod.label} / ${sec.label}`;
      });
    });
    return map;
  };

  const upsertUser = (user: RolePowerUser) => {
    setUsers((current) => {
      const nextUsers = [
        normalizeRolePowerUser(user),
        ...current.filter((item) => item.id !== user.id),
      ];
      return nextUsers;
    });
  };

  const loadUsers = async () => {
    if (!canRunRequests) return;
    setLoading(true);
    try {
      const response = await apiService.listRoleUsers();
      const fetchedUsers = toArray<any>(response?.data).map(normalizeRolePowerUser);
      setUsers(fetchedUsers);
      setError(null);
    } catch (requestError: any) {
      setError(getRequestErrorMessage(requestError, 'Failed to load users'));
    } finally {
      setLoading(false);
    }
  };

  const loadPermissions = async () => {
    if (!canRunRequests) return;
    try {
      const response = await apiService.listPermissions();
      const modules = toArray<PowerModule>(response?.data);
      if (modules.length) {
        setPowerModules(modules);
      }
    } catch {
      // non-critical
    }
  };

  useEffect(() => {
    if (!canRunRequests) return;
    void loadUsers();
    void loadPermissions();
    void loadTeachers();
  }, [canRunRequests]);

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const response = await apiService.createRoleUser(createForm);
      upsertUser(response.data);
      void loadTeachers();
      setCreateForm(initialForm);
      setError(null);
    } catch (requestError: any) {
      setError(getRequestErrorMessage(requestError, 'Failed to create user'));
    }
  };

  const startEdit = (user: RolePowerUser) => {
    const role = user.role as UserRole;
    setEditingUserId(user.id);
    setEditForm({
      username: user.username || '',
      password: '',
      full_name: user.full_name,
      role,
      user_type: deriveUserTypeFromRole(role),
      permissions: normalizePermissions(user.permissions),
      staff_member_id: user.staff_member_id ? String(user.staff_member_id) : '',
    });
  };

  const cancelEdit = () => {
    setEditingUserId(null);
    setEditForm(initialForm);
  };

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>, user: RolePowerUser) => {
    event.preventDefault();
    try {
      const response = await apiService.updateRoleUser(user.id, {
        full_name: editForm.full_name,
        role: editForm.role,
        user_type: editForm.user_type,
        permissions: editForm.permissions,
        password: editForm.password || undefined,
        staff_member_id: editForm.role === 'teacher' ? editForm.staff_member_id : '',
      });
      void loadTeachers();

      upsertUser(response.data);
      cancelEdit();
      setError(null);
    } catch (requestError: any) {
      setError(getRequestErrorMessage(requestError, 'Failed to update user'));
    }
  };

  const handleToggleStatus = async (user: RolePowerUser) => {
    try {
      const response = await apiService.updateRoleUser(user.id, { is_active: !user.is_active });
      upsertUser(response.data);
      setError(null);
    } catch (requestError: any) {
      setError(getRequestErrorMessage(requestError, 'Failed to update user'));
    }
  };

  const handleDelete = async (user: RolePowerUser) => {
    if (!window.confirm(`Delete user "${user.username}"?`)) return;
    try {
      await apiService.deleteRoleUser(user.id);
      setUsers((current) => current.filter((item) => item.id !== user.id));
      setError(null);
    } catch (requestError: any) {
      setError(getRequestErrorMessage(requestError, 'Failed to delete user'));
    }
  };

  const userPermissionLabels = useMemo(() => {
    const labelsMap = buildLabelsMap(powerModules);
    return (values: unknown) =>
      normalizePermissions(values).map((item) => labelsMap[item] || makeModuleLabel(item)).join(', ') || 'none';
  }, [powerModules]);

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-7xl">
        <section className="rounded-3xl bg-white p-6 shadow-sm">
          <h1 className="text-3xl font-bold text-slate-900">Role & Power Admin Panel</h1>
          <p className="mt-2 text-sm text-slate-600">
            User Access List se username, role aur powers edit kar sakte ho. Password ab plain form me store nahi hoga.
          </p>
        </section>

        {isPlatformAdmin ? (
          <section className="mt-4 rounded-3xl border border-sky-200 bg-sky-50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.22em] text-sky-700">Platform Navigation</p>
                <p className="mt-1 text-sm text-slate-600">Workflow approvals aur platform overview ke quick links.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link to="/platform/dashboard" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-sm hover:bg-slate-50">
                  Platform Dashboard
                </Link>
                <Link to="/platform/workflow" className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
                  Workflow Queue
                </Link>
              </div>
            </div>
          </section>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
        ) : null}

        <section className="mt-6 grid gap-6 xl:grid-cols-[1fr_1fr]">
          <form onSubmit={handleCreateUser} className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-semibold text-slate-900">Create User</h2>
            <div className="mt-4 grid gap-3">
              <input
                value={createForm.username}
                onChange={(event) => setCreateForm({ ...createForm, username: event.target.value })}
                placeholder="Username"
                className="rounded-2xl border border-slate-300 px-4 py-3 text-sm"
                required
              />
              <input
                value={createForm.password}
                onChange={(event) => setCreateForm({ ...createForm, password: event.target.value })}
                placeholder="Password"
                type="password"
                autoComplete="new-password"
                className="rounded-2xl border border-slate-300 px-4 py-3 text-sm"
                required
              />
              <input
                value={createForm.full_name}
                onChange={(event) => setCreateForm({ ...createForm, full_name: event.target.value })}
                placeholder="Full name"
                className="rounded-2xl border border-slate-300 px-4 py-3 text-sm"
                required
              />
              <RoleFields form={createForm} onChange={setCreateForm} teachers={teachers} />

              <PermissionEditor
                permissions={createForm.permissions}
                onChange={(permissions) => setCreateForm({ ...createForm, permissions })}
                expandedModules={expandedCreateModules}
                setExpandedModules={setExpandedCreateModules}
                modules={powerModules}
              />

              <button className="rounded-full bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800">
                Create User
              </button>
            </div>
          </form>

          <div className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-semibold text-slate-900">User Access List</h2>
            {loading ? <p className="mt-4 text-sm text-slate-500">Loading users...</p> : null}
            <div className="mt-4 space-y-3">
              {users.map((user) => {
                const isEditing = editingUserId === user.id;
                return (
                  <div key={user.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    {!isEditing ? (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-slate-900">{user.full_name} ({user.username})</p>
                          <p className="text-xs text-slate-600">user: {user.username || '-'}</p>
                          {user.role === 'teacher' ? (
                            user.staff_member_name ? (
                              <p className="text-xs text-emerald-700">Teacher record: {user.staff_member_name}</p>
                            ) : (
                              <p className="text-xs font-semibold text-amber-700">Not linked to a teacher record: edit and choose one, or the timetable will not show for this login.</p>
                            )
                          ) : user.staff_member_name ? (
                            <p className="text-xs text-slate-600">Staff record: {user.staff_member_name}</p>
                          ) : null}
                          <p className="text-xs text-slate-600">
                            {USER_TYPE_LABELS[(user.user_type as UserType) || 'non_teaching'] || user.user_type} | role: {ROLE_LABELS[user.role] || user.role}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            powers: {userPermissionLabels(user.permissions || [])}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => startEdit(user)}
                            className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-3 py-1.5 text-xs font-semibold text-sky-700"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                          <button
                            onClick={() => handleToggleStatus(user)}
                            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                              user.is_active ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            {user.is_active ? 'Disable' : 'Enable'}
                          </button>
                          {user.username !== 'admin' ? (
                            <button
                              onClick={() => handleDelete(user)}
                              className="rounded-full bg-rose-100 px-3 py-1.5 text-xs font-semibold text-rose-700"
                            >
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={(event) => handleSaveEdit(event, user)} className="space-y-3">
                        <h3 className="text-sm font-semibold text-slate-900">Edit User: {user.username}</h3>
                        <input
                          value={editForm.full_name}
                          onChange={(event) => setEditForm({ ...editForm, full_name: event.target.value })}
                          placeholder="Full name"
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                          required
                        />
                        <input
                          value={editForm.username}
                          disabled
                          className="w-full rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-sm"
                        />
                        <input
                          value={editForm.password}
                          onChange={(event) => setEditForm({ ...editForm, password: event.target.value })}
                          placeholder="New password (leave blank to keep current)"
                          type="password"
                          autoComplete="new-password"
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                        />
                        <RoleFields form={editForm} onChange={setEditForm} teachers={teachers} compact />

                        <PermissionEditor
                          permissions={editForm.permissions}
                          onChange={(permissions) => setEditForm({ ...editForm, permissions })}
                          expandedModules={expandedEditModules}
                          setExpandedModules={setExpandedEditModules}
                          modules={powerModules}
                        />

                        <div className="flex gap-2">
                          <button className="rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
                            Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="rounded-full bg-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
