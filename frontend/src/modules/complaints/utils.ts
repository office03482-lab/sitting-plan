import {
  ALLOWED_MIME_TYPES,
  ATTACHMENT_ACCEPT,
  CATEGORY_LABELS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  PRIORITY_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  TICKET_TYPE_LABELS,
  AUTHOR_TYPE_LABELS,
} from './constants';
import type { Attachment, AttachmentInput } from './types';

export const categoryLabel = (value: string | null | undefined): string => {
  const key = String(value || '').trim();
  return CATEGORY_LABELS[key] || key || 'Other';
};

export const statusLabel = (value: string | null | undefined): string => {
  const key = String(value || '').trim();
  return STATUS_LABELS[key] || key || 'Unknown';
};

export const priorityLabel = (value: string | null | undefined): string => {
  const key = String(value || '').trim();
  return PRIORITY_LABELS[key] || key || 'Medium';
};

export const ticketTypeLabel = (value: string | null | undefined): string => {
  const key = String(value || '').trim();
  return TICKET_TYPE_LABELS[key] || key || 'Ticket';
};

export const roleLabel = (value: string | null | undefined): string => {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return 'User';
  if (key.startsWith('managed_')) return 'Staff';
  return ROLE_LABELS[key] || key.replace(/_/g, ' ');
};

export const authorTypeLabel = (value: string | null | undefined): string => {
  const key = String(value || '').trim();
  return AUTHOR_TYPE_LABELS[key] || 'Participant';
};

export const statusBadgeClass = (value: string | null | undefined): string => {
  switch (String(value || '').trim()) {
    case 'open':
    case 'submitted':
      return 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200';
    case 'in_progress':
    case 'under_review':
      return 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200';
    case 'accepted':
    case 'implemented':
    case 'resolved':
      return 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200';
    case 'rejected':
    case 'closed':
      return 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200';
    default:
      return 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200';
  }
};

export const priorityBadgeClass = (value: string | null | undefined): string => {
  switch (String(value || '').trim()) {
    case 'urgent':
      return 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200';
    case 'high':
      return 'bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-200';
    case 'medium':
      return 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200';
    case 'low':
      return 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200';
    default:
      return 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200';
  }
};

export const typeBadgeClass = (value: string | null | undefined): string => {
  return String(value || '').trim() === 'suggestion'
    ? 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200'
    : 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200';
};

export const extractErrorMessage = (error: unknown, fallback: string): string => {
  const value = error as {
    response?: { data?: { detail?: unknown } };
    message?: string;
  } | null;
  const detail = value?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail.trim();
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => (item && typeof item === 'object' ? String((item as { msg?: unknown }).msg || '') : ''))
      .filter(Boolean);
    if (messages.length) return messages.join('. ');
  }
  return fallback;
};

export const formatDateTime = (value: string | null | undefined): string => {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
};

export const timeAgoLabel = (value: string | null | undefined, nowMs: number = Date.now()): string => {
  if (!value) return '';
  const parsed = new Date(value).getTime();
  if (Number.isNaN(parsed)) return '';
  const diff = Math.max(0, nowMs - parsed);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDateTime(value);
};

export const truncateText = (value: string | null | undefined, limit: number): string => {
  const text = String(value || '');
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
};

export const formatBytes = (bytes: number | null | undefined): string => {
  const size = Number(bytes || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
};

export const categoryOptionsForType = (
  categoriesByType: Record<string, string[]> | null | undefined,
  ticketType: string
): string[] => {
  const map = categoriesByType || {};
  const selected = Array.isArray(map[ticketType]) ? map[ticketType] : [];
  if (selected.length) return selected;
  const merged = new Set<string>();
  Object.values(map).forEach((items) => {
    if (Array.isArray(items)) items.forEach((item) => merged.add(item));
  });
  return Array.from(merged);
};

export const validateAttachmentFiles = (
  files: File[],
  existingCount: number = 0,
  allowedMimeTypes: string[] = ALLOWED_MIME_TYPES,
  maxBytes: number = MAX_ATTACHMENT_BYTES
): string | null => {
  if (existingCount + files.length > MAX_ATTACHMENTS) {
    return `You can attach at most ${MAX_ATTACHMENTS} files to a ticket.`;
  }
  for (const file of files) {
    const mime = String(file.type || '').toLowerCase();
    if (!allowedMimeTypes.includes(mime)) {
      return `${file.name} is not a supported file type.`;
    }
    if (file.size <= 0) {
      return `${file.name} is empty.`;
    }
    if (file.size > maxBytes) {
      return `${file.name} is larger than ${formatBytes(maxBytes)}.`;
    }
  }
  return null;
};

export const fileToAttachmentInput = (file: File): Promise<AttachmentInput> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      const dataBase64 = comma >= 0 ? result.slice(comma + 1) : result;
      if (!dataBase64) {
        reject(new Error(`Could not read ${file.name}`));
        return;
      }
      resolve({
        file_name: file.name,
        mime_type: String(file.type || '').toLowerCase(),
        data_base64: dataBase64,
      });
    };
    reader.readAsDataURL(file);
  });

export const filesToAttachmentInputs = async (files: File[]): Promise<AttachmentInput[]> => {
  const result: AttachmentInput[] = [];
  for (const file of files) {
    result.push(await fileToAttachmentInput(file));
  }
  return result;
};

export const saveBlobAsFile = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || 'attachment';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const attachmentFileNameFromDisposition = (header: string | null | undefined, fallback: string): string => {
  const value = String(header || '');
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      return encoded[1].trim();
    }
  }
  const simple = /filename="([^"]+)"/i.exec(value) || /filename=([^;]+)/i.exec(value);
  if (simple?.[1]) return simple[1].trim();
  return fallback || 'attachment';
};

export const messageAttachmentCount = (ticketAttachments: Attachment[], messageAttachments: Attachment[]): number => {
  const ids = new Set<string>();
  ticketAttachments.forEach((item) => ids.add(item.id));
  messageAttachments.forEach((item) => ids.add(item.id));
  return ids.size;
};

export const attachmentAccept = ATTACHMENT_ACCEPT;
