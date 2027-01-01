import { useMemo, useState } from 'react';
import { Clock, FilePlus2, History, Loader2, MessageSquare, Send, ShieldAlert, X } from 'lucide-react';

import {
  ALLOWED_MIME_TYPES,
  ATTACHMENT_ACCEPT,
  AUTHOR_TYPE_LABELS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_MESSAGE_LENGTH,
  STATUS_LABELS,
} from '../constants';
import type { AttachmentInput, MessageCreatePayload, TicketDetail } from '../types';
import {
  extractErrorMessage,
  filesToAttachmentInputs,
  formatBytes,
  formatDateTime,
  roleLabel,
  statusLabel,
  validateAttachmentFiles,
} from '../utils';
import { AttachmentList } from './AttachmentList';
import { TicketPriorityBadge, TicketStatusBadge, TicketTypeBadge } from './Badges';

type TicketThreadProps = {
  ticket: TicketDetail;
  onReply: (payload: MessageCreatePayload) => Promise<void>;
  allowedMimeTypes?: string[];
  maxAttachmentBytes?: number;
};

const ACTION_LABELS: Record<string, string> = {
  'ticket.created': 'Ticket created',
  'ticket.assigned': 'Assigned to a handler',
  'ticket.taken_over': 'Taken over by an administrator',
  'ticket.unassigned': 'Assignment removed',
  'message.added': 'Reply added',
  'status_changed': 'Status changed',
};

const actionLabel = (value: string): string => ACTION_LABELS[value] || value.replace(/[._]/g, ' ');

function initialAttachments(ticket: TicketDetail) {
  return ticket.attachments.filter((attachment) => !attachment.message_id);
}

