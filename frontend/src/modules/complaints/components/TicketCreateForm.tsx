import { useEffect, useMemo, useState } from 'react';
import { FilePlus2, Loader2, Send, ShieldAlert, X } from 'lucide-react';

import { complaintApi } from '../client';
import {
  ALLOWED_MIME_TYPES,
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  PRIORITY_OPTIONS,
  TICKET_TYPE_OPTIONS,
} from '../constants';
import type { AttachmentInput, ComplaintsMeta, TicketDetail, TicketPriority, TicketType } from '../types';
import {
  categoryLabel,
  categoryOptionsForType,
  extractErrorMessage,
  filesToAttachmentInputs,
  formatBytes,
  validateAttachmentFiles,
} from '../utils';

type TicketCreateFormProps = {
  meta: ComplaintsMeta;
  onCreated: (ticket: TicketDetail) => void;
  onCancel?: () => void;
};

export function TicketCreateForm({ meta, onCreated, onCancel }: TicketCreateFormProps) {
  const [ticketType, setTicketType] = useState<TicketType>('complaint');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [priority, setPriority] = useState<TicketPriority>('medium');
  const [studentId, setStudentId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const categoryOptions = useMemo(
    () => categoryOptionsForType(meta.categories_by_type, ticketType),
    [meta.categories_by_type, ticketType]
  );

  useEffect(() => {
    setCategory((current) => (categoryOptions.includes(current) ? current : categoryOptions[0] || 'other'));
  }, [categoryOptions]);

  useEffect(() => {
    if (meta.role_key === 'student' && meta.children.length > 0) {
      setStudentId((current) => current || meta.children[0].id);
    }
  }, [meta.children, meta.role_key]);

  const allowedMimeTypes = meta.allowed_mime_types?.length ? meta.allowed_mime_types : ALLOWED_MIME_TYPES;
  const maxBytes = Number(meta.max_attachment_bytes || MAX_ATTACHMENT_BYTES);
  const maxAttachments = Number(meta.max_attachments || MAX_ATTACHMENTS);
  const showChildField = meta.role_key === 'parent' || (meta.role_key === 'student' && meta.children.length > 0);

  const setType = (next: TicketType) => {
    setTicketType(next);
    const nextCategories = categoryOptionsForType(meta.categories_by_type, next);
    setCategory(nextCategories[0] || 'other');
    if (next === 'suggestion' && meta.role_key === 'student') setStudentId(meta.children[0]?.id || '');
  };

  const addFiles = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const next = [...files, ...Array.from(incoming)];
    const validation = validateAttachmentFiles(next, 0, allowedMimeTypes, maxBytes);
    if (validation) {
      setError(validation);
      return;
    }
    if (next.length > maxAttachments) {
      setError(`Attach at most ${maxAttachments} files.`);
      return;
    }
    setError(null);
    setFiles(next);
  };

  const submit = async () => {
    const cleanTitle = title.trim();
    const cleanDescription = description.trim();
    if (!cleanTitle) {
      setError('Write a title.');
      return;
    }
    if (cleanTitle.length > MAX_TITLE_LENGTH) {
      setError(`Title must be at most ${MAX_TITLE_LENGTH} characters.`);
      return;
    }
    if (!cleanDescription) {
      setError('Write the details.');
      return;
    }
    if (cleanDescription.length > MAX_DESCRIPTION_LENGTH) {
      setError(`Details must be at most ${MAX_DESCRIPTION_LENGTH} characters.`);
      return;
    }
    if (!category) {
      setError('Choose a category.');
      return;
    }
    const validation = validateAttachmentFiles(files, 0, allowedMimeTypes, maxBytes);
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let attachments: AttachmentInput[] = [];
      if (files.length) attachments = await filesToAttachmentInputs(files);
      const created = await complaintApi.createTicket({
        ticket_type: ticketType,
        title: cleanTitle,
        description: cleanDescription,
        category,
        priority,
        student_id: showChildField && studentId ? studentId : null,
        attachments,
      });
      setTitle('');
      setDescription('');
      setFiles([]);
      setPriority('medium');
      setStudentId(meta.role_key === 'student' ? meta.children[0]?.id || '' : '');
      onCreated(created);
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not submit your ticket'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-bold text-slate-900">Submit a complaint or suggestion</h2>
      <p className="mt-1 text-sm text-slate-500">
        Every submission gets a reference number so you can follow the conversation and status.
      </p>

      <div className="mt-5 grid gap-4">
        <div>
          <span className="text-sm font-semibold text-slate-800">What would you like to submit?</span>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {TICKET_TYPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setType(option.value as TicketType)}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                  ticketType === option.value
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="complaint-title" className="text-sm font-semibold text-slate-800">
            Title
          </label>
          <input
            id="complaint-title"
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={MAX_TITLE_LENGTH}
            placeholder={ticketType === 'complaint' ? 'Briefly describe the issue' : 'Briefly describe your idea'}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          />
          <p className="mt-1 text-right text-[11px] text-slate-400">{title.length}/{MAX_TITLE_LENGTH}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="complaint-category" className="text-sm font-semibold text-slate-800">
              Category
            </label>
            <select
              id="complaint-category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            >
              {categoryOptions.map((item) => (
                <option key={item} value={item}>
                  {categoryLabel(item)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="complaint-priority" className="text-sm font-semibold text-slate-800">
              Priority
            </label>
            <select
              id="complaint-priority"
              value={priority}
              onChange={(event) => setPriority(event.target.value as TicketPriority)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            >
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          {showChildField ? (
            <div>
              <label htmlFor="complaint-child" className="text-sm font-semibold text-slate-800">
                {meta.role_key === 'parent' ? 'Child (optional)' : 'Student'}
              </label>
              <select
                id="complaint-child"
                value={studentId}
                onChange={(event) => setStudentId(event.target.value)}
                disabled={meta.role_key === 'student'}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-500"
              >
                {meta.role_key === 'parent' ? <option value="">Not specific to one child</option> : null}
                {meta.children.map((child) => (
                  <option key={child.id} value={child.id}>
                    {child.full_name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <div>
          <label htmlFor="complaint-description" className="text-sm font-semibold text-slate-800">
            Details
          </label>
          <textarea
            id="complaint-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={6}
            maxLength={MAX_DESCRIPTION_LENGTH}
            placeholder="Explain what happened, when it happened and what outcome you are looking for."
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          />
          <p className="mt-1 text-right text-[11px] text-slate-400">
            {description.length}/{MAX_DESCRIPTION_LENGTH}
          </p>
        </div>

        <div>
          <span className="text-sm font-semibold text-slate-800">Attachments</span>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 ${
                files.length >= maxAttachments || busy ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <FilePlus2 className="h-4 w-4" />
              Add files
              <input
                type="file"
                multiple
                accept={ATTACHMENT_ACCEPT}
                className="hidden"
                disabled={busy || files.length >= maxAttachments}
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
            <span className="text-[11px] text-slate-400">
              Up to {maxAttachments} files, each at most {formatBytes(maxBytes)}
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
                    onClick={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}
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
        </div>

        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 flex-none" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Submit {ticketType}
          </button>
        </div>
      </div>
    </section>
  );
}
