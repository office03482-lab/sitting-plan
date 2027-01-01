import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Users,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

import { complaintApi } from '../client';
import {
  ALL_STATUS_OPTIONS,
  COMPLAINT_STATUS_OPTIONS,
  COMPLAINTS_PATH,
  DEFAULT_PAGE_SIZE,
  PRIORITY_OPTIONS,
  SUGGESTION_STATUS_OPTIONS,
  TICKET_TYPE_OPTIONS,
} from '../constants';
import type {
  AdminTicketListResponse,
  ComplaintsMeta,
  StaffItem,
  TicketDetail,
} from '../types';
import {
  categoryLabel,
  categoryOptionsForType,
  extractErrorMessage,
  roleLabel,
  statusLabel,
  timeAgoLabel,
  truncateText,
} from '../utils';
import { TicketPriorityBadge, TicketStatusBadge, TicketTypeBadge } from '../components/Badges';
import { TicketThread } from '../components/TicketThread';

interface AdminFilters {
  ticket_type: string;
  status: string;
  category: string;
  priority: string;
  unassigned: boolean;
  overdue: boolean;
  search: string;
}

const EMPTY_FILTERS: AdminFilters = {
  ticket_type: '',
  status: '',
  category: '',
  priority: '',
  unassigned: false,
  overdue: false,
  search: '',
};

type BusyAction = 'status' | 'assign' | 'unassign' | 'takeover' | null;

function SummaryCard({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number | null;
  icon: LucideIcon;
  accent: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${accent}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-bold text-slate-900">{value === null ? '—' : value}</p>
    </div>
  );
}