export function TicketThread({
  ticket,
  onReply,
  allowedMimeTypes = ALLOWED_MIME_TYPES,
  maxAttachmentBytes = MAX_ATTACHMENT_BYTES,
}: TicketThreadProps) {
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const ticketLevelAttachments = useMemo(() => initialAttachments(ticket), [ticket]);
  const existingAttachmentCount = ticket.attachments.length;

  const addFiles = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const next = [...files, ...Array.from(incoming)];
    const validation = validateAttachmentFiles(next, existingAttachmentCount, allowedMimeTypes, maxAttachmentBytes);
    if (validation) {
      setError(validation);
      return;
    }
    setError(null);
    setFiles(next);
  };

  const removeFile = (index: number) => {
    setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
  };

  const submitReply = async () => {
    const trimmed = body.trim();
    if (!trimmed) {
      setError('Write a message before sending.');
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setError(`Messages must be at most ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }
    const validation = validateAttachmentFiles(files, existingAttachmentCount, allowedMimeTypes, maxAttachmentBytes);
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let attachments: AttachmentInput[] = [];
      if (files.length) attachments = await filesToAttachmentInputs(files);
      await onReply({ body: trimmed, attachments });
      setBody('');
      setFiles([]);
      setNotice('Reply sent');
      window.setTimeout(() => setNotice(null), 3000);
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not send your reply'));
    } finally {
      setBusy(false);
    }
  };

  const remaining = Math.max(0, MAX_ATTACHMENTS - existingAttachmentCount);

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <TicketTypeBadge value={ticket.ticket_type} />
          <TicketStatusBadge value={ticket.status} />
          <TicketPriorityBadge value={ticket.priority} />
          {ticket.is_overdue ? (
            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
              Overdue
            </span>
          ) : null}
        </div>
        <h2 className="mt-3 text-xl font-bold text-slate-900">{ticket.title}</h2>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
          <span className="font-medium text-slate-500">{ticket.reference_no}</span>
          <span>Submitted by {ticket.submitted_by_name || 'User'}</span>
          <span>{roleLabel(ticket.submitted_by_role)}</span>
          {ticket.created_at ? <span>{formatDateTime(ticket.created_at)}</span> : null}
          {ticket.student_name ? <span>Student: {ticket.student_name}</span> : null}
        </div>
        {ticket.assigned_to_name ? (
          <p className="mt-2 text-xs text-slate-500">
            Assigned to <span className="font-semibold text-slate-700">{ticket.assigned_to_name}</span>
            {ticket.assigned_at ? ` on ${formatDateTime(ticket.assigned_at)}` : ''}
          </p>
        ) : (
          <p className="mt-2 text-xs text-slate-500">Not assigned yet</p>
        )}
        <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-700">{ticket.description}</p>
        {ticketLevelAttachments.length ? (
          <AttachmentList attachments={ticketLevelAttachments} />
        ) : null}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900">Conversation</h3>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
            {ticket.messages.length}
          </span>
        </div>

        {ticket.messages.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            No replies yet. Conversation updates will appear here.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {ticket.messages.map((message) => {
              const fromSchool = message.author_type === 'admin' || message.author_type === 'staff';
              return (
                <article
                  key={message.id}
                  className={`rounded-2xl border p-4 ${
                    fromSchool ? 'border-indigo-100 bg-indigo-50/40' : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        fromSchool ? 'bg-indigo-100 text-indigo-700' : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200'
                      }`}
                    >
                      {AUTHOR_TYPE_LABELS[message.author_type] || 'Participant'}
                    </span>
                    <span className="text-sm font-semibold text-slate-800">{message.author_name || 'User'}</span>
                    <span className="text-xs text-slate-400">{roleLabel(message.author_role)}</span>
                    {message.created_at ? (
                      <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                        <Clock className="h-3 w-3" />
                        {formatDateTime(message.created_at)}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-slate-700">{message.body}</p>
                  {message.attachments.length ? <AttachmentList attachments={message.attachments} compact /> : null}
                </article>
              );
            })}
          </div>
        )}

        <div className="mt-5 border-t border-slate-200 pt-4">
          {ticket.allowed_next_statuses.length === 0 ? (
            <p className="mb-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
              This {ticket.ticket_type} is {statusLabel(ticket.status).toLowerCase()}. You can still add a message for the record.
            </p>
          ) : null}
          <label htmlFor={`reply-${ticket.id}`} className="text-sm font-semibold text-slate-800">
            Add a reply
          </label>
          <textarea
            id={`reply-${ticket.id}`}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            rows={3}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder="Write an update or ask a question..."
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          />
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
            <span>{body.length}/{MAX_MESSAGE_LENGTH}</span>
            <span>Attachments {existingAttachmentCount}/{MAX_ATTACHMENTS}</span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 ${
                remaining <= 0 || busy ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Attach files
              <input
                type="file"
                multiple
                accept={ATTACHMENT_ACCEPT}
                className="hidden"
                disabled={busy || remaining <= 0}
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
            <span className="text-[11px] text-slate-400">
              Up to {remaining} more file{remaining === 1 ? '' : 's'}, each at most {formatBytes(maxAttachmentBytes)}
            </span>
          </div>

          {files.length ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {files.map((file, index) => (
                <span
                  key={`${file.name}-${index}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600"
                >
                  {file.name}
                  <button
                    type="button"
                    onClick={() => removeFile(index)}
                    disabled={busy}
                    aria-label={`Remove ${file.name}`}
                    className="rounded-full text-slate-400 transition hover:text-rose-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          {error ? (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 flex-none" />
              <span>{error}</span>
            </div>
          ) : null}
          {notice ? (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {notice}
            </div>
          ) : null}

          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={submitReply}
              disabled={busy || !body.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send reply
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <details>
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-slate-800">
            <History className="h-4 w-4 text-slate-500" />
            Activity history
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
              {ticket.history.length}
            </span>
          </summary>
          {ticket.history.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No history recorded yet.</p>
          ) : (
            <ol className="mt-4 space-y-3 border-l border-slate-200 pl-4">
              {ticket.history.map((entry) => (
                <li key={entry.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-indigo-400" />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-slate-700">{actionLabel(entry.action)}</span>
                    {entry.from_status || entry.to_status ? (
                      <span className="text-slate-500">
                        {entry.from_status ? STATUS_LABELS[entry.from_status] || entry.from_status : ''}
                        {entry.from_status && entry.to_status ? ' → ' : ''}
                        {entry.to_status ? STATUS_LABELS[entry.to_status] || entry.to_status : ''}
                      </span>
                    ) : null}
                    <span className="text-slate-400">{entry.actor_name || 'System'}</span>
                    {entry.created_at ? <span className="text-slate-400">{formatDateTime(entry.created_at)}</span> : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </details>
      </section>
    </div>
  );
}
