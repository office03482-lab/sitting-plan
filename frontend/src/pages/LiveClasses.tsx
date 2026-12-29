import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  Clock,
  Link as LinkIcon,
  Loader2,
  PlayCircle,
  Radio,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  UserRound,
  Users,
  Video,
} from 'lucide-react';

import { Alert } from '@components/Alert';
import LiveClassAlerts from '@components/liveClasses/LiveClassAlerts';
import { LoadingSpinner } from '@components/LoadingSpinner';
import { useAuth } from '@/contexts/AuthProvider';
import { apiService, getRequestErrorMessage } from '@services/api';
import type { LiveClassAttendance, LiveClassSession, TimetableView } from '@types';
import {
  STATUS_STYLES,
  localDateKey,
  sessionTimeLabel,
  sortTimetableForLive,
  timetableOptionLabel,
} from '../utils/liveClasses';
import { safeUrl } from '@/utils/safeUrl';

type BannerState = { type: 'success' | 'error' | 'warning' | 'info'; message: string } | null;

type CreateSessionForm = {
  timetable_entry_id: string;
  session_date: string;
  provider: string;
  meeting_link: string;
  meeting_id: string;
  meeting_password: string;
};

type RecordingForm = {
  title: string;
  recording_url: string;
  notes_url: string;
  duration_minutes: string;
  recording_file_name?: string;
  notes_file_name?: string;
};

const WEEK_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const newCreateForm = (): CreateSessionForm => ({
  timetable_entry_id: '',
  session_date: localDateKey(),
  provider: 'google_meet',
  meeting_link: '',
  meeting_id: '',
  meeting_password: '',
});

const initialRecordingForm: RecordingForm = {
  title: '',
  recording_url: '',
  notes_url: '',
  duration_minutes: '',
};

const PROVIDERS: Record<string, string> = {
  google_meet: 'Google Meet',
  zoom: 'Zoom',
  microsoft_teams: 'Microsoft Teams',
  jitsi_meet: 'Jitsi Meet',
};

const cardClass = 'rounded-3xl border border-slate-200 bg-white shadow-sm';
const inputClass = 'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100';
const labelClass = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500';

