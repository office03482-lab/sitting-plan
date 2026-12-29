import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  Building,
  Calendar,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Landmark,
  Package,
  Settings,
  ShieldCheck,
  Tag,
  UserCheck,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  apiService,
  isTemporarilyUnavailableDataError,
} from '@services/api';
import { useAuthStore } from '@store/auth';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';

type EduPaySummaryState = {
  totalCollected: number;
  pendingAmount: number;
  todayCollection: number;
  overdueAmount: number;
};

type StatsState = {
  totalStudents: number;
  totalTeachers: number;
  totalRooms: number;
  totalTimetableEntries: number;
  roomUtilization: number;
  inventoryStock: number;
  recentActivity: string[];
};

type AttendanceTodayState = {
  studentPresent: number;
  studentLate: number;
  studentAbsent: number;
  studentMarked: number;
  staffPresent: number;
  staffLate: number;
  staffHalfDay: number;
  staffAbsent: number;
  notifications: any[];
  holidays: any[];
};

type DashboardWidgetLoadingState = {
  metrics: boolean;
  attendance: boolean;
  timetable: boolean;
  edupay: boolean;
};

type Tone = 'sky' | 'teal' | 'violet' | 'rose' | 'amber' | 'slate';

const toneMap: Record<Tone, { soft: string; surface: string }> = {
  sky: {
    soft: 'bg-sky-100 text-sky-700',
    surface: 'from-sky-500 to-blue-600',
  },
  teal: {
    soft: 'bg-teal-100 text-teal-700',
    surface: 'from-teal-600 to-emerald-700',
  },
  violet: {
    soft: 'bg-violet-100 text-violet-700',
    surface: 'from-violet-600 to-indigo-700',
  },
  rose: {
    soft: 'bg-rose-100 text-rose-700',
    surface: 'from-rose-500 to-red-600',
  },
  amber: {
    soft: 'bg-amber-100 text-amber-800',
    surface: 'from-amber-500 to-orange-600',
  },
  slate: {
    soft: 'bg-slate-200 text-slate-700',
    surface: 'from-slate-600 to-slate-700',
  },
};

function formatCompactCurrency(value: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    notation: value >= 100000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(value || 0);
}

