/**
 * School Feed: a scrolling feed of school updates.
 *
 * - Office Feed (/feed/office): the school's admin and staff only; both may post.
 * - Student Feed (/feed/students, and /feed for students and parents): the office posts
 *   (test series, coming soon, motivation…); students and parents see the posts for
 *   everyone or for their batch. Students may comment, parents may only like.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Heart,
  ImagePlus,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Pin,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

import { apiService } from '@services/api';
import { useAuthStore } from '@store/auth';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type { FeedAudience, FeedComment, FeedMedia, FeedPost, FeedViewerRights } from '@types';

const CATEGORY_LABELS: Record<string, string> = {
  notice: 'Notice',
  meeting: 'Meeting',
  circular: 'Circular',
  event: 'Event',
  achievement: 'Achievement',
  general: 'General',
  test_series: 'Test Series',
  coming_soon: 'Coming Soon',
  motivation: 'Motivation',
  holiday: 'Holiday',
};

const CATEGORIES: Record<FeedAudience, string[]> = {
  staff: ['notice', 'meeting', 'circular', 'event', 'achievement', 'general'],
  students: ['test_series', 'coming_soon', 'motivation', 'event', 'notice', 'achievement', 'holiday', 'general'],
};

const CATEGORY_STYLE: Record<string, string> = {
  notice: 'bg-amber-100 text-amber-800',
  meeting: 'bg-indigo-100 text-indigo-700',
  circular: 'bg-sky-100 text-sky-700',
  event: 'bg-violet-100 text-violet-700',
  achievement: 'bg-emerald-100 text-emerald-700',
  general: 'bg-slate-100 text-slate-700',
  test_series: 'bg-rose-100 text-rose-700',
  coming_soon: 'bg-fuchsia-100 text-fuchsia-700',
  motivation: 'bg-teal-100 text-teal-700',
  holiday: 'bg-orange-100 text-orange-700',
};

const THEMES: Record<string, string> = {
  indigo: 'from-indigo-600 via-indigo-500 to-sky-500',
  rose: 'from-rose-600 via-pink-500 to-orange-400',
  emerald: 'from-emerald-600 via-teal-500 to-cyan-500',
  amber: 'from-amber-500 via-orange-500 to-rose-500',
  sky: 'from-sky-600 via-cyan-500 to-teal-400',
  violet: 'from-violet-700 via-purple-600 to-fuchsia-500',
  slate: 'from-slate-800 via-slate-700 to-slate-600',
};

const ROLE_AVATAR: Record<string, string> = {
  Office: 'from-indigo-600 to-sky-500',
  Staff: 'from-emerald-600 to-teal-500',
  Student: 'from-violet-600 to-fuchsia-500',
  Parent: 'from-amber-500 to-orange-500',
};

const errorText = (error: any, fallback: string) => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  return fallback;
};

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() || '').join('') || '•';

export const timeAgo = (value: string, now: number = Date.now()) => {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined });
};

const Avatar = ({ name, role, size = 'h-10 w-10 text-sm' }: { name: string; role: string; size?: string }) => (
  <span className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br font-bold text-white ring-2 ring-white ${size} ${ROLE_AVATAR[role] || ROLE_AVATAR.Staff}`}>
    {initials(name)}
  </span>
);

/* ── media ──────────────────────────────────────────────────────────────── */