export function ComplaintAdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('ticket');

  const [meta, setMeta] = useState<ComplaintsMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [filters, setFilters] = useState<AdminFilters>(EMPTY_FILTERS);
  const [searchDraft, setSearchDraft] = useState('');
  const [offset, setOffset] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [listResponse, setListResponse] = useState<AdminTicketListResponse | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [staff, setStaff] = useState<StaffItem[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffActionId, setStaffActionId] = useState<string | null>(null);
  const [showStaffPanel, setShowStaffPanel] = useState(false);

  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRefreshKey, setDetailRefreshKey] = useState(0);
  const [statusChoice, setStatusChoice] = useState('');
  const [assignStaffId, setAssignStaffId] = useState('');
  const [actionBusy, setActionBusy] = useState<BusyAction>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyDetail = useCallback((fresh: TicketDetail) => {
    setDetail(fresh);
    setAssignStaffId(fresh.assigned_to_profile_id || '');
    setStatusChoice((current) =>
      fresh.allowed_next_statuses.includes(current) ? current : fresh.allowed_next_statuses[0] || ''
    );
  }, []);

  const loadMeta = useCallback(async () => {
    setMetaLoading(true);
    setMetaError(null);
    try {
      const response = await complaintApi.getMeta();
      setMeta(response);
    } catch (requestError) {
      setMetaError(extractErrorMessage(requestError, 'Could not load the complaints module'));
    } finally {
      setMetaLoading(false);
    }
  }, []);

  const loadStaff = useCallback(async () => {
    setStaffLoading(true);
    setStaffError(null);
    try {
      const response = await complaintApi.getStaff();
      setStaff(response.items || []);
    } catch (requestError) {
      setStaffError(extractErrorMessage(requestError, 'Could not load staff members'));
    } finally {
      setStaffLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (meta?.can_manage) loadStaff();
  }, [loadStaff, meta]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!meta || !meta.can_manage || selectedId) return undefined;
    let active = true;
    setListLoading(true);
    setListError(null);
    complaintApi
      .listAdminTickets({
        ticket_type: filters.ticket_type || undefined,
        status: filters.status || undefined,
        category: filters.category || undefined,
        priority: filters.priority || undefined,
        unassigned: filters.unassigned || undefined,
        overdue: filters.overdue || undefined,
        search: filters.search || undefined,
        limit: DEFAULT_PAGE_SIZE,
        offset,
      })
      .then((response) => {
        if (!active) return;
        setListResponse(response);
      })
      .catch((requestError) => {
        if (!active) return;
        setListError(extractErrorMessage(requestError, 'Could not load tickets'));
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, meta, offset, refreshKey, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      setActionError(null);
      setActionBusy(null);
      return undefined;
    }
    if (!meta) return undefined;
    if (!meta.can_manage) {
      setDetail(null);
      setDetailError('Administrator access is required to manage tickets.');
      return undefined;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    setActionError(null);
    complaintApi
      .getTicket(selectedId)
      .then((response) => {
        if (!active) return;
        applyDetail(response);
      })
      .catch((requestError) => {
        if (!active) return;
        setDetail(null);
        setDetailError(extractErrorMessage(requestError, 'Could not load this ticket'));
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applyDetail, detailRefreshKey, meta, selectedId]);

  const summary = listResponse?.summary || null;
  const items = listResponse?.items || [];
  const categoryOptions = useMemo(
    () => (meta ? categoryOptionsForType(meta.categories_by_type, filters.ticket_type) : []),
    [filters.ticket_type, meta]
  );
  const statusOptions =
    filters.ticket_type === 'complaint'
      ? COMPLAINT_STATUS_OPTIONS
      : filters.ticket_type === 'suggestion'
        ? SUGGESTION_STATUS_OPTIONS
        : ALL_STATUS_OPTIONS;

  const closeDetail = () => {
    setSearchParams({});
    setDetail(null);
    setDetailError(null);
    setActionError(null);
    setRefreshKey((value) => value + 1);
  };

  const refreshAll = () => {
    setRefreshKey((value) => value + 1);
    if (selectedId) setDetailRefreshKey((value) => value + 1);
  };

  const changeType = (value: string) => {
    const nextStatuses =
      value === 'complaint'
        ? COMPLAINT_STATUS_OPTIONS.map((option) => option.value)
        : value === 'suggestion'
          ? SUGGESTION_STATUS_OPTIONS.map((option) => option.value)
          : ALL_STATUS_OPTIONS.map((option) => option.value);
    const nextCategories = meta ? categoryOptionsForType(meta.categories_by_type, value) : [];
    setFilters((current) => ({
      ...current,
      ticket_type: value,
      status: nextStatuses.includes(current.status) ? current.status : '',
      category: nextCategories.includes(current.category) ? current.category : '',
    }));
    setOffset(0);
  };

  const applySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilters((current) => ({ ...current, search: searchDraft.trim() }));
    setOffset(0);
  };

  const resetFilters = () => {
    setSearchDraft('');
    setFilters(EMPTY_FILTERS);
    setOffset(0);
  };

  const handleStaffPermission = async (item: StaffItem) => {
    setStaffActionId(item.profile_id);
    setStaffError(null);
    const revoking = item.permission_active;
    try {
      const response = await complaintApi.setStaffPermission(item.profile_id, !revoking);
      await loadStaff();
      const unassigned = response.unassigned_count;
      setNotice(
        revoking
          ? `Complaint handling access revoked for ${item.name}${
              unassigned > 0 ? `; ${unassigned} active ticket${unassigned === 1 ? '' : 's'} unassigned.` : '.'
            }`
          : `Complaint handling access granted for ${item.name}.`
      );
      setRefreshKey((value) => value + 1);
      if (selectedId) setDetailRefreshKey((value) => value + 1);
    } catch (requestError) {
      setStaffError(extractErrorMessage(requestError, 'Could not update staff permission'));
    } finally {
      setStaffActionId(null);
    }
  };

  const handleReply = async (payload: Parameters<typeof complaintApi.addMessage>[1]) => {
    if (!detail) return;
    await complaintApi.addMessage(detail.id, payload);
    const fresh = await complaintApi.getTicket(detail.id);
    applyDetail(fresh);
    setNotice('Reply added to the conversation.');
    setRefreshKey((value) => value + 1);
  };

  const updateStatusAction = async () => {
    if (!detail || !statusChoice) return;
    setActionBusy('status');
    setActionError(null);
    try {
      const fresh = await complaintApi.updateStatus(detail.id, statusChoice);
      applyDetail(fresh);
      setNotice(`Status updated to ${statusLabel(fresh.status)}.`);
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setActionError(extractErrorMessage(requestError, 'Could not update status'));
    } finally {
      setActionBusy(null);
    }
  };

  const assignAction = async () => {
    if (!detail || !assignStaffId) return;
    setActionBusy('assign');
    setActionError(null);
    try {
      const fresh = await complaintApi.assignTicket(detail.id, assignStaffId);
      applyDetail(fresh);
      setNotice(`Assigned to ${fresh.assigned_to_name || 'the selected staff member'}.`);
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setActionError(extractErrorMessage(requestError, 'Could not assign this ticket'));
    } finally {
      setActionBusy(null);
    }
  };

  const unassignAction = async () => {
    if (!detail) return;
    setActionBusy('unassign');
    setActionError(null);
    try {
      const fresh = await complaintApi.unassignTicket(detail.id);
      applyDetail(fresh);
      setNotice('Assignment removed. The ticket is back in the unassigned queue.');
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setActionError(extractErrorMessage(requestError, 'Could not unassign this ticket'));
    } finally {
      setActionBusy(null);
    }
  };

  const takeoverAction = async () => {
    if (!detail) return;
    setActionBusy('takeover');
    setActionError(null);
    try {
      const fresh = await complaintApi.takeOverTicket(detail.id);
      applyDetail(fresh);
      setNotice('You have taken over this ticket.');
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setActionError(extractErrorMessage(requestError, 'Could not take over this ticket'));
    } finally {
      setActionBusy(null);
    }
  };

  if (metaLoading && !meta) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        Loading complaint administration...
      </div>
    );
  }

  if (metaError && !meta) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 flex-none" />
              <span>{metaError}</span>
            </div>
            <button
              type="button"
              onClick={loadMeta}
              className="mt-3 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (meta && !meta.can_manage) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-slate-900">Administrator access required</h1>
            <p className="mt-1 max-w-md text-sm text-slate-500">
              The central complaint and suggestion panel is available to school and platform administrators.
            </p>
            <Link
              to={COMPLAINTS_PATH}
              className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
            >
              Go to my tickets
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (selectedId) {
    const assignedId = detail?.assigned_to_profile_id || '';

    return (
      <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={closeDetail}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 transition hover:text-indigo-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to admin tickets
            </button>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={refreshAll}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:bg-slate-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
          </div>

          {notice ? (
            <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              {notice}
            </div>
          ) : null}

          {detailLoading && !detail ? (
            <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-20 text-slate-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Loading ticket...
            </div>
          ) : null}

          {detailError ? (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <ShieldAlert className="mt-0.5 h-4 w-4 flex-none" />
              <span>{detailError}</span>
            </div>
          ) : null}

          {detail ? (
            <div className="space-y-5">
              <section className="rounded-2xl border border-indigo-100 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900">Administration</h2>
                  <span className="text-xs text-slate-400">{detail.reference_no}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Assign handlers, take over a case or move it through its allowed statuses. Every action is recorded
                  in the activity history and notifies the submitter.
                </p>

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="admin-status" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Status
                    </label>
                    {detail.allowed_next_statuses.length > 0 ? (
                      <div className="mt-1.5 flex gap-2">
                        <select
                          id="admin-status"
                          value={statusChoice}
                          onChange={(event) => setStatusChoice(event.target.value)}
                          disabled={actionBusy !== null}
                          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:opacity-60"
                        >
                          {detail.allowed_next_statuses.map((status) => (
                            <option key={status} value={status}>
                              {statusLabel(status)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={updateStatusAction}
                          disabled={actionBusy !== null || !statusChoice}
                          className="inline-flex flex-none items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {actionBusy === 'status' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          Update
                        </button>
                      </div>
                    ) : (
                      <p className="mt-1.5 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
                        This ticket has reached a final status.
                      </p>
                    )}
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      Current status: {statusLabel(detail.status)}
                    </p>
                  </div>

                  <div>
                    <label htmlFor="admin-assignee" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Assigned handler
                    </label>
                    {staffLoading && staff.length === 0 ? (
                      <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading staff...
                      </div>
                    ) : (
                      <div className="mt-1.5 flex gap-2">
                        <select
                          id="admin-assignee"
                          value={assignStaffId}
                          onChange={(event) => setAssignStaffId(event.target.value)}
                          disabled={actionBusy !== null || staff.length === 0}
                          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:opacity-60"
                        >
                          <option value="">Choose staff member</option>
                          {staff.map((member) => (
                            <option key={member.profile_id} value={member.profile_id}>
                              {member.name} ({member.role_label}) · {member.active_assigned_count} active
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={assignAction}
                          disabled={actionBusy !== null || !assignStaffId || assignStaffId === assignedId}
                          className="inline-flex flex-none items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {actionBusy === 'assign' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Users className="h-3.5 w-3.5" />
                          )}
                          Assign
                        </button>
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {assignedId ? (
                        <button
                          type="button"
                          onClick={unassignAction}
                          disabled={actionBusy !== null}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {actionBusy === 'unassign' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          Unassign
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={takeoverAction}
                        disabled={actionBusy !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {actionBusy === 'takeover' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowLeft className="h-3.5 w-3.5 rotate-45" />
                        )}
                        Take over for me
                      </button>
                      {staffError ? (
                        <button
                          type="button"
                          onClick={loadStaff}
                          className="text-xs font-semibold text-indigo-600 underline-offset-2 hover:underline"
                        >
                          Retry staff list
                        </button>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      {detail.assigned_to_name
                        ? `Currently assigned to ${detail.assigned_to_name}.`
                        : 'Not assigned yet.'}{' '}
                      Assigning grants handling permission automatically.
                    </p>
                  </div>
                </div>

                {actionError ? (
                  <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 flex-none" />
                    <span>{actionError}</span>
                  </div>
                ) : null}
              </section>

              <TicketThread
                ticket={detail}
                onReply={handleReply}
                allowedMimeTypes={meta?.allowed_mime_types}
                maxAttachmentBytes={meta?.max_attachment_bytes}
              />
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const summaryCards: Array<{ label: string; value: number | null; icon: LucideIcon; accent: string }> = [
    {
      label: 'Total tickets',
      value: summary ? summary.total : null,
      icon: ClipboardList,
      accent: 'bg-indigo-50 text-indigo-600',
    },
    {
      label: 'Complaints',
      value: summary ? summary.complaints : null,
      icon: ShieldAlert,
      accent: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'Suggestions',
      value: summary ? summary.suggestions : null,
      icon: CheckCircle2,
      accent: 'bg-violet-50 text-violet-600',
    },
    {
      label: 'Unassigned active',
      value: summary ? summary.unassigned : null,
      icon: Users,
      accent: 'bg-amber-50 text-amber-600',
    },
    {
      label: 'Overdue',
      value: summary ? summary.overdue : null,
      icon: Clock,
      accent: 'bg-rose-50 text-rose-600',
    },
  ];

  const pageNumber = Math.floor(offset / DEFAULT_PAGE_SIZE) + 1;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">Central panel</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">
              Complaints &amp; Suggestions Administration
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Monitor every ticket in the school, assign handlers and manage complaint handling access.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowStaffPanel((value) => !value)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold shadow-sm transition ${
                showStaffPanel
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Users className="h-4 w-4" />
              Staff permissions{staff.length ? ` (${staff.length})` : ''}
            </button>
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-slate-100"
            >
              <RefreshCw className="h-4 w-4" />
              Refresh
            </button>
          </div>
        </div>

        {notice ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        ) : null}

        {showStaffPanel ? (
          <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Staff complaint handling access</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Grant access so teachers and staff can reply to assigned tickets. Revoking access unassigns their
                  active tickets.
                </p>
              </div>
              <button
                type="button"
                onClick={loadStaff}
                disabled={staffLoading}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 transition hover:text-indigo-800 disabled:opacity-50"
              >
                {staffLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Reload
              </button>
            </div>

            {staffError ? (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 flex-none" />
                <span>{staffError}</span>
              </div>
            ) : null}

            {staffLoading && staff.length === 0 ? (
              <div className="mt-4 space-y-2">
                {[0, 1, 2].map((key) => (
                  <div key={key} className="h-14 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
            ) : staff.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                No eligible teachers or staff members were found in this school.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="px-2 py-2 font-semibold">Staff member</th>
                      <th className="px-2 py-2 font-semibold">Role</th>
                      <th className="px-2 py-2 font-semibold">Active tickets</th>
                      <th className="px-2 py-2 font-semibold">Access</th>
                      <th className="px-2 py-2 font-semibold">Last change</th>
                      <th className="px-2 py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {staff.map((item) => {
                      const busy = staffActionId === item.profile_id;
                      const changedBy = item.permission_active ? item.granted_by_name : item.revoked_by_name;
                      const changedAt = item.permission_active ? item.granted_at : item.revoked_at;
                      return (
                        <tr key={item.profile_id} className="border-b border-slate-100 last:border-0">
                          <td className="px-2 py-2.5">
                            <p className="font-semibold text-slate-800">{item.name}</p>
                            <p className="text-xs text-slate-400">{item.email || 'No email on record'}</p>
                          </td>
                          <td className="px-2 py-2.5 text-xs text-slate-500">{item.role_label || roleLabel(item.role_key)}</td>
                          <td className="px-2 py-2.5 text-xs text-slate-600">{item.active_assigned_count}</td>
                          <td className="px-2 py-2.5">
                            {item.permission_active ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                                <CheckCircle2 className="h-3 w-3" />
                                Can handle
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-inset ring-slate-200">
                                <XCircle className="h-3 w-3" />
                                No access
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-xs text-slate-500">
                            {changedBy ? (
                              <>
                                <span className="block text-slate-600">{changedBy}</span>
                                <span className="block text-[11px] text-slate-400">{timeAgoLabel(changedAt)}</span>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleStaffPermission(item)}
                              disabled={staffActionId !== null}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                item.permission_active
                                  ? 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                                  : 'border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50'
                              }`}
                            >
                              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                              {item.permission_active ? 'Revoke access' : 'Grant access'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {summaryCards.map((card) => (
            <SummaryCard
              key={card.label}
              label={card.label}
              value={card.value}
              icon={card.icon}
              accent={card.accent}
            />
          ))}
        </div>

        <form
          onSubmit={applySearch}
          className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <input
              type="search"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="Search reference, title, details or submitter"
              aria-label="Search tickets"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
            <select
              value={filters.ticket_type}
              onChange={(event) => changeType(event.target.value)}
              aria-label="Ticket type"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none focus:border-indigo-400"
            >
              <option value="">All types</option>
              {TICKET_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              value={filters.status}
              onChange={(event) => {
                setFilters((current) => ({ ...current, status: event.target.value }));
                setOffset(0);
              }}
              aria-label="Ticket status"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none focus:border-indigo-400"
            >
              <option value="">All statuses</option>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              value={filters.category}
              onChange={(event) => {
                setFilters((current) => ({ ...current, category: event.target.value }));
                setOffset(0);
              }}
              aria-label="Ticket category"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none focus:border-indigo-400"
            >
              <option value="">All categories</option>
              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category)}
                </option>
              ))}
            </select>
            <select
              value={filters.priority}
              onChange={(event) => {
                setFilters((current) => ({ ...current, priority: event.target.value }));
                setOffset(0);
              }}
              aria-label="Ticket priority"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none focus:border-indigo-400"
            >
              <option value="">All priorities</option>
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={filters.unassigned}
                onChange={(event) => {
                  setFilters((current) => ({ ...current, unassigned: event.target.checked }));
                  setOffset(0);
                }}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Unassigned only
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={filters.overdue}
                onChange={(event) => {
                  setFilters((current) => ({ ...current, overdue: event.target.checked }));
                  setOffset(0);
                }}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Overdue only
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                className="flex-1 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Search
              </button>
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
              >
                Reset
              </button>
            </div>
          </div>
        </form>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            {items.length > 0
              ? `Showing ${offset + 1}–${offset + items.length} · Page ${pageNumber}`
              : 'No tickets on this page'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOffset(Math.max(0, offset - DEFAULT_PAGE_SIZE))}
              disabled={offset === 0 || listLoading}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </button>
            <button
              type="button"
              onClick={() => setOffset(offset + DEFAULT_PAGE_SIZE)}
              disabled={!listResponse?.has_more || listLoading}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {listError ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 flex-none" />
            <span>{listError}</span>
          </div>
        ) : null}

        <div className="mt-4">
          {listLoading && !listResponse ? (
            <div className="space-y-3">
              {[0, 1, 2].map((key) => (
                <div key={key} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
              ))}
            </div>
          ) : items.length === 0 ? (
            listError ? null : (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                  <ClipboardList className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900">No tickets match these filters</h2>
                <p className="mt-1 max-w-sm text-sm text-slate-500">
                  Clear or adjust the filters to see complaints and suggestions from across the school.
                </p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
                >
                  Clear filters
                </button>
              </div>
            )
          ) : (
            <div className={`space-y-3 ${listLoading ? 'opacity-60' : ''}`}>
              {items.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => setSearchParams({ ticket: ticket.id })}
                  className="block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <TicketTypeBadge value={ticket.ticket_type} />
                    <TicketStatusBadge value={ticket.status} />
                    <TicketPriorityBadge value={ticket.priority} />
                    {ticket.is_overdue ? (
                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
                        Overdue
                      </span>
                    ) : null}
                    {!ticket.assigned_to_profile_id && ticket.is_active ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                        Unassigned
                      </span>
                    ) : null}
                    <span className="ml-auto text-xs text-slate-400">{ticket.reference_no}</span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-slate-900">{ticket.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600">{truncateText(ticket.description, 260)}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span>{categoryLabel(ticket.category)}</span>
                    <span>
                      {ticket.submitted_by_name || 'User'} · {roleLabel(ticket.submitted_by_role)}
                    </span>
                    {ticket.student_name ? <span>Student: {ticket.student_name}</span> : null}
                    <span>{timeAgoLabel(ticket.last_activity_at || ticket.created_at)}</span>
                    <span className={ticket.assigned_to_name ? 'text-slate-500' : 'font-medium text-amber-700'}>
                      {ticket.assigned_to_name ? `Assigned to ${ticket.assigned_to_name}` : 'Awaiting assignment'}
                    </span>
                    <span className="font-medium text-indigo-600">Manage ticket</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