function formatPercent(value: number) {
  return `${Math.max(0, Math.min(100, Math.round(value)))}%`;
}

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function SectionCard({
  title,
  action,
  children,
  className = '',
  Icon,
  tone,
}: {
  title: string;
  action?: string;
  children: ReactNode;
  className?: string;
  Icon?: typeof Users;
  tone?: Tone;
}) {
  return (
    <section className={`relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_14px_34px_-24px_rgba(15,23,42,0.45)] md:p-5 ${className}`}>
      {tone ? <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${toneMap[tone].surface}`} /> : null}
      <div className="mb-3 flex items-center justify-between gap-4">
        <h3 className="flex items-center gap-2.5 text-base font-bold text-slate-900">
          {Icon && tone ? (
            <span className={`flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br ${toneMap[tone].surface} text-white shadow-sm`}>
              <Icon className="h-4 w-4" />
            </span>
          ) : null}
          {title}
        </h3>
        {action ? (
          <button className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-700 transition hover:bg-amber-100">
            {action}
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const { authReady, sessionReady, schoolContextReady, initialized: authInitialized, loading: authLoading, session } = useAuth();
  const isAdmin = user?.role === 'admin';

  const canViewAdminOffice = isAdmin || hasPermission('admin_office');
  const canViewTimetable = isAdmin || hasPermission('timetable');
  const canViewAttendance = isAdmin || hasPermission('attendance');
  const canViewInventory = isAdmin || hasPermission('inventory');
  const canViewEduPay = isAdmin || hasPermission('edupay');
  const canViewAccessControl = isAdmin || hasPermission('admin_office.access_control');
  const canViewSettings = isAdmin || hasPermission('settings');
  const showDetailedDashboard = isAdmin || canViewAdminOffice;
  const hasAnyModule =
    canViewAdminOffice ||
    canViewTimetable ||
    canViewAttendance ||
    canViewInventory ||
    canViewEduPay ||
    canViewAccessControl ||
    canViewSettings;

  const [stats, setStats] = useState<StatsState>({
    totalStudents: 0,
    totalTeachers: 0,
    totalRooms: 0,
    totalTimetableEntries: 0,
    roomUtilization: 0,
    inventoryStock: 0,
    recentActivity: [],
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dashboardAvailability, setDashboardAvailability] = useState({
    students: false,
    teachers: false,
    rooms: false,
    timetable: false,
    inventory: false,
  });
  const [eduPaySummary, setEduPaySummary] = useState<EduPaySummaryState>({
    totalCollected: 0,
    pendingAmount: 0,
    todayCollection: 0,
    overdueAmount: 0,
  });
  const [attendanceToday, setAttendanceToday] = useState<AttendanceTodayState>({
    studentPresent: 0,
    studentLate: 0,
    studentAbsent: 0,
    studentMarked: 0,
    staffPresent: 0,
    staffLate: 0,
    staffHalfDay: 0,
    staffAbsent: 0,
    notifications: [],
    holidays: [],
  });
  const [inventorySnapshot, setInventorySnapshot] = useState<any>(null);
  const [eduPayDashboardData, setEduPayDashboardData] = useState<any>(null);
  const [widgetLoading, setWidgetLoading] = useState<DashboardWidgetLoadingState>({
    metrics: true,
    attendance: true,
    timetable: true,
    edupay: true,
  });
  const lastDashboardLoadAtRef = useRef(0);
  const dashboardLoadInFlightRef = useRef<Promise<void> | null>(null);
  const dashboardLoadFingerprintRef = useRef('');
  const dashboardMountedRef = useRef(true);
  const authIdentityFingerprintRef = useRef('');
  const dashboardAbortControllerRef = useRef<AbortController | null>(null);
  const dashboardRequestIdRef = useRef(0);
  const integratedPanelEnabled = false;
  const canRunDashboardRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();

  const debugDashboardLoader = (source: string, details?: Record<string, unknown>) => {
    console.debug('[dashboard-attendance-loader]', source, {
      integratedPanelEnabled,
      showDetailedDashboard,
      authReady,
      sessionReady,
      schoolContextReady,
      authInitialized,
      authLoading,
      ...details,
    });
  };
  useEffect(() => {
    const nextFingerprint = `${user?.id || 'anon'}:${user?.school_id || ''}:${user?.role || ''}:${user?.role_key || ''}`;
    if (authIdentityFingerprintRef.current === nextFingerprint) {
      return;
    }
    authIdentityFingerprintRef.current = nextFingerprint;
    debugDashboardLoader('auth.identity.changed', {
      userId: user?.id || null,
      schoolId: user?.school_id || null,
      role: user?.role || null,
      roleKey: user?.role_key || null,
      origin: 'auth-store',
    });
  }, [user?.id, user?.school_id, user?.role, user?.role_key]);

  useEffect(() => {
    if (!canRunDashboardRequests) return;
    debugDashboardLoader('effect.loadStatistics');
    void loadStatistics();
  }, [canViewEduPay, canViewInventory, showDetailedDashboard, canRunDashboardRequests, effectiveSchoolId]);

  useEffect(() => {
    return () => {
      dashboardMountedRef.current = false;
      dashboardAbortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const recentPayments = Array.isArray(eduPayDashboardData?.recent_payments) ? eduPayDashboardData.recent_payments : [];
    const recentActivity = [
      ...attendanceToday.notifications.slice(0, 2).map((item: any) => item?.title || item?.message).filter(Boolean),
      ...recentPayments.slice(0, 2).map((item: any) => `${item.student_name || 'Payment'} paid ${formatCompactCurrency(Number(item.amount || 0))}`).filter(Boolean),
      ...(inventorySnapshot?.low_stock_alert_count ? [`${inventorySnapshot.low_stock_alert_count} low stock alerts`] : []),
    ].slice(0, 5);
    setStats((current) => (
      current.recentActivity.join('|') === recentActivity.join('|')
        ? current
        : { ...current, recentActivity }
    ));
  }, [attendanceToday.notifications, eduPayDashboardData, inventorySnapshot]);

  const loadStatistics = async (options?: { force?: boolean }) => {
    const force = options?.force === true;
    if (!canRunDashboardRequests) {
      debugDashboardLoader('loadStatistics.skipped.auth_not_ready', { force });
      return;
    }
    if (!showDetailedDashboard) {
      debugDashboardLoader('loadStatistics.skipped.hidden_dashboard');
      setLoadError(null);
      setDashboardAvailability({
        students: false,
        teachers: false,
        rooms: false,
        timetable: false,
        inventory: false,
      });
      setStats({
        totalStudents: 0,
        totalTeachers: 0,
        totalRooms: 0,
        totalTimetableEntries: 0,
        roomUtilization: 0,
        inventoryStock: 0,
        recentActivity: [],
      });
      setEduPaySummary({
        totalCollected: 0,
        pendingAmount: 0,
        todayCollection: 0,
        overdueAmount: 0,
      });
      setAttendanceToday({
        studentPresent: 0,
        studentLate: 0,
        studentAbsent: 0,
        studentMarked: 0,
        staffPresent: 0,
        staffLate: 0,
        staffHalfDay: 0,
        staffAbsent: 0,
        notifications: [],
        holidays: [],
      });
      setInventorySnapshot(null);
      setEduPayDashboardData(null);
      setWidgetLoading({
        metrics: false,
        attendance: false,
        timetable: false,
        edupay: false,
      });
      return;
    }

    const requestFingerprint = `${showDetailedDashboard}:${canViewInventory}:${canViewEduPay}:${Boolean(user?.id)}:${effectiveSchoolId}`;
    const now = Date.now();
    if (!force && dashboardLoadFingerprintRef.current === requestFingerprint && now - lastDashboardLoadAtRef.current < 60_000) {
      debugDashboardLoader('loadStatistics.skipped.cooldown', { requestFingerprint });
      return;
    }
    if (dashboardLoadInFlightRef.current) {
      debugDashboardLoader('loadStatistics.reused_inflight', { requestFingerprint });
      return dashboardLoadInFlightRef.current;
    }

    const loadPromise = (async () => {
      const startedAt = performance.now();
      const requestId = dashboardRequestIdRef.current + 1;
      dashboardRequestIdRef.current = requestId;
      dashboardAbortControllerRef.current?.abort();
      const controller = new AbortController();
      dashboardAbortControllerRef.current = controller;
      const isCurrentRequest = () =>
        dashboardMountedRef.current &&
        dashboardRequestIdRef.current === requestId &&
        !controller.signal.aborted;
      try {
        debugDashboardLoader('loadStatistics.start', { requestFingerprint, force });
        setLoadError(null);
        setWidgetLoading({
          metrics: true,
          attendance: true,
          timetable: true,
          edupay: canViewEduPay,
        });
        setStats({
          totalStudents: 0,
          totalTeachers: 0,
          totalRooms: 0,
          totalTimetableEntries: 0,
          roomUtilization: 0,
          inventoryStock: 0,
          recentActivity: [],
        });
        setAttendanceToday({
          studentPresent: 0,
          studentLate: 0,
          studentAbsent: 0,
          studentMarked: 0,
          staffPresent: 0,
          staffLate: 0,
          staffHalfDay: 0,
          staffAbsent: 0,
          notifications: [],
          holidays: [],
        });
        setEduPaySummary({
          totalCollected: 0,
          pendingAmount: 0,
          todayCollection: 0,
          overdueAmount: 0,
        });
        setInventorySnapshot(null);
        setEduPayDashboardData(null);
        const today = new Date().toISOString().slice(0, 10);

        const metricsPromise = apiService
          .getDashboardMetrics(effectiveSchoolId, { signal: controller.signal })
          .then((response) => {
            if (!isCurrentRequest()) return;
            const metrics = response.data;
            const attendanceOverview = metrics?.attendance_overview;
            const roomsSummary = metrics?.rooms_summary || { count: 0, totalCapacity: 0 };
            const studentCount = Number(metrics?.students_count ?? 0);
            const teacherCount = Number(metrics?.teachers_count ?? 0);
            const timetableEntriesCount = Number(metrics?.timetable_entries_count ?? 0);
            const notifications = Array.isArray(attendanceOverview?.notifications) ? attendanceOverview.notifications : [];
            const holidays = Array.isArray(attendanceOverview?.holidays) ? attendanceOverview.holidays : [];
            const inventoryDashboard = metrics?.inventory_dashboard ?? null;
            const eduPayDashboard = metrics?.edupay_dashboard ?? null;
            const roomUtilization =
              roomsSummary.count > 0
                ? Math.round((Number(roomsSummary.totalCapacity || 0) / (roomsSummary.count * 50)) * 100)
                : 0;

            setDashboardAvailability({
              students: false,
              teachers: false,
              rooms: false,
              timetable: false,
              inventory: false,
            });
            setStats((current) => ({
              ...current,
              totalStudents: studentCount,
              totalTeachers: teacherCount,
              totalRooms: Number(roomsSummary.count || 0),
              totalTimetableEntries: timetableEntriesCount,
              roomUtilization,
              inventoryStock: inventoryDashboard?.current_stock_available || 0,
            }));
            setAttendanceToday((current) => ({
              ...current,
              notifications,
              holidays,
            }));
            setInventorySnapshot(inventoryDashboard);
            if (canViewEduPay) {
              setEduPaySummary({
                totalCollected: Number(eduPayDashboard?.total_collected ?? 0),
                pendingAmount: Number(eduPayDashboard?.pending_amount ?? eduPayDashboard?.total_pending ?? 0),
                todayCollection: Number(eduPayDashboard?.today_collection ?? 0),
                overdueAmount: Number(eduPayDashboard?.overdue_amount ?? 0),
              });
              setEduPayDashboardData(eduPayDashboard);
            }
            setWidgetLoading((current) => ({
              ...current,
              metrics: false,
              timetable: false,
              edupay: canViewEduPay ? false : current.edupay,
            }));
          })
          .catch((error) => {
            if ((error as { code?: string } | null)?.code === 'ERR_CANCELED' || controller.signal.aborted) {
              return;
            }
            if (!isCurrentRequest()) return;
            setDashboardAvailability((current) => ({
              ...current,
              students: isTemporarilyUnavailableDataError(error),
              teachers: isTemporarilyUnavailableDataError(error),
              rooms: isTemporarilyUnavailableDataError(error),
              timetable: isTemporarilyUnavailableDataError(error),
              inventory: isTemporarilyUnavailableDataError(error),
            }));
            setWidgetLoading((current) => ({ ...current, metrics: false, timetable: false, edupay: false }));
          });

        const attendancePromise = apiService
          .getStaffAttendanceDashboard(
            effectiveSchoolId
              ? { school_id: effectiveSchoolId, date_from: today, date_to: today }
              : { date_from: today, date_to: today },
            { signal: controller.signal },
          )
          .then((response) => {
            if (!isCurrentRequest()) return;
            const staffAttendance = response.data;
            setAttendanceToday((current) => ({
              ...current,
              staffPresent: Number(staffAttendance?.present_count ?? 0),
              staffLate: Number(staffAttendance?.late_count ?? 0),
              staffHalfDay: Number(staffAttendance?.half_day_count ?? 0),
              staffAbsent: Number(staffAttendance?.absent_count ?? 0),
            }));
            setWidgetLoading((current) => ({ ...current, attendance: false }));
          })
          .catch((error) => {
            if ((error as { code?: string } | null)?.code === 'ERR_CANCELED' || controller.signal.aborted) {
              return;
            }
            if (!isCurrentRequest()) return;
            setWidgetLoading((current) => ({ ...current, attendance: false }));
          });

        // Today's student attendance (was never loaded, so the dashboard always showed 0 present).
        const studentAttendancePromise = apiService
          .getStudentAttendanceDashboardSummary(effectiveSchoolId ? { school_id: effectiveSchoolId, date: today } : { date: today })
          .then((response) => {
            if (!isCurrentRequest()) return;
            const summary = response.data || {};
            const present = Number(summary.present_count ?? 0);
            const late = Number(summary.late_count ?? 0);
            const absent = Number(summary.absent_count ?? 0);
            setAttendanceToday((current) => ({
              ...current,
              studentPresent: present,
              studentLate: late,
              studentAbsent: absent,
              studentMarked: present + late + absent,
            }));
          })
          .catch(() => undefined);

        await Promise.allSettled([metricsPromise, attendancePromise, studentAttendancePromise]);
        if (!isCurrentRequest()) return;

        lastDashboardLoadAtRef.current = Date.now();
        dashboardLoadFingerprintRef.current = requestFingerprint;

        const loadMs = Math.round(performance.now() - startedAt);
        console.log(`[Dashboard] Full load: ${loadMs}ms`, {
          requestFingerprint,
          schoolId: effectiveSchoolId,
        });
      } catch (error) {
        if ((error as { code?: string } | null)?.code === 'ERR_CANCELED') {
          return;
        }
        debugDashboardLoader('loadStatistics.error', {
          requestFingerprint,
          message: error instanceof Error ? error.message : String(error),
        });
        console.warn('Backend not available, using default statistics:', error);
        if (!dashboardMountedRef.current) return;
        setLoadError('Dashboard data load nahi ho paya.');
        setDashboardAvailability({
          students: false,
          teachers: false,
          rooms: false,
          timetable: false,
          inventory: false,
        });
        setStats({
          totalStudents: 0,
          totalTeachers: 0,
          totalRooms: 0,
          totalTimetableEntries: 0,
          roomUtilization: 0,
          inventoryStock: 0,
          recentActivity: ['Backend not available - using offline mode'],
        });
        setEduPaySummary({
          totalCollected: 0,
          pendingAmount: 0,
          todayCollection: 0,
          overdueAmount: 0,
        });
        setAttendanceToday({
          studentPresent: 0,
          studentLate: 0,
          studentAbsent: 0,
          studentMarked: 0,
          staffPresent: 0,
          staffLate: 0,
          staffHalfDay: 0,
          staffAbsent: 0,
          notifications: [],
          holidays: [],
        });
        setInventorySnapshot(null);
        setEduPayDashboardData(null);
        setWidgetLoading({
          metrics: false,
          attendance: false,
          timetable: false,
          edupay: false,
        });
      } finally {
        const totalMs = Math.round(performance.now() - startedAt);
        debugDashboardLoader('loadStatistics.end', { requestFingerprint, force, totalMs });
      }
    })().finally(() => {
      dashboardLoadInFlightRef.current = null;
    });
    dashboardLoadInFlightRef.current = loadPromise;
    return loadPromise;
  };

  const moduleCards = [
    {
      key: 'admin_office',
      visible: canViewAdminOffice,
      title: 'Admin Office',
      subtitle: 'Exam operations and masters',
      path: '/admin-office',
      icon: Building,
      tone: 'sky' as Tone,
    },
    {
      key: 'timetable',
      visible: canViewTimetable,
      title: 'Timetable',
      subtitle: 'Academic schedule',
      path: '/timetable',
      icon: Calendar,
      tone: 'amber' as Tone,
    },
    {
      key: 'attendance',
      visible: canViewAttendance,
      title: 'Attendance',
      subtitle: 'Student and staff attendance',
      path: '/attendance-management',
      icon: ClipboardCheck,
      tone: 'teal' as Tone,
    },
    {
      key: 'inventory',
      visible: canViewInventory,
      title: 'Inventory',
      subtitle: 'Stock and distribution',
      path: '/inventory',
      icon: Package,
      tone: 'rose' as Tone,
    },
    {
      key: 'edupay',
      visible: canViewEduPay,
      title: 'Fee Management',
      subtitle: 'Plans, dues and receipts',
      path: '/edupay',
      icon: Landmark,
      tone: 'violet' as Tone,
    },
    {
      key: 'access_control',
      visible: canViewAccessControl,
      title: 'Users & Access',
      subtitle: 'Logins, roles & security',
      path: '/admin/portal-access',
      icon: ShieldCheck,
      tone: 'slate' as Tone,
    },
    {
      key: 'settings',
      visible: canViewSettings,
      title: 'School Settings',
      subtitle: 'Branding & preferences',
      path: '/school-self-service/branding',
      icon: Settings,
      tone: 'slate' as Tone,
    },
  ].filter((item) => item.visible);

  const adminOfficeActions = [
    { key: 'admin_office.seating_generation', label: 'Generate Seating', path: '/seating/generate', icon: Zap },
    { key: 'admin_office.rooms', label: 'Rooms Management', path: '/rooms', icon: Building },
    { key: 'admin_office.batches', label: 'Batch Management', path: '/batches', icon: Tag },
    { key: 'inventory', label: 'Inventory Control', path: '/inventory', icon: Package },
  ].filter((item) => isAdmin || hasPermission(item.key));

  const utilityActions = [
    { key: 'admin_office.students', label: 'Student Management', path: '/students', icon: Users },
    { key: 'admin_office', label: 'Staff Add', path: '/staff/add', icon: GraduationCap },
    { key: 'admin_office.invigilators', label: 'Invigilator Management', path: '/invigilators', icon: UserCheck },
    { key: 'admin_office.reports', label: 'Reports & Export', path: '/reports', icon: FileText },
  ].filter((item) => isAdmin || hasPermission(item.key));

  const staffPresent = attendanceToday.staffPresent + attendanceToday.staffLate + attendanceToday.staffHalfDay;

  const studentPresent = attendanceToday.studentPresent + attendanceToday.studentLate;
  const studentPending = Math.max(0, stats.totalStudents - attendanceToday.studentMarked);
  const incomeAmount = eduPaySummary.totalCollected;

  const todaysCollection = eduPaySummary.todayCollection;
  const pendingFees = eduPaySummary.pendingAmount;
  const feeSnapshotBars = [
    { label: 'Students', value: Number(eduPayDashboardData?.total_students || 0), color: 'bg-red-500' },
    { label: 'Structures', value: Number(eduPayDashboardData?.active_fee_structures || 0), color: 'bg-teal-500' },
    { label: 'Upcoming', value: Number(eduPayDashboardData?.upcoming_dues || 0), color: 'bg-amber-500' },
    { label: 'Overdue', value: Number(eduPayDashboardData?.overdue_students || 0), color: 'bg-violet-600' },
  ];
  const trendValues = Array.isArray(eduPayDashboardData?.collection_trend) ? eduPayDashboardData.collection_trend : [];
  const trendMax = Math.max(...trendValues.map((item: any) => Number(item?.amount || 0)), 1);
  const rawGreetingName =
    String(user?.full_name || '').trim() ||
    String(user?.username || '').trim() ||
    String(user?.email || '').split('@')[0] ||
    'User';
  const greetingName = rawGreetingName
    .split(/\s+/)
    .filter((part) => part && part.toLowerCase() !== 'main')
    .join(' ') || 'User';
  const studentsUnavailable = dashboardAvailability.students;
  const teachersUnavailable = dashboardAvailability.teachers;
  const roomsUnavailable = dashboardAvailability.rooms;
  const inventoryUnavailable = dashboardAvailability.inventory;
  const adminOfficeMetricsUnavailable = teachersUnavailable || roomsUnavailable;

  if (!showDetailedDashboard) {
    return (
      <div className="min-h-screen bg-[#eef3fa]">
        <main className="mx-auto max-w-7xl p-4 md:p-6 lg:p-8">
          <section className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-[0_22px_50px_-28px_rgba(15,23,42,0.45)] md:p-8">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-sm uppercase tracking-[0.28em] text-slate-500">Dashboard</p>
                <h1 className="mt-3 text-3xl font-bold text-slate-900">Institute Workspace</h1>
                <p className="mt-3 max-w-2xl text-slate-600">
                  Aapke assigned modules yahan se quickly access ho sakte hain. Role ke hisab se cards automatically show honge.
                </p>
              </div>
              <div className="rounded-3xl bg-slate-100 px-5 py-4 text-sm text-slate-600">
                <span className="font-semibold text-slate-900">{user?.full_name || 'User'}</span>
                <span className="ml-2 uppercase tracking-[0.18em] text-slate-500">{user?.role || 'viewer'}</span>
              </div>
            </div>
          </section>

          <section className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {moduleCards.map((card) => {
              const Icon = card.icon;
              const colors = toneMap[card.tone];

              return (
                <button
                  key={card.key}
                  onClick={() => navigate(card.path)}
                  className="rounded-[1.7rem] border border-slate-200 bg-white p-5 text-left shadow-[0_18px_40px_-28px_rgba(15,23,42,0.45)] transition hover:-translate-y-0.5 hover:shadow-[0_22px_50px_-24px_rgba(15,23,42,0.35)]"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm text-slate-500">{card.title}</p>
                      <p className="mt-2 text-xl font-semibold text-slate-900">{card.subtitle}</p>
                    </div>
                    <div className={`rounded-2xl p-3 ${colors.soft}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                  </div>
                  <div className="mt-6 flex items-center gap-2 text-sm font-medium text-slate-600">
                    <span>Open module</span>
                    <ArrowRight className="h-4 w-4" />
                  </div>
                </button>
              );
            })}
          </section>

          {!hasAnyModule ? (
            <div className="mt-8 rounded-[1.8rem] border border-amber-200 bg-amber-50 p-5 text-amber-900">
              No module assigned yet. Admin se power assign karne ke baad dashboard cards dikhenge.
            </div>
          ) : null}
        </main>
      </div>
    );
  }

  // The academic year runs April to March: worked out from today's date (was a fixed text).
  const today = new Date();
  const academicStartYear = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  const academicYearLabel = `Apr ${academicStartYear} - Mar ${academicStartYear + 1}`;
  const recentUpdates = Array.from(new Set(stats.recentActivity.map((item) => String(item || '').trim()).filter(Boolean)));
  const quickActions = [...adminOfficeActions, ...utilityActions];
  const hasTrend = trendValues.some((item: any) => Number(item?.amount || 0) > 0);
  const studentPct = (value: number) => (stats.totalStudents ? clampPercent((value / stats.totalStudents) * 100) : 0);
  const staffPct = (value: number) => (stats.totalTeachers ? clampPercent((value / stats.totalTeachers) * 100) : 0);
  const unavailable = 'Data temporarily unavailable';

  const StatCard = ({
    label,
    value,
    hint,
    Icon,
    tone,
    loading,
  }: {
    label: string;
    value: string | number;
    hint?: string;
    Icon: typeof Users;
    tone: Tone;
    loading?: boolean;
  }) => (
    <div className={`relative flex items-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-br ${toneMap[tone].surface} p-4 text-white shadow-[0_16px_34px_-20px_rgba(15,23,42,0.6)]`}>
      <div className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-white/15" />
      <div className="pointer-events-none absolute -bottom-10 right-10 h-20 w-20 rounded-full bg-white/10" />
      <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 ring-1 ring-white/30">
        <Icon className="h-5 w-5" />
      </div>
      <div className="relative min-w-0">
        <p className="text-[12px] font-medium text-white/85">{label}</p>
        {loading ? (
          <div className="mt-1 h-6 w-16 animate-pulse rounded bg-white/30" />
        ) : (
          <p className={`truncate font-bold ${typeof value === 'string' && value.length > 14 ? 'text-sm' : 'text-2xl'}`}>{value}</p>
        )}
        {hint ? <p className="truncate text-[11px] text-white/80">{hint}</p> : null}
      </div>
    </div>
  );

  const Bar = ({ parts, track = 'bg-slate-200/70' }: { parts: { pct: number; cls: string }[]; track?: string }) => (
    <div className={`flex h-3 overflow-hidden rounded-full ${track}`}>
      {parts.map((part, index) => (
        <div key={index} className={part.cls} style={{ width: `${part.pct}%` }} />
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#eef2ff] via-[#f5f7fb] to-[#f5f7fb] text-slate-900">
      <main className="mx-auto max-w-[1400px] space-y-4 p-4 md:p-6">
        {/* Greeting */}
        <section className="relative flex flex-col gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-[#0f1f45] via-[#1d3a8a] to-[#5b3fd6] p-5 text-white shadow-[0_20px_40px_-24px_rgba(30,58,138,0.8)] md:flex-row md:items-end md:justify-between md:p-6">
          <div className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-[#f4c95d]/25 blur-2xl" />
          <div className="pointer-events-none absolute bottom-[-60px] left-1/3 h-40 w-40 rounded-full bg-cyan-400/20 blur-2xl" />
          <div className="relative">
            <p className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#f4c95d]">Institute dashboard</p>
            <h1 className="mt-1 text-2xl font-bold md:text-[28px]">Hi {greetingName}, welcome back</h1>
            <p className="mt-1 text-sm text-blue-100">Exam operations, students, attendance and fees at a glance.</p>
          </div>
          <div className="relative flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/20">
              <Calendar className="h-4 w-4 text-[#f4c95d]" />
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-blue-100">Academic year</p>
                <p className="text-sm font-semibold">{academicYearLabel}</p>
              </div>
            </div>
            <button
              onClick={() => navigate('/attendance-management#overview')}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-[#1d3a8a] shadow-sm transition hover:bg-blue-50"
            >
              <Bell className="h-4 w-4" />
              Notifications
            </button>
          </div>
        </section>

        {loadError ? (
          <section className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900">{loadError}</section>
        ) : null}

        {/* Key numbers */}
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Students" value={studentsUnavailable ? unavailable : stats.totalStudents} hint="Active students" Icon={Users} tone="sky" loading={widgetLoading.metrics} />
          <StatCard label="Teachers" value={teachersUnavailable ? unavailable : stats.totalTeachers} hint="Teaching staff" Icon={GraduationCap} tone="violet" loading={widgetLoading.metrics} />
          <StatCard
            label="Rooms"
            value={roomsUnavailable ? unavailable : stats.totalRooms}
            hint={roomsUnavailable ? undefined : `Utilization ${formatPercent(stats.roomUtilization)}`}
            Icon={Building}
            tone="teal"
            loading={widgetLoading.metrics}
          />
          <StatCard label="Today's fee collection" value={formatCompactCurrency(todaysCollection)} hint={`Pending due ${formatCompactCurrency(pendingFees)}`} Icon={Wallet} tone="amber" loading={widgetLoading.edupay} />
        </section>

        {adminOfficeMetricsUnavailable ? (
          <section className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <b>Admin-office metrics are temporarily unavailable.</b> Attendance, fee and other sections remain available.
          </section>
        ) : null}

        {/* Attendance + Fees */}
        <section className="grid gap-4 xl:grid-cols-2">
          <SectionCard title="Today's attendance" Icon={ClipboardCheck} tone="teal">
            <div className={`space-y-4 ${widgetLoading.attendance || widgetLoading.metrics ? 'animate-pulse' : ''}`}>
              <div>
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-700">Students</span>
                  <span className="font-semibold text-slate-900">
                    {studentsUnavailable ? unavailable : `${studentPresent} present of ${stats.totalStudents}`}
                  </span>
                </div>
                <Bar
                  parts={[
                    { pct: studentPct(studentPresent), cls: 'bg-emerald-500' },
                    { pct: studentPct(attendanceToday.studentAbsent), cls: 'bg-rose-500' },
                  ]}
                />
                {!studentsUnavailable ? (
                  <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">Present {attendanceToday.studentPresent}</span>
                    <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-700">Late {attendanceToday.studentLate}</span>
                    <span className="rounded-full bg-rose-50 px-2.5 py-1 font-medium text-rose-700">Absent {attendanceToday.studentAbsent}</span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">Not marked {studentPending}</span>
                  </div>
                ) : null}
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-700">Staff</span>
                  <span className="font-semibold text-slate-900">
                    {teachersUnavailable ? unavailable : `${staffPresent} present of ${stats.totalTeachers}`}
                  </span>
                </div>
                <Bar
                  parts={[
                    { pct: staffPct(staffPresent), cls: 'bg-emerald-500' },
                    { pct: staffPct(attendanceToday.staffAbsent), cls: 'bg-rose-500' },
                  ]}
                />
                {!teachersUnavailable ? (
                  <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">Present {attendanceToday.staffPresent}</span>
                    <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-700">Late {attendanceToday.staffLate}</span>
                    <span className="rounded-full bg-sky-50 px-2.5 py-1 font-medium text-sky-700">Half day {attendanceToday.staffHalfDay}</span>
                    <span className="rounded-full bg-rose-50 px-2.5 py-1 font-medium text-rose-700">Absent {attendanceToday.staffAbsent}</span>
                  </div>
                ) : null}
              </div>
              <button
                onClick={() => navigate('/attendance-management#overview')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600 hover:text-blue-700"
              >
                Open attendance <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </SectionCard>

          <SectionCard title="Fees" Icon={Wallet} tone="amber">
            <div className={`space-y-4 ${widgetLoading.edupay ? 'animate-pulse' : ''}`}>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-gradient-to-br from-emerald-50 to-emerald-100 p-3 ring-1 ring-emerald-200/60">
                  <p className="text-[11px] font-medium text-emerald-700">Collected</p>
                  <p className="mt-0.5 text-lg font-bold text-slate-900">{formatCompactCurrency(incomeAmount)}</p>
                </div>
                <div className="rounded-xl bg-gradient-to-br from-amber-50 to-amber-100 p-3 ring-1 ring-amber-200/60">
                  <p className="text-[11px] font-medium text-amber-700">Pending</p>
                  <p className="mt-0.5 text-lg font-bold text-slate-900">{formatCompactCurrency(pendingFees)}</p>
                </div>
                <div className="rounded-xl bg-gradient-to-br from-rose-50 to-rose-100 p-3 ring-1 ring-rose-200/60">
                  <p className="text-[11px] font-medium text-rose-700">Overdue</p>
                  <p className="mt-0.5 text-lg font-bold text-slate-900">{formatCompactCurrency(Number(eduPayDashboardData?.overdue_amount || 0))}</p>
                </div>
              </div>
              <div>
                <p className="mb-2 text-[12px] font-semibold text-slate-500">Collection trend</p>
                {hasTrend ? (
                  <div className="grid h-[96px] grid-cols-12 items-end gap-1">
                    {trendValues.map((value: any, index: number) => (
                      <div key={`${value?.month || 'month'}-${index}`} className="flex h-full flex-col items-center justify-end gap-1">
                        <div className="w-full max-w-[18px] rounded-t-md bg-amber-400" style={{ height: `${(Number(value?.amount || 0) / trendMax) * 100}%` }} title={`${value?.month || ''}: ${formatCompactCurrency(Number(value?.amount || 0))}`} />
                        <span className="text-[9px] text-slate-500">{value?.month || '-'}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl bg-slate-50 px-3 py-5 text-center text-sm text-slate-500">No fee collections recorded yet.</p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap gap-2 text-[12px] text-slate-600">
                  {feeSnapshotBars.map((item) => (
                    <span key={item.label} className="rounded-full bg-slate-100 px-2.5 py-1">
                      {item.label} <b className="text-slate-900">{item.value}</b>
                    </span>
                  ))}
                </div>
                <button
                  onClick={() => navigate('/edupay#students')}
                  className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-600"
                >
                  See dues &amp; remind
                </button>
              </div>
            </div>
          </SectionCard>
        </section>

        {/* Inventory, updates, shortcuts */}
        <section className="grid gap-4 lg:grid-cols-3">
          <SectionCard title="Inventory" Icon={Package} tone="violet">
            <div className={`space-y-2 text-sm ${widgetLoading.metrics ? 'animate-pulse' : ''}`}>
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5">
                <span className="text-slate-600">Materials</span>
                <b>{inventorySnapshot?.total_materials_registered || 0}</b>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5">
                <span className="text-slate-600">Available stock</span>
                <b>{inventoryUnavailable ? unavailable : inventorySnapshot?.current_stock_available || 0}</b>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-rose-50 px-3 py-2.5">
                <span className="text-rose-700">Low stock alerts</span>
                <b className="text-rose-700">{inventoryUnavailable ? unavailable : inventorySnapshot?.low_stock_alert_count || 0}</b>
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Updates & holidays" Icon={Bell} tone="sky">
            <div className={`space-y-2 ${widgetLoading.metrics ? 'animate-pulse' : ''}`}>
              {recentUpdates.slice(0, 3).map((activity) => (
                <div key={activity} className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
                  <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
                  <p className="text-[13px] text-slate-700">{activity}</p>
                </div>
              ))}
              {!recentUpdates.length ? <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[13px] text-slate-500">No new updates.</p> : null}
              <p className="pt-1 text-[12px] font-semibold text-slate-500">Upcoming holidays ({attendanceToday.holidays.length})</p>
              {attendanceToday.holidays.slice(0, 4).map((holiday: any) => (
                <div key={holiday.id || holiday.holiday_date} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-[13px]">
                  <span className="truncate text-slate-700">{holiday.title}</span>
                  <span className="font-semibold text-slate-900">{String(holiday.holiday_date || '').slice(0, 10)}</span>
                </div>
              ))}
              {!attendanceToday.holidays.length ? <p className="rounded-xl bg-slate-50 px-3 py-2 text-[13px] text-slate-500">No holidays scheduled.</p> : null}
            </div>
          </SectionCard>

          <SectionCard title="Quick actions" Icon={Zap} tone="rose">
            <div className="grid grid-cols-2 gap-2">
              {quickActions.map((action, index) => {
                const Icon = action.icon;
                const colorOrder: Tone[] = ['sky', 'violet', 'amber', 'teal', 'rose'];
                const colors = toneMap[colorOrder[index % colorOrder.length]];
                return (
                  <button
                    key={`${action.key}-${action.path}`}
                    onClick={() => navigate(action.path)}
                    className="flex items-center gap-2 rounded-xl border border-slate-100 bg-gradient-to-br from-white to-slate-50 px-2.5 py-2.5 text-left shadow-sm transition hover:-translate-y-px hover:shadow-md"
                  >
                    <div className={`rounded-lg bg-gradient-to-br p-1.5 text-white ${colors.surface}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <p className="text-[12px] font-semibold leading-tight text-slate-800">{action.label}</p>
                  </button>
                );
              })}
            </div>
          </SectionCard>
        </section>
      </main>
    </div>
  );
}
