/**
 * Fee Management, in five parts:
 *   Dashboard · Fee Plans · Students & Dues · Collect Payment · Payments & Receipts
 *
 * Flow: make a fee plan (installments) → give it to a batch → collect payments
 * (a receipt is made) → follow up overdue students on WhatsApp.
 * Everything is saved on the server (/api/fees); nothing is kept in the browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  CheckCircle2,
  Download,
  IndianRupee,
  Layers,
  LayoutDashboard,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Receipt as ReceiptIcon,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';

import { apiService, getRequestErrorMessage } from '@services/api';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import { useRefDataStore } from '@store/referenceData';

/* ── types ──────────────────────────────────────────────────────────────── */

type Installment = { label: string; due_date: string; amount: number };

type Plan = {
  id: string;
  name: string;
  fee_type: string;
  batch_id: string | null;
  batch_name: string;
  total_amount: number;
  discount_amount: number;
  net_amount: number;
  installments: Installment[];
  description: string;
  is_active: boolean;
  students: number;
  expected: number;
  collected: number;
};

type StudentDue = {
  id: string;
  name: string;
  admission_no: string;
  roll_number: string;
  batch_id: string | null;
  batch_name: string;
  guardian_name: string;
  guardian_phone: string;
  total: number;
  paid: number;
  balance: number;
  overdue: number;
  next_due_date: string | null;
  status: 'no_plan' | 'overdue' | 'due' | 'paid';
};

type DueRow = {
  id: string;
  plan_id: string;
  plan_name: string;
  label: string;
  due_date: string;
  amount_due: number;
  amount_paid: number;
  balance: number;
  discount: number;
  status: 'paid' | 'partial' | 'overdue' | 'pending' | 'cancelled';
};

type PaymentRow = {
  id: string;
  receipt_number: string;
  receipt_base: string;
  student_id: string;
  student_name: string;
  batch_name: string;
  installment: string;
  plan_name: string;
  amount: number;
  method: string;
  reference: string;
  note: string;
  payment_date: string;
  status: string;
};

type Ledger = {
  student: Omit<StudentDue, 'total' | 'paid' | 'balance' | 'overdue' | 'next_due_date' | 'status'>;
  dues: DueRow[];
  payments: PaymentRow[];
  plans: { id: string; name: string }[];
  total: number;
  paid: number;
  balance: number;
};

type Receipt = {
  receipt_number: string;
  school_name: string;
  student: Ledger['student'];
  payment_date: string;
  method: string;
  reference: string;
  note: string;
  status: string;
  lines: { plan_name: string; installment: string; amount: number }[];
  total: number;
  balance_after: number;
};

type Dashboard = {
  school_name: string;
  expected: number;
  collected: number;
  pending: number;
  overdue: number;
  overdue_students: number;
  today: number;
  this_month: number;
  due_this_week: number;
  due_this_week_count: number;
  students_with_plan: number;
  active_plans: number;
  trend: { month: string; amount: number }[];
  methods: { method: string; amount: number }[];
};

type Section = 'dashboard' | 'plans' | 'students' | 'collect' | 'payments';

/* ── helpers ────────────────────────────────────────────────────────────── */

const SECTIONS: { key: Section; label: string; icon: typeof Wallet; hint: string }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, hint: 'Money in, money due' },
  { key: 'plans', label: 'Fee Plans', icon: Layers, hint: 'Step 1: make a plan, give it to a batch' },
  { key: 'students', label: 'Students & Dues', icon: Users, hint: 'Who has paid, who has not' },
  { key: 'collect', label: 'Collect Payment', icon: Wallet, hint: 'Take money, print a receipt' },
  { key: 'payments', label: 'Payments & Receipts', icon: ReceiptIcon, hint: 'Every receipt, export to Excel' },
];

const FEE_TYPES: Record<string, string> = {
  tuition: 'Tuition fee',
  admission: 'Admission fee',
  exam: 'Exam fee',
  hostel: 'Hostel fee',
  transport: 'Transport fee',
  books: 'Books & material',
  other: 'Other',
};

const METHODS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  wallet: 'Wallet',
};

const GAPS: Record<number, string> = { 1: 'Every month', 2: 'Every 2 months', 3: 'Every 3 months', 4: 'Every 4 months', 6: 'Every 6 months', 12: 'Every year' };

