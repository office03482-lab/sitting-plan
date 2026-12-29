/**
 * About Us: the school's own page, open to everyone who signs in (staff, students, parents).
 *
 * - The school's name, logo, tagline, principal's name, year, address, phone, email and
 *   website come from School Branding and are only shown here (edited there).
 * - Everything else (introduction, principal's message, vision and mission, facilities,
 *   achievements, photos, map, office hours, social links, help contact) is written here by a
 *   school admin, who can also hide any part of the page.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  EyeOff,
  Facebook,
  Globe,
  ImagePlus,
  Info,
  Instagram,
  LifeBuoy,
  Linkedin,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Quote,
  Target,
  Trash2,
  Trophy,
  Twitter,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { apiService, getRequestErrorMessage } from '@services/api';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type {
  SchoolAboutContent,
  SchoolAboutIdentity,
  SchoolAboutResponse,
  SchoolAboutSectionKey,
  SchoolAboutSocialKey,
} from '@types';

const SECTIONS: Array<{ key: SchoolAboutSectionKey; label: string }> = [
  { key: 'introduction', label: 'Introduction' },
  { key: 'principal', label: "Principal's message" },
  { key: 'vision_mission', label: 'Vision & mission' },
  { key: 'facilities', label: 'Facilities' },
  { key: 'achievements', label: 'Achievements' },
  { key: 'gallery', label: 'Photo gallery' },
  { key: 'contact', label: 'Contact & location' },
  { key: 'social', label: 'Social media' },
  { key: 'help', label: 'Need help?' },
];

const SOCIAL: Array<{ key: SchoolAboutSocialKey; label: string; icon: LucideIcon; placeholder: string }> = [
  { key: 'facebook', label: 'Facebook', icon: Facebook, placeholder: 'https://facebook.com/yourschool' },
  { key: 'instagram', label: 'Instagram', icon: Instagram, placeholder: 'https://instagram.com/yourschool' },
  { key: 'youtube', label: 'YouTube', icon: Youtube, placeholder: 'https://youtube.com/@yourschool' },
  { key: 'x', label: 'X (Twitter)', icon: Twitter, placeholder: 'https://x.com/yourschool' },
  { key: 'linkedin', label: 'LinkedIn', icon: Linkedin, placeholder: 'https://linkedin.com/school/yourschool' },
  { key: 'whatsapp', label: 'WhatsApp number', icon: MessageCircle, placeholder: '98765 43210' },
];

const MAX_GALLERY = 24;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

function emptyAbout(): SchoolAboutContent {
  return {
    introduction: '',
    principal_message: '',
    principal_photo_url: '',
    vision: '',
    mission: '',
    facilities: [],
    achievements: [],
    gallery: [],
    map_link: '',
    office_hours: '',
    social: { facebook: '', instagram: '', youtube: '', x: '', linkedin: '', whatsapp: '' },
    help_name: '',
    help_phone: '',
    help_email: '',
    show: {
      introduction: true,
      principal: true,
      vision_mission: true,
      facilities: true,
      achievements: true,
      gallery: true,
      contact: true,
      social: true,
      help: true,
    },
  };
}

function normalizeAbout(value: Partial<SchoolAboutContent> | undefined): SchoolAboutContent {
  const base = emptyAbout();
  if (!value) return base;
  return {
    ...base,
    ...value,
    facilities: Array.isArray(value.facilities) ? value.facilities : [],
    achievements: Array.isArray(value.achievements) ? value.achievements : [],
    gallery: Array.isArray(value.gallery) ? value.gallery : [],
    social: { ...base.social, ...(value.social || {}) },
    show: { ...base.show, ...(value.show || {}) },
  };
}

/** Only http(s) addresses become links. */
function safeHref(value: string): string | null {
  const text = (value || '').trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  return `https://${text}`;
}

