import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { PlatformAuditLog, PlatformSchoolSummary } from '@types';
import { actionTone, areaLabel, auditDetails, auditSubject, describeAction } from '@/utils/auditLogText';
import type { AuditTone } from '@/utils/auditLogText';

const PAGE_SIZE = 50;

const TONE_STYLES: Record<AuditTone, { dot: string; badge: string }> = {
  created: { dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  updated: { dot: 'bg-sky-500', badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
  removed: { dot: 'bg-rose-500', badge: 'bg-rose-50 text-rose-700 ring-rose-200' },
  security: { dot: 'bg-amber-500', badge: 'bg-amber-50 text-amber-800 ring-amber-200' },
  other: { dot: 'bg-slate-400', badge: 'bg-slate-100 text-slate-700 ring-slate-200' },
};

const INPUT =
  'w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-sky-400 focus:ring-4 focus:ring-sky-100';

function formatWhen(value?: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export default function PlatformAuditLogs() {
  const [logs, setLogs] = useState<PlatformAuditLog[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [modules, setModules] = useState<string[]>([]);
  const [schools, setSchools] = useState<PlatformSchoolSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [moduleKey, setModuleKey] = useState('');
  const [includeSystem, setIncludeSystem] = useState(false);
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    apiService
      .listPlatformSchools()
      .then((response) => setSchools(response.data.items || []))
      .catch(() => setSchools([]));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiService
      .listPlatformAuditLogs({
        q: search || undefined,
        school_id: schoolId || undefined,
        module_key: moduleKey || undefined,
        include_system: includeSystem || undefined,
        limit: PAGE_SIZE,
        offset,
      })
      .then((response) => {
        if (!active) return;
        setLogs(response.data?.items || []);
        setTotalCount(response.data?.total_count || 0);
        setModules(response.data?.modules || []);
        setError(null);
      })
      .catch((requestError: any) => {
        if (active) setError(getRequestErrorMessage(requestError, 'Audit logs could not be loaded.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, schoolId, moduleKey, includeSystem, offset]);

  const applySearch = (event: FormEvent) => {
    event.preventDefault();
    setOffset(0);
    setSearch(searchInput.trim());
  };

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setSchoolId('');
    setModuleKey('');
    setIncludeSystem(false);
    setOffset(0);
  };

  const hasFilters = Boolean(search || schoolId || moduleKey || includeSystem);
  const pageStart = totalCount ? offset + 1 : 0;
  const pageEnd = offset + logs.length;

  return (
    <div className="space-y-6 p-4 md:p-6">
      <section className="rounded-[2rem] bg-gradient-to-br from-slate-950 via-indigo-900 to-sky-700 p-8 text-white shadow-xl">
        <p className="text-sm font-semibold uppercase tracking-[0.28em] text-sky-100/80">Platform Administration</p>
        <h1 className="mt-3 text-3xl font-bold">Audit Logs</h1>
        <p className="mt-3 max-w-3xl text-sm text-sky-50/90">
          Who did what, and when, in every school. Newest first. Use this to check changes to accounts, permissions, tests,
          fees and other records.
        </p>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <form onSubmit={applySearch} className="grid gap-3 lg:grid-cols-[1.5fr_1fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search a name, username or action, then press Enter"
              className={`${INPUT} pl-11`}
            />
          </div>
          <select
            value={schoolId}
            onChange={(event) => {
              setOffset(0);
              setSchoolId(event.target.value);
            }}
            className={INPUT}
            aria-label="School"
          >
            <option value="">All schools</option>
            {schools.map((school) => (
              <option key={school.id} value={school.id}>
                {school.name}
              </option>
            ))}
          </select>
          <select
            value={moduleKey}
            onChange={(event) => {
              setOffset(0);
              setModuleKey(event.target.value);
            }}
            className={INPUT}
            aria-label="Area"
          >
            <option value="">All areas</option>
            {modules.map((key) => (
              <option key={key} value={key}>
                {areaLabel(key)}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Search
          </button>
        </form>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeSystem}
                onChange={(event) => {
                  setOffset(0);
                  setIncludeSystem(event.target.checked);
                }}
                className="h-4 w-4 rounded border-slate-300"
              />
              Show automatic entries
            </label>
            {hasFilters ? (
              <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:text-sky-900">
                <X className="h-4 w-4" />
                Clear filters
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <span>{loading ? 'Loading…' : `Showing ${pageStart}–${pageEnd} of ${totalCount}`}</span>
            <button
              type="button"
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              disabled={offset === 0 || loading}
              className="rounded-full border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setOffset(offset + PAGE_SIZE)}
              disabled={pageEnd >= totalCount || loading}
              className="rounded-full border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
        {!includeSystem ? (
          <p className="mt-2 text-xs text-slate-500">
            Automatic entries (analytics recalculations and report views) are hidden. They are kept, not deleted.
          </p>
        ) : null}
      </section>

      {error ? <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : null}

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="space-y-3 p-5" aria-label="Loading">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-2xl bg-slate-100" />
            ))}
          </div>
        ) : null}

        {!loading && !logs.length ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-slate-500">
            <ShieldCheck className="h-8 w-8 text-slate-300" />
            No entries match these filters.
          </div>
        ) : null}

        {!loading ? (
          <ul className="divide-y divide-slate-100">
            {logs.map((log) => {
              const tone = TONE_STYLES[actionTone(log.action)];
              const subject = auditSubject(log);
              const details = auditDetails(log);
              const isOpen = openId === log.id;
              return (
                <li key={log.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${tone.dot}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${tone.badge}`}>{describeAction(log)}</span>
                        {subject ? <span className="font-semibold text-slate-900">{subject}</span> : null}
                      </div>
                      <p className="mt-1 text-sm text-slate-500">
                        By <span className="font-medium text-slate-700">{log.profile_name || 'System'}</span>
                        {log.school_name ? <> · {log.school_name}</> : null}
                        {' · '}
                        {areaLabel(log.module_key)}
                        {' · '}
                        {formatWhen(log.created_at)}
                      </p>
                      {!isOpen && details.length ? (
                        <p className="mt-1 truncate text-xs text-slate-500">
                          {details.slice(0, 3).map((item) => `${item.label}: ${item.value}`).join(' · ')}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpenId(isOpen ? null : log.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      Details
                    </button>
                  </div>

                  {isOpen ? (
                    <div className="ml-5 mt-3 rounded-2xl bg-slate-50 p-4 text-sm">
                      {details.length ? (
                        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                          {details.map((item) => (
                            <div key={item.label} className="flex gap-2">
                              <dt className="shrink-0 text-slate-500">{item.label}:</dt>
                              <dd className="break-words font-medium text-slate-800">{item.value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="text-slate-500">No further details were recorded.</p>
                      )}
                      <p className="mt-3 border-t border-slate-200 pt-3 text-xs text-slate-400">
                        Action code: {log.action}
                        {log.entity_table ? ` · Record: ${log.entity_table}` : ''}
                        {log.ip_address ? ` · IP: ${log.ip_address}` : ''}
                      </p>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
