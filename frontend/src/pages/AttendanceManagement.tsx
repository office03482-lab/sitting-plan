import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Bell,
  BarChart3,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Loader2,
  Plane,
  Save,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';

import { Alert } from '@components/Alert';
import { apiService, isRequestCanceled } from '@services/api';
import { useAuthStore } from '@store/auth';
import { useAuth } from '@/contexts/AuthProvider';
import { useEffectiveSchoolId } from '@hooks/useEffectiveSchoolId';
import type {
  AttendanceHoliday,
  AttendanceLeave,
  AttendanceLeaveStatus,
  AttendanceLeaveType,
  AttendanceNotification,
  AttendanceOverview,
  AttendanceReportResponse,
  AttendanceStaff,
  StaffAttendanceMarkingResponse,
  StaffAttendanceMarkingRow,
  StaffAttendanceRecord,
  StaffAttendanceStatus,
  StaffDashboard,
} from '@types';

import MarkStudentAttendance from './MarkStudentAttendance';
import StudentRecordsPanel from './StudentRecordsPanel';
import StudentDashboardPanel from './StudentDashboardPanel';
import { useAttendanceStudentResources } from './hooks/useAttendanceStudentResources';

import {
  sectionClass,
  inputClass,
  statusButtonBase,
  deleteButtonClass,
  deleteAllButtonClass,
  staffStatusClass,
  staffCalendarShadeClass,
  fieldLabelClass,
  primaryButtonClass,
  secondaryButtonClass,
  statusLabel,
  tableHeadClass,
} from '../modules/attendance/utils/styleUtils';
import { collectAllPages } from '../modules/attendance/utils/paging';
import {
  formatDate,
  formatCalendarMonthLabel,
  toMonthInputValue,
  shiftMonthValue,
  applyMonthInputValue,
  getMonthRange,
  parseCalendarDate,
  dateToKeyFromDate,
  toDateKey,
  todayDateKey,
  monthLeadingBlankDays,
} from '../modules/attendance/utils/dateUtils';
import {
  toArray,
  normalizeDepartmentKey,
  parseCommaSeparatedValues,
  getUniqueDepartmentOptions,
  isTeachingStaffMember,
} from '../modules/attendance/utils/commonUtils';
import {
  normalizeOverview,
  normalizeStaffDashboard,
} from '../modules/attendance/utils/overviewUtils';


type TabKey = 'overview' | 'student' | 'staff' | 'leaves' | 'reports';

const tabs: Array<{ key: TabKey; label: string; icon: typeof Users }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'student', label: 'Student Attendance', icon: GraduationCap },
  { key: 'staff', label: 'Staff Attendance', icon: Briefcase },
  { key: 'leaves', label: 'Leave Management', icon: Plane },
  { key: 'reports', label: 'Reports', icon: BarChart3 },
];

type OverviewTodayStats = {
  studentPresent: number;
  studentAbsent: number;
  studentTotal: number;
  staffPresent: number;
  staffAbsent: number;
  staffMarked: number;
  pendingLeaves: number | null;
};

const emptyOverviewTodayStats: OverviewTodayStats = {
  studentPresent: 0,
  studentAbsent: 0,
  studentTotal: 0,
  staffPresent: 0,
  staffAbsent: 0,
  staffMarked: 0,
  pendingLeaves: null,
};

const initialHolidayForm = { title: '', holiday_date: '', description: '' };
const initialLeaveForm = {
  staff_member_id: '',
  leave_type: 'casual' as AttendanceLeaveType,
  from_date: '',
  to_date: '',
  reason: '',
};

