import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Download, FileQuestion, RefreshCw, Search } from 'lucide-react';

import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { ExamReportItem, ExamReportsResponse } from '@types';

type SourceFilter = 'all' | 'online' | 'offline' | 'exam_test';

const SOURCE_LABEL: Record<ExamReportItem['source'], string> = { online: 'Online test', offline: 'Offline exam', exam_test: 'Exam Test' };

const fmt = (value: number | null | undefined, suffix = '') =>
  value === null || value === undefined ? '-' : `${Number.isInteger(value) ? value : value.toFixed(1)}${suffix}`;

const fmtDate = (value: string | null) => {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

const csvField = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

function detailLink(item: ExamReportItem): string | null {
  if (item.source === 'offline') return `/offline-exams/details/${item.id}`;
  return item.result_id ? `/online-tests/results/${item.result_id}` : null;
}

export default function ExamReports() {
  const { authReady, sessionReady, schoolContextReady, session } = useAuth();
  const canRun = authReady && sessionReady && schoolContextReady && !!session;
  const schoolId = useEffectiveSchoolId();
  const [data, setData] = useState<ExamReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SourceFilter>('all');
  const [onlyWithResults, setOnlyWithResults] = useState(false);
  const requestRef = useRef(0);

  const load = async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.getExamReports();
      if (request === requestRef.current) setData(response.data);
    } catch (requestError) {
      if (request === requestRef.current) setError(getRequestErrorMessage(requestError, 'Exam reports could not be loaded.'));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!canRun) return;
    // Another school: forget the previous school's exams.
    setData(null);
    void load();
  }, [canRun, schoolId]);

  const items = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (data?.items || []).filter((item) => {
      if (source !== 'all' && item.source !== source) return false;
      if (onlyWithResults && !item.students) return false;
      if (!words) return true;
      return [item.title, item.code, item.batch_name].some((text) => String(text || '').toLowerCase().includes(words));
    });
  }, [data, query, source, onlyWithResults]);

  const downloadCsv = () => {
    const header = ['Type', 'Exam', 'Code', 'Batch', 'Date', 'Status', 'Total marks', 'Students', 'Average %', 'Highest', 'Lowest', 'Pass rate %'];
    const rows = items.map((item) => [
      SOURCE_LABEL[item.source], item.title, item.code, item.batch_name, fmtDate(item.date), item.status,
      item.total_marks, item.students, item.average_percentage, item.highest_score, item.lowest_score, item.pass_rate,
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvField).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    const now = new Date();
    link.href = url;
    link.download = `exam-reports-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const totals = data?.totals;

  return (
    <div className="space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><BarChart3 className="text-blue-600" /> Exam Reports</h1>
          <p className="mt-1 text-sm text-gray-600">Every online test and offline exam with its results in one place. Open an exam to see each student's marks.</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
          <button
            type="button"
            onClick={downloadCsv}
            disabled={!items.length}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Download size={16} /> Download CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Exams', totals?.exams],
          ['Exams with results', totals?.exams_with_results],
          ['Student results', totals?.results],
          ['Average score', totals ? fmt(totals.average_percentage, '%') : undefined],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
            <p className="mt-1 text-2xl font-bold text-gray-900">{value ?? '-'}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3">
        <label className="relative min-w-[200px] flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search exam, code or batch"
            aria-label="Search exams"
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none"
          />
        </label>
        <select
          value={source}
          onChange={(event) => setSource(event.target.value as SourceFilter)}
          aria-label="Exam type"
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="all">All exams</option>
          <option value="online">Online tests</option>
          <option value="offline">Offline exams</option>
          <option value="exam_test">Exam Test</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={onlyWithResults} onChange={(event) => setOnlyWithResults(event.target.checked)} />
          Only exams with results
        </label>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
          <button type="button" onClick={() => void load()} className="font-semibold underline">Try again</button>
        </div>
      ) : null}

      {loading && !data ? (
        <p className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">Loading exam reports...</p>
      ) : !error && !items.length ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
          <FileQuestion className="mx-auto text-gray-400" />
          <p className="mt-2 font-medium text-gray-800">{data?.items.length ? 'No exam matches these filters.' : 'No exams yet.'}</p>
          <p className="mt-1 text-sm text-gray-500">
            {data?.items.length ? 'Change the search or filters.' : 'Online tests and offline exams of this school will show here.'}
          </p>
        </div>
      ) : items.length ? (
        <>
          {/* Phones: one card per exam. */}
          <div className="grid gap-3 md:hidden">
            {items.map((item) => {
              const link = detailLink(item);
              return (
                <div key={`${item.source}-${item.id}`} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-gray-900">{item.title}</p>
                      <p className="text-xs text-gray-500">{SOURCE_LABEL[item.source]} · {item.batch_name || (item.source === 'exam_test' ? 'Exam Test students' : 'All batches')} · {fmtDate(item.date)}</p>
                    </div>
                    {link ? <Link to={link} className="shrink-0 text-sm font-semibold text-blue-700">Open</Link> : null}
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                    <div><p className="text-xs text-gray-500">Students</p><p className="font-semibold">{item.students}</p></div>
                    <div><p className="text-xs text-gray-500">Average</p><p className="font-semibold">{fmt(item.average_percentage, '%')}</p></div>
                    <div><p className="text-xs text-gray-500">Pass rate</p><p className="font-semibold">{fmt(item.pass_rate, '%')}</p></div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm md:block">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Exam</th>
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Students</th>
                  <th className="px-4 py-3 text-right">Average</th>
                  <th className="px-4 py-3 text-right">Highest / Lowest</th>
                  <th className="px-4 py-3 text-right">Pass rate</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {items.map((item) => {
                  const link = detailLink(item);
                  return (
                    <tr key={`${item.source}-${item.id}`} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">{item.title}</p>
                        <p className="text-xs text-gray-500">
                          {SOURCE_LABEL[item.source]}{item.code ? ` · ${item.code}` : ''}{item.total_marks ? ` · ${fmt(item.total_marks)} marks` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-gray-700">{item.batch_name || (item.source === 'exam_test' ? '-' : 'All batches')}</td>
                      <td className="px-4 py-3 text-gray-700">{fmtDate(item.date)}</td>
                      <td className="px-4 py-3 text-right font-medium">{item.students}</td>
                      <td className="px-4 py-3 text-right">{fmt(item.average_percentage, '%')}</td>
                      <td className="px-4 py-3 text-right">{fmt(item.highest_score)} / {fmt(item.lowest_score)}</td>
                      <td className="px-4 py-3 text-right" title={item.pass_rate === null ? 'No pass marks set for this exam' : undefined}>{fmt(item.pass_rate, '%')}</td>
                      <td className="px-4 py-3 text-right">
                        {link ? (
                          <Link to={link} className="font-semibold text-blue-700 hover:underline">Open</Link>
                        ) : item.source === 'exam_test' ? (
                          <span className="text-xs text-gray-500">In Exam Test</span>
                        ) : (
                          <span className="text-xs text-gray-400">No results yet</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
