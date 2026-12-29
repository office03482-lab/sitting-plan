import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, Loader2, Radio } from 'lucide-react';

import { apiService, getRequestErrorMessage } from '@services/api';
import type { LiveClassSession } from '@types';
import { localDateKey, pickLiveClassAlerts, sessionTimeLabel } from '../../utils/liveClasses';
import { safeUrl } from '@/utils/safeUrl';

const REFRESH_MS = 60_000;

function dayWord(sessionDate: string) {
  return String(sessionDate).slice(0, 10) === localDateKey() ? 'Today' : 'Tomorrow';
}

/**
 * In-app notice for students: a class that is live now (with Join), and classes scheduled for
 * today or tomorrow. The list comes from the server already limited to the student's own batch.
 * Pass `sessions` to reuse a list the page has loaded; without it the notice loads and refreshes itself.
 */
export default function LiveClassAlerts({
  sessions: givenSessions,
  onJoined,
  showLinkToPage = true,
}: {
  sessions?: LiveClassSession[];
  onJoined?: () => void;
  showLinkToPage?: boolean;
}) {
  const [ownSessions, setOwnSessions] = useState<LiveClassSession[]>([]);
  const [joiningId, setJoiningId] = useState('');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const sessions = givenSessions ?? ownSessions;

  useEffect(() => {
    if (givenSessions) return undefined;
    let alive = true;
    const load = () => {
      apiService
        .listLiveClasses({ limit: 50 })
        .then((response) => { if (alive) setOwnSessions(response.data || []); })
        .catch(() => { if (alive) setOwnSessions([]); });
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [givenSessions]);

  const { live, upcoming } = pickLiveClassAlerts(sessions);
  if (!live.length && !upcoming.length && !message) return null;

  const join = async (session: LiveClassSession) => {
    // Open the meeting tab straight from the click so the browser does not block it.
    const meetingTab = safeUrl(session.meeting_link) ? window.open('', '_blank') : null;
    if (meetingTab) meetingTab.opener = null;
    try {
      setJoiningId(session.id);
      await apiService.joinLiveClass(session.id);
      if (meetingTab && safeUrl(session.meeting_link)) meetingTab.location.href = safeUrl(session.meeting_link) as string;
      setMessage({ type: 'success', text: session.meeting_link ? 'You joined the class. The meeting opened in a new tab.' : 'You joined the class.' });
      onJoined?.();
    } catch (error) {
      meetingTab?.close();
      setMessage({ type: 'error', text: getRequestErrorMessage(error, 'Could not join the class.') });
    } finally {
      setJoiningId('');
    }
  };

  return (
    <div className="space-y-3">
      {live.map((session) => (
        <div key={session.id} className="flex flex-col gap-3 rounded-2xl bg-gradient-to-r from-rose-600 to-pink-500 px-5 py-4 text-white shadow-lg sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="relative mt-1 flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-white" />
            </span>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-white/85">Live now</p>
              <p className="text-lg font-extrabold leading-tight">
                {session.timetable_entry?.subject || 'Live class'}
                {session.timetable_entry?.teacher_name ? ` · ${session.timetable_entry.teacher_name}` : ''}
              </p>
              <p className="text-sm text-white/90">{session.timetable_entry?.class_name} · {sessionTimeLabel(session)}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void join(session)}
            disabled={joiningId === session.id}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-extrabold text-rose-700 shadow hover:bg-rose-50 disabled:opacity-70"
          >
            {joiningId === session.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />}
            Join now
          </button>
        </div>
      ))}

      {upcoming.length ? (
        <div className="rounded-2xl border border-sky-200 bg-gradient-to-r from-sky-50 to-indigo-50 px-5 py-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-bold text-indigo-900">
              <BellRing className="h-4 w-4 text-indigo-600" /> Upcoming live {upcoming.length === 1 ? 'class' : 'classes'}
            </p>
            {showLinkToPage ? (
              <Link to="/live-classes" className="text-xs font-semibold text-indigo-700 hover:underline">Open Live Classes</Link>
            ) : null}
          </div>
          <ul className="mt-2 space-y-1.5">
            {upcoming.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center gap-x-2 text-[15px]">
                <span className="rounded-md bg-indigo-600 px-2 py-0.5 text-xs font-bold text-white">{dayWord(session.session_date)}</span>
                <span className="font-bold text-slate-900">{sessionTimeLabel(session)}</span>
                <span className="text-slate-700">
                  · {session.timetable_entry?.subject || 'Live class'}
                  {session.timetable_entry?.teacher_name ? ` · ${session.timetable_entry.teacher_name}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {message ? (
        <p className={`rounded-xl px-4 py-2 text-sm font-semibold ${message.type === 'success' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