function AttendanceManagementContent() {
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const { authReady, sessionReady, schoolContextReady, initialized: authInitialized, loading: authLoading, session } = useAuth();
  const isTeacherSelfView = user?.role === 'teacher' && user?.user_type === 'teaching';
  const isPlatformSuperAdmin = user?.role_key === 'platform_admin';
  const permissionList = user?.permissions || [];
  const hasExactPermission = (permission: string) => user?.role === 'admin' || permissionList.includes(permission);
  const initialHashTab = location.hash.replace('#', '').trim();
  const [activeTab, setActiveTab] = useState<TabKey>(
    tabs.some((tab) => tab.key === initialHashTab) ? (initialHashTab as TabKey) : 'overview'
  );
  const [loading, setLoading] = useState(true);
  const [tabLoading, setTabLoading] = useState(false);
  const [alert, setAlert] = useState<{ type: 'success' | 'error' | 'warning' | 'info'; message: string } | null>(null);

  const [overview, setOverview] = useState<AttendanceOverview | null>(null);
  const [staffMembers, setStaffMembers] = useState<AttendanceStaff[]>([]);
  const [notifications, setNotifications] = useState<AttendanceNotification[]>([]);
  const [holidays, setHolidays] = useState<AttendanceHoliday[]>([]);
  const [staffMarking, setStaffMarking] = useState<StaffAttendanceMarkingResponse | null>(null);
  const [staffRecords, setStaffRecords] = useState<StaffAttendanceRecord[]>([]);
  const [staffCalendarRecords, setStaffCalendarRecords] = useState<StaffAttendanceRecord[]>([]);
  const [staffApprovedLeaves, setStaffApprovedLeaves] = useState<AttendanceLeave[]>([]);
  const [staffDashboard, setStaffDashboard] = useState<StaffDashboard | null>(null);
  const [leaves, setLeaves] = useState<AttendanceLeave[]>([]);
  const [reportData, setReportData] = useState<AttendanceReportResponse | null>(null);
  const [holidayForm, setHolidayForm] = useState(initialHolidayForm);
  const [leaveForm, setLeaveForm] = useState(initialLeaveForm);
  const [overviewToday, setOverviewToday] = useState<OverviewTodayStats>(emptyOverviewTodayStats);
  const [reportLoading, setReportLoading] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'' | 'excel' | 'pdf' | 'csv'>('');
  const [staffSaving, setStaffSaving] = useState(false);

  const [staffFilters, setStaffFilters] = useState({
    date: todayDateKey(),
    staffType: 'all' as 'all' | 'teaching' | 'non_teaching',
    department: '',
    dashboardDepartment: '',
    recordDepartment: '',
    search: '',
    dashboardDate: '',
    recordStaffName: '',
    recordDate: '',
  });

  const [reportFilters, setReportFilters] = useState({
    report_type: 'student_summary' as 'student_summary' | 'staff_summary' | 'leave_summary',
    batch_names: '',
    department: '',
    date_from: '',
    date_to: '',
  });
  const [reportBatchPicker, setReportBatchPicker] = useState('');
  const [studentPanelRefreshToken, setStudentPanelRefreshToken] = useState(0);
  const authIdentityFingerprintRef = useRef('');

  useEffect(() => {
    if (!alert || alert.type !== 'success') return;
    const timer = window.setTimeout(() => setAlert(null), 2800);
    return () => window.clearTimeout(timer);
  }, [alert]);

  const [loadedTabs, setLoadedTabs] = useState<Record<TabKey, boolean>>({
    overview: false,
    student: false,
    staff: false,
    leaves: false,
    reports: false,
  });
  const [tabAutoLoadDone, setTabAutoLoadDone] = useState<Record<TabKey, boolean>>({
    overview: false,
    student: false,
    staff: false,
    leaves: false,
    reports: false,
  });

  const getApiErrorMessage = (error: any, fallback: string) =>
    isRequestCanceled(error) ? '' : error?.response?.data?.detail || error?.message || fallback;

  const hasAttendanceRootAccess = hasExactPermission('attendance');
  const canViewOverviewTab = hasAttendanceRootAccess || hasExactPermission('attendance.overview');
  const canViewStudentTab = hasAttendanceRootAccess || hasExactPermission('attendance.student');
  const canViewStaffTab = hasAttendanceRootAccess || hasExactPermission('attendance.staff');
  const canViewLeavesTab = hasAttendanceRootAccess || hasExactPermission('attendance.leaves');
  const canViewReportsTab = hasAttendanceRootAccess || hasExactPermission('attendance.reports');
  const visibleTabs = useMemo(
    () =>
      tabs.filter((tab) => {
        if (isTeacherSelfView && (tab.key === 'overview' || tab.key === 'reports')) return false;
        if (tab.key === 'overview') return canViewOverviewTab;
        if (tab.key === 'student') return canViewStudentTab;
        if (tab.key === 'staff') return canViewStaffTab;
        if (tab.key === 'leaves') return canViewLeavesTab;
        if (tab.key === 'reports') return canViewReportsTab;
        return true;
      }),
    [canViewLeavesTab, canViewOverviewTab, canViewReportsTab, canViewStaffTab, canViewStudentTab, isTeacherSelfView]
  );

  const lastOverviewRefreshAtRef = useRef(0);
  const overviewRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const staffTabLoadInFlightRef = useRef<Promise<void> | null>(null);
  const overviewPendingRefreshRef = useRef(false);
  const staffRecordsRequestKeyRef = useRef('');

  const isOverviewTabVisible = activeTab === 'overview' && canViewOverviewTab && !isTeacherSelfView;
  const isStudentTabVisible = activeTab === 'student' && loadedTabs.student;
  const isStaffTabVisible = activeTab === 'staff' && loadedTabs.staff;
  const canRunAttendanceRequests = authReady && sessionReady && schoolContextReady && !!session;
  const effectiveSchoolId = useEffectiveSchoolId();

  const debugAttendanceLoader = (source: string, details?: Record<string, unknown>) => {
    console.debug('[attendance-loader]', source, {
      activeTab,
      authReady,
      sessionReady,
      schoolContextReady,
      authInitialized,
      authLoading,
      ...details,
    });
  };

  const {
    students,
    managedBatches,
    subjects,
    managedBatchOptions,
    managedClassOptions,
    loadStudentResources,
    refreshManagedBatches,
  } = useAttendanceStudentResources({
    canRunAttendanceRequests,
    currentSchoolId: effectiveSchoolId,
    overviewSubjectOptions: toArray(overview?.subject_options),
  });

  useEffect(() => {
    const nextFingerprint = `${user?.id || 'anon'}:${user?.school_id || ''}:${user?.role || ''}:${user?.role_key || ''}`;
    if (authIdentityFingerprintRef.current === nextFingerprint) {
      return;
    }
    authIdentityFingerprintRef.current = nextFingerprint;
    debugAttendanceLoader('auth.identity.changed', {
      userId: user?.id || null,
      schoolId: user?.school_id || null,
      role: user?.role || null,
      roleKey: user?.role_key || null,
      origin: 'auth-store',
    });
  }, [user?.id, user?.school_id, user?.role, user?.role_key]);

  const loadOverviewData = async (options?: { initial?: boolean; force?: boolean }) => {
    const initial = options?.initial === true;
    const force = options?.force === true;
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadOverviewData.skipped.auth_not_ready', { initial, force });
      return;
    }
    if (!initial && !isOverviewTabVisible) {
      debugAttendanceLoader('loadOverviewData.skipped.hidden_tab', { initial, force });
      overviewPendingRefreshRef.current = true;
      return;
    }
    if (overviewRefreshInFlightRef.current) {
      debugAttendanceLoader('loadOverviewData.reused_inflight', { initial, force });
      return overviewRefreshInFlightRef.current;
    }
    const refreshPromise = (async () => {
      const now = Date.now();
      if (!initial && !force && now - lastOverviewRefreshAtRef.current < 60_000) {
        debugAttendanceLoader('loadOverviewData.skipped.cooldown', { initial, force });
        return;
      }
      try {
        debugAttendanceLoader('loadOverviewData.start', { initial, force });
        initial ? setLoading(true) : setTabLoading(true);
        // All four reads start together: the overview used to be awaited first and
        // only then were today's numbers requested, so the cards waited for both in turn.
        // Today's numbers are optional (a role may not see every part).
        const today = todayDateKey();
        const [overviewRes, studentToday, staffToday, pendingLeavesRes] = await Promise.all([
          apiService.getAttendanceOverview(),
          apiService.getStudentAttendanceDashboardSummary({ school_id: effectiveSchoolId, date: today }).catch(() => null),
          apiService.getStaffAttendanceDashboard({ school_id: effectiveSchoolId, date_from: today, date_to: today }).catch(() => null),
          apiService.listAttendanceLeaves({ school_id: effectiveSchoolId, status: 'pending' }).catch(() => null),
        ]);
        const normalizedOverview: AttendanceOverview | null = normalizeOverview(overviewRes.data);
        setOverview(normalizedOverview);
        if (normalizedOverview) {
          setNotifications(normalizedOverview.notifications);
          setHolidays(normalizedOverview.holidays);
        }
        const staffSummary = staffToday?.data || {};
        const staffPresent = Number(staffSummary.present_count || 0) + Number(staffSummary.late_count || 0) + Number(staffSummary.half_day_count || 0);
        const staffAbsent = Number(staffSummary.absent_count || 0);
        setOverviewToday({
          studentPresent: Number(studentToday?.data?.present_count || 0) + Number(studentToday?.data?.late_count || 0),
          studentAbsent: Number(studentToday?.data?.absent_count || 0),
          studentTotal: Number(studentToday?.data?.total_count || 0),
          staffPresent,
          staffAbsent,
          staffMarked: staffPresent + staffAbsent,
          pendingLeaves: pendingLeavesRes ? toArray<AttendanceLeave>(pendingLeavesRes.data).length : null,
        });
        lastOverviewRefreshAtRef.current = Date.now();
        overviewPendingRefreshRef.current = false;
        setLoadedTabs((current) => ({ ...current, overview: true }));
      } catch (error: any) {
        console.error('Failed to load attendance module', error);
        setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load the attendance module.') });
      } finally {
        debugAttendanceLoader('loadOverviewData.end', { initial, force });
        initial ? setLoading(false) : setTabLoading(false);
      }
    })().finally(() => {
      overviewRefreshInFlightRef.current = null;
    });
    overviewRefreshInFlightRef.current = refreshPromise;
    return refreshPromise;
  };

  useEffect(() => {
    const hashValue = location.hash.replace('#', '').trim();
    if (!hashValue) return;
    const nextTab = visibleTabs.find((tab) => tab.key === hashValue);
    if (nextTab) {
      setActiveTab(nextTab.key);
    }
  }, [location.hash, visibleTabs]);

  useEffect(() => {
    if (visibleTabs.some((tab) => tab.key === activeTab)) return;
    if (visibleTabs[0]?.key) {
      setActiveTab(visibleTabs[0].key);
    }
  }, [activeTab, visibleTabs]);

  useEffect(() => {
    if (!isTeacherSelfView || leaveForm.staff_member_id || !staffMembers.length) return;
    setLeaveForm((current) => ({ ...current, staff_member_id: String(staffMembers[0].id) }));
  }, [isTeacherSelfView, leaveForm.staff_member_id, staffMembers]);

  const loadStudentTab = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadStudentTab.skipped.auth_not_ready');
      return;
    }
    try {
      debugAttendanceLoader('loadStudentTab.start');
      setTabLoading(true);
      await loadStudentResources();
      setLoadedTabs((current) => ({ ...current, student: true }));
    } catch (error: any) {
      if (isRequestCanceled(error)) {
        debugAttendanceLoader('loadStudentTab.canceled');
        return;
      }
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load student attendance.') });
    } finally {
      debugAttendanceLoader('loadStudentTab.end');
      setLoading(false);
      setTabLoading(false);
    }
  };

  const loadStaffTab = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadStaffTab.skipped.auth_not_ready');
      return;
    }
    if (staffTabLoadInFlightRef.current) {
      debugAttendanceLoader('loadStaffTab.reused_inflight');
      return staffTabLoadInFlightRef.current;
    }
    const loadPromise = (async () => {
      try {
        debugAttendanceLoader('loadStaffTab.start');
        setTabLoading(true);
        const [staffRes, approvedLeavesRes] = await Promise.all([
          apiService.listAttendanceStaff({ school_id: effectiveSchoolId, limit: 200 }),
          apiService.listAttendanceLeaves({ school_id: effectiveSchoolId, status: 'approved' }).catch(() => ({ data: [] })),
        ]);
        setStaffMembers(toArray<AttendanceStaff>(staffRes.data));
        setStaffApprovedLeaves(toArray<AttendanceLeave>(approvedLeavesRes.data));
        if (staffFilters.department) {
          void loadStaffMarking();
        }
        setLoadedTabs((current) => ({ ...current, staff: true }));
      } catch (error: any) {
        if (isRequestCanceled(error)) {
          debugAttendanceLoader('loadStaffTab.canceled');
          return;
        }
        setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load staff attendance.') });
      } finally {
        debugAttendanceLoader('loadStaffTab.end');
        setLoading(false);
        setTabLoading(false);
      }
    })().finally(() => {
      staffTabLoadInFlightRef.current = null;
    });
    staffTabLoadInFlightRef.current = loadPromise;
    return loadPromise;
  };

  const refreshApprovedStaffLeaves = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('refreshApprovedStaffLeaves.skipped.auth_not_ready');
      return;
    }
    try {
      const response = await apiService.listAttendanceLeaves({ school_id: effectiveSchoolId, status: 'approved' });
      setStaffApprovedLeaves(toArray<AttendanceLeave>(response.data));
    } catch {
      // Keep existing approved leave data if refresh fails.
    }
  };

  const refreshStaffLeaveViews = async () => {
    await refreshApprovedStaffLeaves();

    if (isStaffTabVisible) {
      await loadStaffCalendarRecords();
      if (staffFilters.department) {
        await loadStaffMarking();
      }
    }
  };

  const loadLeavesTab = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadLeavesTab.skipped.auth_not_ready');
      return;
    }
    try {
      debugAttendanceLoader('loadLeavesTab.start');
      setTabLoading(true);
      const [leavesRes, staffRes] = await Promise.all([
        apiService.listAttendanceLeaves({ school_id: effectiveSchoolId }),
        staffMembers.length ? Promise.resolve({ data: staffMembers }) : apiService.listAttendanceStaff({ school_id: effectiveSchoolId, limit: 200 }),
      ]);
      setLeaves(toArray<AttendanceLeave>(leavesRes.data));
      setStaffMembers(toArray<AttendanceStaff>(staffRes.data));
      setLoadedTabs((current) => ({ ...current, leaves: true }));
    } catch (error: any) {
      if (isRequestCanceled(error)) {
        debugAttendanceLoader('loadLeavesTab.canceled');
        return;
      }
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load leave requests.') });
    } finally {
      debugAttendanceLoader('loadLeavesTab.end');
      setLoading(false);
      setTabLoading(false);
    }
  };

  useEffect(() => {
    if (!canRunAttendanceRequests) return;
    if (tabLoading || loadedTabs[activeTab] || tabAutoLoadDone[activeTab]) return;
    setTabAutoLoadDone((current) => ({ ...current, [activeTab]: true }));
    if (activeTab === 'overview') {
      debugAttendanceLoader('effect.autoload.overview');
      void loadOverviewData({ initial: true, force: true });
      return;
    }
    if (activeTab === 'student') {
      debugAttendanceLoader('effect.autoload.student');
      void loadStudentTab();
      return;
    }
    if (activeTab === 'staff') {
      debugAttendanceLoader('effect.autoload.staff');
      void loadStaffTab();
      return;
    }
    if (activeTab === 'leaves') {
      debugAttendanceLoader('effect.autoload.leaves');
      void loadLeavesTab();
      return;
    }
    if (activeTab === 'reports') {
      debugAttendanceLoader('effect.autoload.reports');
      setLoadedTabs((current) => ({ ...current, [activeTab]: true }));
      setLoading(false);
    }
  }, [activeTab, loading, loadedTabs, tabLoading, tabAutoLoadDone, canRunAttendanceRequests]);

  useEffect(() => {
    if (!loading) return;
    if (authLoading || !authInitialized) return;

    if (!visibleTabs.length) {
      debugAttendanceLoader('effect.loading_recovery.no_visible_tabs');
      setLoading(false);
      return;
    }

    if (!visibleTabs.some((tab) => tab.key === activeTab)) {
      debugAttendanceLoader('effect.loading_recovery.waiting_for_visible_tab');
      return;
    }

    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('effect.loading_recovery.auth_settled_without_session');
      setLoading(false);
      return;
    }

    if (loadedTabs[activeTab]) {
      debugAttendanceLoader('effect.loading_recovery.active_tab_loaded');
      setLoading(false);
      return;
    }

    if (activeTab === 'reports') {
      debugAttendanceLoader('effect.loading_recovery.reports');
      setLoading(false);
    }
  }, [
    activeTab,
    authInitialized,
    authLoading,
    canRunAttendanceRequests,
    loadedTabs,
    loading,
    visibleTabs,
  ]);

  useEffect(() => {
    if (!isOverviewTabVisible) return;
    if (!loadedTabs.overview || overviewPendingRefreshRef.current) {
      debugAttendanceLoader('effect.overview.visible_refresh', {
        loaded: loadedTabs.overview,
        pendingRefresh: overviewPendingRefreshRef.current,
      });
      void loadOverviewData({ initial: !loadedTabs.overview, force: overviewPendingRefreshRef.current });
    }
  }, [isOverviewTabVisible, loadedTabs.overview]);

  useEffect(() => {
    if (staffFilters.department) {
      loadStaffMarking();
    }
  }, [staffFilters.department, staffFilters.date]);

  useEffect(() => {
    if (!isStaffTabVisible) return;
    debugAttendanceLoader('effect.staff.records');
    void loadStaffRecords();
  }, [
    isStaffTabVisible,
    staffFilters.recordDepartment,
    staffFilters.recordStaffName,
    staffFilters.recordDate,
    staffFilters.dashboardDepartment,
    staffFilters.dashboardDate,
  ]);

  useEffect(() => {
    if (!isStaffTabVisible) return;
    debugAttendanceLoader('effect.staff.calendar');
    void loadStaffCalendarRecords();
  }, [
    isStaffTabVisible,
    staffFilters.department,
    staffFilters.date,
  ]);

  useEffect(() => {
    if (activeTab !== 'reports') return;
    if (managedBatches.length) return;
    debugAttendanceLoader('effect.reports.managed_batches');
    void refreshManagedBatches({ force: false });
  }, [activeTab, managedBatches.length]);

  const selectedReportBatchNames = useMemo(
    () => parseCommaSeparatedValues(reportFilters.batch_names),
    [reportFilters.batch_names]
  );

  const batchOptions = managedBatchOptions;

  const toggleReportBatchName = (batchName: string) => {
    const currentSelections = parseCommaSeparatedValues(reportFilters.batch_names);
    const nextSelections = currentSelections.includes(batchName)
      ? currentSelections.filter((item) => item !== batchName)
      : [...currentSelections, batchName];
    setReportFilters((current) => ({
      ...current,
      batch_names: nextSelections.join(', '),
    }));
  };

  const addReportBatchName = (batchName: string) => {
    if (!batchName) return;
    const currentSelections = parseCommaSeparatedValues(reportFilters.batch_names);
    if (currentSelections.includes(batchName)) {
      setReportBatchPicker('');
      return;
    }
    setReportFilters((current) => ({
      ...current,
      batch_names: [...currentSelections, batchName].join(', '),
    }));
    setReportBatchPicker('');
  };

  const departmentOptions = useMemo(() => {
    const staffDepartmentOptions = getUniqueDepartmentOptions(
      staffMembers.map((member) => member.department)
    );
    if (staffDepartmentOptions.length) {
      return staffDepartmentOptions;
    }
    return getUniqueDepartmentOptions(toArray<string>(overview?.department_options));
  }, [overview?.department_options, staffMembers]);

  const departmentSummary = toArray<{ department: string; present: number; absent: number; late: number; half_day: number }>(
    (staffDashboard as any)?.department_summary
  );
  const staffDepartmentWiseSummary = useMemo(
    () =>
      departmentSummary.map((summary) => ({
        ...summary,
        total:
          Number(summary.present || 0) +
          Number(summary.absent || 0) +
          Number(summary.late || 0) +
          Number(summary.half_day || 0),
      })),
    [departmentSummary]
  );

  const staffCalendar = useMemo(() => {
    const selectedMonthDate = parseCalendarDate(staffFilters.date) || new Date();
    const currentYear = selectedMonthDate.getFullYear();
    const currentMonth = selectedMonthDate.getMonth();
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const mapByDay = new Map<
      number,
      { status: string; present: number; absent: number; late: number; half_day: number; leave: number; total: number }
    >();

    const staffDepartmentMap = new Map(
      staffMembers.map((member) => [member.id, String(member.department || '').trim()])
    );
    const selectedDepartmentKey = normalizeDepartmentKey(staffFilters.department);

    const approvedLeavesSet = new Set<string>();

    staffApprovedLeaves.forEach((leave) => {
      if (leave.status !== 'approved') return;
      if (selectedDepartmentKey) {
        const leaveDepartment = staffDepartmentMap.get(leave.staff_member_id) || '';
        if (normalizeDepartmentKey(leaveDepartment) !== selectedDepartmentKey) return;
      }
      const fromDate = parseCalendarDate(leave.from_date);
      const toDate = parseCalendarDate(leave.to_date);
      if (!fromDate || !toDate) return;
      for (let dayCursor = new Date(fromDate); dayCursor <= toDate; dayCursor.setDate(dayCursor.getDate() + 1)) {
        if (dayCursor.getFullYear() !== currentYear || dayCursor.getMonth() !== currentMonth) continue;
        const key = `${leave.staff_member_id}-${dateToKeyFromDate(dayCursor)}`;
        approvedLeavesSet.add(key);
        const day = dayCursor.getDate();
        const current = mapByDay.get(day) || {
          status: 'leave',
          present: 0,
          absent: 0,
          late: 0,
          half_day: 0,
          leave: 0,
          total: 0,
        };
        current.leave += 1;
        current.total += 1;
        if (current.absent === 0 && current.present === 0 && current.late === 0 && current.half_day === 0) {
          current.status = 'leave';
        }
        mapByDay.set(day, current);
      }
    });

    staffCalendarRecords.forEach((record) => {
      const dt = parseCalendarDate(record.date);
      if (!dt) return;
      if (dt.getFullYear() !== currentYear || dt.getMonth() !== currentMonth) return;

      const key = `${record.staff_member_id}-${dateToKeyFromDate(dt)}`;
      if (approvedLeavesSet.has(key)) return;

      const day = dt.getDate();
      const current = mapByDay.get(day) || {
        status: record.status,
        present: 0,
        absent: 0,
        late: 0,
        half_day: 0,
        leave: 0,
        total: 0,
      };

      if (record.status === 'present') current.present += 1;
      if (record.status === 'absent') current.absent += 1;
      if (record.status === 'late') current.late += 1;
      if (record.status === 'half_day') current.half_day += 1;
      current.total += 1;

      mapByDay.set(day, current);
    });

    for (const current of mapByDay.values()) {
      if (current.absent > 0) current.status = 'absent';
      else if (current.late > 0) current.status = 'late';
      else if (current.half_day > 0) current.status = 'half_day';
      else if (current.present > 0) current.status = 'present';
      else if (current.leave > 0) current.status = 'leave';
      else current.status = null;
    }

    return Array.from({ length: daysInMonth }, (_, idx) => {
      const day = idx + 1;
      const summary = mapByDay.get(day);
      return {
        id: day,
        day,
        status: summary?.status || null,
        total: summary?.total || 0,
        present: summary?.present || 0,
        absent: summary?.absent || 0,
        late: summary?.late || 0,
        half_day: summary?.half_day || 0,
        leave: summary?.leave || 0,
      };
    });
  }, [staffApprovedLeaves, staffCalendarRecords, staffFilters.department, staffFilters.date, staffMembers]);

  const staffCalendarMarkedDates = useMemo(() => {
    const selectedMonthDate = parseCalendarDate(staffFilters.date) || new Date();
    const currentYear = selectedMonthDate.getFullYear();
    const currentMonth = selectedMonthDate.getMonth();
    const uniqueDates = new Map<string, string>();

    staffCalendarRecords.forEach((record) => {
      const dt = parseCalendarDate(record.date);
      if (!dt) return;
      if (dt.getFullYear() !== currentYear || dt.getMonth() !== currentMonth) return;
      const key = toDateKey(record.date);
      if (!key) return;
      uniqueDates.set(
        key,
        dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
      );
    });

    const staffDepartmentMap = new Map(
      staffMembers.map((member) => [member.id, String(member.department || '').trim()])
    );
    const selectedDepartmentKey = normalizeDepartmentKey(staffFilters.department);
    staffApprovedLeaves.forEach((leave) => {
      if (leave.status !== 'approved') return;
      if (selectedDepartmentKey) {
        const leaveDepartment = staffDepartmentMap.get(leave.staff_member_id) || '';
        if (normalizeDepartmentKey(leaveDepartment) !== selectedDepartmentKey) return;
      }
      const fromDate = parseCalendarDate(leave.from_date);
      const toDate = parseCalendarDate(leave.to_date);
      if (!fromDate || !toDate) return;
      for (let dayCursor = new Date(fromDate); dayCursor <= toDate; dayCursor.setDate(dayCursor.getDate() + 1)) {
        if (dayCursor.getFullYear() !== currentYear || dayCursor.getMonth() !== currentMonth) continue;
        const key = dateToKeyFromDate(dayCursor);
        uniqueDates.set(
          key,
          new Date(dayCursor).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
        );
      }
    });

    return Array.from(uniqueDates.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, label]) => label);
  }, [staffApprovedLeaves, staffCalendarRecords, staffFilters.department, staffFilters.date, staffMembers]);

  const staffCalendarMonthLabel = formatCalendarMonthLabel(staffFilters.date);
  const staffCalendarMonthInputValue = toMonthInputValue(staffFilters.date);

  const staffMonthlyApprovedLeaves = useMemo(() => {
    const selectedMonthDate = parseCalendarDate(staffFilters.date) || new Date();
    const currentYear = selectedMonthDate.getFullYear();
    const currentMonth = selectedMonthDate.getMonth();
    const selectedDepartmentKey = normalizeDepartmentKey(staffFilters.department);
    const staffDepartmentMap = new Map(
      staffMembers.map((member) => [member.id, String(member.department || '').trim()])
    );

    return staffApprovedLeaves.filter((leave) => {
      if (leave.status !== 'approved') return false;
      if (selectedDepartmentKey) {
        const leaveDepartment = staffDepartmentMap.get(leave.staff_member_id) || '';
        if (normalizeDepartmentKey(leaveDepartment) !== selectedDepartmentKey) return false;
      }
      const fromDate = parseCalendarDate(leave.from_date);
      const toDate = parseCalendarDate(leave.to_date);
      if (!fromDate || !toDate) return false;

      return (
        (fromDate.getFullYear() === currentYear && fromDate.getMonth() === currentMonth) ||
        (toDate.getFullYear() === currentYear && toDate.getMonth() === currentMonth) ||
        (fromDate < new Date(currentYear, currentMonth, 1) &&
          toDate > new Date(currentYear, currentMonth + 1, 0))
      );
    });
  }, [staffApprovedLeaves, staffFilters.date, staffFilters.department, staffMembers]);

  const staffMonthlyApprovedLeaveSummary = useMemo(() => {
    const selectedMonthDate = parseCalendarDate(staffFilters.date) || new Date();
    const monthStart = new Date(selectedMonthDate.getFullYear(), selectedMonthDate.getMonth(), 1);
    const monthEnd = new Date(selectedMonthDate.getFullYear(), selectedMonthDate.getMonth() + 1, 0);

    return staffMonthlyApprovedLeaves.map((leave) => {
      const fromDate = parseCalendarDate(leave.from_date);
      const toDate = parseCalendarDate(leave.to_date);

      if (!fromDate || !toDate) {
        return {
          ...leave,
          leaveDaysInMonth: 0,
        };
      }

      const effectiveStart = fromDate > monthStart ? fromDate : monthStart;
      const effectiveEnd = toDate < monthEnd ? toDate : monthEnd;
      const millisPerDay = 24 * 60 * 60 * 1000;
      const leaveDaysInMonth =
        effectiveEnd >= effectiveStart
          ? Math.floor((effectiveEnd.getTime() - effectiveStart.getTime()) / millisPerDay) + 1
          : 0;

      return {
        ...leave,
        leaveDaysInMonth,
      };
    });
  }, [staffMonthlyApprovedLeaves, staffFilters.date]);

  const markStaffDepartmentOptions = useMemo(() => {
    const filteredStaff = staffMembers.filter((member) => {
      if (staffFilters.staffType === 'teaching') return isTeachingStaffMember(member);
      if (staffFilters.staffType === 'non_teaching') return !isTeachingStaffMember(member);
      return true;
    });

    const filteredDepartments = getUniqueDepartmentOptions(
      filteredStaff.map((member) => member.department)
    );

    return filteredDepartments.length ? filteredDepartments : departmentOptions;
  }, [departmentOptions, staffFilters.staffType, staffMembers]);

  useEffect(() => {
    if (!departmentOptions.length) return;
    setStaffFilters((current) => {
      if (!current.department) {
        return current;
      }
      if (departmentOptions.includes(current.department)) {
        return current;
      }
      return {
        ...current,
        department: '',
      };
    });
  }, [departmentOptions]);

  useEffect(() => {
    if (!markStaffDepartmentOptions.length) return;
    setStaffFilters((current) => {
      if (!current.department) {
        return current;
      }
      if (markStaffDepartmentOptions.includes(current.department)) {
        return current;
      }
      return {
        ...current,
        department: '',
      };
    });
  }, [markStaffDepartmentOptions]);

  const loadStaffMarking = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadStaffMarking.skipped.auth_not_ready');
      return;
    }
    if (!staffFilters.department) return;
    try {
      const response = await apiService.getStaffAttendanceMarking({
        date: staffFilters.date,
        department: staffFilters.department,
        search: staffFilters.search || undefined,
        school_id: effectiveSchoolId,
      });
      const payload = response.data;
      if (!payload || typeof payload !== 'object') {
        setStaffMarking(null);
        return;
      }
      setStaffMarking({
        ...(payload as StaffAttendanceMarkingResponse),
        staff: toArray<StaffAttendanceMarkingRow>(
          (payload as StaffAttendanceMarkingResponse).staff
        ),
      });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load staff for marking.') });
    }
  };

  const loadStaffRecords = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadStaffRecords.skipped.auth_not_ready');
      return;
    }
    const requestKey = `${staffFilters.recordDepartment}|${staffFilters.recordStaffName}|${staffFilters.recordDate}|${staffFilters.dashboardDepartment}|${staffFilters.dashboardDate}`;
    staffRecordsRequestKeyRef.current = requestKey;
    try {
      debugAttendanceLoader('loadStaffRecords.start', { requestKey });
      const recordsRes = await apiService.listStaffAttendanceRecords({
        department: staffFilters.recordDepartment || undefined,
        staff_name: staffFilters.recordStaffName || undefined,
        date_from: staffFilters.recordDate || undefined,
        date_to: staffFilters.recordDate || undefined,
        limit: 200,
        school_id: effectiveSchoolId,
      });
      if (staffRecordsRequestKeyRef.current !== requestKey) return;
      const nextRecords = toArray<StaffAttendanceRecord>(recordsRes.data);
      setStaffRecords(nextRecords);
      if (!staffFilters.dashboardDate) {
        setStaffDashboard(null);
        return;
      }
      const dashboardRes = await apiService.getStaffAttendanceDashboard({
        school_id: effectiveSchoolId,
        department: staffFilters.dashboardDepartment || undefined,
        date_from: staffFilters.dashboardDate || undefined,
        date_to: staffFilters.dashboardDate || undefined,
      });
      if (staffRecordsRequestKeyRef.current !== requestKey) return;
      setStaffDashboard(normalizeStaffDashboard(dashboardRes.data, nextRecords));
    } catch (error: any) {
      if (isRequestCanceled(error)) {
        debugAttendanceLoader('loadStaffRecords.canceled', { requestKey });
        return;
      }
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not load staff attendance records.') });
    } finally {
      debugAttendanceLoader('loadStaffRecords.end', { requestKey });
    }
  };

  const loadStaffCalendarRecords = async () => {
    if (!canRunAttendanceRequests) {
      debugAttendanceLoader('loadStaffCalendarRecords.skipped.auth_not_ready');
      return;
    }
    try {
      debugAttendanceLoader('loadStaffCalendarRecords.start');
      const monthRange = getMonthRange(staffFilters.date);
      // A month of staff attendance is more than one page (e.g. 67 staff x 30 days); read every page.
      const monthRecords = await collectAllPages<StaffAttendanceRecord>(async (skip, limit) =>
        toArray<StaffAttendanceRecord>(
          (
            await apiService.listStaffAttendanceRecords({
              school_id: effectiveSchoolId,
              department: staffFilters.department || undefined,
              date_from: monthRange.from || undefined,
              date_to: monthRange.to || undefined,
              skip,
              limit,
            })
          ).data,
        ),
      );
      setStaffCalendarRecords(monthRecords);
    } catch {
      setStaffCalendarRecords([]);
    } finally {
      debugAttendanceLoader('loadStaffCalendarRecords.end');
    }
  };

  const refreshStudentTabViews = async (options?: { includeOverview?: boolean; forceOverview?: boolean }) => {
    setStudentPanelRefreshToken((current) => current + 1);
    if (options?.includeOverview) {
      await loadOverviewData({ force: options.forceOverview });
    }
  };

  const refreshStaffTabViews = async (options?: { includeOverview?: boolean; forceOverview?: boolean }) => {
    if (isStaffTabVisible) {
      await loadStaffRecords();
      await loadStaffCalendarRecords();
    }
    if (options?.includeOverview) {
      await loadOverviewData({ force: options.forceOverview });
    }
  };

  const handleSaveStaffAttendance = async () => {
    if (!staffMarking || !staffMarking.staff.length) return;
    setStaffSaving(true);
    try {
      // marked_by is left out on purpose: the server records the signed-in user's name.
      await apiService.saveStaffAttendance({
        date: staffFilters.date,
        entries: staffMarking.staff.map((item) => ({
          staff_member_id: item.staff_member_id,
          status: item.status,
          check_in: item.check_in,
          check_out: item.check_out,
        })),
      });
      setAlert({ type: 'success', message: 'Staff attendance saved.' });
      await refreshStaffTabViews({ includeOverview: true, forceOverview: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not save staff attendance.') });
    } finally {
      setStaffSaving(false);
    }
  };

  const handleCreateHoliday = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      await apiService.createAttendanceHoliday({
        ...holidayForm,
        holiday_date: holidayForm.holiday_date,
        description: holidayForm.description || undefined,
      });
      setHolidayForm(initialHolidayForm);
      setAlert({ type: 'success', message: 'Holiday added.' });
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: error?.response?.data?.detail || 'Could not add the holiday.' });
    }
  };

  const handleCreateLeave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!leaveForm.from_date || !leaveForm.to_date) {
      setAlert({ type: 'error', message: 'Please choose both a start date and an end date.' });
      return;
    }
    if (leaveForm.from_date > leaveForm.to_date) {
      setAlert({ type: 'error', message: 'The end date cannot be before the start date.' });
      return;
    }
    try {
      await apiService.createAttendanceLeave({
        staff_member_id: String(leaveForm.staff_member_id).trim(),
        leave_type: leaveForm.leave_type,
        from_date: leaveForm.from_date,
        to_date: leaveForm.to_date,
        reason: leaveForm.reason || undefined,
      });
      setLeaveForm(initialLeaveForm);
      setAlert({ type: 'success', message: 'Leave application submitted.' });
      const response = await apiService.listAttendanceLeaves({ school_id: effectiveSchoolId });
      setLeaves(toArray<AttendanceLeave>(response.data));
      await refreshStaffLeaveViews();
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: error?.response?.data?.detail || 'Could not submit the leave application.' });
    }
  };

  const handleLeaveDecision = async (leaveId: number, nextStatus: AttendanceLeaveStatus) => {
    try {
      // The approver is taken from the signed-in user on the server. Sending a name here
      // ("HR Admin") broke every approval: the column stores a profile id.
      await apiService.decideAttendanceLeave(leaveId, {
        status: nextStatus === 'approved' ? 'approved' : 'rejected',
      });
      setAlert({ type: 'success', message: `Leave ${nextStatus}.` });
      const response = await apiService.listAttendanceLeaves({ school_id: effectiveSchoolId });
      setLeaves(toArray<AttendanceLeave>(response.data));
      await refreshStaffLeaveViews();
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: error?.response?.data?.detail || 'Could not save the leave decision.' });
    }
  };

  const handleDeleteNotification = async (notificationId: number) => {
    if (!window.confirm('Delete this notification?')) return;
    try {
      await apiService.deleteAttendanceNotification(notificationId);
      setAlert({ type: 'success', message: 'Notification deleted.' });
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the notification.') });
    }
  };

  const handleDeleteHoliday = async (holidayId: number) => {
    if (!window.confirm('Delete this holiday?')) return;
    try {
      await apiService.deleteAttendanceHoliday(holidayId);
      setAlert({ type: 'success', message: 'Holiday deleted.' });
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the holiday.') });
    }
  };

  const handleDeleteStaffRecord = async (recordId: number) => {
    if (!window.confirm('Delete this staff attendance record?')) return;
    try {
      await apiService.deleteStaffAttendanceRecord(recordId);
      setAlert({ type: 'success', message: 'Staff attendance record deleted.' });
      await refreshStaffTabViews({ includeOverview: true, forceOverview: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the staff attendance record.') });
    }
  };

  const handleDeleteLeave = async (leaveId: number) => {
    if (!window.confirm('Delete this leave request?')) return;
    try {
      await apiService.deleteAttendanceLeave(leaveId);
      setAlert({ type: 'success', message: 'Leave request deleted.' });
      const response = await apiService.listAttendanceLeaves({ school_id: effectiveSchoolId });
      setLeaves(toArray<AttendanceLeave>(response.data));
      await refreshStaffLeaveViews();
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the leave request.') });
    }
  };

  const handleDeleteAllNotifications = async () => {
    if (!window.confirm(`${isPlatformSuperAdmin ? 'Delete' : 'Request delete for'} all attendance notifications?`)) return;
    try {
      const response = await apiService.deleteAllAttendanceNotifications();
      if (response.data?.mode === 'approval_required') {
        setAlert({ type: 'info', message: response.data?.message || 'Request to delete all notifications sent for approval.' });
        return;
      }
      setAlert({ type: 'success', message: 'All notifications deleted.' });
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the notifications.') });
    }
  };

  const handleDeleteAllHolidays = async () => {
    if (!window.confirm(`${isPlatformSuperAdmin ? 'Delete' : 'Request delete for'} all holidays?`)) return;
    try {
      const response = await apiService.deleteAllAttendanceHolidays();
      if (response.data?.mode === 'approval_required') {
        setAlert({ type: 'info', message: response.data?.message || 'Request to delete all holidays sent for approval.' });
        return;
      }
      setAlert({ type: 'success', message: 'All holidays deleted.' });
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the holidays.') });
    }
  };

  const handleDeleteAllStaffRecords = async () => {
    if (!window.confirm(isPlatformSuperAdmin ? 'Delete every staff attendance record that matches the current filters?' : 'Send a request to delete every staff attendance record that matches the current filters? A Super Admin must approve it.')) return;
    try {
      const response = await apiService.deleteAllStaffAttendanceRecords({
        school_id: effectiveSchoolId,
        department: staffFilters.recordDepartment || undefined,
        staff_name: staffFilters.recordStaffName || undefined,
        date_from: staffFilters.recordDate || undefined,
        date_to: staffFilters.recordDate || undefined,
      });
      if (response.data?.mode === 'approval_required') {
        setAlert({ type: 'info', message: response.data?.message || 'Delete request sent for Super Admin approval.' });
        return;
      }
      setAlert({ type: 'success', message: 'Matching staff attendance records deleted.' });
      await refreshStaffTabViews({ includeOverview: true, forceOverview: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the staff attendance records.') });
    }
  };

  const handleDeleteAllLeaves = async () => {
    if (!window.confirm(`${isPlatformSuperAdmin ? 'Delete' : 'Request delete for'} all leave requests?`)) return;
    try {
      const response = await apiService.deleteAllAttendanceLeaves({ school_id: effectiveSchoolId });
      if (response.data?.mode === 'approval_required') {
        setAlert({ type: 'info', message: response.data?.message || 'Request to delete all leave requests sent for approval.' });
        return;
      }
      setAlert({ type: 'success', message: 'All leave requests deleted.' });
      const leavesResponse = await apiService.listAttendanceLeaves({ school_id: effectiveSchoolId });
      setLeaves(toArray<AttendanceLeave>(leavesResponse.data));
      await refreshStaffLeaveViews();
      await loadOverviewData({ force: true });
    } catch (error: any) {
      setAlert({ type: 'error', message: getApiErrorMessage(error, 'Could not delete the leave requests.') });
    }
  };

  const handleRunReport = async () => {
    setReportLoading(true);
    try {
      const response = await apiService.getAttendanceReportData({
        report_type: reportFilters.report_type,
        school_id: effectiveSchoolId,
        batch_names: reportFilters.batch_names || undefined,
        department: reportFilters.department || undefined,
        date_from: reportFilters.date_from || undefined,
        date_to: reportFilters.date_to || undefined,
      });
      const report = response.data;
      if (!report || typeof report !== 'object') {
        setReportData(null);
        return;
      }
      setReportData({
        ...(report as AttendanceReportResponse),
        rows: toArray((report as AttendanceReportResponse).rows),
      });
    } catch (error: any) {
      setAlert({ type: 'error', message: error?.response?.data?.detail || 'Could not run the report.' });
    } finally {
      setReportLoading(false);
    }
  };

  const downloadBlob = (blob: Blob, filename: string = 'download') => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportReport = async (format: 'excel' | 'pdf' | 'csv') => {
    setExportingFormat(format);
    try {
      const response = await apiService.exportAttendanceReport({
        report_type: reportFilters.report_type,
        export_format: format,
        school_id: effectiveSchoolId,
        batch_names: reportFilters.batch_names || undefined,
        department: reportFilters.department || undefined,
        date_from: reportFilters.date_from || undefined,
        date_to: reportFilters.date_to || undefined,
      });
      const extension = format === 'excel' ? 'xlsx' : format;
      downloadBlob(response.data, `attendance-${reportFilters.report_type}.${extension}`);
    } catch (error: any) {
      setAlert({ type: 'error', message: error?.response?.data?.detail || 'Could not export the report.' });
    } finally {
      setExportingFormat('');
    }
  };

  const selectWrapClass = 'relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-100';
  const selectClass = 'w-full cursor-pointer appearance-none bg-transparent px-4 py-3 pr-12 text-sm font-medium text-slate-800 outline-none';
  const chevronClass = 'pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-center text-indigo-500';
  const pendingLeaveCount = overviewToday.pendingLeaves ?? leaves.filter((item) => item.status === 'pending').length;
  const staffCalendarLeadingBlanks = monthLeadingBlankDays(staffFilters.date);
  const staffMarkingRows = staffMarking?.staff || [];
  const staffMarkingCounts = {
    total: staffMarkingRows.length,
    present: staffMarkingRows.filter((row) => row.status === 'present').length,
    absent: staffMarkingRows.filter((row) => row.status === 'absent').length,
    late: staffMarkingRows.filter((row) => row.status === 'late').length,
    halfDay: staffMarkingRows.filter((row) => row.status === 'half_day').length,
  };
  const leaveStatusPill = (status: string) =>
    status === 'approved'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : status === 'rejected'
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : 'border-amber-200 bg-amber-50 text-amber-700';
  const updateStaffRow = (staffMemberId: string | number, patch: Partial<StaffAttendanceMarkingRow>) =>
    setStaffMarking((current) =>
      current
        ? {
            ...current,
            staff: current.staff.map((row) => (row.staff_member_id === staffMemberId ? { ...row, ...patch } : row)),
          }
        : current
    );
  const reportColumns = reportData?.rows.length
    ? Object.keys(reportData.rows[0].values).filter((column) => column !== 'row_type')
    : [];

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50/60 via-slate-50 to-sky-50/40">
      <main className="mx-auto max-w-[1550px] space-y-6 p-3 sm:p-4 md:p-6 xl:p-8">
        <section className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-indigo-700 via-sky-700 to-cyan-600 p-6 text-white shadow-lg md:p-8">
          <UserCheck className="pointer-events-none absolute -right-6 -top-6 h-40 w-40 text-white/10" />
          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-sky-100">Admin Office</p>
              <h1 className="mt-2 text-3xl font-bold md:text-4xl">
                {isTeacherSelfView ? 'My Attendance' : 'Attendance Management'}
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-sky-50/90 md:text-base">
                {isTeacherSelfView
                  ? 'Mark your class attendance, see your own attendance history and apply for leave.'
                  : 'Mark student and staff attendance, handle leave requests and download reports in one place.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <HeroMetric label="Students" value={overview ? `${overview.student_count || 0}` : '—'} />
              <HeroMetric label="Staff" value={overview ? `${overview.staff_count || 0}` : '—'} />
              {canViewStudentTab && activeTab !== 'student' ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('student')}
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 shadow-sm transition hover:bg-indigo-50"
                >
                  <ClipboardCheck className="h-4 w-4" />
                  Mark Attendance
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <nav className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200/70 bg-white p-1.5 shadow-sm">
          {visibleTabs.map((tab) => {
            const TabIcon = tab.icon;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                  activeTab === tab.key
                    ? 'bg-gradient-to-r from-indigo-600 to-sky-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-700'
                }`}
              >
                <TabIcon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>

        {alert ? <Alert message={alert.message} type={alert.type} onClose={() => setAlert(null)} /> : null}

        {loading || tabLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-28 animate-pulse rounded-2xl bg-white shadow-sm" />
            ))}
          </div>
        ) : null}

        {!isTeacherSelfView && activeTab === 'overview' && !loading ? (
          <div className="grid gap-6">
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Students present today" value={`${overviewToday.studentPresent}`} hint={`${overviewToday.studentAbsent} absent · subject-wise entries`} icon={GraduationCap} tone="emerald" />
              <StatCard label="Staff present today" value={`${overviewToday.staffPresent}`} hint={`${overviewToday.staffAbsent} absent · ${overviewToday.staffMarked} of ${overview?.staff_count || 0} marked`} icon={Briefcase} tone="sky" />
              <StatCard label="Pending leaves" value={`${pendingLeaveCount}`} hint="Waiting for approval" icon={Plane} tone="amber" />
              <StatCard label="Holidays" value={`${holidays.length}`} hint={`${overview?.department_options?.length || 0} departments`} icon={CalendarDays} tone="violet" />
            </section>

            <section className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
              <div className={sectionClass}>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <SectionTitle icon={Bell} title="Recent Notifications" subtitle="Absences, leave requests and decisions." tone="from-indigo-500 to-sky-500" />
                  {notifications.length ? (
                    <button type="button" onClick={handleDeleteAllNotifications} className={deleteAllButtonClass}>
                      {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
                    </button>
                  ) : null}
                </div>
                <div className="mt-5 space-y-3">
                  {notifications.map((item) => (
                    <div key={item.id} className="flex items-start justify-between gap-4 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 rounded-full bg-indigo-100 p-1.5 text-indigo-600"><Bell className="h-3.5 w-3.5" /></span>
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{item.message}</p>
                          <p className="mt-1 text-xs text-slate-500">{statusLabel(item.notification_type)} · {formatDate(item.created_at)}</p>
                        </div>
                      </div>
                      <button type="button" onClick={() => handleDeleteNotification(item.id)} className={deleteButtonClass}>
                        Delete
                      </button>
                    </div>
                  ))}
                  {!notifications.length ? (
                    <EmptyState icon={Bell} title="No notifications" text="New absences and leave updates will show up here." />
                  ) : null}
                </div>
              </div>

              <div className={sectionClass}>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <SectionTitle icon={CalendarDays} title="Holiday Calendar" subtitle="Add holidays from the Staff Attendance tab." tone="from-violet-500 to-fuchsia-500" />
                  {holidays.length ? (
                    <button type="button" onClick={handleDeleteAllHolidays} className={deleteAllButtonClass}>
                      {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
                    </button>
                  ) : null}
                </div>
                <div className="mt-5 space-y-3">
                  {holidays.map((holiday) => (
                    <div key={holiday.id} className="flex items-start justify-between gap-3 rounded-2xl border border-violet-100 bg-violet-50/50 p-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{holiday.title}</p>
                        <p className="mt-1 text-xs font-medium text-violet-700">{formatDate(holiday.holiday_date)}</p>
                        {holiday.description ? <p className="mt-2 text-sm text-slate-600">{holiday.description}</p> : null}
                      </div>
                      <button type="button" onClick={() => handleDeleteHoliday(holiday.id)} className={deleteButtonClass}>
                        Delete
                      </button>
                    </div>
                  ))}
                  {!holidays.length ? (
                    <EmptyState icon={CalendarDays} title="No holidays yet" text="Holidays you add will be listed here." />
                  ) : null}
                </div>
              </div>
            </section>
          </div>
        ) : null}

        {activeTab === 'student' ? (
          <section className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
            <MarkStudentAttendance
              students={students}
              managedBatches={managedBatches}
              subjects={subjects}
              managedBatchOptions={managedBatchOptions}
              managedClassOptions={managedClassOptions}
              onAlert={setAlert}
              onAttendanceSaved={() => refreshStudentTabViews({ includeOverview: true, forceOverview: true })}
            />

            <div className="grid min-w-0 gap-6">
              <StudentRecordsPanel
                isVisible={isStudentTabVisible}
                refreshToken={studentPanelRefreshToken}
                students={students}
                managedBatches={managedBatches}
                managedBatchOptions={managedBatchOptions}
                managedClassOptions={managedClassOptions}
                onAlert={setAlert}
                onRefresh={() => refreshStudentTabViews({ includeOverview: true, forceOverview: true })}
                isPlatformSuperAdmin={isPlatformSuperAdmin}
              />

              <div className={`${sectionClass} min-w-0`}>
                <StudentDashboardPanel
                  isVisible={isStudentTabVisible}
                  refreshToken={studentPanelRefreshToken}
                  students={students}
                  managedBatchOptions={managedBatchOptions}
                  managedClassOptions={managedClassOptions}
                  onAlert={setAlert}
                />
              </div>
            </div>
          </section>
        ) : null}

        {activeTab === 'staff' ? (
          <section className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
            {!isTeacherSelfView ? (
              <div className={`${sectionClass} min-w-0`}>
                <SectionTitle icon={Briefcase} title="Mark Staff Attendance" subtitle="Daily attendance for teaching and non-teaching staff." tone="from-sky-500 to-cyan-500" />
                <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <label className={fieldLabelClass}>Date</label>
                    <input type="date" value={staffFilters.date} onChange={(e) => setStaffFilters({ ...staffFilters, date: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={fieldLabelClass}>Staff type</label>
                    <div className={selectWrapClass}>
                      <select
                        value={staffFilters.staffType}
                        onChange={(e) =>
                          setStaffFilters({
                            ...staffFilters,
                            staffType: e.target.value as 'all' | 'teaching' | 'non_teaching',
                            department: '',
                          })
                        }
                        className={selectClass}
                        style={{ backgroundImage: 'none' }}
                      >
                        <option value="all">All staff</option>
                        <option value="teaching">Teaching</option>
                        <option value="non_teaching">Non-teaching</option>
                      </select>
                      <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                    </div>
                  </div>
                  <div>
                    <label className={fieldLabelClass}>Department</label>
                    <div className={selectWrapClass}>
                      <select value={staffFilters.department} onChange={(e) => setStaffFilters({ ...staffFilters, department: e.target.value })} className={selectClass} style={{ backgroundImage: 'none' }}>
                        <option value="">Select department</option>
                        {markStaffDepartmentOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                      <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                    </div>
                  </div>
                  <div>
                    <label className={fieldLabelClass}>Search</label>
                    <input
                      value={staffFilters.search}
                      onChange={(e) => setStaffFilters({ ...staffFilters, search: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void loadStaffMarking();
                      }}
                      className={inputClass}
                      placeholder="Staff name or ID"
                    />
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={loadStaffMarking} disabled={!staffFilters.department} className={secondaryButtonClass}>
                    <Users className="h-4 w-4" />
                    Load Staff
                  </button>
                  {staffMarkingCounts.total ? (
                    <>
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Present: {staffMarkingCounts.present}</span>
                      <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700">Absent: {staffMarkingCounts.absent}</span>
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">Late: {staffMarkingCounts.late}</span>
                      <span className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-700">Half day: {staffMarkingCounts.halfDay}</span>
                    </>
                  ) : null}
                </div>

                <div className="mt-5 max-h-[26rem] overflow-auto rounded-2xl border border-slate-200">
                  <div className={`sticky top-0 z-10 grid min-w-[58rem] grid-cols-[0.8fr_1.2fr_1fr_1.4fr_0.75fr_0.75fr] gap-4 px-4 py-3 ${tableHeadClass}`}>
                    <span>Staff ID</span>
                    <span>Name</span>
                    <span>Department</span>
                    <span>Status</span>
                    <span>Check-in</span>
                    <span>Check-out</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {staffMarkingRows.length ? staffMarkingRows.map((member) => (
                      <div key={member.staff_member_id} className={`grid min-w-[58rem] grid-cols-[0.8fr_1.2fr_1fr_1.4fr_0.75fr_0.75fr] items-start gap-4 px-4 py-3 text-sm text-slate-700 ${member.is_on_approved_leave ? 'bg-sky-50/60' : ''}`}>
                        <span className="pt-1 font-mono text-xs text-slate-500">{member.staff_id}</span>
                        <span className="pt-1 font-medium text-slate-900">{member.staff_name}</span>
                        <div>
                          <p>{member.department || '—'}</p>
                          <p className="text-xs text-slate-500">{member.designation || 'Staff'}</p>
                          {member.is_on_approved_leave ? (
                            <p className="mt-1 inline-flex rounded-full border border-sky-200 bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                              On approved leave{member.leave_type ? ` · ${statusLabel(member.leave_type)}` : ''}
                            </p>
                          ) : null}
                          {member.is_on_approved_leave && member.leave_reason ? (
                            <p className="mt-1 text-xs text-sky-700">{member.leave_reason}</p>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(['present', 'absent', 'late', 'half_day'] as StaffAttendanceStatus[]).map((status) => (
                            <button
                              key={status}
                              type="button"
                              onClick={() => updateStaffRow(member.staff_member_id, { status })}
                              className={`${statusButtonBase} ${
                                member.status === status ? `${staffStatusClass(status)} shadow-sm` : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                              }`}
                            >
                              {statusLabel(status)}
                            </button>
                          ))}
                        </div>
                        <input
                          type="time"
                          value={member.check_in || ''}
                          onChange={(e) => updateStaffRow(member.staff_member_id, { check_in: e.target.value })}
                          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100"
                        />
                        <input
                          type="time"
                          value={member.check_out || ''}
                          onChange={(e) => updateStaffRow(member.staff_member_id, { check_out: e.target.value })}
                          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100"
                        />
                      </div>
                    )) : (
                      <EmptyState
                        icon={Users}
                        title={staffFilters.department ? 'No staff found' : 'Choose a department'}
                        text={staffFilters.department ? 'No active staff match this department and search.' : 'Pick a department above to load its staff for the selected date.'}
                      />
                    )}
                  </div>
                </div>

                <div className="mt-5 flex justify-end">
                  <button type="button" onClick={handleSaveStaffAttendance} disabled={staffSaving || !staffMarkingRows.length} className={primaryButtonClass}>
                    {staffSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {staffSaving ? 'Saving...' : 'Save Attendance'}
                  </button>
                </div>

                <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-b from-white to-sky-50/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-5 w-5 text-sky-600" />
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">Monthly Calendar</h3>
                        <p className="text-sm font-medium text-sky-700">{staffCalendarMonthLabel}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="month"
                        value={staffCalendarMonthInputValue}
                        onChange={(e) =>
                          setStaffFilters((current) => ({
                            ...current,
                            date: applyMonthInputValue(current.date, e.target.value),
                          }))
                        }
                        className={`${inputClass} min-w-[10rem] py-2`}
                      />
                      <div className="inline-flex overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                        <button
                          type="button"
                          onClick={() => setStaffFilters((current) => ({ ...current, date: shiftMonthValue(current.date, -1) }))}
                          className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-sky-50"
                        >
                          <ChevronLeft className="h-4 w-4" /> Prev
                        </button>
                        <button
                          type="button"
                          onClick={() => setStaffFilters((current) => ({ ...current, date: shiftMonthValue(current.date, 1) }))}
                          className="inline-flex items-center gap-1 border-l border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-sky-50"
                        >
                          Next <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {staffFilters.department ? `Department: ${staffFilters.department}` : 'All departments'}
                    {' · '}
                    {staffCalendarMarkedDates.length
                      ? `${staffCalendarMarkedDates.length} day${staffCalendarMarkedDates.length === 1 ? '' : 's'} with entries`
                      : 'No entries in this month'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full border border-emerald-200 bg-emerald-100 px-3 py-1 font-medium text-emerald-800">Present</span>
                    <span className="rounded-full border border-rose-200 bg-rose-100 px-3 py-1 font-medium text-rose-800">Absent</span>
                    <span className="rounded-full border border-amber-200 bg-amber-100 px-3 py-1 font-medium text-amber-800">Late</span>
                    <span className="rounded-full border border-orange-200 bg-orange-100 px-3 py-1 font-medium text-orange-800">Half day</span>
                    <span className="rounded-full border border-sky-200 bg-sky-100 px-3 py-1 font-medium text-sky-800">Approved leave</span>
                  </div>
                  <div className="mt-4 grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}
                  </div>
                  <div className="mt-1.5 grid grid-cols-7 gap-1.5">
                    {Array.from({ length: staffCalendarLeadingBlanks }, (_, index) => <div key={`blank-${index}`} />)}
                    {staffCalendar.map((record) => (
                      <div
                        key={record.id}
                        className={`rounded-xl border p-2 text-center text-xs transition ${staffCalendarShadeClass(record.status)}`}
                        title={record.total ? `${record.present} present, ${record.absent} absent, ${record.late} late, ${record.half_day} half day, ${record.leave} on leave` : 'No entry'}
                      >
                        <p className="text-sm font-semibold">{record.day}</p>
                        {record.total ? (
                          <p className="mt-0.5 text-[10px] font-medium opacity-80">
                            {record.present}P · {record.absent}A{record.leave ? ` · ${record.leave}L` : ''}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-[10px] opacity-50">—</p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 rounded-xl border border-sky-100 bg-white p-4">
                    <p className="text-sm font-semibold text-slate-900">Approved leaves this month ({staffMonthlyApprovedLeaves.length})</p>
                    <div className="mt-2 space-y-1.5 text-sm text-slate-600">
                      {staffMonthlyApprovedLeaveSummary.length ? (
                        staffMonthlyApprovedLeaveSummary.map((leave) => (
                          <p key={leave.id}>
                            <span className="font-medium text-slate-800">{leave.staff_name || 'Staff member'}</span>: {formatDate(leave.from_date)} to {formatDate(leave.to_date)} ({leave.leaveDaysInMonth} day{leave.leaveDaysInMonth === 1 ? '' : 's'} this month)
                          </p>
                        ))
                      ) : (
                        <p className="text-slate-500">No approved leave in this month for the selected department.</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid min-w-0 gap-6">
              <div className={`${sectionClass} min-w-0`}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <SectionTitle
                    icon={BarChart3}
                    title={isTeacherSelfView ? 'My Attendance Summary' : 'Staff Dashboard'}
                    subtitle={isTeacherSelfView ? 'Only your own attendance is shown.' : 'Department-wise summary for one day.'}
                    tone="from-violet-500 to-indigo-500"
                  />
                  <button type="button" onClick={loadStaffRecords} className={secondaryButtonClass}>
                    Refresh
                  </button>
                </div>
                <div className="mt-5 grid gap-4 md:grid-cols-2">
                  <div>
                    <label className={fieldLabelClass}>Date</label>
                    <input
                      type="date"
                      value={staffFilters.dashboardDate}
                      onChange={(e) => setStaffFilters({ ...staffFilters, dashboardDate: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  {!isTeacherSelfView ? (
                    <div>
                      <label className={fieldLabelClass}>Department</label>
                      <div className={selectWrapClass}>
                        <select
                          value={staffFilters.dashboardDepartment}
                          onChange={(e) => setStaffFilters({ ...staffFilters, dashboardDepartment: e.target.value })}
                          className={selectClass}
                          style={{ backgroundImage: 'none' }}
                        >
                          <option value="">All departments</option>
                          {departmentOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                        </select>
                        <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                      </div>
                    </div>
                  ) : <div />}
                </div>
                {staffFilters.dashboardDate ? (
                  <>
                    <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
                      <SmallMetricCard label="Present" value={`${staffDashboard?.present_count || 0}`} tone="emerald" />
                      <SmallMetricCard label="Absent" value={`${staffDashboard?.absent_count || 0}`} tone="rose" />
                      <SmallMetricCard label="Late" value={`${staffDashboard?.late_count || 0}`} tone="amber" />
                      <SmallMetricCard label="Half day" value={`${staffDashboard?.half_day_count || 0}`} tone="orange" />
                      <SmallMetricCard label="Attendance %" value={`${staffDashboard?.monthly_attendance_percentage || 0}%`} tone="indigo" />
                    </div>
                    <div className="mt-5 overflow-auto rounded-2xl border border-slate-200">
                      <div className={`grid min-w-[40rem] grid-cols-[1.2fr_0.6fr_0.6fr_0.6fr_0.7fr_0.6fr] gap-4 px-4 py-3 ${tableHeadClass}`}>
                        <span>Department</span>
                        <span>Present</span>
                        <span>Absent</span>
                        <span>Late</span>
                        <span>Half day</span>
                        <span>Total</span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {staffDepartmentWiseSummary.map((summary) => (
                          <div
                            key={summary.department}
                            className="grid min-w-[40rem] grid-cols-[1.2fr_0.6fr_0.6fr_0.6fr_0.7fr_0.6fr] gap-4 px-4 py-3 text-sm text-slate-700"
                          >
                            <span className="font-medium text-slate-900">{String(summary.department)}</span>
                            <span className="font-semibold text-emerald-700">{String(summary.present)}</span>
                            <span className="font-semibold text-rose-700">{String(summary.absent)}</span>
                            <span className="font-semibold text-amber-700">{String(summary.late)}</span>
                            <span className="font-semibold text-orange-700">{String(summary.half_day)}</span>
                            <span>{String(summary.total)}</span>
                          </div>
                        ))}
                        {!staffDepartmentWiseSummary.length ? (
                          <div className="px-4 py-6 text-center text-sm text-slate-500">No staff attendance was saved for this date.</div>
                        ) : null}
                      </div>
                    </div>
                  </>
                ) : (
                  <EmptyState icon={CalendarDays} title="Pick a date" text="Choose a date to see the staff attendance summary for that day." />
                )}
              </div>

              <div className={`${sectionClass} min-w-0`}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <SectionTitle
                    icon={ClipboardCheck}
                    title={isTeacherSelfView ? 'My Attendance Records' : 'Staff Records'}
                    subtitle="Saved staff attendance, newest first."
                    tone="from-sky-500 to-cyan-500"
                  />
                  {!isTeacherSelfView ? (
                    <button type="button" onClick={handleDeleteAllStaffRecords} className={deleteAllButtonClass}>
                      {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
                    </button>
                  ) : null}
                </div>
                <div className="mt-5 grid gap-4 md:grid-cols-3">
                  <div>
                    <label className={fieldLabelClass}>Name</label>
                    <input value={staffFilters.recordStaffName} onChange={(e) => setStaffFilters({ ...staffFilters, recordStaffName: e.target.value })} className={inputClass} placeholder={isTeacherSelfView ? 'My name' : 'Staff name'} />
                  </div>
                  {!isTeacherSelfView ? (
                    <div>
                      <label className={fieldLabelClass}>Department</label>
                      <div className={selectWrapClass}>
                        <select value={staffFilters.recordDepartment} onChange={(e) => setStaffFilters({ ...staffFilters, recordDepartment: e.target.value })} className={selectClass} style={{ backgroundImage: 'none' }}>
                          <option value="">All departments</option>
                          {departmentOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                        </select>
                        <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                      </div>
                    </div>
                  ) : <div />}
                  <div>
                    <label className={fieldLabelClass}>Date</label>
                    <input type="date" value={staffFilters.recordDate} onChange={(e) => setStaffFilters({ ...staffFilters, recordDate: e.target.value })} className={inputClass} />
                  </div>
                </div>
                {staffRecords.length >= 200 ? (
                  <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
                    Showing the newest 200 records. Pick a date or department to see older ones.
                  </p>
                ) : null}
                <div className="mt-4 max-h-80 overflow-auto rounded-2xl border border-slate-200">
                  <div className={`sticky top-0 z-10 grid min-w-[40rem] grid-cols-[1.2fr_1fr_0.9fr_0.8fr_0.6fr] gap-4 px-4 py-3 ${tableHeadClass}`}>
                    <span>Staff</span>
                    <span>Department</span>
                    <span>Date</span>
                    <span>Status</span>
                    <span>{isTeacherSelfView ? '' : 'Action'}</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {staffRecords.map((record) => (
                      <div key={record.id} className="grid min-w-[40rem] grid-cols-[1.2fr_1fr_0.9fr_0.8fr_0.6fr] items-center gap-4 px-4 py-3 text-sm text-slate-700 hover:bg-slate-50/70">
                        <div>
                          <p className="font-medium text-slate-900">{record.staff_name}</p>
                          {record.check_in || record.check_out ? (
                            <p className="text-xs text-slate-500">{record.check_in || '--:--'} – {record.check_out || '--:--'}</p>
                          ) : null}
                        </div>
                        <span>{record.department}</span>
                        <span>{formatDate(record.date)}</span>
                        <span className={`inline-flex max-w-max rounded-full px-3 py-1 text-xs font-semibold ${staffStatusClass(record.status)}`}>{statusLabel(record.status)}</span>
                        {!isTeacherSelfView ? (
                          <button type="button" onClick={() => handleDeleteStaffRecord(record.id)} className={`${deleteButtonClass} w-fit`}>
                            Delete
                          </button>
                        ) : <span />}
                      </div>
                    ))}
                    {!staffRecords.length ? (
                      <EmptyState icon={ClipboardCheck} title="No records" text="No staff attendance matches these filters yet." />
                    ) : null}
                  </div>
                </div>
              </div>

              {!isTeacherSelfView ? (
                <div className={`${sectionClass} min-w-0`}>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <SectionTitle icon={CalendarDays} title="Holidays" subtitle="Add school holidays for the attendance calendar." tone="from-violet-500 to-fuchsia-500" />
                    {holidays.length ? (
                      <button type="button" onClick={handleDeleteAllHolidays} className={deleteAllButtonClass}>
                        {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
                      </button>
                    ) : null}
                  </div>
                  <form onSubmit={handleCreateHoliday} className="mt-5 grid gap-3 md:grid-cols-3">
                    <input required value={holidayForm.title} onChange={(e) => setHolidayForm({ ...holidayForm, title: e.target.value })} className={inputClass} placeholder="Holiday title" />
                    <input required type="date" value={holidayForm.holiday_date} onChange={(e) => setHolidayForm({ ...holidayForm, holiday_date: e.target.value })} className={inputClass} />
                    <input value={holidayForm.description} onChange={(e) => setHolidayForm({ ...holidayForm, description: e.target.value })} className={inputClass} placeholder="Description (optional)" />
                    <button type="submit" className={`${primaryButtonClass} md:col-span-3`}>
                      <CalendarDays className="h-4 w-4" />
                      Add Holiday
                    </button>
                  </form>
                  <div className="mt-4 max-h-56 space-y-2 overflow-auto">
                    {holidays.map((item) => (
                      <div key={item.id} className="flex items-start justify-between gap-3 rounded-xl border border-violet-100 bg-violet-50/50 px-3 py-2 text-sm text-slate-700">
                        <div>
                          <p className="font-semibold text-slate-900">{item.title}</p>
                          <p className="text-xs font-medium text-violet-700">{formatDate(item.holiday_date)}</p>
                          {item.description ? <p className="text-xs text-slate-600">{item.description}</p> : null}
                        </div>
                        <button type="button" onClick={() => handleDeleteHoliday(item.id)} className={deleteButtonClass}>
                          Delete
                        </button>
                      </div>
                    ))}
                    {!holidays.length ? <p className="text-sm text-slate-500">No holidays added yet.</p> : null}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeTab === 'leaves' ? (
          <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
            <section className={sectionClass}>
              <SectionTitle icon={Plane} title="Apply for Leave" subtitle="The request goes to HR / Admin for approval." tone="from-amber-500 to-orange-500" />
              <form onSubmit={handleCreateLeave} className="mt-5 grid gap-4">
                {isTeacherSelfView ? (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-sm text-slate-700">
                    Applying for: <span className="font-semibold text-slate-900">{staffMembers[0]?.name || user?.full_name || 'Teacher'}</span>
                  </div>
                ) : (
                  <div>
                    <label className={fieldLabelClass}>Staff member</label>
                    <div className={selectWrapClass}>
                      <select required value={leaveForm.staff_member_id} onChange={(e) => setLeaveForm({ ...leaveForm, staff_member_id: e.target.value })} className={selectClass} style={{ backgroundImage: 'none' }}>
                        <option value="">Select staff member</option>
                        {staffMembers.map((member) => (
                          <option key={member.id} value={member.id}>{member.name}</option>
                        ))}
                      </select>
                      <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                    </div>
                  </div>
                )}
                <div>
                  <label className={fieldLabelClass}>Leave type</label>
                  <div className={selectWrapClass}>
                    <select value={leaveForm.leave_type} onChange={(e) => setLeaveForm({ ...leaveForm, leave_type: e.target.value as AttendanceLeaveType })} className={selectClass} style={{ backgroundImage: 'none' }}>
                      <option value="casual">Casual leave</option>
                      <option value="sick">Sick leave</option>
                      <option value="paid">Paid leave</option>
                      <option value="emergency">Emergency leave</option>
                    </select>
                    <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label className={fieldLabelClass}>From</label>
                    <input type="date" value={leaveForm.from_date} onChange={(e) => setLeaveForm({ ...leaveForm, from_date: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={fieldLabelClass}>To</label>
                    <input type="date" min={leaveForm.from_date || undefined} value={leaveForm.to_date} onChange={(e) => setLeaveForm({ ...leaveForm, to_date: e.target.value })} className={inputClass} />
                  </div>
                </div>
                <div>
                  <label className={fieldLabelClass}>Reason</label>
                  <textarea value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className={`${inputClass} min-h-28`} placeholder="Why is the leave needed? (optional)" />
                </div>
                <button type="submit" className={primaryButtonClass}>
                  <Plane className="h-4 w-4" />
                  Apply Leave
                </button>
              </form>
            </section>

            <section className={sectionClass}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <SectionTitle
                  icon={ClipboardCheck}
                  title="Leave Requests"
                  subtitle={isTeacherSelfView ? 'Only your own leave requests are shown.' : 'Approve or reject pending requests.'}
                  tone="from-indigo-500 to-sky-500"
                />
                {!isTeacherSelfView && leaves.length ? (
                  <button type="button" onClick={handleDeleteAllLeaves} className={deleteAllButtonClass}>
                    {isPlatformSuperAdmin ? 'Delete All' : 'Request Delete All'}
                  </button>
                ) : null}
              </div>
              <div className="mt-5 max-h-[34rem] space-y-3 overflow-auto pr-1">
                {leaves.map((leave) => (
                  <div key={leave.id} className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{leave.staff_name || 'Staff member'}</p>
                          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${leaveStatusPill(leave.status)}`}>
                            {statusLabel(leave.status)}
                          </span>
                          <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-semibold text-violet-700">
                            {statusLabel(leave.leave_type)} leave
                          </span>
                        </div>
                        <p className="mt-2 text-sm text-slate-600">
                          {formatDate(leave.from_date)} to {formatDate(leave.to_date)}
                        </p>
                        <p className="mt-1 text-sm text-slate-500">{leave.reason || 'No reason given'}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!isTeacherSelfView && leave.status === 'pending' ? (
                          <>
                            <button type="button" onClick={() => handleLeaveDecision(leave.id, 'approved')} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                            </button>
                            <button type="button" onClick={() => handleLeaveDecision(leave.id, 'rejected')} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700">
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </>
                        ) : null}
                        <button type="button" onClick={() => handleDeleteLeave(leave.id)} className={deleteButtonClass}>
                          {isTeacherSelfView ? 'Withdraw' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
                {!leaves.length ? (
                  <EmptyState icon={Plane} title="No leave requests" text="Leave applications will appear here." />
                ) : null}
              </div>
            </section>
          </div>
        ) : null}

        {!isTeacherSelfView && activeTab === 'reports' ? (
          <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
            <section className={sectionClass}>
              <SectionTitle icon={BarChart3} title="Attendance Reports" subtitle="Choose a report, filter it, then preview or download." tone="from-emerald-500 to-teal-500" />
              <div className="mt-5 grid gap-4">
                <div>
                  <label className={fieldLabelClass}>Report</label>
                  <div className={selectWrapClass}>
                    <select value={reportFilters.report_type} onChange={(e) => setReportFilters({ ...reportFilters, report_type: e.target.value as typeof reportFilters.report_type })} className={selectClass} style={{ backgroundImage: 'none' }}>
                      <option value="student_summary">Student summary</option>
                      <option value="staff_summary">Staff summary</option>
                      <option value="leave_summary">Leave summary</option>
                    </select>
                    <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                  </div>
                </div>
                {reportFilters.report_type === 'student_summary' ? (
                  <div className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-900">Batches</p>
                      {selectedReportBatchNames.length ? (
                        <button
                          type="button"
                          onClick={() => setReportFilters({ ...reportFilters, batch_names: '' })}
                          className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {selectedReportBatchNames.length
                        ? `${selectedReportBatchNames.length} batch${selectedReportBatchNames.length === 1 ? '' : 'es'} selected`
                        : 'Leave empty to include every batch.'}
                    </p>
                    <div className="mt-3">
                      <div className={selectWrapClass}>
                        <select
                          value={reportBatchPicker}
                          onChange={(e) => {
                            const value = e.target.value;
                            setReportBatchPicker(value);
                            addReportBatchName(value);
                          }}
                          className={selectClass}
                          style={{ backgroundImage: 'none' }}
                        >
                          <option value="">Add a batch</option>
                          {batchOptions.map((batchName) => (
                            <option key={batchName} value={batchName} disabled={selectedReportBatchNames.includes(batchName)}>
                              {batchName}
                            </option>
                          ))}
                        </select>
                        <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                      </div>
                    </div>
                    <div className="mt-3 flex max-h-40 flex-wrap gap-2 overflow-auto pr-1">
                      {selectedReportBatchNames.length ? (
                        selectedReportBatchNames.map((batchName) => (
                          <button
                            key={batchName}
                            type="button"
                            onClick={() => toggleReportBatchName(batchName)}
                            className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:border-rose-200 hover:text-rose-700"
                            title="Remove"
                          >
                            {batchName} <XCircle className="h-3.5 w-3.5" />
                          </button>
                        ))
                      ) : batchOptions.length ? null : (
                        <p className="text-sm text-slate-500">Loading batches...</p>
                      )}
                    </div>
                  </div>
                ) : null}
                {reportFilters.report_type === 'staff_summary' ? (
                  <div>
                    <label className={fieldLabelClass}>Department</label>
                    <div className={selectWrapClass}>
                      <select value={reportFilters.department} onChange={(e) => setReportFilters({ ...reportFilters, department: e.target.value })} className={selectClass} style={{ backgroundImage: 'none' }}>
                        <option value="">All departments</option>
                        {departmentOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                      <div className={chevronClass}><ChevronDown className="h-4 w-4" /></div>
                    </div>
                  </div>
                ) : null}
                {reportFilters.report_type !== 'leave_summary' ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className={fieldLabelClass}>From</label>
                      <input type="date" value={reportFilters.date_from} onChange={(e) => setReportFilters({ ...reportFilters, date_from: e.target.value })} className={inputClass} />
                    </div>
                    <div>
                      <label className={fieldLabelClass}>To</label>
                      <input type="date" min={reportFilters.date_from || undefined} value={reportFilters.date_to} onChange={(e) => setReportFilters({ ...reportFilters, date_to: e.target.value })} className={inputClass} />
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">The leave summary lists every active leave request.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={handleRunReport} disabled={reportLoading} className={primaryButtonClass}>
                    {reportLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <BarChart3 className="h-4 w-4" />}
                    Run Report
                  </button>
                  <button type="button" onClick={() => handleExportReport('csv')} disabled={!!exportingFormat} className={secondaryButtonClass}>
                    {exportingFormat === 'csv' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-sky-600" />}
                    CSV
                  </button>
                  <button type="button" onClick={() => handleExportReport('excel')} disabled={!!exportingFormat} className={secondaryButtonClass}>
                    {exportingFormat === 'excel' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4 text-emerald-600" />}
                    Excel
                  </button>
                  <button type="button" onClick={() => handleExportReport('pdf')} disabled={!!exportingFormat} className={secondaryButtonClass}>
                    {exportingFormat === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4 text-rose-600" />}
                    PDF
                  </button>
                </div>
              </div>
            </section>

            <section className={sectionClass}>
              <SectionTitle icon={FileText} title="Report Preview" subtitle={reportData ? `${reportData.total_records} rows` : 'Run a report to preview it here.'} tone="from-sky-500 to-indigo-500" />
              <div className="mt-5 max-h-[34rem] overflow-auto rounded-2xl border border-slate-200">
                {reportLoading ? (
                  <div className="space-y-2 p-4">
                    {Array.from({ length: 6 }, (_, index) => <div key={index} className="h-6 animate-pulse rounded bg-slate-100" />)}
                  </div>
                ) : reportData && reportData.rows.length ? (
                  <table className="min-w-full text-sm">
                    <thead className="sticky top-0">
                      <tr className={`text-left ${tableHeadClass}`}>
                        {reportColumns.map((column) => (
                          <th key={column} className="px-4 py-3">{column.replace(/_/g, ' ')}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {reportData.rows.map((row, index) => {
                        const rowType = String(row.values.row_type ?? '');
                        return (
                          <tr
                            key={index}
                            className={`border-t border-slate-100 text-slate-700 ${
                              rowType === 'overall_total'
                                ? 'bg-indigo-50 font-semibold text-indigo-900'
                                : rowType === 'batch_total'
                                  ? 'bg-sky-50/70 font-semibold text-slate-900'
                                  : ''
                            }`}
                          >
                            {reportColumns.map((column) => (
                              <td key={column} className="px-4 py-2.5">
                                {column === 'status' ? statusLabel(String(row.values[column] ?? '')) : String(row.values[column] ?? '')}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <EmptyState
                    icon={BarChart3}
                    title={reportData ? 'No data' : 'No report yet'}
                    text={reportData ? 'Nothing matches these filters.' : 'Pick a report on the left and press Run Report.'}
                  />
                )}
              </div>
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}

function HeroMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-[7rem] rounded-2xl bg-white/15 px-4 py-3 ring-1 ring-white/20 backdrop-blur-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sky-100">{label}</p>
      <p className="mt-1 text-2xl font-bold text-white">{value}</p>
    </div>
  );
}

function SectionTitle({
  icon: Icon,
  title,
  subtitle,
  tone,
}: {
  icon: typeof Users;
  title: string;
  subtitle?: string;
  tone: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className={`rounded-2xl bg-gradient-to-br ${tone} p-3 text-white shadow-sm`}>
        <Icon className="h-5 w-5" />
      </span>
      <div>
        <h2 className="text-xl font-bold text-slate-900">{title}</h2>
        {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
      </div>
    </div>
  );
}

function EmptyState({ icon: Icon, title, text }: { icon: typeof Users; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <Icon className="h-8 w-8 text-indigo-300" />
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      <p className="max-w-sm text-xs text-slate-500">{text}</p>
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Users;
  tone: 'emerald' | 'sky' | 'amber' | 'violet';
}) {
  const colors = {
    emerald: 'from-emerald-500 to-teal-600',
    sky: 'from-sky-500 to-indigo-600',
    amber: 'from-amber-500 to-orange-600',
    violet: 'from-violet-500 to-fuchsia-600',
  };

  return (
    <div className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${colors[tone]} p-5 text-white shadow-sm`}>
      <Icon className="pointer-events-none absolute -bottom-3 -right-3 h-20 w-20 text-white/15" />
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/80">{label}</p>
      <p className="mt-2 text-3xl font-bold">{value}</p>
      {hint ? <p className="mt-1 text-xs text-white/80">{hint}</p> : null}
    </div>
  );
}

function SmallMetricCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'emerald' | 'rose' | 'amber' | 'orange' | 'indigo';
}) {
  const colors = {
    emerald: 'from-emerald-500 to-teal-600',
    rose: 'from-rose-500 to-pink-600',
    amber: 'from-amber-500 to-orange-600',
    orange: 'from-orange-500 to-red-500',
    indigo: 'from-indigo-500 to-sky-600',
  };

  return (
    <div className={`rounded-2xl bg-gradient-to-br ${colors[tone]} p-4 text-white shadow-sm`}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/80">{label}</p>
      <p className="mt-1.5 text-2xl font-bold">{value}</p>
    </div>
  );
}

type AttendanceBoundaryState = {
  hasError: boolean;
  message: string;
};

class AttendanceErrorBoundary extends Component<{ children: ReactNode }, AttendanceBoundaryState> {
  state: AttendanceBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): AttendanceBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Attendance page error',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Attendance module crashed', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 p-6">
          <div className="mx-auto max-w-3xl rounded-3xl border border-rose-200 bg-white p-8 shadow-sm">
            <h2 className="text-2xl font-bold text-slate-900">Something went wrong on the attendance page</h2>
            <p className="mt-3 text-sm text-slate-600">
              The page hit an error while drawing. Your saved attendance is safe; reload to try again.
            </p>
            <p className="mt-3 text-sm text-rose-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-full bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Reload Attendance
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function AttendanceManagement() {
  return (
    <AttendanceErrorBoundary>
      <AttendanceManagementContent />
    </AttendanceErrorBoundary>
  );
}
