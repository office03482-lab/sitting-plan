import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BellPlus,
  CalendarClock,
  Check,
  Clock,
  FileText,
  History,
  Loader2,
  Pencil,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';

import { notificationApi } from '../client';
import {
  ADMIN_PATH,
  AUDIENCE_SCOPES,
  CAMPAIGN_STATUSES,
  CATEGORIES,
  INBOX_PATH,
  MAX_ACTION_URL_LENGTH,
  MAX_BODY_LENGTH,
  MAX_TEMPLATE_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  PRIORITIES,
  TARGET_ROLES,
} from '../constants';
import type {
  AudienceOptionsResponse,
  AudienceScope,
  AuditLogItem,
  Campaign,
  CampaignPayload,
  TemplateItem,
} from '../types';
import {
  auditActionLabel,
  audienceSummary,
  categoryBadgeClass,
  categoryLabel,
  extractErrorMessage,
  formatDateTime,
  isSafeActionUrl,
  normalizeAudience,
  parseIdList,
  priorityBadgeClass,
  priorityLabel,
  roleLabel,
  statusBadgeClass,
  statusLabel,
  truncateText,
  validateAudienceForSubmit,
} from '../utils';

type AdminTab = 'compose' | 'history' | 'templates' | 'audit';

const HISTORY_PAGE_SIZE = 20;

const toDateTimeLocalValue = (iso?: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return adjusted.toISOString().slice(0, 16);
};

const emptyCompose = {
  title: '',
  body: '',
  category: 'general',
  priority: 'normal',
  actionUrl: '',
  scope: 'school' as AudienceScope,
  roles: [] as string[],
  batches: [] as string[],
  profileIdsText: '',
  scheduleAt: '',
};

const emptyTemplateForm = {
  name: '',
  category: 'general',
  priority: 'normal',
  title: '',
  body: '',
  actionUrl: '',
};

