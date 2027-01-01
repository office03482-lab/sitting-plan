import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ClipboardList, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';

import { complaintApi } from '../client';
import { ALL_STATUS_OPTIONS, COMPLAINTS_ADMIN_PATH, TICKET_TYPE_OPTIONS } from '../constants';
import type { ComplaintsMeta, Ticket, TicketDetail } from '../types';
import {
  categoryLabel,
  extractErrorMessage,
  timeAgoLabel,
  truncateText,
} from '../utils';
import { TicketPriorityBadge, TicketStatusBadge, TicketTypeBadge } from '../components/Badges';
import { TicketThread } from '../components/TicketThread';

export function ComplaintStaffPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('ticket');

  const [meta, setMeta] = useState<ComplaintsMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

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

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!meta || !meta.staff_permission_active || selectedId) return undefined;
    let active = true;
    setLoading(true);
    setError(null);
    complaintApi
      .listAssignedTickets({
        ticket_type: filterType || undefined,
        status: filterStatus || undefined,
      })
      .then((response) => {
        if (!active) return;
        setTickets(response.items || []);
      })
      .catch((requestError) => {
        if (!active) return;
        setError(extractErrorMessage(requestError, 'Could not load assigned tickets'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filterStatus, filterType, meta, refreshKey, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return undefined;
    }
    if (!meta) return undefined;
    if (!meta.staff_permission_active) {
      setDetail(null);
      setDetailError('You do not have permission to handle complaints yet.');
      return undefined;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    complaintApi
      .getTicket(selectedId)
      .then((response) => {
        if (!active) return;
        setDetail(response);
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
  }, [meta, refreshKey, selectedId]);

  const closeDetail = () => {
    setSearchParams({});
    setDetail(null);
    setDetailError(null);
    setRefreshKey((value) => value + 1);
  };

  const handleReply = async (payload: Parameters<typeof complaintApi.addMessage>[1]) => {
    if (!detail) return;
    await complaintApi.addMessage(detail.id, payload);
    const fresh = await complaintApi.getTicket(detail.id);
    setDetail(fresh);
    setNotice('Reply sent to the submitter and administrators.');
    setRefreshKey((value) => value + 1);
  };

  if (metaLoading && !meta) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        Loading assigned tickets...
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

  if (meta && !meta.staff_permission_active) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <ClipboardList className="h-7 w-7" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-slate-900">Complaint handling access is not active</h1>
            <p className="mt-1 max-w-md text-sm text-slate-500">
              {meta.can_manage
                ? 'Administrators manage cases from the central admin panel. Staff handling access is for teachers and staff members.'
                : 'A school administrator must grant complaint handling permission and assign a ticket before it appears here.'}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {meta.can_manage ? (
                <Link
                  to={COMPLAINTS_ADMIN_PATH}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
                >
                  Open admin panel
                </Link>
              ) : null}
              <button
                type="button"
                onClick={loadMeta}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
              >
                <RefreshCw className="h-4 w-4" />
                Reload access
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (selectedId) {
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
              Back to assigned tickets
            </button>
            {meta?.can_manage ? (
              <Link to={COMPLAINTS_ADMIN_PATH} className="text-sm font-semibold text-indigo-600 hover:text-indigo-800">
                Admin panel
              </Link>
            ) : null}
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
            <>
              <p className="mb-3 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-700">
                Reply to the submitter here. The first staff reply moves an open complaint to In Progress or a new
                suggestion to Under Review. Administrators control assignment and status changes.
              </p>
              <TicketThread
                ticket={detail}
                onReply={handleReply}
                allowedMimeTypes={meta?.allowed_mime_types}
                maxAttachmentBytes={meta?.max_attachment_bytes}
              />
            </>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">Complaint desk</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">Assigned tickets</h1>
            <p className="mt-1 text-sm text-slate-500">
              Only complaints and suggestions assigned to you are listed here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {meta?.can_manage ? (
              <Link
                to={COMPLAINTS_ADMIN_PATH}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-slate-100"
              >
                Admin panel
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => setRefreshKey((value) => value + 1)}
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

        <div className="mt-5 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_1fr]">
          <select
            value={filterType}
            onChange={(event) => setFilterType(event.target.value)}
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
            value={filterStatus}
            onChange={(event) => setFilterStatus(event.target.value)}
            aria-label="Ticket status"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none focus:border-indigo-400"
          >
            <option value="">All statuses</option>
            {ALL_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 flex-none" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="mt-4">
          {loading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((key) => (
                <div key={key} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
              ))}
            </div>
          ) : tickets.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                <ClipboardList className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900">No assigned tickets</h2>
              <p className="mt-1 max-w-sm text-sm text-slate-500">
                When an administrator assigns you a complaint or suggestion, it will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {tickets.map((ticket) => (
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
                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                        Overdue
                      </span>
                    ) : null}
                    <span className="ml-auto text-xs text-slate-400">{ticket.reference_no}</span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-slate-900">{ticket.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600">{truncateText(ticket.description, 280)}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span>{categoryLabel(ticket.category)}</span>
                    <span>From {ticket.submitted_by_name || 'User'}</span>
                    <span>{timeAgoLabel(ticket.last_activity_at || ticket.created_at)}</span>
                    <span className="font-medium text-indigo-600">Open ticket</span>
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