function formatDateTime(value?: string | null) {
  if (!value) return 'Not yet';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function formatDateLabel(value?: string | null) {
  if (!value) return '';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDuration(seconds?: number | null) {
  const total = Number(seconds || 0);
  if (!total) return '0m';
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function StatTile({ label, value, icon: Icon, tone }: { label: string; value: string | number; icon: React.ElementType; tone: string }) {
  return (
    <div className={`rounded-2xl px-4 py-3.5 text-white shadow-sm ${tone}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-white/85">{label}</span>
        <Icon className="h-5 w-5 text-white/80" />
      </div>
      <div className="mt-1 text-3xl font-extrabold leading-tight">{value}</div>
    </div>
  );
}

export default function LiveClasses() {
  const { authReady, sessionReady, schoolContextReady, session, user } = useAuth();
  const canRunRequests = authReady && sessionReady && schoolContextReady && !!session;
  const roleKey = String(user?.role_key || user?.role || '').toLowerCase();
  const isTeacher = user?.role === 'teacher' || roleKey === 'teacher';
  const isStudent = user?.role === 'student' || roleKey === 'student';
  const isParent = roleKey === 'parent' || Boolean(user?.permissions?.includes('edupay.parent_portal'));
  const isAdmin = user?.role === 'admin' || roleKey === 'school_admin' || roleKey === 'platform_admin';
  const canManage = isTeacher || isAdmin;
  const canJoin = isStudent;
  const canViewAttendance = canManage || isParent;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sessions, setSessions] = useState<LiveClassSession[]>([]);
  const [timetableEntries, setTimetableEntries] = useState<TimetableView[]>([]);
  const [timetableLoading, setTimetableLoading] = useState(false);
  const [attendanceRows, setAttendanceRows] = useState<Record<string, LiveClassAttendance[]>>({});
  const [attendanceLoadingId, setAttendanceLoadingId] = useState('');
  const [recordingSessionId, setRecordingSessionId] = useState('');
  const [banner, setBanner] = useState<BannerState>(null);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createForm, setCreateForm] = useState<CreateSessionForm>(newCreateForm);
  const [recordingForms, setRecordingForms] = useState<Record<string, RecordingForm>>({});
  const [uploadingAssetKey, setUploadingAssetKey] = useState('');
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});

  const visibleSessions = useMemo(() => {
    const list = statusFilter ? sessions.filter((item) => item.status === statusFilter) : sessions;
    // Live first, then upcoming, then the rest by date.
    const order: Record<string, number> = { live: 0, scheduled: 1, ended: 2, cancelled: 3 };
    return [...list].sort(
      (a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || String(b.session_date).localeCompare(String(a.session_date)),
    );
  }, [sessions, statusFilter]);

  const loadSessions = async (showRefresh = false) => {
    if (!canRunRequests) return;
    try {
      setError('');
      if (showRefresh) setRefreshing(true);
      else setLoading(true);
      const response = await apiService.listLiveClasses({ limit: 200 });
      setSessions(response.data || []);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load live classes.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Only the classes that run on the chosen date, so the list is short and the day always matches.
  const loadTimetableForDate = async (dateKey: string) => {
    if (!canManage || !dateKey) return;
    try {
      setTimetableLoading(true);
      const weekday = WEEK_DAYS[new Date(`${dateKey}T00:00:00`).getDay()];
      const response = await apiService.listTimetableEntries({ range_start: dateKey, range_end: dateKey });
      const entries = (response.data || []).filter(
        (item) => item.day_of_week === weekday && item.session_type !== 'break_time' && item.session_type !== 'self_study',
      );
      const sorted = sortTimetableForLive(entries);
      setTimetableEntries(sorted);
      setCreateForm((current) => ({
        ...current,
        timetable_entry_id: sorted.some((item) => String(item.id) === current.timetable_entry_id)
          ? current.timetable_entry_id
          : String(sorted.find((item) => item.session_mode === 'online')?.id || ''),
      }));
    } catch {
      setTimetableEntries([]);
    } finally {
      setTimetableLoading(false);
    }
  };

  useEffect(() => {
    if (!canRunRequests) return;
    void loadSessions();
  }, [canRunRequests]);

  useEffect(() => {
    if (!canRunRequests) return;
    void loadTimetableForDate(createForm.session_date);
  }, [canRunRequests, createForm.session_date, canManage]);

  const selectedEntry = timetableEntries.find((item) => String(item.id) === createForm.timetable_entry_id);

  const handleCreateSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      setSaving(true);
      await apiService.createLiveClass({
        timetable_entry_id: createForm.timetable_entry_id,
        session_date: createForm.session_date,
        provider: createForm.provider,
        meeting_link: createForm.meeting_link.trim() || undefined,
        meeting_id: createForm.meeting_id.trim() || undefined,
        meeting_password: createForm.meeting_password.trim() || undefined,
      });
      setBanner({
        type: 'success',
        message: `Live class scheduled for ${selectedEntry?.class_name || 'the class'} on ${formatDateLabel(createForm.session_date)}.`,
      });
      setCreateForm((current) => ({ ...newCreateForm(), session_date: current.session_date }));
      await loadSessions(true);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Could not schedule the live class.') });
    } finally {
      setSaving(false);
    }
  };

  const handleLoadAttendance = async (sessionId: string) => {
    try {
      setAttendanceLoadingId(sessionId);
      const response = await apiService.getLiveClassAttendance(sessionId);
      setAttendanceRows((current) => ({ ...current, [sessionId]: response.data || [] }));
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Could not load attendance.') });
    } finally {
      setAttendanceLoadingId('');
    }
  };

  const handleSessionAction = async (sessionItem: LiveClassSession, action: 'start' | 'end' | 'join' | 'leave' | 'cancel' | 'delete') => {
    const sessionId = sessionItem.id;
    const label = sessionItem.timetable_entry?.class_name || 'this class';
    if (action === 'cancel' && !window.confirm(`Cancel the live class for ${label}? Students will see it as cancelled.`)) return;
    if (action === 'delete' && !window.confirm(`Delete the live class for ${label}? This cannot be undone.`)) return;
    if (action === 'end' && !window.confirm(`End the live class for ${label} now? Students still in it get their time counted up to now.`)) return;
    // Open the meeting tab straight from the click, so the browser does not block it as a pop-up.
    const meetingTab = action === 'join' && safeUrl(sessionItem.meeting_link) ? window.open('', '_blank') : null;
    if (meetingTab) meetingTab.opener = null;
    try {
      setSaving(true);
      if (action === 'start') await apiService.startLiveClass(sessionId);
      else if (action === 'end') await apiService.endLiveClass(sessionId);
      else if (action === 'join') await apiService.joinLiveClass(sessionId);
      else if (action === 'leave') await apiService.leaveLiveClass(sessionId);
      else if (action === 'cancel') await apiService.cancelLiveClass(sessionId);
      else await apiService.deleteLiveClass(sessionId);
      if (meetingTab && safeUrl(sessionItem.meeting_link)) meetingTab.location.href = safeUrl(sessionItem.meeting_link) as string;
      const labelMap = {
        start: `Live class started for ${label}.`,
        end: `Live class ended for ${label}. Attendance is saved.`,
        join: sessionItem.meeting_link ? 'You joined the class. The meeting opened in a new tab.' : 'You joined the class.',
        leave: 'You left the class. Your attendance is saved.',
        cancel: `Live class cancelled for ${label}.`,
        delete: `Live class deleted for ${label}.`,
      };
      setBanner({ type: 'success', message: labelMap[action] });
      await loadSessions(true);
      if (attendanceRows[sessionId] && action !== 'delete') await handleLoadAttendance(sessionId);
    } catch (requestError) {
      meetingTab?.close();
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, `Could not ${action} the live class.`) });
    } finally {
      setSaving(false);
    }
  };

  const handleRecordingUpload = async (sessionId: string) => {
    const form = recordingForms[sessionId] || initialRecordingForm;
    if (!form.recording_url) {
      setBanner({ type: 'warning', message: 'Upload the recording video first, then save.' });
      return;
    }
    try {
      setSaving(true);
      await apiService.uploadLiveClassRecording(sessionId, {
        title: form.title || 'Live class recording',
        recording_url: form.recording_url,
        notes_url: form.notes_url || undefined,
        duration_seconds: Math.round(Number(form.duration_minutes || 0) * 60),
      });
      setBanner({ type: 'success', message: 'Recording and notes saved.' });
      setRecordingForms((current) => ({ ...current, [sessionId]: initialRecordingForm }));
      setRecordingSessionId('');
      await loadSessions(true);
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Could not save the recording.') });
    } finally {
      setSaving(false);
    }
  };

  const trackUploadProgress = (key: string) => (progressEvent: { loaded?: number; total?: number }) => {
    const total = Number(progressEvent.total || 0);
    const loaded = Number(progressEvent.loaded || 0);
    if (!total) return;
    setUploadProgress((current) => ({ ...current, [key]: Math.round((loaded / total) * 100) }));
  };

  const updateRecordingForm = (sessionId: string, patch: Partial<RecordingForm>) => {
    setRecordingForms((current) => ({
      ...current,
      [sessionId]: { ...(current[sessionId] || initialRecordingForm), ...patch },
    }));
  };

  const handleRecordingAssetUpload = async (sessionId: string, kind: 'recording' | 'notes', file: File) => {
    const key = `${sessionId}-${kind}`;
    try {
      setUploadingAssetKey(key);
      if (kind === 'recording') {
        const response = await apiService.uploadVideo(file, { purpose: 'live_class_recording', onUploadProgress: trackUploadProgress(key) });
        updateRecordingForm(sessionId, { recording_url: response.data.url, recording_file_name: response.data.file_name });
        setBanner({ type: 'success', message: 'Recording uploaded. Press Save Recording to attach it.' });
      } else {
        const response = await apiService.uploadDocument(file, { purpose: 'notes', onUploadProgress: trackUploadProgress(key) });
        updateRecordingForm(sessionId, { notes_url: response.data.url, notes_file_name: response.data.file_name });
        setBanner({ type: 'success', message: 'Notes uploaded. Press Save Recording to attach them.' });
      }
    } catch (requestError) {
      setBanner({ type: 'error', message: getRequestErrorMessage(requestError, 'Could not upload the file.') });
    } finally {
      setUploadingAssetKey('');
    }
  };

  if (loading) {
    return <LoadingSpinner message="Loading live classes..." />;
  }

  const liveCount = sessions.filter((item) => item.status === 'live').length;
  const upcomingCount = sessions.filter((item) => item.status === 'scheduled').length;
  const endedWithAttendance = sessions.filter((item) => item.status === 'ended');
  const averageAttendance = endedWithAttendance.length
    ? Math.round(endedWithAttendance.reduce((sum, item) => sum + Number(item.attendance_rate || 0), 0) / endedWithAttendance.length)
    : 0;

  return (
    <div className="min-h-screen space-y-6 bg-gradient-to-br from-slate-50 via-indigo-50/40 to-sky-50 p-4 md:p-6">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-r from-indigo-700 via-violet-700 to-sky-600 px-6 py-6 text-white shadow-lg">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/75">Academics</p>
            <h1 className="mt-1 text-3xl font-extrabold">Live Classes</h1>
            <p className="mt-1 text-sm text-white/85">
              {canManage
                ? 'Turn a timetable class into an online session, start it, and see who attended.'
                : 'Your online classes. Join when a class is live.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="rounded-xl border border-white/30 bg-white/15 px-3 py-2 text-sm font-semibold text-white backdrop-blur [&>option]:text-slate-900"
            >
              <option value="">All statuses</option>
              <option value="live">Live now</option>
              <option value="scheduled">Scheduled</option>
              <option value="ended">Ended</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <button
              type="button"
              onClick={() => void loadSessions(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50 disabled:opacity-70"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </section>

      {canJoin ? <LiveClassAlerts sessions={sessions} onJoined={() => void loadSessions(true)} showLinkToPage={false} /> : null}

      {banner ? <Alert type={banner.type} message={banner.message} onClose={() => setBanner(null)} /> : null}
      {error ? <Alert type="error" message={error} onClose={() => setError('')} /> : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Live now" value={liveCount} icon={Radio} tone="bg-gradient-to-br from-rose-600 to-pink-500" />
        <StatTile label="Scheduled" value={upcomingCount} icon={CalendarClock} tone="bg-gradient-to-br from-sky-600 to-cyan-500" />
        <StatTile label="Avg attendance (ended)" value={`${averageAttendance}%`} icon={Users} tone="bg-gradient-to-br from-emerald-600 to-teal-500" />
        <StatTile label="Recordings" value={sessions.filter((item) => item.recording_url).length} icon={Video} tone="bg-gradient-to-br from-violet-600 to-fuchsia-500" />
      </div>

      {canManage ? (
        <section className={`${cardClass} p-5`}>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <CalendarClock className="h-5 w-5 text-indigo-600" /> Schedule a live class
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">Pick the date, then one of that day's timetable classes. Online classes are listed first.</p>
          <form onSubmit={handleCreateSession} className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <label className={labelClass}>Date *</label>
              <input
                type="date"
                value={createForm.session_date}
                onChange={(event) => setCreateForm((current) => ({ ...current, session_date: event.target.value }))}
                className={inputClass}
                required
              />
              <p className="mt-1 text-xs text-slate-500">{formatDateLabel(createForm.session_date)}</p>
            </div>
            <div className="md:col-span-1 xl:col-span-3">
              <label className={labelClass}>Timetable class *</label>
              <select
                value={createForm.timetable_entry_id}
                onChange={(event) => setCreateForm((current) => ({ ...current, timetable_entry_id: event.target.value }))}
                className={inputClass}
                required
                disabled={timetableLoading}
              >
                <option value="">
                  {timetableLoading ? 'Loading classes...' : timetableEntries.length ? `Select one of ${timetableEntries.length} classes` : 'No timetable classes on this date'}
                </option>
                {timetableEntries.map((item) => (
                  <option key={item.id} value={String(item.id)}>{timetableOptionLabel(item)}</option>
                ))}
              </select>
              {selectedEntry && selectedEntry.session_mode !== 'online' ? (
                <p className="mt-1 text-xs font-medium text-amber-700">This is an offline class; scheduling it marks the timetable class as online.</p>
              ) : null}
            </div>
            <div>
              <label className={labelClass}>Platform</label>
              <select
                value={createForm.provider}
                onChange={(event) => setCreateForm((current) => ({ ...current, provider: event.target.value }))}
                className={inputClass}
              >
                {Object.entries(PROVIDERS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div className="xl:col-span-2">
              <label className={labelClass}>Meeting link</label>
              <input
                type="url"
                placeholder="https://meet.google.com/..."
                value={createForm.meeting_link}
                onChange={(event) => setCreateForm((current) => ({ ...current, meeting_link: event.target.value }))}
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Meeting ID</label>
                <input
                  type="text"
                  value={createForm.meeting_id}
                  onChange={(event) => setCreateForm((current) => ({ ...current, meeting_id: event.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Password</label>
                <input
                  type="text"
                  value={createForm.meeting_password}
                  onChange={(event) => setCreateForm((current) => ({ ...current, meeting_password: event.target.value }))}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="flex items-center gap-3 md:col-span-2 xl:col-span-4">
              <button
                type="submit"
                disabled={saving || !createForm.timetable_entry_id}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
                Schedule Live Class
              </button>
              <span className="text-xs text-slate-500">The class time comes from the timetable.</span>
            </div>
          </form>
        </section>
      ) : null}

      {!visibleSessions.length ? (
        <section className={`${cardClass} p-10 text-center`}>
          <Video className="mx-auto h-10 w-10 text-indigo-300" />
          <h2 className="mt-3 text-lg font-bold text-slate-900">No live classes {statusFilter ? `with status "${STATUS_STYLES[statusFilter]?.label || statusFilter}"` : 'yet'}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {canManage ? 'Schedule one from the timetable above.' : 'Your live classes will show here once the school schedules them.'}
          </p>
        </section>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {visibleSessions.map((sessionItem) => {
            const attendance = attendanceRows[sessionItem.id];
            const recordingForm = recordingForms[sessionItem.id] || initialRecordingForm;
            const status = STATUS_STYLES[sessionItem.status] || STATUS_STYLES.scheduled;
            const entry = sessionItem.timetable_entry;
            return (
              <article key={sessionItem.id} className={`${cardClass} border-l-[6px] p-5 ${status.bar}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${status.pill}`}>
                        {sessionItem.status === 'live' ? '● ' : ''}{status.label}
                      </span>
                      <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                        {PROVIDERS[sessionItem.provider] || sessionItem.provider.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <h2 className="mt-2 text-xl font-extrabold text-slate-950">{entry?.class_name || 'Timetable class removed'}</h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px]">
                      {entry?.subject ? <span className="rounded-md bg-slate-900 px-2 py-0.5 text-sm font-bold text-white">{entry.subject}</span> : null}
                      {entry?.teacher_name ? (
                        <span className="flex items-center gap-1 font-bold text-slate-800"><UserRound className="h-4 w-4 text-slate-400" />{entry.teacher_name}</span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                      <Clock className="h-4 w-4 text-slate-400" />
                      {formatDateLabel(sessionItem.session_date)} · {sessionTimeLabel(sessionItem)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-slate-50 px-4 py-2.5 text-right ring-1 ring-slate-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Attendance</p>
                    <p className="text-2xl font-extrabold text-slate-900">{Math.round(Number(sessionItem.attendance_rate || 0))}%</p>
                    <p className="text-xs text-slate-500">{sessionItem.participation_count} joined · avg {formatDuration(sessionItem.average_watch_time_seconds)}</p>
                  </div>
                </div>

                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <div className="rounded-xl bg-slate-50 px-3 py-2"><span className="text-slate-500">Started: </span><span className="font-semibold text-slate-800">{formatDateTime(sessionItem.actual_start_at)}</span></div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2"><span className="text-slate-500">Ended: </span><span className="font-semibold text-slate-800">{formatDateTime(sessionItem.actual_end_at)}</span></div>
                </div>

                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                  {sessionItem.meeting_link && sessionItem.status !== 'cancelled' && !canJoin ? (
                    <a href={safeUrl(sessionItem.meeting_link)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-semibold text-blue-700 hover:underline">
                      <LinkIcon className="h-4 w-4" /> Open meeting link
                    </a>
                  ) : null}
                  {!sessionItem.meeting_link && sessionItem.status !== 'cancelled' && canManage ? (
                    <span className="text-xs font-medium text-amber-700">No meeting link yet. Schedule again with a link to add one.</span>
                  ) : null}
                  {sessionItem.recording_url ? (
                    <a href={safeUrl(sessionItem.recording_url)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
                      <Video className="h-4 w-4" /> View recording
                    </a>
                  ) : null}
                  {sessionItem.notes_url ? (
                    <a href={safeUrl(sessionItem.notes_url)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-semibold text-violet-700 hover:underline">
                      <LinkIcon className="h-4 w-4" /> Download notes
                    </a>
                  ) : null}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {canManage && sessionItem.status === 'scheduled' ? (
                    <button type="button" onClick={() => void handleSessionAction(sessionItem, 'start')} disabled={saving}
                      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60">
                      <PlayCircle className="h-4 w-4" /> Start Class
                    </button>
                  ) : null}
                  {canManage && sessionItem.status === 'live' ? (
                    <button type="button" onClick={() => void handleSessionAction(sessionItem, 'end')} disabled={saving}
                      className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60">
                      <Square className="h-4 w-4" /> End Class
                    </button>
                  ) : null}
                  {canJoin && sessionItem.status === 'live' ? (
                    <>
                      <button type="button" onClick={() => void handleSessionAction(sessionItem, 'join')} disabled={saving}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60">
                        <Radio className="h-4 w-4" /> Join Class
                      </button>
                      <button type="button" onClick={() => void handleSessionAction(sessionItem, 'leave')} disabled={saving}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                        <Square className="h-4 w-4" /> Leave Class
                      </button>
                    </>
                  ) : null}
                  {canViewAttendance && sessionItem.status !== 'cancelled' ? (
                    <button type="button" onClick={() => void handleLoadAttendance(sessionItem.id)} disabled={attendanceLoadingId === sessionItem.id}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                      {attendanceLoadingId === sessionItem.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />} Attendance
                    </button>
                  ) : null}
                  {canManage && sessionItem.status !== 'cancelled' ? (
                    <button type="button" onClick={() => setRecordingSessionId((current) => (current === sessionItem.id ? '' : sessionItem.id))}
                      className="inline-flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-100">
                      <Upload className="h-4 w-4" /> {sessionItem.recording_url ? 'Update Recording' : 'Add Recording'}
                    </button>
                  ) : null}
                  {canManage && (sessionItem.status === 'scheduled' || sessionItem.status === 'live') ? (
                    <button type="button" onClick={() => void handleSessionAction(sessionItem, 'cancel')} disabled={saving}
                      className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-60">
                      <Ban className="h-4 w-4" /> Cancel
                    </button>
                  ) : null}
                  {canManage && (sessionItem.status === 'scheduled' || sessionItem.status === 'cancelled') ? (
                    <button type="button" onClick={() => void handleSessionAction(sessionItem, 'delete')} disabled={saving}
                      className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60">
                      <Trash2 className="h-4 w-4" /> Delete
                    </button>
                  ) : null}
                </div>

                {recordingSessionId === sessionItem.id ? (
                  <div className="mt-4 rounded-2xl border border-violet-100 bg-violet-50/60 p-4">
                    <h3 className="text-sm font-bold text-slate-900">Recording and notes</h3>
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      <div>
                        <label className={labelClass}>Title</label>
                        <input type="text" placeholder="Live class recording" value={recordingForm.title}
                          onChange={(event) => updateRecordingForm(sessionItem.id, { title: event.target.value })} className={inputClass} />
                      </div>
                      <div>
                        <label className={labelClass}>Length (minutes)</label>
                        <input type="number" min={0} placeholder="e.g. 60" value={recordingForm.duration_minutes}
                          onChange={(event) => updateRecordingForm(sessionItem.id, { duration_minutes: event.target.value })} className={inputClass} />
                      </div>
                      <div className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm">
                        <label className="block text-sm font-semibold text-slate-700">Recording video *</label>
                        <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v" className="mt-2 block w-full text-sm"
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) void handleRecordingAssetUpload(sessionItem.id, 'recording', file);
                          }} />
                        {recordingForm.recording_url ? <a href={safeUrl(recordingForm.recording_url)} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-semibold text-violet-700">Preview: {recordingForm.recording_file_name || 'recording'}</a> : null}
                        {uploadingAssetKey === `${sessionItem.id}-recording` ? <p className="mt-2 text-xs text-slate-500">Uploading... {uploadProgress[`${sessionItem.id}-recording`] || 0}%</p> : null}
                      </div>
                      <div className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm">
                        <label className="block text-sm font-semibold text-slate-700">Notes (PDF, DOCX or TXT)</label>
                        <input type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" className="mt-2 block w-full text-sm"
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) void handleRecordingAssetUpload(sessionItem.id, 'notes', file);
                          }} />
                        {recordingForm.notes_url ? <a href={safeUrl(recordingForm.notes_url)} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-semibold text-violet-700">Preview: {recordingForm.notes_file_name || 'notes'}</a> : null}
                        {uploadingAssetKey === `${sessionItem.id}-notes` ? <p className="mt-2 text-xs text-slate-500">Uploading... {uploadProgress[`${sessionItem.id}-notes`] || 0}%</p> : null}
                      </div>
                    </div>
                    <button type="button" onClick={() => void handleRecordingUpload(sessionItem.id)} disabled={saving || !recordingForm.recording_url}
                      className="mt-3 inline-flex items-center gap-2 rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-60">
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Save Recording
                    </button>
                  </div>
                ) : null}

                {attendance ? (
                  <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900">Who attended</h3>
                      <span className="text-xs font-semibold text-slate-500">{attendance.length} {attendance.length === 1 ? 'student' : 'students'}</span>
                    </div>
                    {attendance.length === 0 ? (
                      <p className="text-sm text-slate-500">Nobody has joined this class yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {attendance.map((row) => (
                          <div key={row.id} className="flex flex-col gap-1 rounded-xl bg-white px-3 py-2.5 ring-1 ring-slate-200 md:flex-row md:items-center md:justify-between">
                            <div>
                              <p className="font-bold text-slate-900">{row.participant_name || 'Student'}</p>
                              <p className="text-xs text-slate-500">Joined {formatDateTime(row.join_timestamp)} · Left {row.leave_timestamp ? formatDateTime(row.leave_timestamp) : 'still in class'}</p>
                            </div>
                            <div className="flex items-center gap-3 text-sm">
                              <span className={`rounded-full px-2.5 py-1 text-xs font-bold capitalize ${
                                row.attendance_status === 'present' ? 'bg-emerald-100 text-emerald-800' : row.attendance_status === 'partial' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800'
                              }`}>{row.leave_timestamp ? row.attendance_status : 'in class'}</span>
                              <span className="font-bold text-slate-900">{Math.round(row.attendance_percentage)}%</span>
                              <span className="text-slate-600">{formatDuration(row.total_duration_seconds)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
