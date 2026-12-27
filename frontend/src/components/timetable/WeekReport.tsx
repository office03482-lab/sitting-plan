import React, { useMemo, useState } from 'react';
import { BarChart3, BookOpen, Clock, DoorOpen, Layers, Users } from 'lucide-react';
import type { TimetableView } from '../../types';
import { buildWeekReport, formatDuration, subjectSolid, type WeekReportRow } from '../../utils/timetable';

type Tab = 'teachers' | 'subjects' | 'batches' | 'rooms';

const TABS: Array<{ key: Tab; label: string; icon: React.ElementType; bar: string }> = [
  { key: 'teachers', label: 'Teachers', icon: Users, bar: 'from-indigo-500 to-sky-500' },
  { key: 'subjects', label: 'Subjects', icon: BookOpen, bar: 'from-emerald-500 to-teal-500' },
  { key: 'batches', label: 'Batches', icon: Layers, bar: 'from-violet-500 to-fuchsia-500' },
  { key: 'rooms', label: 'Rooms', icon: DoorOpen, bar: 'from-amber-500 to-orange-500' },
];

const hours = (minutes: number) => formatDuration(minutes) || '0 min';

function StatTile({ label, value, tone }: { label: string; value: string | number; tone: string }) {
  return (
    <div className={`rounded-2xl px-4 py-3 text-white shadow-sm ${tone}`}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-white/85">{label}</div>
      <div className="mt-0.5 text-2xl font-extrabold leading-tight">{value}</div>
    </div>
  );
}

function ReportList({ rows, tab, bar }: { rows: WeekReportRow[]; tab: Tab; bar: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-400">No classes in the shown week.</p>;
  const max = Math.max(...rows.map((row) => row.minutes), 1);
  return (
    <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
      {rows.map((row, index) => (
        <div key={row.key} className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-bold text-slate-500 ring-1 ring-slate-200">{index + 1}</span>
              {tab === 'subjects' ? (
                <span className={`rounded-md px-2 py-0.5 text-sm font-bold ${subjectSolid(row.label).pill}`}>{row.label}</span>
              ) : (
                <span className="truncate text-[15px] font-bold text-slate-900" title={row.label}>{row.label}</span>
              )}
              {tab === 'teachers' && row.detail ? (
                <span className="hidden shrink-0 text-xs font-medium text-slate-500 sm:inline">{row.detail}</span>
              ) : null}
            </div>
            <div className="shrink-0 text-right">
              <span className="text-[15px] font-extrabold text-slate-900">{row.classes}</span>
              <span className="text-xs font-medium text-slate-500"> {row.classes === 1 ? 'class' : 'classes'} · </span>
              <span className="text-sm font-bold text-indigo-700">{hours(row.minutes)}</span>
            </div>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-white">
            <div className={`h-2 rounded-full bg-gradient-to-r ${bar}`} style={{ width: `${Math.max(5, (row.minutes / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Week report under the grid: totals, then load per teacher, subject, batch and room, and free hours. */
export default function WeekReport({
  entries,
  freeSlotsByDay,
  dayLabels,
  formatTime,
  cardClass,
}: {
  entries: TimetableView[];
  freeSlotsByDay: Array<{ day: string; freeSlots: string[] }>;
  dayLabels: Record<string, string>;
  formatTime: (value: string) => string;
  cardClass: string;
}) {
  const report = useMemo(() => buildWeekReport(entries), [entries]);
  const [tab, setTab] = useState<Tab>('teachers');
  const active = TABS.find((item) => item.key === tab) ?? TABS[0];

  return (
    <section className={`${cardClass} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-indigo-700 via-violet-700 to-sky-600 px-5 py-4 text-white">
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <BarChart3 size={20} /> Week Report
        </h3>
        <span className="text-sm text-white/85">For the shown week and filters</span>
      </div>

      <div className="space-y-5 p-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <StatTile label="Classes" value={report.totals.classes} tone="bg-gradient-to-br from-indigo-600 to-indigo-500" />
          <StatTile label="Teaching time" value={hours(report.totals.minutes)} tone="bg-gradient-to-br from-sky-600 to-cyan-500" />
          <StatTile label="Teachers" value={report.totals.teachers} tone="bg-gradient-to-br from-emerald-600 to-teal-500" />
          <StatTile label="Batches" value={report.totals.batches} tone="bg-gradient-to-br from-violet-600 to-fuchsia-500" />
          <StatTile label="Rooms used" value={report.totals.rooms} tone="bg-gradient-to-br from-amber-500 to-orange-500" />
          <StatTile label="Online" value={report.totals.online} tone="bg-gradient-to-br from-blue-600 to-sky-500" />
          <StatTile label="Breaks / Self study" value={`${report.totals.breaks} / ${report.totals.selfStudy}`} tone="bg-gradient-to-br from-slate-600 to-slate-500" />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <div className="mb-3 flex flex-wrap gap-2">
              {TABS.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                    tab === key ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Icon size={15} /> {label}
                  <span className={`rounded-full px-1.5 text-[11px] ${tab === key ? 'bg-white/25' : 'bg-white text-slate-500'}`}>
                    {report[key].length}
                  </span>
                </button>
              ))}
            </div>
            <ReportList rows={report[tab]} tab={tab} bar={active.bar} />
          </div>

          <div>
            <h4 className="mb-1 flex items-center gap-2 text-base font-bold text-slate-900">
              <Clock size={17} className="text-amber-600" /> Free hours (8 AM – 6 PM)
            </h4>
            <p className="mb-3 text-xs text-slate-500">Hours with no class at all, on days that have classes.</p>
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {freeSlotsByDay.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">No classes in the shown week.</p>
              ) : (
                freeSlotsByDay.map(({ day, freeSlots }) => (
                  <div key={day} className="rounded-xl border border-amber-100 bg-amber-50/60 px-3 py-2.5">
                    <div className="mb-1.5 text-sm font-bold text-slate-800">{dayLabels[day] || day}</div>
                    {freeSlots.length === 0 ? (
                      <span className="text-sm font-semibold text-emerald-700">Every hour has a class</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {freeSlots.map((slot) => (
                          <span key={slot} className="rounded-lg bg-amber-500 px-2 py-0.5 text-sm font-bold text-white">{formatTime(slot)}</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