function whatsappHref(value: string): string | null {
  let digits = (value || '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  if (digits.length === 10) digits = `91${digits}`;
  return `https://wa.me/${digits}`;
}

function phoneHref(value: string): string {
  return `tel:${(value || '').replace(/[^\d+]/g, '')}`;
}

function linkLabel(value: string): string {
  return (value || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

function formatDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Which parts have something to show. */
function filledParts(about: SchoolAboutContent, school: SchoolAboutIdentity): Record<SchoolAboutSectionKey, boolean> {
  const social = Object.values(about.social).some((v) => (v || '').trim());
  return {
    introduction: !!about.introduction.trim(),
    principal: !!(about.principal_message.trim() || about.principal_photo_url),
    vision_mission: !!(about.vision.trim() || about.mission.trim()),
    facilities: about.facilities.length > 0,
    achievements: about.achievements.length > 0,
    gallery: about.gallery.length > 0,
    contact: !!(school.address || school.phone || school.email || school.website || about.map_link || about.office_hours),
    social,
    help: !!(about.help_name.trim() || about.help_phone.trim() || about.help_email.trim()),
  };
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function Card({ title, icon: Icon, children, className = '' }: { title: string; icon: LucideIcon; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 ${className}`}>
      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Paragraphs({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-slate-700">
      {text
        .split(/\n{2,}/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part, index) => (
          <p key={index} className="whitespace-pre-line break-words">
            {part}
          </p>
        ))}
    </div>
  );
}

function ContactRow({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <div className="break-words text-sm text-slate-800">{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Photo viewer
// ---------------------------------------------------------------------------

function PhotoViewer({
  photos,
  index,
  onClose,
  onMove,
}: {
  photos: Array<{ url: string; caption: string }>;
  index: number;
  onClose: () => void;
  onMove: (next: number) => void;
}) {
  const photo = photos[index];
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => setZoomed(false), [index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight' && index < photos.length - 1) onMove(index + 1);
      if (event.key === 'ArrowLeft' && index > 0) onMove(index - 1);
    };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [index, photos.length, onClose, onMove]);

  if (!photo) return null;

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-slate-950/90" role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-white">
        <p className="text-sm">
          Photo {index + 1} of {photos.length}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium hover:bg-white/20"
          >
            {zoomed ? 'Fit to screen' : 'Zoom in'}
          </button>
          <button type="button" onClick={onClose} className="rounded-lg bg-white/10 p-2 hover:bg-white/20" aria-label="Close photo">
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
      <div className={`relative flex flex-1 items-center justify-center px-2 sm:px-14 ${zoomed ? 'overflow-auto' : 'overflow-hidden'}`}>
        <img
          src={photo.url}
          alt={photo.caption || `School photo ${index + 1}`}
          onClick={() => setZoomed((z) => !z)}
          className={zoomed ? 'max-w-none cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain'}
        />
        {index > 0 ? (
          <button
            type="button"
            onClick={() => onMove(index - 1)}
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
            aria-label="Previous photo"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        ) : null}
        {index < photos.length - 1 ? (
          <button
            type="button"
            onClick={() => onMove(index + 1)}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
            aria-label="Next photo"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        ) : null}
      </div>
      {photo.caption ? <p className="px-4 py-3 text-center text-sm text-white/90">{photo.caption}</p> : <div className="h-4" />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page as everyone sees it
// ---------------------------------------------------------------------------

function AboutView({
  data,
  onEdit,
}: {
  data: SchoolAboutResponse;
  onEdit: () => void;
}) {
  const { school, can_edit: canEdit } = data;
  const about = normalizeAbout(data.about);
  const [viewer, setViewer] = useState<number | null>(null);
  const filled = filledParts(about, school);
  const visible = (key: SchoolAboutSectionKey) => about.show[key] && filled[key];
  const anyVisible = SECTIONS.some((section) => visible(section.key));
  const hiddenWithContent = SECTIONS.filter((section) => !about.show[section.key] && filled[section.key]);
  const nothingWritten = !SECTIONS.some((section) => section.key !== 'contact' && filled[section.key]);
  const closeViewer = useCallback(() => setViewer(null), []);
  const socialLinks = SOCIAL.map((item) => ({
    ...item,
    href: item.key === 'whatsapp' ? whatsappHref(about.social.whatsapp) : safeHref(about.social[item.key]),
  })).filter((item) => item.href);
  const mapHref = safeHref(about.map_link);
  const websiteHref = safeHref(school.website);

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-10">
      {/* Header */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div
          className="h-28 bg-gradient-to-r from-blue-700 via-blue-600 to-sky-500 sm:h-36"
          style={school.banner_url ? { backgroundImage: `url("${school.banner_url}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
        />
        <div className="flex flex-col gap-4 px-5 pb-5 sm:flex-row sm:items-end sm:justify-between sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="-mt-12 flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-white shadow-md">
              {school.logo_url ? (
                <img src={school.logo_url} alt={`${school.school_name} logo`} className="h-full w-full object-contain p-1" />
              ) : (
                <Building2 className="h-10 w-10 text-blue-600" aria-hidden />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">About Us</p>
              <h1 className="break-words text-2xl font-bold text-slate-900 sm:text-3xl">{school.school_name || 'Our School'}</h1>
              {school.tagline ? <p className="mt-0.5 text-sm text-slate-600 sm:text-base">{school.tagline}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                {school.established_year ? (
                  <span className="rounded-full bg-blue-50 px-2.5 py-1 font-semibold text-blue-700">Established {school.established_year}</span>
                ) : null}
                {school.principal_name ? (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">Principal: {school.principal_name}</span>
                ) : null}
              </div>
            </div>
          </div>
          {canEdit ? (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center justify-center gap-2 self-start rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 sm:self-auto"
            >
              <Pencil className="h-4 w-4" /> Edit page
            </button>
          ) : null}
        </div>
      </section>

      {canEdit && hiddenWithContent.length ? (
        <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <EyeOff className="h-4 w-4 shrink-0" />
          Hidden from everyone: {hiddenWithContent.map((section) => section.label).join(', ')}. Turn them on in Edit page.
        </p>
      ) : null}

      {nothingWritten ? (
        <section className="rounded-2xl border border-dashed border-blue-200 bg-blue-50/60 p-6 text-center">
          <Info className="mx-auto h-8 w-8 text-blue-500" aria-hidden />
          {canEdit ? (
            <>
              <p className="mt-2 font-semibold text-slate-900">Your About Us page is almost empty</p>
              <p className="mt-1 text-sm text-slate-600">
                Add an introduction, the principal's message, vision and mission, facilities, achievements and photos.
              </p>
              <button
                type="button"
                onClick={onEdit}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Pencil className="h-4 w-4" /> Start writing
              </button>
            </>
          ) : (
            <p className="mt-2 text-sm text-slate-600">The school has not added more details yet.</p>
          )}
        </section>
      ) : null}

      {visible('introduction') ? (
        <Card title="Who we are" icon={Building2}>
          <Paragraphs text={about.introduction} />
        </Card>
      ) : null}

      {visible('principal') ? (
        <Card title="Message from the Principal" icon={Quote}>
          <div className="flex flex-col gap-5 sm:flex-row">
            {about.principal_photo_url ? (
              <img
                src={about.principal_photo_url}
                alt={school.principal_name ? `${school.principal_name}, Principal` : 'Principal'}
                className="h-36 w-36 shrink-0 self-center rounded-2xl object-cover shadow-sm sm:self-start"
              />
            ) : null}
            <div className="min-w-0 flex-1">
              {about.principal_message.trim() ? <Paragraphs text={about.principal_message} /> : null}
              {school.principal_name ? (
                <p className="mt-4 font-semibold text-slate-900">
                  {school.principal_name}
                  <span className="block text-sm font-normal text-slate-500">Principal</span>
                </p>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}

      {visible('vision_mission') ? (
        <div className="grid gap-5 md:grid-cols-2">
          {about.vision.trim() ? (
            <Card title="Our Vision" icon={Eye} className={about.mission.trim() ? '' : 'md:col-span-2'}>
              <Paragraphs text={about.vision} />
            </Card>
          ) : null}
          {about.mission.trim() ? (
            <Card title="Our Mission" icon={Target} className={about.vision.trim() ? '' : 'md:col-span-2'}>
              <Paragraphs text={about.mission} />
            </Card>
          ) : null}
        </div>
      ) : null}

      {visible('facilities') ? (
        <Card title="Facilities" icon={CheckCircle2}>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {about.facilities.map((item, index) => (
              <li key={index} className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-800">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden />
                <span className="break-words">{item}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {visible('achievements') ? (
        <Card title="Achievements" icon={Trophy}>
          <ul className="space-y-2">
            {about.achievements.map((item, index) => (
              <li key={index} className="flex items-start gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-sm text-slate-800">
                <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
                <span className="break-words">{item}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {visible('gallery') ? (
        <Card title="Photo Gallery" icon={ImagePlus}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {about.gallery.map((photo, index) => (
              <button
                key={`${photo.url}-${index}`}
                type="button"
                onClick={() => setViewer(index)}
                className="group overflow-hidden rounded-xl border border-slate-200 bg-slate-100 text-left focus:outline-none focus:ring-2 focus:ring-blue-500"
                aria-label={photo.caption ? `Open photo: ${photo.caption}` : `Open photo ${index + 1}`}
              >
                <img src={photo.url} alt={photo.caption || `School photo ${index + 1}`} loading="lazy" className="aspect-[4/3] w-full object-cover transition group-hover:scale-105" />
                {photo.caption ? <p className="truncate bg-white px-2.5 py-1.5 text-xs text-slate-700">{photo.caption}</p> : null}
              </button>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        {visible('contact') ? (
          <Card title="Contact & Location" icon={MapPin} className={visible('social') || visible('help') ? '' : 'md:col-span-2'}>
            <div className="space-y-4">
              {school.address ? (
                <ContactRow icon={MapPin} label="Address">
                  <span className="whitespace-pre-line">{school.address}</span>
                </ContactRow>
              ) : null}
              {school.phone ? (
                <ContactRow icon={Phone} label="Phone">
                  <a href={phoneHref(school.phone)} className="font-medium text-blue-700 hover:underline">
                    {school.phone}
                  </a>
                </ContactRow>
              ) : null}
              {school.email ? (
                <ContactRow icon={Mail} label="Email">
                  <a href={`mailto:${school.email}`} className="font-medium text-blue-700 hover:underline">
                    {school.email}
                  </a>
                </ContactRow>
              ) : null}
              {websiteHref ? (
                <ContactRow icon={Globe} label="Website">
                  <a href={websiteHref} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 hover:underline">
                    {linkLabel(school.website)}
                  </a>
                </ContactRow>
              ) : null}
              {about.office_hours ? (
                <ContactRow icon={Clock3} label="Office hours">
                  {about.office_hours}
                </ContactRow>
              ) : null}
              {mapHref ? (
                <a
                  href={mapHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
                >
                  <MapPin className="h-4 w-4" /> Open in Maps
                </a>
              ) : null}
            </div>
          </Card>
        ) : null}

        {visible('social') || visible('help') ? (
          <div className={`space-y-5 ${visible('contact') ? '' : 'md:col-span-2'}`}>
            {visible('social') ? (
              <Card title="Follow Us" icon={Globe}>
                <div className="flex flex-wrap gap-2">
                  {socialLinks.map(({ key, label, icon: Icon, href }) => (
                    <a
                      key={key}
                      href={href as string}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                    >
                      <Icon className="h-4 w-4" aria-hidden /> {key === 'whatsapp' ? 'WhatsApp' : label}
                    </a>
                  ))}
                </div>
              </Card>
            ) : null}
            {visible('help') ? (
              <Card title="Need help?" icon={LifeBuoy}>
                <p className="text-sm text-slate-600">For any question about this portal, contact:</p>
                <div className="mt-3 space-y-3">
                  {about.help_name ? <p className="font-semibold text-slate-900">{about.help_name}</p> : null}
                  {about.help_phone ? (
                    <ContactRow icon={Phone} label="Phone">
                      <a href={phoneHref(about.help_phone)} className="font-medium text-blue-700 hover:underline">
                        {about.help_phone}
                      </a>
                    </ContactRow>
                  ) : null}
                  {about.help_email ? (
                    <ContactRow icon={Mail} label="Email">
                      <a href={`mailto:${about.help_email}`} className="font-medium text-blue-700 hover:underline">
                        {about.help_email}
                      </a>
                    </ContactRow>
                  ) : null}
                </div>
              </Card>
            ) : null}
          </div>
        ) : null}
      </div>

      {!anyVisible && !nothingWritten ? (
        <p className="text-center text-sm text-slate-500">Every part of this page is hidden right now.</p>
      ) : null}

      {data.updated_at ? <p className="text-center text-xs text-slate-400">Last updated {formatDate(data.updated_at)}</p> : null}

      {viewer !== null ? <PhotoViewer photos={about.gallery} index={viewer} onClose={closeViewer} onMove={setViewer} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The editor (school admin)
// ---------------------------------------------------------------------------

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-slate-800">{label}</span>
      {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

function EditPart({
  title,
  show,
  onToggle,
  children,
}: {
  title: string;
  show: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className={`rounded-2xl border bg-white p-5 shadow-sm ${show ? 'border-slate-200' : 'border-dashed border-slate-300'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={show}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
            show ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          {show ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {show ? 'Shown on page' : 'Hidden'}
        </button>
      </div>
      <div className={`mt-4 space-y-4 ${show ? '' : 'opacity-60'}`}>{children}</div>
    </section>
  );
}

function ListEditor({
  items,
  onChange,
  placeholder,
  addLabel,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  addLabel: string;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const text = draft.trim();
    if (!text) return;
    onChange([...items, text]);
    setDraft('');
  };
  return (
    <div className="space-y-2">
      {items.map((item, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            className={inputClass}
            value={item}
            maxLength={300}
            onChange={(event) => onChange(items.map((value, i) => (i === index ? event.target.value : value)))}
            aria-label={`Item ${index + 1}`}
          />
          <button
            type="button"
            onClick={() => onChange(items.filter((_, i) => i !== index))}
            className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
            aria-label={`Remove ${item || 'item'}`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}
      {items.length < 40 ? (
        <div className="flex items-center gap-2">
          <input
            className={inputClass}
            value={draft}
            maxLength={300}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
          <button
            type="button"
            onClick={add}
            disabled={!draft.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> {addLabel}
          </button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">You can add up to 40 items.</p>
      )}
    </div>
  );
}

function checkPhoto(file: File): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return `${file.name}: use a PNG, JPG, WEBP or GIF photo.`;
  if (file.size > MAX_PHOTO_BYTES) return `${file.name}: photo is larger than 20 MB.`;
  return null;
}

function AboutEditor({
  data,
  onCancel,
  onSaved,
}: {
  data: SchoolAboutResponse;
  onCancel: () => void;
  onSaved: (next: SchoolAboutResponse) => void;
}) {
  const initial = useMemo(() => normalizeAbout(data.about), [data.about]);
  const [form, setForm] = useState<SchoolAboutContent>(initial);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<'principal' | 'gallery' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const principalInput = useRef<HTMLInputElement | null>(null);
  const galleryInput = useRef<HTMLInputElement | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const { school } = data;

  const set = <K extends keyof SchoolAboutContent>(key: K, value: SchoolAboutContent[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const toggle = (key: SchoolAboutSectionKey) =>
    setForm((current) => ({ ...current, show: { ...current.show, [key]: !current.show[key] } }));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const uploadPrincipal = async (file: File | undefined) => {
    if (!file) return;
    const problem = checkPhoto(file);
    if (problem) {
      setError(problem);
      return;
    }
    setUploading('principal');
    setError(null);
    try {
      const response = await apiService.uploadSchoolBrandAsset('about_principal_photo', file);
      set('principal_photo_url', response.data.public_url);
    } catch (uploadError) {
      setError(getRequestErrorMessage(uploadError, 'The photo could not be uploaded. Please try again.'));
    } finally {
      setUploading(null);
    }
  };

  const uploadGallery = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = MAX_GALLERY - form.gallery.length;
    const picked = Array.from(files).slice(0, Math.max(room, 0));
    const problems: string[] = [];
    if (files.length > room) problems.push(`Only ${MAX_GALLERY} photos fit in the gallery; ${files.length - picked.length} were left out.`);
    setUploading('gallery');
    setError(null);
    const added: Array<{ url: string; caption: string }> = [];
    for (const file of picked) {
      const problem = checkPhoto(file);
      if (problem) {
        problems.push(problem);
        continue;
      }
      try {
        const response = await apiService.uploadSchoolBrandAsset('about_gallery', file);
        added.push({ url: response.data.public_url, caption: '' });
      } catch (uploadError) {
        problems.push(`${file.name}: ${getRequestErrorMessage(uploadError, 'could not be uploaded.')}`);
      }
    }
    if (added.length) setForm((current) => ({ ...current, gallery: [...current.gallery, ...added] }));
    if (problems.length) setError(problems.join(' '));
    setUploading(null);
  };

  const moveGallery = (index: number, step: -1 | 1) => {
    setForm((current) => {
      const next = [...current.gallery];
      const target = index + step;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...current, gallery: next };
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload: SchoolAboutContent = {
        ...form,
        facilities: form.facilities.map((item) => item.trim()).filter(Boolean),
        achievements: form.achievements.map((item) => item.trim()).filter(Boolean),
        gallery: form.gallery.map((photo) => ({ url: photo.url, caption: photo.caption.trim() })),
      };
      const response = await apiService.updateSchoolAbout(payload);
      onSaved(response.data);
    } catch (saveError) {
      setError(getRequestErrorMessage(saveError, 'The page could not be saved. Please try again.'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    if (dirty && !window.confirm('Leave without saving? Your changes will be lost.')) return;
    onCancel();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">About Us</p>
          <h1 className="text-2xl font-bold text-slate-900">Edit About Us page</h1>
          <p className="mt-1 text-sm text-slate-600">Everyone in your school can see this page. Hide any part you do not want to show.</p>
        </div>
      </div>

      <div className="rounded-2xl border border-blue-100 bg-blue-50/70 p-4 text-sm text-slate-700">
        <p className="font-semibold text-slate-900">From School Branding</p>
        <p className="mt-1">
          School name, logo, tagline, principal's name, year established, address, phone, email and website are taken from{' '}
          <Link to="/school-self-service/branding" className="font-semibold text-blue-700 underline">
            School Branding
          </Link>
          . Change them there.
        </p>
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          {[
            ['School name', school.school_name],
            ['Tagline', school.tagline],
            ['Principal', school.principal_name],
            ['Established', school.established_year ? String(school.established_year) : ''],
            ['Phone', school.phone],
            ['Email', school.email],
          ].map(([label, value]) => (
            <div key={label} className="flex gap-2">
              <dt className="w-24 shrink-0 text-slate-500">{label}</dt>
              <dd className={`min-w-0 break-words ${value ? 'text-slate-800' : 'italic text-slate-400'}`}>{value || 'Not added'}</dd>
            </div>
          ))}
        </dl>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      <EditPart title="Introduction" show={form.show.introduction} onToggle={() => toggle('introduction')}>
        <Field label="Who we are" hint="A short introduction or history of the school. Leave an empty line between paragraphs.">
          <textarea
            className={`${inputClass} min-h-[140px]`}
            maxLength={5000}
            value={form.introduction}
            onChange={(event) => set('introduction', event.target.value)}
            placeholder="Our school started in ... We teach ..."
          />
        </Field>
      </EditPart>

      <EditPart title="Principal's message" show={form.show.principal} onToggle={() => toggle('principal')}>
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="shrink-0">
            <p className="text-sm font-semibold text-slate-800">Photo</p>
            <div className="mt-1.5 flex h-32 w-32 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-slate-300 bg-slate-50">
              {form.principal_photo_url ? (
                <img src={form.principal_photo_url} alt="Principal" className="h-full w-full object-cover" />
              ) : (
                <ImagePlus className="h-8 w-8 text-slate-300" aria-hidden />
              )}
            </div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => principalInput.current?.click()}
                disabled={uploading !== null}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {uploading === 'principal' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                {form.principal_photo_url ? 'Change' : 'Upload'}
              </button>
              {form.principal_photo_url ? (
                <button
                  type="button"
                  onClick={() => set('principal_photo_url', '')}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                >
                  Remove
                </button>
              ) : null}
            </div>
            <input
              ref={principalInput}
              type="file"
              accept={PHOTO_TYPES.join(',')}
              className="hidden"
              onChange={(event) => {
                void uploadPrincipal(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <Field label="Message" hint={school.principal_name ? `Signed as ${school.principal_name}, Principal.` : "Add the principal's name in School Branding to sign the message."}>
              <textarea
                className={`${inputClass} min-h-[150px]`}
                maxLength={5000}
                value={form.principal_message}
                onChange={(event) => set('principal_message', event.target.value)}
                placeholder="Dear students and parents, ..."
              />
            </Field>
          </div>
        </div>
      </EditPart>

      <EditPart title="Vision & mission" show={form.show.vision_mission} onToggle={() => toggle('vision_mission')}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Vision" hint="What the school wants to become.">
            <textarea className={`${inputClass} min-h-[110px]`} maxLength={2000} value={form.vision} onChange={(event) => set('vision', event.target.value)} />
          </Field>
          <Field label="Mission" hint="How the school will get there.">
            <textarea className={`${inputClass} min-h-[110px]`} maxLength={2000} value={form.mission} onChange={(event) => set('mission', event.target.value)} />
          </Field>
        </div>
      </EditPart>

      <EditPart title="Facilities" show={form.show.facilities} onToggle={() => toggle('facilities')}>
        <ListEditor items={form.facilities} onChange={(items) => set('facilities', items)} placeholder="e.g. Science labs, Library, Smart classrooms, Transport" addLabel="Add" />
      </EditPart>

      <EditPart title="Achievements" show={form.show.achievements} onToggle={() => toggle('achievements')}>
        <ListEditor items={form.achievements} onChange={(items) => set('achievements', items)} placeholder="e.g. 100% board results in 2026" addLabel="Add" />
      </EditPart>

      <EditPart title="Photo gallery" show={form.show.gallery} onToggle={() => toggle('gallery')}>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => galleryInput.current?.click()}
            disabled={uploading !== null || form.gallery.length >= MAX_GALLERY}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            {uploading === 'gallery' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            {uploading === 'gallery' ? 'Uploading...' : 'Add photos'}
          </button>
          <p className="text-xs text-slate-500">
            {form.gallery.length} of {MAX_GALLERY} photos · PNG, JPG, WEBP or GIF up to 20 MB each
          </p>
          <input
            ref={galleryInput}
            type="file"
            multiple
            accept={PHOTO_TYPES.join(',')}
            className="hidden"
            onChange={(event) => {
              void uploadGallery(event.target.files);
              event.target.value = '';
            }}
          />
        </div>
        {form.gallery.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {form.gallery.map((photo, index) => (
              <div key={`${photo.url}-${index}`} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <img src={photo.url} alt={photo.caption || `Photo ${index + 1}`} className="aspect-[4/3] w-full object-cover" />
                <div className="space-y-2 p-2.5">
                  <input
                    className={inputClass}
                    value={photo.caption}
                    maxLength={150}
                    placeholder="Caption (optional)"
                    onChange={(event) =>
                      set(
                        'gallery',
                        form.gallery.map((item, i) => (i === index ? { ...item, caption: event.target.value } : item)),
                      )
                    }
                  />
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1">
                      <button type="button" onClick={() => moveGallery(index, -1)} disabled={index === 0} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Move photo earlier">
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => moveGallery(index, 1)} disabled={index === form.gallery.length - 1} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Move photo later">
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => set('gallery', form.gallery.filter((_, i) => i !== index))}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </EditPart>

      <EditPart title="Contact & location" show={form.show.contact} onToggle={() => toggle('contact')}>
        <p className="text-xs text-slate-500">Address, phone, email and website come from School Branding.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Google Maps link" hint="Open your school in Google Maps, tap Share and paste the link.">
            <input className={inputClass} value={form.map_link} maxLength={1000} onChange={(event) => set('map_link', event.target.value)} placeholder="https://maps.app.goo.gl/..." />
          </Field>
          <Field label="Office hours" hint="When parents can visit or call the office.">
            <input className={inputClass} value={form.office_hours} maxLength={200} onChange={(event) => set('office_hours', event.target.value)} placeholder="Mon–Sat, 9:00 AM – 4:00 PM" />
          </Field>
        </div>
      </EditPart>

      <EditPart title="Social media" show={form.show.social} onToggle={() => toggle('social')}>
        <div className="grid gap-4 md:grid-cols-2">
          {SOCIAL.map(({ key, label, icon: Icon, placeholder }) => (
            <Field key={key} label={label}>
              <div className="relative">
                <Icon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <input
                  className={`${inputClass} pl-9`}
                  value={form.social[key]}
                  maxLength={key === 'whatsapp' ? 30 : 300}
                  inputMode={key === 'whatsapp' ? 'tel' : 'url'}
                  placeholder={placeholder}
                  onChange={(event) => set('social', { ...form.social, [key]: event.target.value })}
                />
              </div>
            </Field>
          ))}
        </div>
      </EditPart>

      <EditPart title="Need help? (portal help contact)" show={form.show.help} onToggle={() => toggle('help')}>
        <p className="text-xs text-slate-500">Who staff, students and parents should contact for help with this portal.</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Name or office">
            <input className={inputClass} value={form.help_name} maxLength={120} onChange={(event) => set('help_name', event.target.value)} placeholder="School Office" />
          </Field>
          <Field label="Phone">
            <input className={inputClass} value={form.help_phone} maxLength={30} inputMode="tel" onChange={(event) => set('help_phone', event.target.value)} />
          </Field>
          <Field label="Email">
            <input className={inputClass} value={form.help_email} maxLength={200} type="email" onChange={(event) => set('help_email', event.target.value)} />
          </Field>
        </div>
      </EditPart>

      <div className="sticky bottom-0 z-20 -mx-1 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
        <div className="flex items-center justify-end gap-3">
          {dirty ? <span className="mr-auto text-xs font-medium text-amber-700">Unsaved changes</span> : null}
          <button type="button" onClick={cancel} disabled={saving} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || uploading !== null || !dirty}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {saving ? 'Saving...' : 'Save page'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export default function AboutUs() {
  const schoolId = useEffectiveSchoolId();
  const [data, setData] = useState<SchoolAboutResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.getSchoolAbout();
      if (request !== requestRef.current) return;
      setData(response.data);
    } catch (loadError) {
      if (request !== requestRef.current) return;
      setError(getRequestErrorMessage(loadError, 'The About Us page could not be loaded.'));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // A platform admin switching school sees that school's page, never the old one.
    setData(null);
    setEditing(false);
    setSaved(false);
    if (!schoolId) {
      setLoading(false);
      return;
    }
    void load();
  }, [schoolId, load]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 4000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  if (!schoolId) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
        Choose a school in the workspace switcher to see its About Us page.
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading About Us...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
        <p className="text-sm text-rose-700">{error}</p>
        <button type="button" onClick={() => void load()} className="mt-3 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-rose-700 shadow-sm hover:bg-rose-100">
          Try again
        </button>
      </div>
    );
  }

  if (!data) return null;

  if (editing && data.can_edit) {
    return (
      <AboutEditor
        data={data}
        onCancel={() => setEditing(false)}
        onSaved={(next) => {
          setData(next);
          setEditing(false);
          setSaved(true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    );
  }

  return (
    <>
      {saved ? (
        <div role="status" className="mx-auto mb-4 max-w-5xl rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
          About Us page saved.
        </div>
      ) : null}
      <AboutView data={data} onEdit={() => setEditing(true)} />
    </>
  );
}
