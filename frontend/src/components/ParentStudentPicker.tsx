import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, UserRound, X } from 'lucide-react';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { ParentPortalChild } from '@types';

/**
 * Parent Portal for admins: instead of one long list of every student, the admin searches
 * for a student and every Parent Portal page then shows that one student. The choice is kept
 * for the browser session (per school), so moving between the portal pages keeps it.
 * Parents never see this; they keep their own linked children.
 */

export type ParentPortalPickedStudent = Pick<ParentPortalChild, 'student_id' | 'student_name' | 'class_name' | 'section' | 'roll_number'>;

const storageKey = (schoolId: string | number) => `parent-portal-admin-student:${schoolId}`;
const listeners = new Set<(value: ParentPortalPickedStudent | null) => void>();

const readStored = (schoolId: string | number): ParentPortalPickedStudent | null => {
  try {
    const raw = window.sessionStorage.getItem(storageKey(schoolId));
    return raw ? (JSON.parse(raw) as ParentPortalPickedStudent) : null;
  } catch {
    return null;
  }
};

/** True when the Parent Portal is opened by an admin rather than a parent. */
export function useIsParentPortalAdmin(): boolean {
  const { user } = useAuth();
  return user?.role === 'admin';
}

export function useParentPortalAdminStudent(): [ParentPortalPickedStudent | null, (value: ParentPortalPickedStudent | null) => void] {
  const schoolId = useEffectiveSchoolId();
  const [value, setValue] = useState<ParentPortalPickedStudent | null>(() => readStored(schoolId));

  useEffect(() => {
    setValue(readStored(schoolId));
  }, [schoolId]);

  useEffect(() => {
    listeners.add(setValue);
    return () => {
      listeners.delete(setValue);
    };
  }, []);

  const update = useCallback(
    (next: ParentPortalPickedStudent | null) => {
      try {
        if (next) window.sessionStorage.setItem(storageKey(schoolId), JSON.stringify(next));
        else window.sessionStorage.removeItem(storageKey(schoolId));
      } catch {
        // Storage blocked: the choice still works on this page.
      }
      listeners.forEach((listener) => listener(next));
    },
    [schoolId],
  );

  return [value, update];
}

const describe = (student: ParentPortalPickedStudent) =>
  [
    [student.class_name, student.section].filter(Boolean).join(' '),
    student.roll_number ? `Roll ${student.roll_number}` : '',
  ]
    .filter(Boolean)
    .join(' - ');

export function ParentStudentPicker({
  value,
  onChange,
}: {
  value: ParentPortalPickedStudent | null;
  onChange: (value: ParentPortalPickedStudent | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<ParentPortalChild[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        setSearching(true);
        setError('');
        const response = await apiService.getParentPortalChildren({ search: query.trim(), limit: 50, signal: controller.signal });
        setResults(Array.isArray(response.data) ? response.data : []);
      } catch (err: any) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
        setError(getRequestErrorMessage(err, 'Students could not be searched.'));
        setResults([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, open]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div ref={boxRef} className="relative w-full sm:w-96">
      {value && !open ? (
        <div className="flex items-center gap-3 rounded-2xl border border-violet-200 bg-violet-50 px-3 py-2">
          <UserRound className="h-5 w-5 shrink-0 text-violet-600" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900">{value.student_name}</p>
            <p className="truncate text-xs text-slate-500">{describe(value) || 'Student'}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setOpen(true);
            }}
            className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100"
          >
            Change
          </button>
        </div>
      ) : (
        <label className="flex items-center gap-2 rounded-2xl border border-slate-300 bg-white px-3 py-2 focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-100">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            autoFocus={open}
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
            }}
            placeholder="Search student by name, roll no. or class"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            aria-label="Search student"
          />
          {value ? (
            <button type="button" onClick={() => setOpen(false)} aria-label="Keep the chosen student" className="text-slate-400 hover:text-slate-600">
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </label>
      )}

      {open ? (
        <div className="absolute right-0 z-30 mt-2 max-h-80 w-full overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl">
          {searching ? <p className="px-3 py-2 text-sm text-slate-500">Searching…</p> : null}
          {!searching && error ? <p className="px-3 py-2 text-sm text-rose-600">{error}</p> : null}
          {!searching && !error && results.length === 0 ? (
            <p className="px-3 py-2 text-sm text-slate-500">{query.trim() ? 'No student matches this search.' : 'No students found.'}</p>
          ) : null}
          {!searching && results.map((student) => (
            <button
              key={student.student_id}
              type="button"
              onClick={() => {
                onChange({
                  student_id: student.student_id,
                  student_name: student.student_name,
                  class_name: student.class_name,
                  section: student.section,
                  roll_number: student.roll_number,
                });
                setOpen(false);
                setQuery('');
              }}
              className={`block w-full rounded-xl px-3 py-2 text-left transition hover:bg-violet-50 ${value?.student_id === student.student_id ? 'bg-violet-50' : ''}`}
            >
              <span className="block text-sm font-semibold text-slate-900">{student.student_name}</span>
              <span className="block text-xs text-slate-500">{describe(student) || 'Student'}</span>
            </button>
          ))}
          {!searching && results.length >= 50 ? (
            <p className="px-3 py-1.5 text-[11px] text-slate-400">Showing the first 50. Type more of the name to narrow it down.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Shown on a Parent Portal page while the admin has not picked a student yet. */
export function PickStudentPrompt() {
  return (
    <section className="rounded-3xl border border-dashed border-violet-200 bg-white p-10 text-center">
      <Search className="mx-auto h-8 w-8 text-violet-400" />
      <p className="mt-3 text-base font-semibold text-slate-800">Search a student to see their Parent Portal</p>
      <p className="mt-1 text-sm text-slate-500">Use the search box above by name, roll number, admission number or class.</p>
    </section>
  );
}
