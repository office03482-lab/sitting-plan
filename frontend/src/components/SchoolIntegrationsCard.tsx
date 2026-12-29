import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, KeyRound, Link2, Loader2, PlugZap, XCircle } from 'lucide-react';

import { apiService, getRequestErrorMessage } from '@services/api';
import type { SchoolIntegration, SchoolIntegrationProvider } from '@types';

const DESCRIPTIONS: Record<SchoolIntegrationProvider, string> = {
  question_bank: 'Teachers can import ready questions from the Master Question Bank into this school\'s Question Bank.',
  exam_test: 'Students and batches are sent to Exam Test, tests are given there, and the results come back to this school.',
};

const KEY_HELP: Record<SchoolIntegrationProvider, string> = {
  question_bank: 'Ask the Question Bank admin for an API key of this school (Connected Apps page).',
  exam_test: 'Ask the Exam Test admin for an integration key made for Sitting Plan.',
};

function formatWhen(value: string | null) {
  if (!value) return '';
  return new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function ConnectionPanel({ schoolId, item, onSaved }: { schoolId: string; item: SchoolIntegration; onSaved: (next: SchoolIntegration) => void }) {
  const [baseUrl, setBaseUrl] = useState(item.base_url || '');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'toggle' | 'check' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setBaseUrl(item.base_url || '');
  }, [item.base_url]);

  const dirty = baseUrl.trim() !== (item.base_url || '') || apiKey.trim() !== '';

  const run = async (kind: 'save' | 'toggle' | 'check' | 'remove', action: () => Promise<SchoolIntegration>, done?: string) => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const next = await action();
      onSaved(next);
      if (kind === 'save') setApiKey('');
      if (done) setNotice(done);
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'This could not be saved. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run(
      'save',
      async () => (await apiService.updateSchoolIntegration(schoolId, item.provider, { base_url: baseUrl.trim(), api_key: apiKey.trim() || undefined })).data,
      'Saved. Use "Check connection" to test it.',
    );

  const toggle = () => {
    const turningOff = item.enabled;
    if (turningOff && !window.confirm(`Switch off ${item.name} for this school? Teachers will stop seeing it. Data already brought in stays.`)) return;
    void run(
      'toggle',
      async () => (await apiService.updateSchoolIntegration(schoolId, item.provider, { enabled: !item.enabled })).data,
      turningOff ? 'Switched off.' : 'Switched on.',
    );
  };

  const removeKey = () => {
    if (!window.confirm('Remove the saved key? The connection will be switched off.')) return;
    void run('remove', async () => (await apiService.updateSchoolIntegration(schoolId, item.provider, { clear_key: true, enabled: false })).data, 'Key removed.');
  };

  const check = () => run('check', async () => (await apiService.checkSchoolIntegration(schoolId, item.provider)).data);

  const canSwitchOn = item.has_key && !!item.base_url;

  return (
    <div className="rounded-2xl border border-slate-200 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900">{item.name}</h3>
          <p className="mt-1 max-w-xl text-sm text-slate-600">{DESCRIPTIONS[item.provider]}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={item.enabled}
          aria-label={`${item.name} connection`}
          onClick={toggle}
          disabled={busy !== null || (!item.enabled && !canSwitchOn) || dirty}
          title={!item.enabled && !canSwitchOn ? 'Save the app link and key first' : dirty ? 'Save your changes first' : undefined}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
            item.enabled ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
          }`}
        >
          {busy === 'toggle' ? <Loader2 size={16} className="animate-spin" /> : <PlugZap size={16} />}
          {item.enabled ? 'On' : 'Off'}
        </button>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block text-sm">
          <span className="flex items-center gap-1.5 font-medium text-slate-700"><Link2 size={14} /> App link</span>
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://your-app.onrender.com"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
          />
        </label>
        <label className="block text-sm">
          <span className="flex items-center gap-1.5 font-medium text-slate-700"><KeyRound size={14} /> Key</span>
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={item.has_key ? `Saved key ending ${item.key_hint || '****'} (type a new one to replace)` : 'Paste the key'}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100"
          />
          <span className="mt-1 block text-xs text-slate-500">{KEY_HELP[item.provider]}</span>
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy !== null || !dirty || !baseUrl.trim()}
          className="rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'save' ? 'Saving...' : 'Save'}
        </button>
        <button
          type="button"
          onClick={() => void check()}
          disabled={busy !== null || !canSwitchOn || dirty}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'check' ? <Loader2 size={16} className="animate-spin" /> : null}
          {busy === 'check' ? 'Checking (up to a minute)...' : 'Check connection'}
        </button>
        {item.has_key ? (
          <button
            type="button"
            onClick={removeKey}
            disabled={busy !== null}
            className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
          >
            Remove key
          </button>
        ) : null}
      </div>

      {error ? <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
      {notice ? <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p> : null}
      {item.last_checked_at ? (
        <p className={`mt-3 flex items-start gap-2 text-sm ${item.last_check_ok ? 'text-emerald-700' : 'text-rose-700'}`}>
          {item.last_check_ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}
          <span>
            {item.last_check_message}
            <span className="ml-1 text-xs text-slate-500">(checked {formatWhen(item.last_checked_at)})</span>
          </span>
        </p>
      ) : null}
    </div>
  );
}

export default function SchoolIntegrationsCard({ schoolId }: { schoolId: string }) {
  const [items, setItems] = useState<SchoolIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.listSchoolIntegrations(schoolId);
      if (request === requestRef.current) setItems(response.data || []);
    } catch (requestError) {
      if (request === requestRef.current) setError(getRequestErrorMessage(requestError, 'Could not load the connections.'));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    setItems([]);
    if (schoolId) void load();
  }, [schoolId]);

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-xl font-semibold text-slate-900">External Exam Connections</h2>
      <p className="mt-1 text-sm text-slate-600">
        Off by default. When a connection is off, the Examinations module of this school works exactly as it does today.
        A connection works only when it is on here and the other app also allows it.
      </p>
      {error ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
          <button type="button" onClick={() => void load()} className="font-semibold underline">Try again</button>
        </div>
      ) : null}
      {loading && !items.length ? <p className="mt-4 text-sm text-slate-500">Loading connections...</p> : null}
      <div className="mt-5 grid gap-4">
        {items.map((item) => (
          <ConnectionPanel
            key={item.provider}
            schoolId={schoolId}
            item={item}
            onSaved={(next) => setItems((current) => current.map((entry) => (entry.provider === next.provider ? next : entry)))}
          />
        ))}
      </div>
    </section>
  );
}
