import { useState } from 'react';
import { Download, Loader2, Paperclip, ShieldAlert } from 'lucide-react';

import { complaintApi } from '../client';
import type { Attachment } from '../types';
import { extractErrorMessage, formatBytes, saveBlobAsFile } from '../utils';

type AttachmentListProps = {
  attachments: Attachment[];
  compact?: boolean;
};

export function AttachmentList({ attachments, compact = false }: AttachmentListProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!attachments.length) return null;

  const download = async (attachment: Attachment) => {
    setBusyId(attachment.id);
    setError(null);
    try {
      const { blob, fileName } = await complaintApi.downloadAttachment(attachment);
      saveBlobAsFile(blob, fileName || attachment.file_name);
    } catch (requestError) {
      setError(extractErrorMessage(requestError, 'Could not download this attachment'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={compact ? 'mt-2 space-y-1.5' : 'mt-3 space-y-2'}>
      {attachments.map((attachment) => (
        <div
          key={attachment.id}
          className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Paperclip className="h-4 w-4 flex-none text-slate-400" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-700">{attachment.file_name}</p>
              <p className="text-[11px] text-slate-400">{formatBytes(attachment.size_bytes)}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => download(attachment)}
            disabled={busyId === attachment.id}
            className="inline-flex flex-none items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-60"
          >
            {busyId === attachment.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Download
          </button>
        </div>
      ))}
      {error ? (
        <p className="flex items-start gap-1.5 text-xs text-rose-700">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 flex-none" />
          {error}
        </p>
      ) : null}
    </div>
  );
}