const STATUS_STYLE: Record<string, { label: string; className: string }> = {
  paid: { label: 'Paid', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  due: { label: 'Due', className: 'bg-sky-50 text-sky-700 ring-sky-200' },
  partial: { label: 'Part paid', className: 'bg-sky-50 text-sky-700 ring-sky-200' },
  pending: { label: 'Not yet due', className: 'bg-slate-50 text-slate-600 ring-slate-200' },
  overdue: { label: 'Overdue', className: 'bg-rose-50 text-rose-700 ring-rose-200' },
  no_plan: { label: 'No plan', className: 'bg-amber-50 text-amber-700 ring-amber-200' },
  cancelled: { label: 'Cancelled', className: 'bg-slate-100 text-slate-500 ring-slate-200' },
  verified: { label: 'Received', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  reversed: { label: 'Cancelled', className: 'bg-slate-100 text-slate-500 ring-slate-200' },
};

export const rupees = (value: number) =>
  `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const formatDay = (value?: string | null) => {
  if (!value) return '—';
  const day = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(day.getTime()) ? value : day.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

const todayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export const addMonths = (dayKey: string, months: number) => {
  const [year, month, day] = dayKey.split('-').map(Number);
  const target = new Date(year, month - 1 + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
};

/** Same split as the server: whole rupees, the first installment takes what is left. */
export const buildSchedule = (total: number, discount: number, count: number, firstDue: string, gap: number): Installment[] => {
  const net = Math.round((total - discount) * 100) / 100;
  if (!(net > 0) || !(count >= 1) || !firstDue) return [];
  const each = Math.floor(net / count);
  const first = Math.round((net - each * (count - 1)) * 100) / 100;
  return Array.from({ length: count }, (_, index) => ({
    label: count > 1 ? `Installment ${index + 1}` : 'Full fee',
    due_date: addMonths(firstDue, index * gap),
    amount: index === 0 ? first : each,
  }));
};

/** wa.me link with a ready message; Indian 10-digit numbers get +91. */
export const whatsappLink = (phone: string, message: string) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
};

const reminderText = (student: StudentDue, schoolName: string) =>
  `Dear ${student.guardian_name || 'Parent'}, this is a reminder from ${schoolName || 'the institute'}. ` +
  `${student.name}'s fee of ${rupees(student.overdue || student.balance)} is ${student.overdue ? 'overdue' : 'due'}` +
  `${student.next_due_date ? ` (due date ${formatDay(student.next_due_date)})` : ''}. Please pay at the earliest. Thank you.`;

const errorOf = (error: unknown, fallback: string) => getRequestErrorMessage(error, fallback);

const card = 'rounded-3xl border border-slate-200/80 bg-white shadow-sm';
const input = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';
const label = 'mb-1 block text-xs font-semibold text-slate-600';
const primary = 'inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50 disabled:opacity-50';

const StatusPill = ({ status }: { status: string }) => {
  const style = STATUS_STYLE[status] || STATUS_STYLE.pending;
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${style.className}`}>{style.label}</span>;
};

const Banner = ({ tone, text, onClose }: { tone: 'success' | 'error'; text: string; onClose: () => void }) => (
  <div className={`flex items-start justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-semibold ring-1 ${tone === 'success' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'}`}>
    <span>{text}</span>
    <button type="button" onClick={onClose} aria-label="Close"><X size={16} /></button>
  </div>
);

const Stat = ({ title, value, helper, tone, icon: Icon, onClick }: { title: string; value: string; helper?: string; tone: string; icon: typeof Wallet; onClick?: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={!onClick}
    className={`relative overflow-hidden rounded-2xl bg-gradient-to-br p-4 text-left text-white shadow-sm transition enabled:hover:-translate-y-0.5 ${tone}`}
  >
    <Icon size={60} className="pointer-events-none absolute -bottom-3 -right-2 text-white/15" />
    <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/80">{title}</p>
    <p className="mt-2 text-2xl font-extrabold">{value}</p>
    {helper ? <p className="mt-1 text-xs text-white/85">{helper}</p> : null}
  </button>
);

/* ── receipt ────────────────────────────────────────────────────────────── */

const printReceipt = (receipt: Receipt) => {
  const win = window.open('', '_blank', 'width=720,height=900');
  if (!win) return;
  const rows = receipt.lines
    .map((line) => `<tr><td>${line.plan_name || 'Fee'}</td><td>${line.installment}</td><td style="text-align:right">${rupees(line.amount)}</td></tr>`)
    .join('');
  const esc = (value: string) => value.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));
  win.document.write(`<!doctype html><html><head><title>Receipt ${esc(receipt.receipt_number)}</title>
<style>body{font-family:Arial,sans-serif;color:#0f172a;margin:32px}h1{margin:0;font-size:22px}table{width:100%;border-collapse:collapse;margin-top:16px}
td,th{border:1px solid #cbd5e1;padding:8px;font-size:13px;text-align:left}th{background:#f1f5f9}.muted{color:#64748b;font-size:12px}
.row{display:flex;justify-content:space-between;margin-top:6px;font-size:13px}.total{font-size:16px;font-weight:bold}.stamp{margin-top:48px;display:flex;justify-content:space-between;font-size:12px;color:#475569}
.void{color:#b91c1c;font-weight:bold;border:2px solid #b91c1c;display:inline-block;padding:4px 10px;margin-top:8px}</style></head><body>
<h1>${esc(receipt.school_name)}</h1><p class="muted">Fee receipt</p>
${receipt.status === 'reversed' ? '<div class="void">CANCELLED</div>' : ''}
<div class="row"><span><b>Receipt no:</b> ${esc(receipt.receipt_number)}</span><span><b>Date:</b> ${formatDay(receipt.payment_date)}</span></div>
<div class="row"><span><b>Student:</b> ${esc(receipt.student.name)}</span><span><b>Batch:</b> ${esc(receipt.student.batch_name || '—')}</span></div>
<div class="row"><span><b>Admission no:</b> ${esc(receipt.student.admission_no || '—')}</span><span><b>Paid by:</b> ${esc(METHODS[receipt.method] || receipt.method)}${receipt.reference ? ` (${esc(receipt.reference)})` : ''}</span></div>
<table><thead><tr><th>Fee</th><th>Installment</th><th style="text-align:right">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div class="row total"><span>Total received</span><span>${rupees(receipt.total)}</span></div>
<div class="row"><span>Balance still due</span><span>${rupees(receipt.balance_after)}</span></div>
${receipt.note ? `<p class="muted">Note: ${esc(receipt.note)}</p>` : ''}
<div class="stamp"><span>Parent / student signature</span><span>Authorised signature</span></div>
<script>window.onload=function(){window.print()}</script></body></html>`);
  win.document.close();
};

const ReceiptModal = ({ receiptNumber, onClose, onChanged }: { receiptNumber: string; onClose: () => void; onChanged: () => void }) => {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [askReason, setAskReason] = useState(false);

  const load = useCallback(() => {
    apiService.getFeeReceipt(receiptNumber)
      .then((response) => setReceipt(response.data as Receipt))
      .catch((err) => setError(errorOf(err, 'Could not open the receipt.')));
  }, [receiptNumber]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const cancel = async () => {
    if (!reason.trim()) return;
    setCancelling(true);
    try {
      await apiService.cancelFeeReceipt(receiptNumber, reason.trim());
      setAskReason(false);
      load();
      onChanged();
    } catch (err) {
      setError(errorOf(err, 'Could not cancel the receipt.'));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label="Receipt">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-4 text-white">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/80">Receipt</p>
            <h3 className="text-xl font-extrabold">{receiptNumber}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 hover:bg-white/15"><X size={18} /></button>
        </div>
        <div className="space-y-3 p-5">
          {error ? <Banner tone="error" text={error} onClose={() => setError('')} /> : null}
          {!receipt ? (
            <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</p>
          ) : (
            <>
              {receipt.status === 'reversed' ? (
                <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">This receipt was cancelled. The money was taken off the student's paid amount.</p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 text-sm">
                <p><span className="text-slate-500">Student</span><br /><b>{receipt.student.name}</b></p>
                <p><span className="text-slate-500">Batch</span><br /><b>{receipt.student.batch_name || '—'}</b></p>
                <p><span className="text-slate-500">Date</span><br /><b>{formatDay(receipt.payment_date)}</b></p>
                <p><span className="text-slate-500">Paid by</span><br /><b>{METHODS[receipt.method] || receipt.method}{receipt.reference ? ` · ${receipt.reference}` : ''}</b></p>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {receipt.lines.map((line, index) => (
                    <tr key={index} className="border-b border-slate-100">
                      <td className="py-1.5 text-slate-700">{line.plan_name} · {line.installment}</td>
                      <td className="py-1.5 text-right font-semibold">{rupees(line.amount)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="pt-2 font-bold">Total received</td>
                    <td className="pt-2 text-right text-lg font-extrabold text-emerald-700">{rupees(receipt.total)}</td>
                  </tr>
                  <tr>
                    <td className="text-xs text-slate-500">Balance still due</td>
                    <td className="text-right text-xs font-semibold text-slate-600">{rupees(receipt.balance_after)}</td>
                  </tr>
                </tbody>
              </table>
              {receipt.note ? <p className="text-xs text-slate-500">Note: {receipt.note}</p> : null}
              {askReason ? (
                <div className="space-y-2 rounded-2xl bg-rose-50 p-3 ring-1 ring-rose-200">
                  <label className={label}>Why is this receipt cancelled? *</label>
                  <input className={input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong amount entered" maxLength={200} />
                  <div className="flex justify-end gap-2">
                    <button type="button" className={secondary} onClick={() => setAskReason(false)}>Keep receipt</button>
                    <button type="button" disabled={!reason.trim() || cancelling} onClick={() => void cancel()} className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50">
                      {cancelling ? <Loader2 size={15} className="animate-spin" /> : <Ban size={15} />} Cancel receipt
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
        {receipt ? (
          <div className="flex flex-wrap justify-between gap-2 border-t border-slate-100 px-5 py-3">
            {receipt.status !== 'reversed' && !askReason ? (
              <button type="button" onClick={() => setAskReason(true)} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-600 hover:bg-rose-50">Cancel receipt</button>
            ) : <span />}
            <button type="button" className={primary} onClick={() => printReceipt(receipt)}><Printer size={16} /> Print</button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

/* ── student drawer ─────────────────────────────────────────────────────── */

const StudentDrawer = ({
  studentId,
  plans,
  schoolName,
  onClose,
  onCollect,
  onReceipt,
  onChanged,
}: {
  studentId: string;
  plans: Plan[];
  schoolName: string;
  onClose: () => void;
  onCollect: (studentId: string, dueId?: string) => void;
  onReceipt: (receipt: string) => void;
  onChanged: () => void;
}) => {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState('');
  const [planId, setPlanId] = useState('');
  const [discount, setDiscount] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiService.getFeeStudent(studentId)
      .then((response) => setLedger(response.data as Ledger))
      .catch((err) => setError(errorOf(err, 'Could not load this student.')));
  }, [studentId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const givePlan = async () => {
    if (!planId) return;
    setBusy(true);
    setError('');
    try {
      await apiService.assignFeePlan(planId, { student_ids: [studentId], discount: Number(discount || 0) });
      setPlanId('');
      setDiscount('');
      load();
      onChanged();
    } catch (err) {
      setError(errorOf(err, 'Could not give the plan.'));
    } finally {
      setBusy(false);
    }
  };

  const removePlan = async (plan: { id: string; name: string }) => {
    if (!confirm(`Remove "${plan.name}" from this student? Only possible if nothing is paid for it.`)) return;
    setBusy(true);
    setError('');
    try {
      await apiService.removeFeePlanFromStudent(plan.id, studentId);
      load();
      onChanged();
    } catch (err) {
      setError(errorOf(err, 'Could not remove the plan.'));
    } finally {
      setBusy(false);
    }
  };

  const ownPlanIds = new Set(ledger?.plans.map((plan) => plan.id));
  const canGive = plans.filter((plan) => plan.is_active && !ownPlanIds.has(plan.id));
  const overdue = ledger?.dues.filter((due) => due.status === 'overdue').reduce((sum, due) => sum + due.balance, 0) || 0;
  const waLink = ledger
    ? whatsappLink(ledger.student.guardian_phone, reminderText({
        ...ledger.student,
        total: ledger.total,
        paid: ledger.paid,
        balance: ledger.balance,
        overdue,
        next_due_date: ledger.dues.find((due) => due.balance > 0)?.due_date || null,
        status: overdue ? 'overdue' : 'due',
      }, schoolName))
    : '';

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/40" role="dialog" aria-modal="true" aria-label="Student fees">
      <button type="button" className="flex-1 cursor-default" aria-label="Close" onClick={onClose} />
      <aside className="flex h-full w-full max-w-2xl flex-col bg-slate-50 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-600">Student fees</p>
            <h3 className="truncate text-xl font-extrabold text-slate-900">{ledger?.student.name || 'Loading…'}</h3>
            {ledger ? (
              <p className="text-xs text-slate-500">
                {ledger.student.batch_name || 'No batch'} · Adm. {ledger.student.admission_no || '—'} · {ledger.student.guardian_name || 'Guardian'} {ledger.student.guardian_phone ? `(${ledger.student.guardian_phone})` : ''}
              </p>
            ) : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {error ? <Banner tone="error" text={error} onClose={() => setError('')} /> : null}
          {!ledger ? (
            <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                {[['Total fee', ledger.total, 'text-slate-900'], ['Paid', ledger.paid, 'text-emerald-700'], ['Balance', ledger.balance, ledger.balance ? 'text-rose-600' : 'text-slate-900']].map(([title, value, tone]) => (
                  <div key={title as string} className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</p>
                    <p className={`mt-1 text-lg font-extrabold ${tone}`}>{rupees(value as number)}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={primary} disabled={!ledger.balance} onClick={() => onCollect(studentId)}><Wallet size={16} /> Collect payment</button>
                {waLink && ledger.balance ? (
                  <a href={waLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">
                    <MessageCircle size={16} /> WhatsApp reminder
                  </a>
                ) : null}
              </div>

              <section className="rounded-2xl bg-white ring-1 ring-slate-200">
                <h4 className="border-b border-slate-100 px-4 py-3 text-sm font-bold text-slate-900">Installments</h4>
                {!ledger.dues.length ? (
                  <p className="px-4 py-4 text-sm text-slate-500">No fee plan yet. Give one below.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                        <tr><th className="px-4 py-2">Fee</th><th className="px-2 py-2">Due date</th><th className="px-2 py-2 text-right">Amount</th><th className="px-2 py-2 text-right">Paid</th><th className="px-2 py-2">Status</th><th className="px-4 py-2" /></tr>
                      </thead>
                      <tbody>
                        {ledger.dues.map((due) => (
                          <tr key={due.id} className="border-t border-slate-100">
                            <td className="px-4 py-2"><p className="font-semibold text-slate-800">{due.label}</p><p className="text-xs text-slate-500">{due.plan_name}{due.discount ? ` · discount ${rupees(due.discount)}` : ''}</p></td>
                            <td className="whitespace-nowrap px-2 py-2 text-slate-700">{formatDay(due.due_date)}</td>
                            <td className="px-2 py-2 text-right font-semibold">{rupees(due.amount_due)}</td>
                            <td className="px-2 py-2 text-right text-slate-600">{rupees(due.amount_paid)}</td>
                            <td className="px-2 py-2"><StatusPill status={due.status} /></td>
                            <td className="px-4 py-2 text-right">
                              {due.balance > 0 ? (
                                <button type="button" onClick={() => onCollect(studentId, due.id)} className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Pay</button>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                <h4 className="text-sm font-bold text-slate-900">Fee plans of this student</h4>
                <div className="mt-2 flex flex-wrap gap-2">
                  {ledger.plans.map((plan) => (
                    <span key={plan.id} className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                      {plan.name}
                      <button type="button" onClick={() => void removePlan(plan)} disabled={busy} aria-label={`Remove ${plan.name}`} className="rounded-full p-0.5 hover:bg-indigo-100"><X size={12} /></button>
                    </span>
                  ))}
                  {!ledger.plans.length ? <span className="text-xs text-slate-500">None yet.</span> : null}
                </div>
                {canGive.length ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                    <div>
                      <label className={label}>Give a plan</label>
                      <select className={input} value={planId} onChange={(e) => setPlanId(e.target.value)}>
                        <option value="">Choose a plan…</option>
                        {canGive.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} ({rupees(plan.net_amount)})</option>)}
                      </select>
                    </div>
                    <div>
                      <label className={label}>Extra discount ₹</label>
                      <input className={input} type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
                    </div>
                    <button type="button" className={primary} disabled={!planId || busy} onClick={() => void givePlan()}><Plus size={15} /> Give</button>
                  </div>
                ) : null}
              </section>

              <section className="rounded-2xl bg-white ring-1 ring-slate-200">
                <h4 className="border-b border-slate-100 px-4 py-3 text-sm font-bold text-slate-900">Payments</h4>
                {!ledger.payments.length ? (
                  <p className="px-4 py-4 text-sm text-slate-500">No payments yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {Array.from(new Map(ledger.payments.map((payment) => [payment.receipt_base, payment])).values()).map((payment) => {
                      const total = ledger.payments.filter((item) => item.receipt_base === payment.receipt_base).reduce((sum, item) => sum + item.amount, 0);
                      return (
                        <li key={payment.receipt_base} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                          <div>
                            <p className="font-semibold text-slate-800">{rupees(total)} <span className="text-xs font-normal text-slate-500">· {METHODS[payment.method] || payment.method} · {formatDay(payment.payment_date)}</span></p>
                            {payment.status === 'reversed' ? <StatusPill status="reversed" /> : null}
                          </div>
                          <button type="button" onClick={() => onReceipt(payment.receipt_base)} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">{payment.receipt_base}</button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};

/* ── sections ───────────────────────────────────────────────────────────── */

const DashboardSection = ({ data, students, schoolName, go }: { data: Dashboard | null; students: StudentDue[]; schoolName: string; go: (section: Section, filter?: string, newPlan?: boolean) => void }) => {
  if (!data) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</p>;
  const maxTrend = Math.max(1, ...data.trend.map((item) => item.amount));
  const overdueList = students.filter((student) => student.status === 'overdue').sort((a, b) => b.overdue - a.overdue).slice(0, 6);
  const share = data.expected ? (data.collected / data.expected) * 100 : 0;
  const collectedShare = share > 0 && share < 1 ? '<1' : String(Math.round(share));
  return (
    <div className="space-y-5">
      {!data.active_plans ? (
        <div className={`${card} flex flex-wrap items-center gap-4 p-5`}>
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700"><Layers size={22} /></span>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-slate-900">Start here: make your first fee plan</p>
            <p className="text-sm text-slate-500">A plan says how much a batch pays and in how many installments. Then collect payments against it.</p>
          </div>
          <button type="button" className={primary} onClick={() => go('plans', undefined, true)}><Plus size={16} /> New fee plan</button>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat title="Collected this month" value={rupees(data.this_month)} helper={`Today: ${rupees(data.today)}`} tone="from-emerald-600 to-teal-500" icon={IndianRupee} onClick={() => go('payments')} />
        <Stat title="Still to collect" value={rupees(data.pending)} helper={`${collectedShare}% of ${rupees(data.expected)} collected`} tone="from-indigo-600 to-sky-500" icon={Wallet} onClick={() => go('students', 'due')} />
        <Stat title="Overdue" value={rupees(data.overdue)} helper={`${data.overdue_students} student${data.overdue_students === 1 ? '' : 's'} late`} tone="from-rose-600 to-orange-500" icon={AlertTriangle} onClick={() => go('students', 'overdue')} />
        <Stat title="Due this week" value={rupees(data.due_this_week)} helper={`${data.due_this_week_count} student${data.due_this_week_count === 1 ? '' : 's'}`} tone="from-amber-500 to-yellow-500" icon={CalendarClock} onClick={() => go('students', 'due')} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <section className={`${card} p-5`}>
          <h3 className="font-bold text-slate-900">Collection, last 6 months</h3>
          <div className="mt-4 flex h-44 items-end gap-3">
            {data.trend.map((item) => (
              <div key={item.month} className="flex flex-1 flex-col items-center gap-1.5">
                <span className="text-[10px] font-semibold text-slate-500">{item.amount ? rupees(item.amount) : ''}</span>
                <div className="w-full rounded-t-lg bg-gradient-to-t from-indigo-600 to-sky-400" style={{ height: `${Math.max(4, (item.amount / maxTrend) * 130)}px`, opacity: item.amount ? 1 : 0.25 }} />
                <span className="text-[11px] font-semibold text-slate-600">{new Date(`${item.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })}</span>
              </div>
            ))}
          </div>
        </section>
        <section className={`${card} p-5`}>
          <h3 className="font-bold text-slate-900">How parents paid</h3>
          {!data.methods.length ? (
            <p className="mt-3 text-sm text-slate-500">No payments yet.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {data.methods.map((item) => {
                const total = data.methods.reduce((sum, row) => sum + row.amount, 0) || 1;
                return (
                  <li key={item.method}>
                    <div className="flex justify-between text-sm"><span className="font-semibold text-slate-700">{METHODS[item.method] || item.method}</span><span className="text-slate-600">{rupees(item.amount)}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${(item.amount / total) * 100}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className={`${card} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-slate-900">Overdue students</h3>
          <button type="button" onClick={() => go('students', 'overdue')} className="text-sm font-semibold text-indigo-700 hover:text-indigo-900">See all</button>
        </div>
        {!overdueList.length ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 size={16} /> Nobody is late. 🎉</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {overdueList.map((student) => {
              const link = whatsappLink(student.guardian_phone, reminderText(student, schoolName));
              return (
                <li key={student.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900">{student.name}</p>
                    <p className="text-xs text-slate-500">{student.batch_name || 'No batch'} · {student.guardian_phone || 'No phone'}</p>
                  </div>
                  <span className="font-bold text-rose-600">{rupees(student.overdue)}</span>
                  {link ? (
                    <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"><MessageCircle size={14} /> WhatsApp</a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

const PlanForm = ({ batches, onSaved, onCancel }: { batches: { id: string; name: string }[]; onSaved: (message: string) => void; onCancel: () => void }) => {
  const [name, setName] = useState('');
  const [feeType, setFeeType] = useState('tuition');
  const [batchId, setBatchId] = useState('');
  const [total, setTotal] = useState('');
  const [discount, setDiscount] = useState('');
  const [count, setCount] = useState(3);
  const [firstDue, setFirstDue] = useState(todayKey());
  const [gap, setGap] = useState(3);
  const [rows, setRows] = useState<Installment[]>([]);
  const [edited, setEdited] = useState(false);
  const [assignNow, setAssignNow] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const net = Math.round((Number(total || 0) - Number(discount || 0)) * 100) / 100;

  useEffect(() => {
    if (!edited) setRows(buildSchedule(Number(total || 0), Number(discount || 0), count, firstDue, gap));
  }, [total, discount, count, firstDue, gap, edited]);

  const sum = Math.round(rows.reduce((acc, row) => acc + Number(row.amount || 0), 0) * 100) / 100;
  const sumOk = rows.length > 0 && sum === net;

  const save = async () => {
    setError('');
    if (!name.trim()) return setError('Give the plan a name, e.g. "Class 11 Tuition 2027".');
    if (!(Number(total) > 0)) return setError('Enter the total fee.');
    if (!sumOk) return setError(`Installments add up to ${rupees(sum)} but the fee after discount is ${rupees(net)}.`);
    setSaving(true);
    try {
      const response = await apiService.createFeePlan({
        name: name.trim(),
        fee_type: feeType,
        batch_id: batchId || null,
        total_amount: Number(total),
        discount_amount: Number(discount || 0),
        installments: rows,
        gap_months: edited ? null : gap,
        assign_now: Boolean(batchId) && assignNow,
      });
      const assigned = (response.data as { assigned_now?: number }).assigned_now || 0;
      onSaved(assigned ? `Plan saved and given to ${assigned} student(s) of the batch.` : 'Plan saved. Give it to students with "Give to batch" or from a student\'s fee page.');
    } catch (err) {
      setError(errorOf(err, 'Could not save the plan.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-start justify-between border-b border-slate-100 bg-gradient-to-r from-indigo-50 to-sky-50 px-5 py-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900">New fee plan</h3>
          <p className="text-sm text-slate-500">How much, for which batch, and in how many installments.</p>
        </div>
        <button type="button" onClick={onCancel} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-white"><X size={18} /></button>
      </div>
      <div className="space-y-4 p-5">
        {error ? <Banner tone="error" text={error} onClose={() => setError('')} /> : null}
        <div className="grid gap-4 md:grid-cols-3">
          <div className="md:col-span-2"><label className={label}>Plan name *</label><input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Class 11 NEET – Tuition 2027" maxLength={120} /></div>
          <div><label className={label}>Fee type</label><select className={input} value={feeType} onChange={(e) => setFeeType(e.target.value)}>{Object.entries(FEE_TYPES).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></div>
          <div><label className={label}>Batch</label><select className={input} value={batchId} onChange={(e) => setBatchId(e.target.value)}><option value="">No batch (give to students one by one)</option>{batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name}</option>)}</select></div>
          <div><label className={label}>Total fee ₹ *</label><input className={input} type="number" min="0" value={total} onChange={(e) => { setTotal(e.target.value); setEdited(false); }} placeholder="e.g. 120000" /></div>
          <div><label className={label}>Discount for everyone ₹</label><input className={input} type="number" min="0" value={discount} onChange={(e) => { setDiscount(e.target.value); setEdited(false); }} placeholder="0" /></div>
          <div><label className={label}>Number of installments</label><select className={input} value={count} onChange={(e) => { setCount(Number(e.target.value)); setEdited(false); }}>{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => <option key={n} value={n}>{n === 1 ? '1 (full fee at once)' : n}</option>)}</select></div>
          <div><label className={label}>First due date</label><input className={input} type="date" value={firstDue} onChange={(e) => { setFirstDue(e.target.value); setEdited(false); }} /></div>
          <div><label className={label}>Gap between installments</label><select className={input} value={gap} disabled={count === 1} onChange={(e) => { setGap(Number(e.target.value)); setEdited(false); }}>{Object.entries(GAPS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></div>
        </div>

        <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-slate-900">Installments preview <span className="font-normal text-slate-500">(you can change dates and amounts)</span></p>
            {edited ? <button type="button" onClick={() => setEdited(false)} className="text-xs font-semibold text-indigo-700">Reset to equal split</button> : null}
          </div>
          {!rows.length ? (
            <p className="mt-2 text-sm text-slate-500">Enter the total fee to see the installments.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {rows.map((row, index) => (
                <div key={index} className="grid grid-cols-[1fr_9.5rem_8rem] gap-2">
                  <input className={input} value={row.label} onChange={(e) => { setEdited(true); setRows((current) => current.map((item, i) => (i === index ? { ...item, label: e.target.value } : item))); }} />
                  <input className={input} type="date" value={row.due_date} onChange={(e) => { setEdited(true); setRows((current) => current.map((item, i) => (i === index ? { ...item, due_date: e.target.value } : item))); }} />
                  <input className={input} type="number" min="0" value={row.amount} onChange={(e) => { setEdited(true); setRows((current) => current.map((item, i) => (i === index ? { ...item, amount: Number(e.target.value) } : item))); }} />
                </div>
              ))}
              <p className={`text-right text-sm font-semibold ${sumOk ? 'text-emerald-700' : 'text-rose-600'}`}>
                Total of installments {rupees(sum)} {sumOk ? '✓' : `— must be ${rupees(net)}`}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          {batchId ? (
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={assignNow} onChange={(e) => setAssignNow(e.target.checked)} className="h-4 w-4 rounded" />
              Give it now to every student of {batches.find((batch) => batch.id === batchId)?.name}
            </label>
          ) : <span className="text-xs text-slate-500">Without a batch, give the plan from each student's fee page.</span>}
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={onCancel}>Cancel</button>
            <button type="button" className={primary} disabled={saving} onClick={() => void save()}>{saving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Save plan</button>
          </div>
        </div>
      </div>
    </section>
  );
};

const PlansSection = ({ plans, batches, reload, notify, openForm, onFormOpened }: {
  plans: Plan[];
  batches: { id: string; name: string }[];
  reload: () => void;
  notify: (tone: 'success' | 'error', text: string) => void;
  openForm: boolean;
  onFormOpened: () => void;
}) => {
  const [showForm, setShowForm] = useState(openForm);
  useEffect(() => {
    if (openForm) {
      setShowForm(true);
      onFormOpened();
    }
  }, [openForm, onFormOpened]);
  const [busy, setBusy] = useState('');

  const act = async (plan: Plan, action: 'assign' | 'toggle' | 'delete') => {
    if (action === 'delete' && !confirm(`Delete "${plan.name}"? Students who have it lose these dues. Not possible once someone has paid.`)) return;
    setBusy(plan.id);
    try {
      if (action === 'assign') {
        const response = await apiService.assignFeePlan(plan.id, { batch: true });
        const data = response.data as { assigned: number; already_had_it: number };
        notify('success', data.assigned ? `Given to ${data.assigned} new student(s) of ${plan.batch_name}.` : `Every student of ${plan.batch_name} already has this plan.`);
      } else if (action === 'toggle') {
        await apiService.updateFeePlan(plan.id, { is_active: !plan.is_active });
        notify('success', plan.is_active ? 'Plan turned off. Existing dues stay; it can no longer be given.' : 'Plan turned on.');
      } else {
        await apiService.deleteFeePlan(plan.id);
        notify('success', 'Plan deleted.');
      }
      reload();
    } catch (err) {
      notify('error', errorOf(err, 'Could not do that.'));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-5">
      {showForm ? (
        <PlanForm batches={batches} onCancel={() => setShowForm(false)} onSaved={(message) => { setShowForm(false); notify('success', message); reload(); }} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">A plan is the fee of a batch, split into installments. Students get it from their batch, or one by one.</p>
          <button type="button" className={primary} onClick={() => setShowForm(true)}><Plus size={16} /> New fee plan</button>
        </div>
      )}
      {!plans.length && !showForm ? (
        <div className={`${card} px-6 py-12 text-center`}>
          <Layers className="mx-auto text-indigo-500" size={30} />
          <p className="mt-3 font-bold text-slate-900">No fee plans yet</p>
          <p className="mt-1 text-sm text-slate-500">Make the first plan, e.g. "Class 11 Tuition – ₹1,20,000 in 3 installments".</p>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((plan) => {
          const share = plan.expected ? Math.min(100, Math.round((plan.collected / plan.expected) * 100)) : 0;
          return (
            <article key={plan.id} className={`${card} flex flex-col p-5 ${plan.is_active ? '' : 'opacity-70'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wide text-indigo-600">{FEE_TYPES[plan.fee_type] || plan.fee_type}</p>
                  <h3 className="mt-0.5 text-lg font-bold text-slate-900">{plan.name}</h3>
                  <p className="text-xs text-slate-500">{plan.batch_name ? `Batch: ${plan.batch_name}` : 'No batch: given one by one'}</p>
                </div>
                {!plan.is_active ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500">Off</span> : null}
              </div>
              <p className="mt-3 text-2xl font-extrabold text-slate-900">{rupees(plan.net_amount)}</p>
              {plan.discount_amount ? <p className="text-xs text-slate-500">{rupees(plan.total_amount)} − {rupees(plan.discount_amount)} discount</p> : null}
              <ul className="mt-3 space-y-1 text-xs text-slate-600">
                {plan.installments.slice(0, 4).map((item, index) => (
                  <li key={index} className="flex justify-between"><span>{item.label} · {formatDay(item.due_date)}</span><span className="font-semibold">{rupees(item.amount)}</span></li>
                ))}
                {plan.installments.length > 4 ? <li className="text-slate-400">+{plan.installments.length - 4} more</li> : null}
              </ul>
              <div className="mt-4">
                <div className="flex justify-between text-xs"><span className="font-semibold text-slate-700">{plan.students} student{plan.students === 1 ? '' : 's'}</span><span className="text-slate-500">{rupees(plan.collected)} of {rupees(plan.expected)}</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${share}%` }} /></div>
              </div>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {plan.batch_id && plan.is_active ? (
                  <button type="button" disabled={busy === plan.id} onClick={() => void act(plan, 'assign')} className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">Give to batch</button>
                ) : null}
                <button type="button" disabled={busy === plan.id} onClick={() => void act(plan, 'toggle')} className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200">{plan.is_active ? 'Turn off' : 'Turn on'}</button>
                <button type="button" disabled={busy === plan.id} onClick={() => void act(plan, 'delete')} className="ml-auto rounded-xl p-1.5 text-rose-600 hover:bg-rose-50" aria-label={`Delete ${plan.name}`}><Trash2 size={15} /></button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};

const StudentsSection = ({ students, filter, setFilter, schoolName, openStudent, collect }: {
  students: StudentDue[];
  filter: string;
  setFilter: (value: string) => void;
  schoolName: string;
  openStudent: (id: string) => void;
  collect: (id: string) => void;
}) => {
  const [search, setSearch] = useState('');
  const [batch, setBatch] = useState('');
  const batches = useMemo(() => Array.from(new Set(students.map((item) => item.batch_name).filter(Boolean))).sort(), [students]);
  const counts = useMemo(() => ({
    all: students.length,
    overdue: students.filter((item) => item.status === 'overdue').length,
    due: students.filter((item) => item.status === 'due' || item.status === 'overdue').length,
    paid: students.filter((item) => item.status === 'paid').length,
    no_plan: students.filter((item) => item.status === 'no_plan').length,
  }), [students]);
  const shown = students.filter((item) => {
    if (filter === 'overdue' && item.status !== 'overdue') return false;
    if (filter === 'due' && item.status !== 'due' && item.status !== 'overdue') return false;
    if (filter === 'paid' && item.status !== 'paid') return false;
    if (filter === 'no_plan' && item.status !== 'no_plan') return false;
    if (batch && item.batch_name !== batch) return false;
    const term = search.trim().toLowerCase();
    return !term || [item.name, item.admission_no, item.roll_number, item.guardian_phone].some((value) => String(value || '').toLowerCase().includes(term));
  });
  const totals = shown.reduce((acc, item) => ({ balance: acc.balance + item.balance, overdue: acc.overdue + item.overdue }), { balance: 0, overdue: 0 });

  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3 p-4`}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative md:w-80">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${input} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, admission no., phone" />
          </div>
          <select className={`${input} md:w-60`} value={batch} onChange={(e) => setBatch(e.target.value)}>
            <option value="">All batches</option>
            {batches.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([['all', 'All'], ['due', 'Has dues'], ['overdue', 'Overdue'], ['paid', 'Fully paid'], ['no_plan', 'No plan yet']] as const).map(([key, text]) => (
            <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition ${filter === key ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300'}`}>
              {text} ({counts[key]})
            </button>
          ))}
        </div>
      </div>

      <div className={`${card} overflow-hidden`}>
        <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 px-4 py-3 text-sm">
          <span className="font-semibold text-slate-700">{shown.length} student{shown.length === 1 ? '' : 's'}</span>
          <span className="text-slate-600">Balance {rupees(totals.balance)}{totals.overdue ? <> · <b className="text-rose-600">overdue {rupees(totals.overdue)}</b></> : null}</span>
        </div>
        <div className="max-h-[calc(100vh-22rem)] min-h-[16rem] overflow-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2.5">Student</th><th className="px-2 py-2.5">Batch</th><th className="px-2 py-2.5 text-right">Total</th><th className="px-2 py-2.5 text-right">Paid</th><th className="px-2 py-2.5 text-right">Balance</th><th className="px-2 py-2.5">Next due</th><th className="px-2 py-2.5">Status</th><th className="px-4 py-2.5 text-right">Actions</th></tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const link = item.balance ? whatsappLink(item.guardian_phone, reminderText(item, schoolName)) : '';
                return (
                  <tr key={item.id} className="border-t border-slate-100 hover:bg-indigo-50/40">
                    <td className="px-4 py-2"><button type="button" onClick={() => openStudent(item.id)} className="text-left"><p className="font-semibold text-slate-900 hover:text-indigo-700">{item.name}</p><p className="text-xs text-slate-500">Adm. {item.admission_no || '—'}{item.roll_number ? ` · Roll ${item.roll_number}` : ''}</p></button></td>
                    <td className="max-w-[12rem] px-2 py-2 text-slate-700">{item.batch_name || '—'}</td>
                    <td className="px-2 py-2 text-right">{item.total ? rupees(item.total) : '—'}</td>
                    <td className="px-2 py-2 text-right text-emerald-700">{item.paid ? rupees(item.paid) : '—'}</td>
                    <td className={`px-2 py-2 text-right font-semibold ${item.overdue ? 'text-rose-600' : 'text-slate-900'}`}>{item.total ? rupees(item.balance) : '—'}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-slate-600">{formatDay(item.next_due_date)}</td>
                    <td className="px-2 py-2"><StatusPill status={item.status} /></td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1.5">
                        {item.balance ? <button type="button" onClick={() => collect(item.id)} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500">Collect</button> : null}
                        {link ? <a href={link} target="_blank" rel="noreferrer" title="Send a WhatsApp reminder" className="rounded-lg bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100"><MessageCircle size={14} /></a> : null}
                        <button type="button" onClick={() => openStudent(item.id)} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">{item.status === 'no_plan' ? 'Give plan' : 'Open'}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!shown.length ? <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">No student matches.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

const CollectSection = ({ students, preset, onDone }: { students: StudentDue[]; preset: { studentId: string; dueId?: string } | null; onDone: (receipt: string) => void }) => {
  const [studentId, setStudentId] = useState(preset?.studentId || '');
  const [search, setSearch] = useState('');
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [dueId, setDueId] = useState(preset?.dueId || '');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [paidOn, setPaidOn] = useState(todayKey());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (preset) {
      setStudentId(preset.studentId);
      setDueId(preset.dueId || '');
    }
  }, [preset]);

  useEffect(() => {
    if (!studentId) { setLedger(null); return; }
    setLedger(null);
    apiService.getFeeStudent(studentId)
      .then((response) => setLedger(response.data as Ledger))
      .catch((err) => setError(errorOf(err, 'Could not load the student.')));
  }, [studentId]);

  const openDues = ledger?.dues.filter((due) => due.balance > 0) || [];
  const chosenDue = openDues.find((due) => due.id === dueId);
  const maxAmount = chosenDue ? chosenDue.balance : ledger?.balance || 0;

  useEffect(() => {
    if (!ledger) return;
    const next = chosenDue || openDues[0];
    setAmount(next ? String(next.balance) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger, dueId]);

  const matches = search.trim()
    ? students.filter((item) => item.balance > 0 && [item.name, item.admission_no, item.roll_number, item.guardian_phone].some((value) => String(value || '').toLowerCase().includes(search.trim().toLowerCase()))).slice(0, 8)
    : [];

  const save = async () => {
    setError('');
    const value = Number(amount);
    if (!(value > 0)) return setError('Enter the amount received.');
    if (value > maxAmount) return setError(`The amount is more than what is due (${rupees(maxAmount)}).`);
    setSaving(true);
    try {
      const response = await apiService.collectFeePayment({
        student_id: studentId,
        amount: value,
        method,
        due_id: dueId || null,
        payment_date: paidOn,
        reference: reference.trim() || null,
        note: note.trim() || null,
      });
      setReference('');
      setNote('');
      onDone((response.data as Receipt).receipt_number);
      setStudentId('');
      setDueId('');
      setSearch('');
    } catch (err) {
      setError(errorOf(err, 'Could not save the payment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
      <section className={`${card} space-y-4 p-5`}>
        <h3 className="font-bold text-slate-900">1. Find the student</h3>
        {ledger ? (
          <div className="flex items-start justify-between gap-3 rounded-2xl bg-indigo-50 p-4 ring-1 ring-indigo-100">
            <div>
              <p className="font-bold text-slate-900">{ledger.student.name}</p>
              <p className="text-xs text-slate-600">{ledger.student.batch_name || 'No batch'} · Adm. {ledger.student.admission_no || '—'}</p>
              <p className="mt-1 text-sm">Balance <b className="text-rose-600">{rupees(ledger.balance)}</b> of {rupees(ledger.total)}</p>
            </div>
            <button type="button" onClick={() => { setStudentId(''); setDueId(''); }} className="text-xs font-semibold text-indigo-700">Change</button>
          </div>
        ) : studentId ? (
          <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</p>
        ) : (
          <>
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className={`${input} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type name, admission no. or phone" autoFocus />
            </div>
            <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-100">
              {matches.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => setStudentId(item.id)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-indigo-50">
                    <span><span className="font-semibold text-slate-900">{item.name}</span><span className="block text-xs text-slate-500">{item.batch_name || 'No batch'} · Adm. {item.admission_no || '—'}</span></span>
                    <span className={`text-sm font-bold ${item.overdue ? 'text-rose-600' : 'text-slate-700'}`}>{rupees(item.balance)}</span>
                  </button>
                </li>
              ))}
              {search.trim() && !matches.length ? <li className="px-3 py-3 text-sm text-slate-500">No student with dues matches.</li> : null}
              {!search.trim() ? <li className="px-3 py-3 text-sm text-slate-500">Only students who still have to pay are listed.</li> : null}
            </ul>
          </>
        )}
        {ledger ? (
          <div>
            <p className={label}>Pay for</p>
            <div className="space-y-1.5">
              <label className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 ring-1 ${!dueId ? 'bg-indigo-50 ring-indigo-300' : 'ring-slate-200'}`}>
                <span className="flex items-center gap-2 text-sm"><input type="radio" checked={!dueId} onChange={() => setDueId('')} /> Oldest dues first</span>
                <span className="text-sm font-semibold">{rupees(ledger.balance)}</span>
              </label>
              {openDues.map((due) => (
                <label key={due.id} className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 ring-1 ${dueId === due.id ? 'bg-indigo-50 ring-indigo-300' : 'ring-slate-200'}`}>
                  <span className="flex items-center gap-2 text-sm"><input type="radio" checked={dueId === due.id} onChange={() => setDueId(due.id)} /> {due.label} <span className="text-xs text-slate-500">· {due.plan_name} · {formatDay(due.due_date)}</span></span>
                  <span className="flex items-center gap-2"><StatusPill status={due.status} /><span className="text-sm font-semibold">{rupees(due.balance)}</span></span>
                </label>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className={`${card} space-y-4 p-5 ${ledger ? '' : 'pointer-events-none opacity-50'}`}>
        <h3 className="font-bold text-slate-900">2. Enter the payment</h3>
        {error ? <Banner tone="error" text={error} onClose={() => setError('')} /> : null}
        <div>
          <label className={label}>Amount received ₹ *</label>
          <input className={`${input} text-lg font-bold`} type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <p className="mt-1 text-xs text-slate-500">Up to {rupees(maxAmount)}. A smaller amount is saved as part payment.</p>
        </div>
        <div>
          <label className={label}>Paid by</label>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(METHODS).map(([key, text]) => (
              <button key={key} type="button" onClick={() => setMethod(key)} className={`rounded-xl px-3 py-1.5 text-sm font-semibold ring-1 transition ${method === key ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-700 ring-slate-200 hover:ring-indigo-300'}`}>{text}</button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={label}>Date</label><input className={input} type="date" value={paidOn} max={todayKey()} onChange={(e) => setPaidOn(e.target.value)} /></div>
          <div><label className={label}>{method === 'cheque' ? 'Cheque number' : method === 'cash' ? 'Reference (optional)' : 'Transaction ID'}</label><input className={input} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} /></div>
        </div>
        <div><label className={label}>Note (optional)</label><input className={input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Paid by father at counter" /></div>
        <button type="button" className={`${primary} w-full py-3 text-base`} disabled={saving || !ledger} onClick={() => void save()}>
          {saving ? <Loader2 size={18} className="animate-spin" /> : <ReceiptIcon size={18} />} Save & make receipt
        </button>
      </section>
    </div>
  );
};

const monthStart = () => `${todayKey().slice(0, 7)}-01`;

const PaymentsSection = ({ refreshKey, openReceipt }: { refreshKey: number; openReceipt: (receipt: string) => void }) => {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayKey());
  const [method, setMethod] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    setRows(null);
    apiService.listFeePayments({ date_from: from || undefined, date_to: to || undefined })
      .then((response) => { if (current) setRows(response.data as PaymentRow[]); })
      .catch((err) => { if (current) { setRows([]); setError(errorOf(err, 'Could not load payments.')); } });
    return () => { current = false; };
  }, [from, to, refreshKey]);

  // One line per receipt (a receipt can cover several installments).
  const receipts = useMemo(() => {
    const grouped = new Map<string, PaymentRow & { items: string[] }>();
    (rows || []).forEach((row) => {
      const current = grouped.get(row.receipt_base);
      if (current) {
        current.amount += row.amount;
        current.items.push(`${row.plan_name} ${row.installment}`.trim());
      } else {
        grouped.set(row.receipt_base, { ...row, items: [`${row.plan_name} ${row.installment}`.trim()] });
      }
    });
    return Array.from(grouped.values());
  }, [rows]);

  const shown = receipts.filter((row) => {
    if (method && row.method !== method) return false;
    const term = search.trim().toLowerCase();
    return !term || [row.student_name, row.receipt_base, row.reference].some((value) => String(value || '').toLowerCase().includes(term));
  });
  const total = shown.filter((row) => row.status !== 'reversed').reduce((sum, row) => sum + row.amount, 0);

  const exportCsv = () => {
    const cell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Receipt', 'Date', 'Student', 'Batch', 'For', 'Amount', 'Paid by', 'Reference', 'Status'].map(cell).join(','),
      ...shown.map((row) => [row.receipt_base, row.payment_date, row.student_name, row.batch_name, row.items.join('; '), row.amount, METHODS[row.method] || row.method, row.reference, row.status === 'reversed' ? 'Cancelled' : 'Received'].map(cell).join(',')),
    ];
    const blob = new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fee-payments-${from || 'start'}-to-${to || 'today'}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className={`${card} flex flex-col gap-3 p-4 lg:flex-row lg:items-end`}>
        <div className="grid flex-1 gap-3 sm:grid-cols-4">
          <div><label className={label}>From</label><input className={input} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={label}>To</label><input className={input} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div><label className={label}>Paid by</label><select className={input} value={method} onChange={(e) => setMethod(e.target.value)}><option value="">All</option>{Object.entries(METHODS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></div>
          <div><label className={label}>Search</label><input className={input} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Student or receipt no." /></div>
        </div>
        <button type="button" className={secondary} disabled={!shown.length} onClick={exportCsv}><Download size={16} /> Export Excel</button>
      </div>
      {error ? <Banner tone="error" text={error} onClose={() => setError('')} /> : null}
      <div className={`${card} overflow-hidden`}>
        <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 px-4 py-3 text-sm">
          <span className="font-semibold text-slate-700">{shown.length} receipt{shown.length === 1 ? '' : 's'}</span>
          <span className="font-bold text-emerald-700">Received {rupees(total)}</span>
        </div>
        <div className="max-h-[calc(100vh-22rem)] min-h-[16rem] overflow-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2.5">Receipt</th><th className="px-2 py-2.5">Date</th><th className="px-2 py-2.5">Student</th><th className="px-2 py-2.5">For</th><th className="px-2 py-2.5">Paid by</th><th className="px-2 py-2.5 text-right">Amount</th><th className="px-4 py-2.5" /></tr>
            </thead>
            <tbody>
              {rows === null ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500"><Loader2 size={16} className="mr-2 inline animate-spin" />Loading…</td></tr>
              ) : shown.map((row) => (
                <tr key={row.receipt_base} className={`border-t border-slate-100 ${row.status === 'reversed' ? 'text-slate-400 line-through' : ''}`}>
                  <td className="px-4 py-2 font-semibold">{row.receipt_base}</td>
                  <td className="whitespace-nowrap px-2 py-2">{formatDay(row.payment_date)}</td>
                  <td className="px-2 py-2"><p className="font-semibold">{row.student_name}</p><p className="text-xs text-slate-500 no-underline">{row.batch_name}</p></td>
                  <td className="max-w-[14rem] px-2 py-2 text-xs">{row.items.join(', ')}</td>
                  <td className="px-2 py-2">{METHODS[row.method] || row.method}{row.reference ? <span className="block text-xs text-slate-500">{row.reference}</span> : null}</td>
                  <td className="px-2 py-2 text-right font-bold">{rupees(row.amount)}</td>
                  <td className="px-4 py-2 text-right"><button type="button" onClick={() => openReceipt(row.receipt_base)} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 no-underline hover:bg-slate-200">View</button></td>
                </tr>
              ))}
              {rows !== null && !shown.length ? <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">No payments in these dates.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

/* ── page ───────────────────────────────────────────────────────────────── */

export default function FeeManagement() {
  const location = useLocation();
  const navigate = useNavigate();
  const schoolId = useEffectiveSchoolId();
  const hash = location.hash.replace('#', '');
  const section: Section = (SECTIONS.some((item) => item.key === hash) ? hash : 'dashboard') as Section;

  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [students, setStudents] = useState<StudentDue[]>([]);
  const [batches, setBatches] = useState<{ id: string; name: string }[]>([]);
  const [studentFilter, setStudentFilter] = useState('all');
  const [openPlanForm, setOpenPlanForm] = useState(false);
  const planFormOpened = useCallback(() => setOpenPlanForm(false), []);
  const [openStudentId, setOpenStudentId] = useState('');
  const [collectPreset, setCollectPreset] = useState<{ studentId: string; dueId?: string } | null>(null);
  const [receiptNo, setReceiptNo] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [banner, setBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);

  // Answers for a school that is no longer open are dropped (a platform admin can switch school).
  const requestRef = useRef(0);
  const reload = useCallback(() => {
    setLoadError('');
    const request = ++requestRef.current;
    Promise.all([apiService.getFeeDashboard(), apiService.listFeePlans(), apiService.listFeeStudents()])
      .then(([dash, planResponse, studentResponse]) => {
        if (request !== requestRef.current) return;
        setDashboard(dash.data as Dashboard);
        setPlans(planResponse.data as Plan[]);
        setStudents(studentResponse.data as StudentDue[]);
        setLoaded(true);
      })
      .catch((err) => { if (request === requestRef.current) setLoadError(errorOf(err, 'Could not load Fee Management.')); });
    setRefreshKey((value) => value + 1);
  }, []);

  // Another school: forget everything of the last one before loading.
  useEffect(() => {
    setLoaded(false);
    setDashboard(null);
    setPlans([]);
    setStudents([]);
    setOpenStudentId('');
    setCollectPreset(null);
    setReceiptNo('');
    setBanner(null);
    reload();
  }, [reload, schoolId]);

  useEffect(() => {
    if (!schoolId) return;
    useRefDataStore.getState().getBatches(schoolId, 'batch')
      .then((rows) => setBatches(rows.filter((row) => row?.id && row?.is_active !== false).map((row) => ({ id: String(row.id), name: String(row.name || '') })).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setBatches([]));
  }, [schoolId]);

  const go = (next: Section, filter?: string, newPlan?: boolean) => {
    setBanner(null);
    if (filter) setStudentFilter(filter);
    if (newPlan) setOpenPlanForm(true);
    navigate({ hash: next === 'dashboard' ? '' : next });
  };

  const startCollect = (studentId: string, dueId?: string) => {
    setOpenStudentId('');
    setCollectPreset({ studentId, dueId });
    go('collect');
  };

  const schoolName = dashboard?.school_name || '';
  const current = SECTIONS.find((item) => item.key === section)!;

  return (
    <div className="min-h-full bg-gradient-to-b from-slate-50 to-white p-3 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-emerald-700 via-teal-600 to-sky-600 p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/75">{schoolName || 'Fee Management'}</p>
              <h1 className="mt-1 text-2xl font-extrabold sm:text-3xl">Fee Management</h1>
              <p className="mt-1 max-w-2xl text-sm text-white/85">Make a fee plan → give it to a batch → collect payments with receipts → remind late parents on WhatsApp.</p>
            </div>
            <button type="button" onClick={() => { setCollectPreset(null); go('collect'); }} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-emerald-700 shadow-sm hover:bg-emerald-50">
              <Wallet size={17} /> Collect payment
            </button>
          </div>
          <nav className="-mx-1 mt-5 flex gap-1.5 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }} aria-label="Fee Management sections">
            {SECTIONS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => { if (item.key === 'collect') setCollectPreset(null); go(item.key); }}
                aria-current={section === item.key ? 'page' : undefined}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${section === item.key ? 'bg-white text-emerald-700 shadow' : 'bg-white/10 text-white hover:bg-white/20'}`}
              >
                <item.icon size={16} /> {item.label}
              </button>
            ))}
          </nav>
        </div>

        <p className="text-sm text-slate-500">{current.hint}</p>
        {loadError ? <Banner tone="error" text={loadError} onClose={() => setLoadError('')} /> : null}
        {banner ? <Banner tone={banner.tone} text={banner.text} onClose={() => setBanner(null)} /> : null}

        {section === 'dashboard' ? <DashboardSection data={dashboard} students={students} schoolName={schoolName} go={go} /> : null}
        {!loaded && !loadError && (section === 'plans' || section === 'students' || section === 'collect') ? (
          <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</p>
        ) : null}
        {section === 'plans' && loaded ? <PlansSection plans={plans} batches={batches} reload={reload} notify={(tone, text) => setBanner({ tone, text })} openForm={openPlanForm} onFormOpened={planFormOpened} /> : null}
        {section === 'students' && loaded ? (
          <StudentsSection students={students} filter={studentFilter} setFilter={setStudentFilter} schoolName={schoolName} openStudent={setOpenStudentId} collect={(id) => startCollect(id)} />
        ) : null}
        {section === 'collect' && loaded ? (
          <CollectSection
            students={students}
            preset={collectPreset}
            onDone={(receipt) => { setBanner({ tone: 'success', text: `Payment saved. Receipt ${receipt}.` }); setReceiptNo(receipt); reload(); }}
          />
        ) : null}
        {section === 'payments' ? <PaymentsSection refreshKey={refreshKey} openReceipt={setReceiptNo} /> : null}
      </div>

      {openStudentId ? (
        <StudentDrawer
          studentId={openStudentId}
          plans={plans}
          schoolName={schoolName}
          onClose={() => setOpenStudentId('')}
          onCollect={startCollect}
          onReceipt={setReceiptNo}
          onChanged={reload}
        />
      ) : null}
      {receiptNo ? <ReceiptModal receiptNumber={receiptNo} onClose={() => setReceiptNo('')} onChanged={reload} /> : null}
    </div>
  );
}