const MediaCarousel = ({ media, onDoubleTap }: { media: FeedMedia[]; onDoubleTap: () => void }) => {
  const visual = media.filter((item) => item.kind === 'image' || item.kind === 'video');
  const files = media.filter((item) => item.kind === 'pdf');
  const [index, setIndex] = useState(0);
  const current = visual[Math.min(index, visual.length - 1)];

  return (
    <>
      {current ? (
        <div className="relative bg-slate-950" onDoubleClick={onDoubleTap}>
          {current.kind === 'video' ? (
            <video src={current.url} controls preload="metadata" playsInline className="mx-auto max-h-[34rem] w-full bg-black object-contain" />
          ) : (
            <img src={current.url} alt={current.file_name} loading="lazy" className="mx-auto max-h-[34rem] w-full object-contain" />
          )}
          {visual.length > 1 ? (
            <>
              <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
                {index + 1}/{visual.length}
              </span>
              {index > 0 ? (
                <button type="button" onClick={() => setIndex(index - 1)} aria-label="Previous" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/85 p-1.5 text-slate-800 shadow hover:bg-white">
                  <ChevronLeft size={18} />
                </button>
              ) : null}
              {index < visual.length - 1 ? (
                <button type="button" onClick={() => setIndex(index + 1)} aria-label="Next" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/85 p-1.5 text-slate-800 shadow hover:bg-white">
                  <ChevronRight size={18} />
                </button>
              ) : null}
              <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
                {visual.map((item, dot) => (
                  <button
                    key={`${item.url}-${dot}`}
                    type="button"
                    onClick={() => setIndex(dot)}
                    aria-label={`Show ${dot + 1}`}
                    className={`h-1.5 rounded-full transition-all ${dot === index ? 'w-4 bg-white' : 'w-1.5 bg-white/60'}`}
                  />
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {files.length ? (
        <div className="flex flex-wrap gap-2 px-4 pt-3">
          {files.map((file) => (
            <a
              key={file.url || file.file_name}
              href={file.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex max-w-full items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"
            >
              <FileText size={16} className="shrink-0" />
              <span className="truncate">{file.file_name || 'Document.pdf'}</span>
            </a>
          ))}
        </div>
      ) : null}
    </>
  );
};

/* ── comments ───────────────────────────────────────────────────────────── */

const CommentsPanel = ({
  post,
  canComment,
  onCountChange,
}: {
  post: FeedPost;
  canComment: boolean;
  onCountChange: (count: number) => void;
}) => {
  const [comments, setComments] = useState<FeedComment[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    apiService.listFeedComments(post.id)
      .then((response) => { if (alive) setComments(response.data || []); })
      .catch((err) => { if (alive) { setComments([]); setError(errorText(err, 'Could not load comments.')); } });
    return () => { alive = false; };
  }, [post.id]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      const response = await apiService.addFeedComment(post.id, body);
      const next = [...(comments || []), response.data];
      setComments(next);
      onCountChange(next.length);
      setText('');
    } catch (err) {
      setError(errorText(err, 'Could not post the comment.'));
    } finally {
      setSending(false);
    }
  };

  const remove = async (comment: FeedComment) => {
    if (!confirm('Delete this comment?')) return;
    try {
      await apiService.deleteFeedComment(comment.id);
      const next = (comments || []).filter((item) => item.id !== comment.id);
      setComments(next);
      onCountChange(next.length);
    } catch (err) {
      setError(errorText(err, 'Could not delete the comment.'));
    }
  };

  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3">
      {comments === null ? (
        <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 size={14} className="animate-spin" /> Loading comments…</p>
      ) : comments.length === 0 ? (
        <p className="text-xs text-slate-500">No comments yet.</p>
      ) : (
        <ul className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
          {comments.map((comment) => (
            <li key={comment.id} className="group flex items-start gap-2">
              <Avatar name={comment.author_name} role={comment.author_role} size="h-7 w-7 text-[10px]" />
              <div className="min-w-0 flex-1 rounded-2xl bg-white px-3 py-1.5 shadow-sm ring-1 ring-slate-100">
                <p className="text-xs">
                  <span className="font-bold text-slate-900">{comment.author_name}</span>
                  <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{comment.author_role}</span>
                  <span className="ml-1.5 text-[10px] text-slate-400">{timeAgo(comment.created_at)}</span>
                </p>
                <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{comment.body}</p>
              </div>
              {comment.can_delete ? (
                <button type="button" onClick={() => void remove(comment)} className="mt-1 rounded p-1 text-slate-400 opacity-70 hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100" aria-label="Delete comment" title="Delete comment">
                  <Trash2 size={13} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p> : null}
      {canComment && post.comments_enabled ? (
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(event) => { event.preventDefault(); void send(); }}
        >
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={1000}
            placeholder="Write a comment…"
            className="min-w-0 flex-1 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          />
          <button type="submit" disabled={!text.trim() || sending} className="rounded-full bg-indigo-600 p-2 text-white hover:bg-indigo-500 disabled:opacity-40" aria-label="Send comment">
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </form>
      ) : !post.comments_enabled ? (
        <p className="mt-2 text-xs text-slate-500">Comments are turned off for this post.</p>
      ) : null}
    </div>
  );
};

/* ── one post ───────────────────────────────────────────────────────────── */

const PostCard = ({
  post,
  viewer,
  onChange,
  onRemove,
}: {
  post: FeedPost;
  viewer: FeedViewerRights;
  onChange: (post: FeedPost) => void;
  onRemove: (postId: string) => void;
}) => {
  const [showComments, setShowComments] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [burst, setBurst] = useState(false);
  const [busy, setBusy] = useState(false);
  const hasMedia = post.media.length > 0;
  const longBody = post.body.length > 280;

  const toggleLike = async () => {
    const liked = !post.liked_by_me;
    onChange({ ...post, liked_by_me: liked, like_count: Math.max(0, post.like_count + (liked ? 1 : -1)) });
    try {
      const response = await apiService.toggleFeedLike(post.id);
      onChange({ ...post, liked_by_me: response.data.liked, like_count: response.data.like_count });
    } catch {
      onChange(post);
    }
  };

  const likeFromImage = () => {
    setBurst(true);
    window.setTimeout(() => setBurst(false), 700);
    if (!post.liked_by_me) void toggleLike();
  };

  const update = async (changes: Record<string, unknown>) => {
    setMenuOpen(false);
    setBusy(true);
    try {
      const response = await apiService.updateFeedPost(post.id, changes);
      onChange(response.data);
    } catch (err) {
      alert(errorText(err, 'Could not change the post.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setMenuOpen(false);
    if (!confirm('Delete this post for everyone? This cannot be undone.')) return;
    setBusy(true);
    try {
      await apiService.deleteFeedPost(post.id);
      onRemove(post.id);
    } catch (err) {
      alert(errorText(err, 'Could not delete the post.'));
      setBusy(false);
    }
  };

  return (
    <article className={`overflow-hidden rounded-3xl bg-white shadow-sm ring-1 transition ${post.is_pinned ? 'ring-indigo-200' : 'ring-slate-200/80'} ${busy ? 'opacity-60' : ''}`}>
      {/* header */}
      <header className="flex items-start gap-3 px-4 pb-3 pt-4">
        <Avatar name={post.author_name} role={post.author_role} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
            <span className="truncate font-bold text-slate-900">{post.author_name}</span>
            {post.author_role ? <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{post.author_role}</span> : null}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            <span title={new Date(post.created_at).toLocaleString('en-IN')}>{timeAgo(post.created_at)}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${CATEGORY_STYLE[post.category] || CATEGORY_STYLE.general}`}>
              {CATEGORY_LABELS[post.category] || 'General'}
            </span>
            {post.is_pinned ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700"><Pin size={10} /> Pinned</span>
            ) : null}
            {post.is_example ? (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Example</span>
            ) : null}
          </p>
          {post.audience === 'students' && (viewer.kind === 'admin' || viewer.kind === 'staff') ? (
            <p className="mt-1 text-[11px] text-slate-500">
              For: <span className="font-semibold text-slate-700">{post.batch_names.length ? post.batch_names.join(', ') : 'All students'}</span>
            </p>
          ) : null}
        </div>
        {post.can_manage ? (
          <div className="relative">
            <button type="button" onClick={() => setMenuOpen((open) => !open)} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Post options">
              <MoreHorizontal size={18} />
            </button>
            {menuOpen ? (
              <>
                <button type="button" className="fixed inset-0 z-10 cursor-default" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl bg-white py-1 text-sm shadow-xl ring-1 ring-slate-200">
                  {viewer.can_pin ? (
                    <button type="button" onClick={() => void update({ is_pinned: !post.is_pinned })} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50">
                      <Pin size={14} /> {post.is_pinned ? 'Unpin' : 'Pin to top'}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => void update({ comments_enabled: !post.comments_enabled })} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50">
                    <MessageCircle size={14} /> {post.comments_enabled ? 'Turn comments off' : 'Turn comments on'}
                  </button>
                  <button type="button" onClick={() => void remove()} className="flex w-full items-center gap-2 px-3 py-2 text-left text-rose-600 hover:bg-rose-50">
                    <Trash2 size={14} /> Delete post
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </header>

      {/* content */}
      {hasMedia ? (
        <>
          {post.title || post.body ? (
            <div className="px-4 pb-3">
              {post.title ? <h3 className="text-base font-bold text-slate-900">{post.title}</h3> : null}
              {post.body ? (
                <p className={`mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700 ${!expanded && longBody ? 'line-clamp-4' : ''}`}>{post.body}</p>
              ) : null}
              {longBody ? (
                <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-1 text-xs font-semibold text-slate-500 hover:text-slate-800">
                  {expanded ? 'Show less' : 'More'}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="relative">
            <MediaCarousel media={post.media} onDoubleTap={likeFromImage} />
            {burst ? (
              <Heart size={96} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-ping fill-white text-white drop-shadow-lg" />
            ) : null}
          </div>
        </>
      ) : (
        <div
          className={`relative mx-4 flex min-h-[13rem] flex-col justify-center overflow-hidden rounded-2xl bg-gradient-to-br p-6 text-white sm:min-h-[16rem] sm:p-8 ${THEMES[post.theme || ''] || THEMES.indigo}`}
          onDoubleClick={likeFromImage}
        >
          <span className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10" />
          <span className="pointer-events-none absolute -bottom-12 -left-8 h-36 w-36 rounded-full bg-white/10" />
          <span className="relative mb-3 inline-flex w-fit rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold uppercase tracking-widest">
            {CATEGORY_LABELS[post.category] || 'Update'}
          </span>
          {post.title ? <h3 className="relative text-xl font-extrabold leading-snug sm:text-2xl">{post.title}</h3> : null}
          {post.body ? (
            <p className={`relative mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-white/90 sm:text-[15px] ${!expanded && longBody ? 'line-clamp-5' : ''}`}>{post.body}</p>
          ) : null}
          {longBody ? (
            <button type="button" onClick={() => setExpanded((value) => !value)} className="relative mt-2 w-fit text-xs font-semibold text-white/90 underline">
              {expanded ? 'Show less' : 'More'}
            </button>
          ) : null}
          {burst ? (
            <Heart size={96} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-ping fill-white text-white" />
          ) : null}
        </div>
      )}

      {/* actions */}
      <div className="flex items-center gap-1 px-2 py-2">
        <button
          type="button"
          onClick={() => void toggleLike()}
          className={`relative inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold transition hover:bg-rose-50 ${post.liked_by_me ? 'text-rose-600' : 'text-slate-600'}`}
          aria-pressed={post.liked_by_me}
          aria-label={post.liked_by_me ? 'Unlike' : 'Like'}
        >
          <Heart size={20} className={`transition-transform ${post.liked_by_me ? 'scale-110 fill-rose-600' : ''}`} />
          {post.like_count > 0 ? post.like_count : ''}
          <span className="sr-only">likes</span>
        </button>
        <button
          type="button"
          onClick={() => setShowComments((open) => !open)}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold transition hover:bg-indigo-50 ${showComments ? 'text-indigo-700' : 'text-slate-600'}`}
        >
          <MessageCircle size={20} />
          {post.comment_count > 0 ? post.comment_count : ''}
          <span className="hidden sm:inline">{post.comment_count === 1 ? 'Comment' : 'Comments'}</span>
        </button>
      </div>
      {showComments ? (
        <CommentsPanel
          post={post}
          canComment={viewer.can_comment}
          onCountChange={(count) => onChange({ ...post, comment_count: count })}
        />
      ) : null}
    </article>
  );
};

/* ── writing a post ─────────────────────────────────────────────────────── */

type UploadedMedia = FeedMedia & { storage_path: string };

const Composer = ({
  audience,
  viewer,
  authorName,
  onPosted,
}: {
  audience: FeedAudience;
  viewer: FeedViewerRights;
  authorName: string;
  onPosted: (post: FeedPost) => void;
}) => {
  const schoolId = useEffectiveSchoolId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState(CATEGORIES[audience][0]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [theme, setTheme] = useState('indigo');
  const [media, setMedia] = useState<UploadedMedia[]>([]);
  const [uploading, setUploading] = useState<{ name: string; percent: number } | null>(null);
  const [batches, setBatches] = useState<{ id: string; name: string }[]>([]);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [pinned, setPinned] = useState(false);
  const [commentsOn, setCommentsOn] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCategory(CATEGORIES[audience][0]);
    setBatchIds([]);
  }, [audience]);

  useEffect(() => {
    if (!open || audience !== 'students' || batches.length) return;
    apiService.listBatches(schoolId || 1, true)
      .then((response) => {
        const rows = Array.isArray(response.data) ? response.data : [];
        setBatches(rows
          .map((row: any) => ({ id: String(row.id), name: String(row.name || '').trim() }))
          .filter((row) => row.id && row.name)
          .sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => setBatches([]));
  }, [open, audience, batches.length, schoolId]);

  const reset = () => {
    setTitle('');
    setBody('');
    setMedia([]);
    setBatchIds([]);
    setPinned(false);
    setCommentsOn(true);
    setError('');
    setOpen(false);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError('');
    for (const file of Array.from(files)) {
      if (media.length >= 10) {
        setError('A post can have up to 10 files.');
        break;
      }
      setUploading({ name: file.name, percent: 0 });
      try {
        const response = await apiService.uploadFeedMedia(file, (event) => {
          if (event?.total) setUploading({ name: file.name, percent: Math.round((event.loaded / event.total) * 100) });
        });
        setMedia((current) => [...current, response.data as UploadedMedia]);
      } catch (err) {
        setError(`${file.name}: ${errorText(err, 'could not be uploaded.')}`);
      }
    }
    setUploading(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  const submit = async () => {
    if (saving || uploading) return;
    if (!title.trim() && !body.trim() && media.length === 0) {
      setError('Write something or add a picture, video or PDF.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await apiService.createFeedPost({
        audience,
        category,
        title: title.trim() || undefined,
        body: body.trim(),
        media: media.map(({ storage_path, file_name, content_type, kind }) => ({ storage_path, file_name, content_type, kind })),
        batch_ids: audience === 'students' ? batchIds : [],
        theme,
        is_pinned: pinned,
        comments_enabled: commentsOn,
      });
      onPosted(response.data);
      reset();
    } catch (err) {
      setError(errorText(err, 'Could not publish the post.'));
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-3xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200/80 transition hover:ring-indigo-300"
      >
        <Avatar name={authorName} role={viewer.kind === 'admin' ? 'Office' : 'Staff'} />
        <span className="flex-1 rounded-full bg-slate-100 px-4 py-2.5 text-sm text-slate-500">
          {audience === 'students' ? 'Share something with students…' : 'Share an update with the staff…'}
        </span>
        <ImagePlus size={20} className="text-emerald-600" />
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-indigo-200">
      <div className="flex items-center gap-3">
        <Avatar name={authorName} role={viewer.kind === 'admin' ? 'Office' : 'Staff'} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-slate-900">{authorName}</p>
          <p className="text-xs text-slate-500">{audience === 'students' ? 'Posting to the Student Feed' : 'Posting to the Office Feed (staff only)'}</p>
        </div>
        <button type="button" onClick={reset} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close"><X size={18} /></button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
        {CATEGORIES[audience].map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setCategory(item)}
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${category === item ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            {CATEGORY_LABELS[item]}
          </button>
        ))}
      </div>

      <input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={200}
        placeholder="Heading (optional)"
        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
      />
      <textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={5000}
        rows={4}
        placeholder="What would you like to share?"
        className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
      />

      {media.length ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {media.map((item, index) => (
            <div key={item.storage_path} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200">
              {item.kind === 'image' ? (
                <img src={item.url} alt={item.file_name} className="h-full w-full object-cover" />
              ) : item.kind === 'video' ? (
                <video src={item.url} muted className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-center text-[10px] font-semibold text-rose-700">
                  <FileText size={20} />
                  <span className="line-clamp-2 break-all">{item.file_name}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setMedia((current) => current.filter((_, i) => i !== index))}
                className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white"
                aria-label={`Remove ${item.file_name}`}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">Poster colour</span>
          {Object.keys(THEMES).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTheme(key)}
              className={`h-6 w-6 rounded-full bg-gradient-to-br ${THEMES[key]} ${theme === key ? 'ring-2 ring-slate-900 ring-offset-2' : ''}`}
              aria-label={`Colour ${key}`}
            />
          ))}
        </div>
      )}

      {uploading ? (
        <div className="rounded-xl bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700">
          Uploading {uploading.name}… {uploading.percent}%
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-indigo-100">
            <div className="h-full bg-indigo-600 transition-all" style={{ width: `${uploading.percent}%` }} />
          </div>
        </div>
      ) : null}

      {audience === 'students' ? (
        <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-100">
          <p className="text-xs font-semibold text-slate-600">Who sees this post?</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setBatchIds([])}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${batchIds.length === 0 ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}
            >
              All students
            </button>
            {batches.map((batch) => {
              const chosen = batchIds.includes(batch.id);
              return (
                <button
                  key={batch.id}
                  type="button"
                  onClick={() => setBatchIds((current) => (chosen ? current.filter((id) => id !== batch.id) : [...current, batch.id]))}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${chosen ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:ring-indigo-300'}`}
                >
                  {batch.name}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">Parents see the posts of their child's batch.</p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-600">
        {viewer.can_pin ? (
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="rounded" /> Pin to top</label>
        ) : null}
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={commentsOn} onChange={(e) => setCommentsOn(e.target.checked)} className="rounded" /> Allow comments</label>
      </div>

      {error ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</p> : null}

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.m4v,application/pdf"
          className="hidden"
          onChange={(event) => void addFiles(event.target.files)}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={Boolean(uploading) || media.length >= 10}
          className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
          title="Photos (15 MB), videos (100 MB) or PDF (25 MB)"
        >
          <ImagePlus size={18} /> Photo / Video / PDF
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving || Boolean(uploading)}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Post
        </button>
      </div>
    </div>
  );
};

/* ── page ───────────────────────────────────────────────────────────────── */

const SchoolFeed = () => {
  const { feed } = useParams<{ feed?: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const isStudentSide = user?.role === 'student' || user?.role === 'parent';
  const audience: FeedAudience = isStudentSide ? 'students' : feed === 'students' ? 'students' : 'staff';

  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [viewer, setViewer] = useState<FeedViewerRights | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [addingExamples, setAddingExamples] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  const loadFirst = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const response = await apiService.listFeedPosts({ audience, category: category || undefined });
      if (id !== requestId.current) return;
      setPosts(response.data.items || []);
      setCursor(response.data.next_cursor);
      setViewer(response.data.viewer);
    } catch (err) {
      if (id !== requestId.current) return;
      setPosts([]);
      setCursor(null);
      setError(errorText(err, 'Could not load the feed.'));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [audience, category]);

  useEffect(() => { void loadFirst(); }, [loadFirst]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore || loading) return;
    const id = requestId.current;
    setLoadingMore(true);
    try {
      const response = await apiService.listFeedPosts({ audience, category: category || undefined, before: cursor });
      if (id !== requestId.current) return;
      setPosts((current) => {
        const seen = new Set(current.map((post) => post.id));
        return [...current, ...(response.data.items || []).filter((post) => !seen.has(post.id))];
      });
      setCursor(response.data.next_cursor);
    } catch (err) {
      setError(errorText(err, 'Could not load more posts.'));
    } finally {
      setLoadingMore(false);
    }
  }, [audience, category, cursor, loading, loadingMore]);

  // Facebook-style endless scroll: the next page loads as the end of the list comes into view.
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !cursor) return undefined;
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) void loadMore();
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadMore]);

  const addExamples = async () => {
    setAddingExamples(true);
    try {
      await apiService.addFeedExamples(audience);
      await loadFirst();
    } catch (err) {
      setError(errorText(err, 'Could not add example posts.'));
    } finally {
      setAddingExamples(false);
    }
  };

  const categories = useMemo(() => CATEGORIES[audience], [audience]);

  if (isStudentSide && feed) return <Navigate to="/feed" replace />;

  const authorName = user?.full_name || user?.username || 'You';
  const replacePost = (next: FeedPost) => setPosts((current) => current.map((post) => (post.id === next.id ? next : post)));

  return (
    <div className="min-h-full bg-gradient-to-b from-slate-50 to-white p-3 sm:p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        {/* heading */}
        <div className="overflow-hidden rounded-3xl bg-gradient-to-r from-indigo-700 via-indigo-600 to-sky-500 p-5 text-white shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/75">School Feed</p>
          <h1 className="mt-1 text-2xl font-extrabold">{audience === 'staff' ? 'Office Feed' : isStudentSide ? 'What’s new' : 'Student Feed'}</h1>
          <p className="mt-1 text-sm text-white/85">
            {audience === 'staff'
              ? 'Official updates for the school staff only.'
              : isStudentSide
                ? 'Test series, news and updates from your institute.'
                : 'What students and parents see. Only the office can post here.'}
          </p>
          {!isStudentSide ? (
            <div className="mt-4 inline-flex rounded-full bg-white/15 p-1 text-sm font-semibold">
              {([['staff', 'Office Feed', '/feed/office'], ['students', 'Student Feed', '/feed/students']] as const).map(([key, label, path]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => { setCategory(''); navigate(path); }}
                  className={`rounded-full px-4 py-1.5 transition ${audience === key ? 'bg-white text-indigo-700 shadow' : 'text-white/90 hover:bg-white/10'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* category filter */}
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }}>
          {['', ...categories].map((item) => (
            <button
              key={item || 'all'}
              type="button"
              onClick={() => setCategory(item)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ring-1 transition ${category === item ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300'}`}
            >
              {item ? CATEGORY_LABELS[item] : 'All'}
            </button>
          ))}
        </div>

        {viewer?.can_post ? (
          <Composer
            audience={audience}
            viewer={viewer}
            authorName={authorName}
            onPosted={(post) => setPosts((current) => (category && post.category !== category ? current : [post, ...current]))}
          />
        ) : null}

        {error ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 ring-1 ring-rose-200">
            <span>{error}</span>
            <button type="button" onClick={() => void loadFirst()} className="shrink-0 rounded-lg bg-white px-3 py-1 text-xs ring-1 ring-rose-200 hover:bg-rose-100">Try again</button>
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-4">
            {[0, 1].map((key) => (
              <div key={key} className="animate-pulse rounded-3xl bg-white p-4 ring-1 ring-slate-200/80">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-full bg-slate-200" />
                  <div className="space-y-2"><div className="h-3 w-32 rounded bg-slate-200" /><div className="h-2.5 w-20 rounded bg-slate-100" /></div>
                </div>
                <div className="mt-4 h-48 rounded-2xl bg-slate-100" />
              </div>
            ))}
          </div>
        ) : posts.length === 0 && error ? null : posts.length === 0 ? (
          <div className="rounded-3xl bg-white px-6 py-12 text-center ring-1 ring-slate-200/80">
            <Sparkles className="mx-auto text-indigo-500" size={32} />
            <p className="mt-3 text-base font-bold text-slate-900">No posts yet</p>
            <p className="mt-1 text-sm text-slate-500">
              {category ? 'Nothing in this category yet.' : viewer?.can_post ? 'Share the first update above.' : 'New updates from your institute will show up here.'}
            </p>
            {viewer?.kind === 'admin' && !category ? (
              <button
                type="button"
                onClick={() => void addExamples()}
                disabled={addingExamples}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100 disabled:opacity-50"
              >
                {addingExamples ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Add example posts
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            {viewer ? posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                viewer={viewer}
                onChange={replacePost}
                onRemove={(postId) => setPosts((current) => current.filter((item) => item.id !== postId))}
              />
            )) : null}
            <div ref={sentinel} />
            {loadingMore ? (
              <p className="flex items-center justify-center gap-2 py-4 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading more…</p>
            ) : !cursor ? (
              <p className="py-4 text-center text-xs font-semibold uppercase tracking-widest text-slate-400">You’re all caught up</p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};

export default SchoolFeed;