export function NotificationAdminPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<AdminTab>('compose');
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [options, setOptions] = useState<AudienceOptionsResponse | null>(null);
  const [compose, setCompose] = useState({ ...emptyCompose });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishingNow, setPublishingNow] = useState(false);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [historyOffset, setHistoryOffset] = useState(0);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templateForm, setTemplateForm] = useState({ ...emptyTemplateForm });
  const [templateEditingId, setTemplateEditingId] = useState<string | null>(null);
  const [templateSaving, setTemplateSaving] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditHasMore, setAuditHasMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    notificationApi.getMe()
      .then((me) => {
        if (cancelled) return;
        setCanManage(Boolean(me.can_manage));
        if (me.can_manage) {
          const roleList = (me.roles && me.roles.length > 0 ? me.roles : [...TARGET_ROLES]);
          setOptions((current) => current || { roles: roleList, batches: [], categories: CATEGORIES, priorities: [...PRIORITIES] });
          notificationApi.getAudienceOptions()
            .then((opts) => { if (!cancelled) setOptions(opts); })
            .catch(() => undefined);
          notificationApi.listTemplates()
            .then((response) => { if (!cancelled) setTemplates(response.items || []); })
            .catch(() => undefined);
        }
      })
      .catch((requestError) => {
        if (!cancelled) setError(extractErrorMessage(requestError, 'Could not check your notification access'));
      })
      .finally(() => { if (!cancelled) setCheckingAccess(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const batchNames = useMemo(() => {
    const map: Record<string, string> = {};
    (options?.batches || []).forEach((batch) => {
      const parts = [batch.class_name, batch.section, batch.name].filter(Boolean);
      map[batch.id] = parts.length > 0 ? parts.join(' · ') : (batch.batch_code || batch.id);
    });
    return map;
  }, [options]);

  const roleOptions = options?.roles && options.roles.length > 0 ? options.roles : [...TARGET_ROLES];

  const loadHistory = useCallback(async (optionsLoad: { status?: string; offset?: number; append?: boolean } = {}) => {
    const status = optionsLoad.status ?? statusFilter;
    const offset = optionsLoad.offset ?? 0;
    setHistoryLoading(true);
    try {
      const response = await notificationApi.listCampaigns({ status: status || undefined, limit: HISTORY_PAGE_SIZE, offset });
      const rows = response.items || [];
      setCampaigns((current) => (optionsLoad.append ? [...current, ...rows] : rows));
      setHistoryOffset(offset + rows.length);
      setHistoryHasMore(Boolean(response.has_more));
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not load notification history'));
    } finally {
      setHistoryLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    if (canManage && activeTab === 'history') loadHistory({ status: statusFilter, offset: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, canManage, statusFilter]);

  const loadTemplates = useCallback(async () => {
    setTemplatesLoading(true);
    try {
      const response = await notificationApi.listTemplates();
      setTemplates(response.items || []);
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not load templates'));
    } finally {
      setTemplatesLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const response = await notificationApi.listAuditLogs({ limit: 50, offset: 0 });
      setAuditLogs(response.items || []);
      setAuditHasMore(Boolean(response.has_more));
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not load the activity log'));
    } finally {
      setAuditLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canManage && activeTab === 'templates' && templates.length === 0) loadTemplates();
    if (canManage && activeTab === 'audit') loadAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, canManage]);

  const resetCompose = () => {
    setCompose({ ...emptyCompose });
    setEditingId(null);
    setFormError(null);
  };

  const updateCompose = <K extends keyof typeof compose>(field: K, value: (typeof compose)[K]) => {
    setCompose((current) => ({ ...current, [field]: value }));
  };

  const toggleRole = (role: string) => {
    setCompose((current) => ({
      ...current,
      roles: current.roles.includes(role)
        ? current.roles.filter((entry) => entry !== role)
        : [...current.roles, role],
    }));
  };

  const toggleBatch = (batchId: string) => {
    setCompose((current) => ({
      ...current,
      batches: current.batches.includes(batchId)
        ? current.batches.filter((entry) => entry !== batchId)
        : [...current.batches, batchId],
    }));
  };

  const buildPayload = (publishNow: boolean): CampaignPayload | null => {
    const title = compose.title.trim();
    const body = compose.body.trim();
    if (!title) { setFormError('Add a title for this notification'); return null; }
    if (title.length > MAX_TITLE_LENGTH) { setFormError(`Title must be at most ${MAX_TITLE_LENGTH} characters`); return null; }
    if (!body) { setFormError('Add a message body for this notification'); return null; }
    if (body.length > MAX_BODY_LENGTH) { setFormError(`Message must be at most ${MAX_BODY_LENGTH} characters`); return null; }
    const actionUrl = compose.actionUrl.trim();
    if (actionUrl && !isSafeActionUrl(actionUrl)) {
      setFormError(`Use a link starting with / or an https:// address (max ${MAX_ACTION_URL_LENGTH} characters)`);
      return null;
    }
    const audience = normalizeAudience({
      scope: compose.scope,
      roles: compose.roles,
      batch_ids: compose.batches,
      profile_ids: parseIdList(compose.profileIdsText),
    });
    const audienceError = validateAudienceForSubmit(audience);
    if (audienceError) { setFormError(audienceError); return null; }
    const payload: CampaignPayload = {
      title,
      body,
      category: compose.category,
      priority: compose.priority,
      audience,
      action_url: actionUrl || null,
    };
    if (publishNow) {
      payload.scheduled_for = null;
      if (editingId) payload.clear_schedule = true;
    } else if (compose.scheduleAt) {
      const when = new Date(compose.scheduleAt);
      if (!Number.isFinite(when.getTime())) { setFormError('Choose a valid date and time to schedule this notification'); return null; }
      if (when.getTime() <= Date.now()) { setFormError('Choose a future date and time so the notification can be scheduled'); return null; }
      payload.scheduled_for = when.toISOString();
    } else if (editingId) {
      payload.clear_schedule = true;
    }
    return payload;
  };

  const submitCompose = async (publishNow: boolean) => {
    setFormError(null);
    const payload = buildPayload(publishNow);
    if (!payload) return;
    if (publishNow) setPublishingNow(true); else setSaving(true);
    try {
      const saved = editingId
        ? await notificationApi.updateCampaign(editingId, payload)
        : await notificationApi.createCampaign(payload);
      if (publishNow) {
        const published = await notificationApi.publishCampaign(saved.id);
        setNotice(`Published "${published.title}" to ${published.recipient_count} recipient${published.recipient_count === 1 ? '' : 's'}${published.push_sent_count > 0 ? `, ${published.push_sent_count} push notification${published.push_sent_count === 1 ? '' : 's'} sent` : ''}`);
        resetCompose();
        setActiveTab('history');
        loadHistory({ status: statusFilter, offset: 0 });
      } else if (payload.scheduled_for) {
        setNotice(`Scheduled "${saved.title}" for ${formatDateTime(saved.scheduled_for)}`);
        resetCompose();
        setActiveTab('history');
        loadHistory({ status: statusFilter, offset: 0 });
      } else {
        setNotice(editingId ? 'Draft updated' : 'Draft saved');
        resetCompose();
      }
    } catch (requestError) {
      setFormError(extractErrorMessage(requestError, publishNow ? 'Could not publish this notification' : 'Could not save this notification'));
    } finally {
      setSaving(false);
      setPublishingNow(false);
    }
  };

  const loadCampaignIntoForm = (campaign: Campaign) => {
    const audience = normalizeAudience(campaign.audience);
    setCompose({
      title: campaign.title || '',
      body: campaign.body || '',
      category: campaign.category || 'general',
      priority: campaign.priority || 'normal',
      actionUrl: campaign.action_url || '',
      scope: audience.scope as AudienceScope,
      roles: audience.roles,
      batches: audience.batch_ids,
      profileIdsText: audience.profile_ids.join(', '),
      scheduleAt: toDateTimeLocalValue(campaign.scheduled_for),
    });
    setEditingId(campaign.id);
    setFormError(null);
    setActiveTab('compose');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const runCampaignAction = async (campaign: Campaign, action: 'publish' | 'cancel' | 'retry') => {
    const confirmText =
      action === 'publish'
        ? `Publish "${campaign.title}" now? Recipients will see it immediately.`
        : action === 'cancel'
        ? `Cancel "${campaign.title}"? It will not be sent.`
        : `Retry failed push notifications for "${campaign.title}"?`;
    if (typeof window !== 'undefined' && !window.confirm(confirmText)) return;
    setRowBusyId(campaign.id);
    setError(null);
    try {
      const updated =
        action === 'publish'
          ? await notificationApi.publishCampaign(campaign.id)
          : action === 'cancel'
          ? await notificationApi.cancelCampaign(campaign.id)
          : await notificationApi.retryCampaign(campaign.id);
      setNotice(
        action === 'publish'
          ? `Published to ${updated.recipient_count} recipient${updated.recipient_count === 1 ? '' : 's'}`
          : action === 'cancel'
          ? 'Notification cancelled'
          : `Retry finished: ${updated.push_sent_count} sent, ${updated.push_failed_count} failed`
      );
      loadHistory({ status: statusFilter, offset: 0 });
      if (editingId === campaign.id && action === 'cancel') resetCompose();
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not complete that action'));
    } finally {
      setRowBusyId(null);
    }
  };

  const applyTemplate = (template: TemplateItem) => {
    setCompose((current) => ({
      ...current,
      title: template.title,
      body: template.body,
      category: template.category || 'general',
      priority: template.priority || 'normal',
      actionUrl: template.action_url || '',
    }));
    setActiveTab('compose');
    setNotice(`Template "${template.name}" applied to the form`);
  };

  const saveTemplate = async () => {
    const name = templateForm.name.trim();
    const title = templateForm.title.trim();
    const body = templateForm.body.trim();
    const actionUrl = templateForm.actionUrl.trim();
    if (!name) { setError('Add a template name'); return; }
    if (name.length > MAX_TEMPLATE_NAME_LENGTH) { setError(`Template name must be at most ${MAX_TEMPLATE_NAME_LENGTH} characters`); return; }
    if (!title) { setError('Add a title for the template'); return; }
    if (!body) { setError('Add a message for the template'); return; }
    if (actionUrl && !isSafeActionUrl(actionUrl)) { setError('Template link must start with / or use https://'); return; }
    setTemplateSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        category: templateForm.category,
        priority: templateForm.priority,
        title,
        body,
        action_url: actionUrl || null,
      };
      if (templateEditingId) await notificationApi.updateTemplate(templateEditingId, payload);
      else await notificationApi.createTemplate(payload);
      setNotice(templateEditingId ? 'Template updated' : 'Template created');
      setTemplateForm({ ...emptyTemplateForm });
      setTemplateEditingId(null);
      loadTemplates();
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not save the template'));
    } finally {
      setTemplateSaving(false);
    }
  };

  const editTemplate = (template: TemplateItem) => {
    setTemplateEditingId(template.id);
    setTemplateForm({
      name: template.name || '',
      category: template.category || 'general',
      priority: template.priority || 'normal',
      title: template.title || '',
      body: template.body || '',
      actionUrl: template.action_url || '',
    });
  };

  if (checkingAccess) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6">
        <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold text-slate-900">Notification admin is restricted</h1>
          <p className="mt-1 text-sm text-slate-500">Only school administrators and authorised office staff can send school-wide notifications.</p>
          <button
            type="button"
            onClick={() => navigate(INBOX_PATH)}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
          >
            Go to my inbox
          </button>
        </div>
      </div>
    );
  }

  const tabs: Array<{ key: AdminTab; label: string; icon: typeof BellPlus }> = [
    { key: 'compose', label: 'Compose', icon: BellPlus },
    { key: 'history', label: 'History', icon: History },
    { key: 'templates', label: 'Templates', icon: FileText },
    { key: 'audit', label: 'Activity', icon: Clock },
  ];

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">Notification admin</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">Send school notifications</h1>
            <p className="mt-1 text-sm text-slate-500">Compose updates for everyone or a selected group, schedule them, and track delivery.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate(INBOX_PATH)}
            className="inline-flex items-center gap-2 self-start rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm hover:bg-slate-100 sm:self-auto"
          >
            My inbox
          </button>
        </div>

        <div className="mt-5 flex flex-wrap gap-1 border-b border-slate-200">
          {tabs.map((entry) => {
            const Icon = entry.icon;
            const active = activeTab === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => setActiveTab(entry.key)}
                className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                  active ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-4 w-4" /> {entry.label}
              </button>
            );
          })}
        </div>

        {notice ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>
        ) : null}
        {error ? (
          <div className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}</span>
            <button type="button" onClick={() => setError(null)} className="text-rose-600 hover:text-rose-800">Dismiss</button>
          </div>
        ) : null}

        {activeTab === 'compose' ? (
          <div className="mt-5 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">{editingId ? 'Edit notification' : 'New notification'}</h2>
                {editingId ? (
                  <button type="button" onClick={resetCompose} className="text-xs font-medium text-slate-500 hover:text-slate-800">
                    Cancel edit
                  </button>
                ) : null}
              </div>

              {templates.length > 0 ? (
                <div className="mt-4">
                  <label className="text-xs font-semibold uppercase tracking-wide text-slate-500" htmlFor="notification-template-select">
                    Start from a template
                  </label>
                  <select
                    id="notification-template-select"
                    defaultValue=""
                    onChange={(event) => {
                      const chosen = templates.find((entry) => entry.id === event.target.value);
                      if (chosen) applyTemplate(chosen);
                      event.target.value = '';
                    }}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  >
                    <option value="">Choose a saved template…</option>
                    {templates.map((template) => (
                      <option key={template.id} value={template.id}>{template.name}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="mt-4 space-y-4">
                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="campaign-title">Title</label>
                  <input
                    id="campaign-title"
                    type="text"
                    value={compose.title}
                    maxLength={MAX_TITLE_LENGTH}
                    onChange={(event) => updateCompose('title', event.target.value)}
                    placeholder="e.g. School closed tomorrow due to heavy rain"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  <p className="mt-1 text-right text-[11px] text-slate-400">{compose.title.length}/{MAX_TITLE_LENGTH}</p>
                </div>

                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="campaign-body">Message</label>
                  <textarea
                    id="campaign-body"
                    rows={6}
                    value={compose.body}
                    maxLength={MAX_BODY_LENGTH}
                    onChange={(event) => updateCompose('body', event.target.value)}
                    placeholder="Write the details people need to know…"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm leading-relaxed text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  <p className="mt-1 text-right text-[11px] text-slate-400">{compose.body.length}/{MAX_BODY_LENGTH}</p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="text-sm font-medium text-slate-700" htmlFor="campaign-category">Category</label>
                    <select
                      id="campaign-category"
                      value={compose.category}
                      onChange={(event) => updateCompose('category', event.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    >
                      {(options?.categories || CATEGORIES).map((category) => (
                        <option key={category} value={category}>{categoryLabel(category)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700" htmlFor="campaign-priority">Priority</label>
                    <select
                      id="campaign-priority"
                      value={compose.priority}
                      onChange={(event) => updateCompose('priority', event.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                    >
                      {(options?.priorities || PRIORITIES).map((priority) => (
                        <option key={priority} value={priority}>{priorityLabel(priority)}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="campaign-action-url">Link when opened (optional)</label>
                  <input
                    id="campaign-action-url"
                    type="text"
                    value={compose.actionUrl}
                    maxLength={MAX_ACTION_URL_LENGTH}
                    onChange={(event) => updateCompose('actionUrl', event.target.value)}
                    placeholder="/fees or https://example.com/notice"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">Use an in-app path like /fees, or a secure https:// link.</p>
                </div>

                <div>
                  <span className="text-sm font-medium text-slate-700">Who should receive this?</span>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {AUDIENCE_SCOPES.map((scope) => (
                      <label
                        key={scope}
                        className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 text-sm transition ${
                          compose.scope === scope ? 'border-indigo-400 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="audience-scope"
                          className="mt-0.5 h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                          checked={compose.scope === scope}
                          onChange={() => updateCompose('scope', scope)}
                        />
                        <span>{audienceSummary({ scope, roles: [], batch_ids: [], profile_ids: [] })}</span>
                      </label>
                    ))}
                  </div>

                  {compose.scope === 'roles' ? (
                    <div className="mt-3 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                      {roleOptions.map((role) => (
                        <label key={role} className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={compose.roles.includes(role)}
                            onChange={() => toggleRole(role)}
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          {roleLabel(role)}
                        </label>
                      ))}
                    </div>
                  ) : null}

                  {compose.scope === 'batches' ? (
                    <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
                      {(options?.batches || []).length === 0 ? (
                        <p className="text-sm text-slate-500">No active batches were found for this school.</p>
                      ) : (
                        (options?.batches || []).map((batch) => {
                          const label = [batch.class_name, batch.section, batch.name].filter(Boolean).join(' · ') || batch.batch_code || batch.id;
                          return (
                            <label key={batch.id} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                              <input
                                type="checkbox"
                                checked={compose.batches.includes(batch.id)}
                                onChange={() => toggleBatch(batch.id)}
                                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                              {label}
                            </label>
                          );
                        })
                      )}
                      <p className="pt-1 text-[11px] text-slate-400">Batch notifications reach students in the batch and their linked parents.</p>
                    </div>
                  ) : null}

                  {compose.scope === 'users' ? (
                    <div className="mt-3">
                      <textarea
                        rows={3}
                        value={compose.profileIdsText}
                        onChange={(event) => updateCompose('profileIdsText', event.target.value)}
                        placeholder="Paste profile IDs separated by commas or new lines"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                      <p className="mt-1 text-[11px] text-slate-400">
                        {parseIdList(compose.profileIdsText).length} profile ID(s) entered. Each must be an active member of this school.
                      </p>
                    </div>
                  ) : null}
                </div>

                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="campaign-schedule">Schedule (optional)</label>
                  <input
                    id="campaign-schedule"
                    type="datetime-local"
                    value={compose.scheduleAt}
                    onChange={(event) => updateCompose('scheduleAt', event.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 sm:w-auto"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">Leave empty to save as a draft. Scheduled notifications are sent automatically at the chosen time.</p>
                </div>

                {formError ? (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {formError}
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => submitCompose(false)}
                    disabled={saving || publishingNow}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : compose.scheduleAt ? <CalendarClock className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                    {compose.scheduleAt ? 'Save schedule' : editingId ? 'Save changes' : 'Save draft'}
                  </button>
                  <button
                    type="button"
                    onClick={() => submitCompose(true)}
                    disabled={saving || publishingNow}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {publishingNow ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Publish now
                  </button>
                </div>
              </div>
            </section>

            <aside className="space-y-4">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <Users className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Audience preview</h2>
                    <p className="text-xs text-slate-500">Summary of who this goes to</p>
                  </div>
                </div>
                <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                  {audienceSummary(
                    {
                      scope: compose.scope,
                      roles: compose.roles,
                      batch_ids: compose.batches,
                      profile_ids: parseIdList(compose.profileIdsText),
                    },
                    batchNames
                  )}
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${categoryBadgeClass(compose.category)}`}>
                    {categoryLabel(compose.category)}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${priorityBadgeClass(compose.priority)}`}>
                    {priorityLabel(compose.priority)}
                  </span>
                  {compose.scheduleAt ? (
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700">Scheduled</span>
                  ) : null}
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 text-xs leading-relaxed text-slate-500 shadow-sm">
                <p className="text-sm font-semibold text-slate-800">How delivery works</p>
                <p className="mt-2">Everyone with in-app notifications enabled for this category gets it in their inbox. Browser push is delivered to subscribed devices.</p>
                <p className="mt-2">Urgent priority and Emergency category bypass user preferences so important alerts always arrive.</p>
                <p className="mt-2">If all chosen recipients have muted this category, the notification will not publish.</p>
              </section>
            </aside>
          </div>
        ) : null}

        {activeTab === 'history' ? (
          <div className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label htmlFor="history-status-filter" className="text-xs font-semibold uppercase tracking-wide text-slate-500">Status</label>
                <select
                  id="history-status-filter"
                  value={statusFilter}
                  onChange={(event) => { setStatusFilter(event.target.value); setHistoryOffset(0); }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
                >
                  <option value="">All statuses</option>
                  {CAMPAIGN_STATUSES.map((status) => (
                    <option key={status} value={status}>{statusLabel(status)}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => loadHistory({ status: statusFilter, offset: 0 })}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm hover:bg-slate-100"
              >
                <RefreshCw className="h-4 w-4" /> Refresh
              </button>
            </div>

            {historyLoading && campaigns.length === 0 ? (
              <div className="mt-4 space-y-3">
                {[0, 1, 2].map((key) => <div key={key} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white" />)}
              </div>
            ) : campaigns.length === 0 ? (
              <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                  <History className="h-6 w-6" />
                </div>
                <h2 className="mt-3 text-base font-semibold text-slate-900">No notifications here yet</h2>
                <p className="mt-1 text-sm text-slate-500">Create a draft or publish a notification to see it in history.</p>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {campaigns.map((campaign) => {
                  const busy = rowBusyId === campaign.id;
                  const editable = campaign.status === 'draft' || campaign.status === 'scheduled';
                  return (
                    <article key={campaign.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(campaign.status)}`}>
                              {statusLabel(campaign.status)}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${categoryBadgeClass(campaign.category)}`}>
                              {categoryLabel(campaign.category)}
                            </span>
                            {campaign.priority !== 'normal' ? (
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${priorityBadgeClass(campaign.priority)}`}>
                                {priorityLabel(campaign.priority)}
                              </span>
                            ) : null}
                            <span className="text-xs text-slate-400">{formatDateTime(campaign.created_at)}</span>
                          </div>
                          <h3 className="mt-1.5 text-base font-semibold text-slate-900">{campaign.title}</h3>
                          <p className="mt-0.5 whitespace-pre-line text-sm text-slate-600">{truncateText(campaign.body, 280)}</p>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                            <span>To: {audienceSummary(campaign.audience, batchNames)}</span>
                            {campaign.status === 'published' ? (
                              <>
                                <span>{campaign.recipient_count} recipient{campaign.recipient_count === 1 ? '' : 's'}</span>
                                <span className="text-emerald-700">{campaign.push_sent_count} push sent</span>
                                {campaign.push_failed_count > 0 ? <span className="text-rose-700">{campaign.push_failed_count} push failed</span> : null}
                                <span>Published {formatDateTime(campaign.published_at)}</span>
                              </>
                            ) : null}
                            {campaign.status === 'scheduled' ? <span>Scheduled for {formatDateTime(campaign.scheduled_for)}</span> : null}
                            {campaign.status === 'cancelled' ? <span>Cancelled {formatDateTime(campaign.cancelled_at)}</span> : null}
                            {campaign.created_by_name ? <span>By {campaign.created_by_name}</span> : null}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 sm:flex-col sm:items-stretch">
                          {editable ? (
                            <>
                              <button
                                type="button"
                                onClick={() => loadCampaignIntoForm(campaign)}
                                disabled={busy}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => runCampaignAction(campaign, 'publish')}
                                disabled={busy}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                              >
                                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Publish
                              </button>
                              <button
                                type="button"
                                onClick={() => runCampaignAction(campaign, 'cancel')}
                                disabled={busy}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Cancel
                              </button>
                            </>
                          ) : null}
                          {campaign.status === 'failed' ? (
                            <button
                              type="button"
                              onClick={() => runCampaignAction(campaign, 'publish')}
                              disabled={busy}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Try publishing
                            </button>
                          ) : null}
                          {campaign.status === 'published' ? (
                            <button
                              type="button"
                              onClick={() => runCampaignAction(campaign, 'retry')}
                              disabled={busy}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Retry failed push
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
                {historyHasMore ? (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => loadHistory({ status: statusFilter, offset: historyOffset, append: true })}
                      disabled={historyLoading}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
                    >
                      {historyLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Load more
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === 'templates' ? (
          <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_1.3fr]">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">{templateEditingId ? 'Edit template' : 'New template'}</h2>
                {templateEditingId ? (
                  <button
                    type="button"
                    onClick={() => { setTemplateEditingId(null); setTemplateForm({ ...emptyTemplateForm }); }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    Cancel edit
                  </button>
                ) : null}
              </div>
              <div className="mt-4 space-y-3">
                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="template-name">Template name</label>
                  <input
                    id="template-name"
                    type="text"
                    value={templateForm.name}
                    maxLength={MAX_TEMPLATE_NAME_LENGTH}
                    onChange={(event) => setTemplateForm((current) => ({ ...current, name: event.target.value }))}
                    placeholder="e.g. Holiday notice"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="text-sm font-medium text-slate-700" htmlFor="template-category">Category</label>
                    <select
                      id="template-category"
                      value={templateForm.category}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, category: event.target.value }))}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                    >
                      {CATEGORIES.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700" htmlFor="template-priority">Priority</label>
                    <select
                      id="template-priority"
                      value={templateForm.priority}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, priority: event.target.value }))}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                    >
                      {PRIORITIES.map((priority) => <option key={priority} value={priority}>{priorityLabel(priority)}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="template-title">Title</label>
                  <input
                    id="template-title"
                    type="text"
                    value={templateForm.title}
                    maxLength={MAX_TITLE_LENGTH}
                    onChange={(event) => setTemplateForm((current) => ({ ...current, title: event.target.value }))}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="template-body">Message</label>
                  <textarea
                    id="template-body"
                    rows={4}
                    value={templateForm.body}
                    maxLength={MAX_BODY_LENGTH}
                    onChange={(event) => setTemplateForm((current) => ({ ...current, body: event.target.value }))}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-slate-700" htmlFor="template-action-url">Link (optional)</label>
                  <input
                    id="template-action-url"
                    type="text"
                    value={templateForm.actionUrl}
                    maxLength={MAX_ACTION_URL_LENGTH}
                    onChange={(event) => setTemplateForm((current) => ({ ...current, actionUrl: event.target.value }))}
                    placeholder="/notices"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <button
                  type="button"
                  onClick={saveTemplate}
                  disabled={templateSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
                >
                  {templateSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {templateEditingId ? 'Update template' : 'Create template'}
                </button>
              </div>
            </section>

            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Saved templates</h2>
                <button
                  type="button"
                  onClick={loadTemplates}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh
                </button>
              </div>
              {templatesLoading && templates.length === 0 ? (
                <div className="space-y-2">{[0, 1].map((key) => <div key={key} className="h-20 animate-pulse rounded-2xl bg-white" />)}</div>
              ) : templates.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
                  No templates yet. Save frequently used messages to reuse them quickly.
                </div>
              ) : (
                <div className="space-y-2">
                  {templates.map((template) => (
                    <article key={template.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-slate-900">{template.name}</h3>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${categoryBadgeClass(template.category)}`}>
                              {categoryLabel(template.category)}
                            </span>
                            {template.priority !== 'normal' ? (
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${priorityBadgeClass(template.priority)}`}>
                                {priorityLabel(template.priority)}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 text-sm font-medium text-slate-700">{template.title}</p>
                          <p className="mt-0.5 whitespace-pre-line text-xs text-slate-500">{truncateText(template.body, 220)}</p>
                        </div>
                        <div className="flex shrink-0 flex-col gap-1.5">
                          <button
                            type="button"
                            onClick={() => applyTemplate(template)}
                            className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            Use
                          </button>
                          <button
                            type="button"
                            onClick={() => editTemplate(template)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : null}

        {activeTab === 'audit' ? (
          <div className="mt-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Recent activity</h2>
              <button
                type="button"
                onClick={loadAudit}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
            </div>
            {auditLoading && auditLogs.length === 0 ? (
              <div className="mt-3 space-y-2">{[0, 1, 2].map((key) => <div key={key} className="h-14 animate-pulse rounded-xl bg-white" />)}</div>
            ) : auditLogs.length === 0 ? (
              <div className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
                No notification activity has been recorded yet.
              </div>
            ) : (
              <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                {auditLogs.map((log) => (
                  <div key={log.id} className="flex flex-col gap-1 border-b border-slate-100 px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-medium text-slate-800">{auditActionLabel(log.action)}</p>
                      <p className="text-xs text-slate-500">
                        {log.actor_name || 'System'}
                        {log.entity_type ? ` · ${log.entity_type}` : ''}
                        {log.metadata && Object.keys(log.metadata).length > 0 ? ` · ${truncateText(JSON.stringify(log.metadata), 120)}` : ''}
                      </p>
                    </div>
                    <span className="text-xs text-slate-400">{formatDateTime(log.created_at)}</span>
                  </div>
                ))}
              </div>
            )}
            {auditHasMore ? <p className="mt-3 text-center text-xs text-slate-400">Showing the 50 most recent events.</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export const NOTIFICATION_ADMIN_ROUTE = ADMIN_PATH;
export default NotificationAdminPage;
