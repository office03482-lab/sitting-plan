import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';

import { complaintApi } from '../client';
import { ALL_STATUS_OPTIONS, TICKET_TYPE_OPTIONS } from '../constants';
import type { ComplaintsMeta, TicketDetail } from '../types';
import {
  categoryLabel,
  extractErrorMessage,
  ticketTypeLabel,
  timeAgoLabel,
  truncateText,
} from '../utils';
import { TicketPriorityBadge, TicketStatusBadge, TicketTypeBadge } from '../components/Badges';
import { TicketCreateForm } from '../components/TicketCreateForm';
import { TicketThread } from '../components/TicketThread';

type TabKey = 'list' | 'new';

export function ComplaintsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('ticket');

  const [tab, setTab] = useState<TabKey>('list');
  const [meta, setMeta] = useState<ComplaintsMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [tickets, setTickets] = useState<Awaited<ReturnType<typeof complaintApi.listMyTickets>>['items']>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
    if (selectedId || tab !== 'list') return undefined;
    let active = true;
    setListLoading(true);
    setListError(null);
    complaintApi
      .listMyTickets({
        ticket_type: filterType || undefined,
        status: filterStatus || undefined,
        search: searchApplied || undefined,
        limit: 50,
      })
      .then((response) => {
        if (!active) return;
        setTickets(response.items || []);
      })
      .catch((requestError) => {
        if (!active) return;
        setListError(extractErrorMessage(requestError, 'Could not load your tickets'));
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filterStatus, filterType, refreshKey, searchApplied, selectedId, tab]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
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
  }, [selectedId]);

  const closeDetail = () => {
    setSearchParams({});
    setDetail(null);
    setDetailError(null);
  };

  const handleCreated = (created: TicketDetail) => {
    setTab('list');
    setDetail(created);
    setDetailError(null);
    setNotice(`Submitted ${created.reference_no}. You can follow updates below.`);
    setRefreshKey((value) => value + 1);
    setSearchParams({ ticket: created.id });
  };

  const handleReply = async (payload: Parameters<typeof complaintApi.addMessage>[1]) => {
    if (!detail) return;
    await complaintApi.addMessage(detail.id, payload);
    const fresh = await complaintApi.getTicket(detail.id);
    setDetail(fresh);
    setRefreshKey((value) => value + 1);
  };

  const openTicket = (ticketId: string) => {
    setSearchParams({ ticket: ticketId });
  };

  const newSubmission = () => {
    setSearchParams({});
    setDetail(null);
    setDetailError(null);
    setTab('new');
  };

  if (selectedId) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <button
            type="button"
            onClick={closeDetail}
            className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 transition hover:text-indigo-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to my tickets
          </button>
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
            <TicketThread
              ticket={detail}
              onReply={handleReply}
              allowedMimeTypes={meta?.allowed_mime_types}
              maxAttachmentBytes={meta?.max_attachment_bytes}
            />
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
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">Support desk</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">
              Complaints &amp; Suggestions
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Raise a concern or share an idea. Track every reply, assignment and status update here.
            </p>
          </div>
          <button
            type="button"
            onClick={newSubmission}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            New submission
          </button>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 border-b border-slate-200">
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setTab('list')}
              className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                tab === 'list' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileText className="h-4 w-4" />
              My tickets
            </button>
            <button
              type="button"
              onClick={() => setTab('new')}
              className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                tab === 'new' ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Plus className="h-4 w-4" />
              New submission
            </button>
          </div>
          <button
            type="button"
            onClick={() => setRefreshKey((value) => value + 1)}
            className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-indigo-700"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
        </div>

        {notice ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        ) : null}

        {tab === 'new' ? (
          <div className="mt-5">
            {metaLoading ? (
              <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-16 text-sm text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading form...
              </div>
            ) : metaError ? (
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
            ) : meta ? (
              <TicketCreateForm meta={meta} onCreated={handleCreated} onCancel={() => setTab('list')} />
            ) : null}
          </div>
        ) : (
          <div className="mt-5">
            <form
              className="mb-4 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_auto_auto_auto]"
              onSubmit={(event) => {
                event.preventDefault();
                setSearchApplied(searchDraft.trim());
              }}
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchDraft}
                  onChange={(event) => setSearchDraft(event.target.value)}
                  placeholder="Search reference or title"
                  className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                />
              </div>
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
              <button
                type="submit"
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Apply
              </button>
            </form>

            {listError ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                <ShieldAlert className="mt-0.5 h-4 w-4 flex-none" />
                <span>{listError}</span>
              </div>
            ) : null}

            {listLoading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((key) => (
                  <div key={key} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
                ))}
              </div>
            ) : tickets.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                  <FileText className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900">No tickets found</h2>
                <p className="mt-1 max-w-sm text-sm text-slate-500">
                  Submit a complaint or suggestion and it will appear here with its reference number.
                </p>
                <button
                  type="button"
                  onClick={newSubmission}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
                >
                  <Plus className="h-4 w-4" />
                  New submission
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {tickets.map((ticket) => (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => openTicket(ticket.id)}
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
                      <span>{timeAgoLabel(ticket.last_activity_at || ticket.created_at)}</span>
                      <span>
                        {ticket.assigned_to_name
                          ? `Handled by ${ticket.assigned_to_name}`
                          : `${ticketTypeLabel(ticket.ticket_type)} awaiting assignment`}
                      </span>
                      <span className="font-medium text-indigo-600">Open ticket</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
