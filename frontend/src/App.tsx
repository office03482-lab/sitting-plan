/**
 * Main React App Component
 */
import { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '@store/auth';

import { ErrorBoundary } from '@components/ErrorBoundary';
import Layout from '@components/Layout';
import { LoadingSpinner } from '@components/LoadingSpinner';
import PlatformAdminRoute from '@components/PlatformAdminRoute';
import { ParentRoute } from '@components/ParentRoute';
import { ProtectedRoute } from '@components/ProtectedRoute';
import { StudentRoute } from '@components/StudentRoute';
import { DEFAULT_HOME_ROUTE, PLATFORM_HOME_ROUTE, isSchoolAdminUser, useAuth } from '@/contexts/AuthProvider';
import RegistrationError from '@components/RegistrationError';

const AddStaff = lazy(() => import('@pages/AddStaff'));
const AdminOffice = lazy(() => import('@pages/AdminOffice'));
const AttendanceManagement = lazy(() => import('@pages/AttendanceManagement'));
const BatchManagement = lazy(() => import('@pages/BatchManagement'));
const Dashboard = lazy(() => import('@pages/Dashboard'));
const FeeManagement = lazy(() => import('@pages/FeeManagement'));
const ForcePasswordChange = lazy(() => import('@pages/ForcePasswordChange'));
const HostelManagement = lazy(() => import('@pages/HostelManagement'));
const InventoryManagement = lazy(() => import('@pages/InventoryManagement'));
const InvigilatorManagement = lazy(() => import('@pages/InvigilatorManagement'));
const LmsAssignments = lazy(() => import('@pages/LmsAssignments'));
const LiveClasses = lazy(() => import('@pages/LiveClasses'));
const Login = lazy(() => import('@pages/Login'));
const OnlineTestCreate = lazy(() => import('@pages/OnlineTestCreate'));
const OnlineTestEdit = lazy(() => import('@pages/OnlineTestEdit'));
const OnlineTestResults = lazy(() => import('@pages/OnlineTestResults'));
const OnlineTestTake = lazy(() => import('@pages/OnlineTestTake'));
const OnlineTests = lazy(() => import('@pages/OnlineTests'));
const OfflineExams = lazy(() => import('@pages/OfflineExams'));
const OfflineExamCreate = lazy(() => import('@pages/OfflineExamCreate'));
const OfflineExamDetails = lazy(() => import('@pages/OfflineExamDetails'));
const OfflineExamPaperPrint = lazy(() => import('@pages/OfflineExamPaperPrint'));
const OfflineExamEvaluate = lazy(() => import('@pages/OfflineExamEvaluate'));
const OfflineExamQuestionBuilder = lazy(() => import('@pages/OfflineExamQuestionBuilder'));
const QuestionBankList = lazy(() => import('@pages/QuestionBankList'));
const QuestionBuilder = lazy(() => import('@pages/QuestionBuilder'));
const MasterQuestionImport = lazy(() => import('@pages/MasterQuestionImport'));
const ExamTestConnect = lazy(() => import('@pages/ExamTestConnect'));
const ParentIntelligencePortal = lazy(() => import('@pages/ParentIntelligencePortal'));
const ParentDashboard = lazy(() => import('@pages/ParentDashboard'));
const ParentAcademicProgress = lazy(() => import('@pages/ParentAcademicProgress'));
const ParentAttendance = lazy(() => import('@pages/ParentAttendance'));
const ParentTestResults = lazy(() => import('@pages/ParentTestResults'));
const ParentAssignments = lazy(() => import('@pages/ParentAssignments'));
const ParentAlerts = lazy(() => import('@pages/ParentAlerts'));
const ParentFees = lazy(() => import('@pages/ParentFees'));
const PortalAccessManager = lazy(() => import('@pages/PortalAccessManager'));
const CourseDetail = lazy(() => import('@pages/CourseDetail'));
const Courses = lazy(() => import('@pages/Courses'));
const LessonPlayer = lazy(() => import('@pages/LessonPlayer'));
const LearningHubOverview = lazy(() => import('@pages/LearningHubOverview'));
const MyLearning = lazy(() => import('@pages/MyLearning'));
const Reports = lazy(() => import('@pages/Reports'));
const SchoolFeed = lazy(() => import('@pages/SchoolFeed'));
const NotificationInboxPage = lazy(() =>
  import('@/modules/notifications/pages/NotificationInboxPage').then((module) => ({ default: module.NotificationInboxPage }))
);
const NotificationAdminPage = lazy(() =>
  import('@/modules/notifications/pages/NotificationAdminPage').then((module) => ({ default: module.NotificationAdminPage }))
);
const AboutUs = lazy(() => import('@pages/AboutUs'));
const ExamReports = lazy(() => import('@pages/ExamReports'));
const MyDashboard = lazy(() => import('@pages/MyDashboard'));
const RoomConfiguration = lazy(() => import('@pages/RoomConfiguration'));
const SeatingGeneration = lazy(() => import('@pages/SeatingGeneration'));
const SeatingPlanManagement = lazy(() => import('@pages/SeatingPlanManagement'));
const StaffBulkUpload = lazy(() => import('@pages/StaffBulkUpload'));
const StaffDirectory = lazy(() => import('@pages/StaffDirectory'));
const StudentDirectory = lazy(() => import('@pages/StudentDirectory'));
const StudentManagement = lazy(() => import('@pages/StudentManagement'));
const TeacherManagement = lazy(() => import('@pages/TeacherManagement'));
const TimetableManagement = lazy(() => import('@pages/TimetableManagement'));
const PlatformDashboard = lazy(() => import('@pages/PlatformDashboard'));
const PlatformGlobalSearchPage = lazy(() => import('@pages/PlatformGlobalSearchPage'));
const PlatformHealthDashboardPage = lazy(() => import('@pages/PlatformHealthDashboardPage'));
const PlatformWorkflowQueue = lazy(() => import('@pages/PlatformWorkflowQueue'));
const PlatformAuditLogs = lazy(() => import('@pages/PlatformAuditLogs'));
const PlatformNotificationCenterPage = lazy(() => import('@pages/PlatformNotificationCenterPage'));
const PlatformOnboardingWizardPage = lazy(() => import('@pages/PlatformOnboardingWizardPage'));
const PlatformSchoolDetailsPage = lazy(() => import('@pages/PlatformSchoolDetailsPage'));
const PlatformSchoolsPage = lazy(() => import('@pages/PlatformSchoolsPage'));
const PlatformSupportCenterPage = lazy(() => import('@pages/PlatformSupportCenterPage'));
const SchoolBackupCenterPage = lazy(() => import('@pages/SchoolBackupCenterPage'));
const SchoolBrandingPage = lazy(() => import('@pages/SchoolBrandingPage'));
const SchoolEmailTemplatesPage = lazy(() => import('@pages/SchoolEmailTemplatesPage'));
const SchoolPortalSettingsPage = lazy(() => import('@pages/SchoolPortalSettingsPage'));
const SchoolPreferencesPage = lazy(() => import('@pages/SchoolPreferencesPage'));
const SchoolSmsTemplatesPage = lazy(() => import('@pages/SchoolSmsTemplatesPage'));
const SchoolStorageCenterPage = lazy(() => import('@pages/SchoolStorageCenterPage'));

/** Pages a student does not use: offline exams stay with staff, and "My Learning" is the student's Home. */
const NotForStudents = ({ children }: { children: JSX.Element }) => {
  const role = useAuthStore((state) => state.user?.role);
  return role === 'student' ? <Navigate to="/student/dashboard" replace /> : children;
};

function RouteFallback() {
  return <LoadingSpinner message="Loading page..." />;
}

function SchoolAdminRoute({
  children,
  requiredPermissions = ['school_self_service'],
}: {
  children: JSX.Element;
  requiredPermissions?: string[];
}) {
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <ProtectedRoute
      requiredPermissions={requiredPermissions}
    >
      {children}
    </ProtectedRoute>
  );
}

function AppShell() {
  const { user, getDefaultRoute } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.must_change_password) {
    return <Navigate to="/force-password-change" replace />;
  }

  // The school dashboard belongs to the school admin. The main admin has the
  // Platform Dashboard; other staff go to their own first page.
  const otherHome = getDefaultRoute(user);
  const schoolDashboardElement = isSchoolAdminUser(user) ? (
    <Dashboard />
  ) : user.role_key === 'platform_admin' ? (
    <Navigate to={PLATFORM_HOME_ROUTE} replace />
  ) : otherHome && otherHome !== '/' && otherHome !== DEFAULT_HOME_ROUTE ? (
    <Navigate to={otherHome} replace />
  ) : (
    <Dashboard />
  );

  return (
    <Layout>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to={getDefaultRoute(user)} replace />} />
        <Route path={DEFAULT_HOME_ROUTE} element={schoolDashboardElement} />
        <Route path="/my-dashboard" element={<MyDashboard />} />
        <Route
          path="/admin-office"
          element={
            <ProtectedRoute requiredPermissions={['admin_office']}>
              <AdminOffice />
            </ProtectedRoute>
          }
        />
        <Route
          path="/rooms"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.rooms']}>
              <RoomConfiguration />
            </ProtectedRoute>
          }
        />
        <Route
          path="/seating/generate"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.seating_generation']}>
              <SeatingGeneration />
            </ProtectedRoute>
          }
        />
        <Route
          path="/seating/plans"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.seating_plans']}>
              <SeatingPlanManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/attendance-management"
          element={
            <ProtectedRoute requiredPermissions={['attendance']}>
              <AttendanceManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/hostels"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.hostels']}>
              <HostelManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/teachers"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.teachers']}>
              <TeacherManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/students"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.students']}>
              <StudentManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/students/directory"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.students']}>
              <StudentDirectory />
            </ProtectedRoute>
          }
        />
        <Route
          path="/batches"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.batches']}>
              <BatchManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/staff/add"
          element={
            <ProtectedRoute requiredPermissions={['admin_office']}>
              <AddStaff />
            </ProtectedRoute>
          }
        />
        <Route
          path="/staff/directory"
          element={
            <ProtectedRoute requiredPermissions={['admin_office']}>
              <StaffDirectory />
            </ProtectedRoute>
          }
        />
        <Route
          path="/staff/bulk-upload"
          element={
            <ProtectedRoute requiredPermissions={['admin_office']}>
              <StaffBulkUpload />
            </ProtectedRoute>
          }
        />
        <Route
          path="/invigilators"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.invigilators']}>
              <InvigilatorManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/timetable"
          element={
            <ProtectedRoute requiredPermissions={['timetable', 'timetable.view']}>
              <TimetableManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/inventory"
          element={
            <ProtectedRoute requiredPermissions={['inventory']}>
              <InventoryManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/edupay"
          element={
            <ProtectedRoute requiredPermissions={['edupay']}>
              <FeeManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="/learning-hub"
          element={
            <NotForStudents>
              <ProtectedRoute requiredPermissions={['lms.manage']}>
                <LearningHubOverview />
              </ProtectedRoute>
            </NotForStudents>
          }
        />
        <Route
          path="/courses"
          element={
            <ProtectedRoute requiredPermissions={['lms.view', 'lms.manage', 'lms.progress', 'edupay.parent_portal']}>
              <Courses />
            </ProtectedRoute>
          }
        />
        <Route
          path="/course/:id"
          element={
            <ProtectedRoute requiredPermissions={['lms.view', 'lms.manage', 'lms.progress', 'edupay.parent_portal']}>
              <CourseDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="/lesson/:id"
          element={
            <ProtectedRoute requiredPermissions={['lms.view', 'lms.manage', 'lms.progress', 'edupay.parent_portal']}>
              <LessonPlayer />
            </ProtectedRoute>
          }
        />
        <Route
          path="/my-learning"
          element={
            <NotForStudents>
              <ProtectedRoute requiredPermissions={['lms.progress', 'lms.manage', 'edupay.parent_portal']}>
                <MyLearning />
              </ProtectedRoute>
            </NotForStudents>
          }
        />
        <Route
          path="/assignments"
          element={
            <ProtectedRoute requiredPermissions={['lms.assignments', 'lms.manage', 'lms.progress']}>
              <LmsAssignments />
            </ProtectedRoute>
          }
        />
        <Route
          path="/live-classes"
          element={
            <ProtectedRoute requiredPermissions={['live_classes.view', 'live_classes.manage', 'live_classes.join', 'live_classes.attendance', 'edupay.parent_portal']}>
              <LiveClasses />
            </ProtectedRoute>
          }
        />
        <Route
          path="/online-tests"
          element={
            <ProtectedRoute requiredPermissions={['online_tests', 'online_tests.view', 'online_tests.manage', 'online_tests.attempt', 'online_tests.grade', 'online_tests.reports']}>
              <OnlineTests />
            </ProtectedRoute>
          }
        />
        <Route
          path="/online-tests/create"
          element={
            <ProtectedRoute requiredPermissions={['online_tests', 'online_tests.manage']}>
              <OnlineTestCreate />
            </ProtectedRoute>
          }
        />
        <Route
          path="/online-tests/edit/:id"
          element={
            <ProtectedRoute requiredPermissions={['online_tests', 'online_tests.manage']}>
              <OnlineTestEdit />
            </ProtectedRoute>
          }
        />
        <Route
          path="/online-tests/:id/build"
          element={
            <ProtectedRoute requiredPermissions={['online_tests', 'online_tests.manage']}>
              <QuestionBuilder />
            </ProtectedRoute>
          }
        />
        <Route
          path="/online-tests/take/:id"
          element={
            <ProtectedRoute requiredPermissions={['online_tests', 'online_tests.attempt', 'online_tests.manage']}>
              <OnlineTestTake />
            </ProtectedRoute>
          }
        />
        <Route
          path="/online-tests/results/:id"
          element={
            <ProtectedRoute requiredPermissions={['online_tests', 'online_tests.view', 'online_tests.manage', 'online_tests.attempt', 'online_tests.grade', 'online_tests.reports']}>
              <OnlineTestResults />
            </ProtectedRoute>
          }
        />
        <Route
          path="/offline-exams"
          element={
            <NotForStudents>
              <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.view', 'offline_exams.manage', 'offline_exams.reports']}>
                <OfflineExams />
              </ProtectedRoute>
            </NotForStudents>
          }
        />
        <Route
          path="/offline-exams/create"
          element={
            <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.manage']}>
              <OfflineExamCreate />
            </ProtectedRoute>
          }
        />
        <Route
          path="/offline-exams/edit/:examId"
          element={
            <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.manage']}>
              <OfflineExamCreate />
            </ProtectedRoute>
          }
        />
        <Route
          path="/offline-exams/details/:examId"
          element={
            <NotForStudents>
              <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.view', 'offline_exams.manage', 'offline_exams.reports']}>
                <OfflineExamDetails />
              </ProtectedRoute>
            </NotForStudents>
          }
        />
        <Route
          path="/offline-exams/evaluate/:examId"
          element={
            <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.manage', 'offline_exams.reports']}>
              <OfflineExamEvaluate />
            </ProtectedRoute>
          }
        />
        <Route
          path="/offline-exams/print/:examId"
          element={
            <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.manage']}>
              <OfflineExamPaperPrint />
            </ProtectedRoute>
          }
        />
        <Route
          path="/offline-exams/build/:examId"
          element={
            <ProtectedRoute requiredPermissions={['offline_exams', 'offline_exams.manage']}>
              <OfflineExamQuestionBuilder />
            </ProtectedRoute>
          }
        />
        <Route
          path="/question-bank"
          element={
            /* The bank holds every answer key: only test builders (online_tests.manage, as the API asks).
               A plain 'online_tests' would also let a student with online_tests.attempt in. */
            <ProtectedRoute requiredPermissions={['online_tests.manage']}>
              <QuestionBankList />
            </ProtectedRoute>
          }
        />
        <Route
          path="/exam-test"
          element={
            <ProtectedRoute requiredPermissions={['online_tests.manage', 'offline_exams.manage']}>
              <ExamTestConnect />
            </ProtectedRoute>
          }
        />
        <Route
          path="/question-bank/master"
          element={
            <ProtectedRoute requiredPermissions={['online_tests.manage']}>
              <MasterQuestionImport />
            </ProtectedRoute>
          }
        />
        <Route
          path="/question-bank/add"
          element={
            <ProtectedRoute allowedRoles={['admin', 'teacher']}>
              <QuestionBuilder />
            </ProtectedRoute>
          }
        />
        <Route
          path="/question-bank/edit/:questionId"
          element={
            <ProtectedRoute allowedRoles={['admin', 'teacher']}>
              <QuestionBuilder />
            </ProtectedRoute>
          }
        />
        <Route
          path="/parent-intelligence"
          element={
            <ProtectedRoute requiredPermissions={['parent_intelligence.view', 'parent_intelligence.alerts', 'parent_intelligence.reports', 'edupay.parent_portal']}>
              <ParentIntelligencePortal />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.reports']}>
              <Reports />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={<Navigate to="/school-self-service/branding" replace />}
        />
        <Route
          path="/school-self-service/branding"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.branding', 'settings']}>
              <SchoolBrandingPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/school-self-service/preferences"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.preferences', 'settings']}>
              <SchoolPreferencesPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/school-self-service/portal-settings"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.portal_settings']}>
              <SchoolPortalSettingsPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/school-self-service/email-templates"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.email_templates']}>
              <SchoolEmailTemplatesPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/school-self-service/messaging-templates"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.messaging_templates']}>
              <SchoolSmsTemplatesPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/school-self-service/storage"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.storage']}>
              <SchoolStorageCenterPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/school-self-service/backups"
          element={
            <SchoolAdminRoute requiredPermissions={['school_self_service', 'school_self_service.backups']}>
              <SchoolBackupCenterPage />
            </SchoolAdminRoute>
          }
        />
        <Route
          path="/admin/access-control"
          element={<Navigate to="/admin/portal-access" replace />}
        />
        <Route
          path="/admin/portal-access"
          element={
            <ProtectedRoute requiredPermissions={['admin_office.access_control']}>
              <PortalAccessManager />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/security-sessions"
          element={<Navigate to="/admin/portal-access?tab=sessions" replace />}
        />
        <Route
          path="/platform/dashboard"
          element={
            <PlatformAdminRoute>
              <PlatformDashboard />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/schools"
          element={
            <PlatformAdminRoute>
              <PlatformSchoolsPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/schools/:schoolId"
          element={
            <PlatformAdminRoute>
              <PlatformSchoolDetailsPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/health"
          element={
            <PlatformAdminRoute>
              <PlatformHealthDashboardPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/search"
          element={
            <PlatformAdminRoute>
              <PlatformGlobalSearchPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/support"
          element={
            <PlatformAdminRoute>
              <PlatformSupportCenterPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/notifications"
          element={
            <PlatformAdminRoute>
              <PlatformNotificationCenterPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/onboarding"
          element={
            <PlatformAdminRoute>
              <PlatformOnboardingWizardPage />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/workflow"
          element={
            <PlatformAdminRoute>
              <PlatformWorkflowQueue />
            </PlatformAdminRoute>
          }
        />
        <Route
          path="/platform/audit-logs"
          element={
            <PlatformAdminRoute>
              <PlatformAuditLogs />
            </PlatformAdminRoute>
          }
        />
        {/* About Us: every signed-in member of the school reads it; a school admin edits it. */}
        <Route
          path="/exam-reports"
          element={
            <ProtectedRoute requiredPermissions={['online_tests.reports', 'offline_exams.reports', 'online_tests.manage', 'offline_exams.manage']}>
              <ExamReports />
            </ProtectedRoute>
          }
        />
        <Route
          path="/about"
          element={
            <ProtectedRoute>
              <AboutUs />
            </ProtectedRoute>
          }
        />
        {/* Notifications: personal inbox/preferences and the school notification console. */}
        <Route
          path="/notifications"
          element={
            <ProtectedRoute>
              <NotificationInboxPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/notifications/admin"
          element={
            <ProtectedRoute>
              <NotificationAdminPage />
            </ProtectedRoute>
          }
        />
        {/* School Feed: Office Feed for staff, Student Feed for students and parents. */}
        <Route
          path="/feed"
          element={
            <ProtectedRoute>
              <SchoolFeed />
            </ProtectedRoute>
          }
        />
        <Route
          path="/feed/:feed"
          element={
            <ProtectedRoute>
              <SchoolFeed />
            </ProtectedRoute>
          }
        />
        {/* Student Portal Routes */}
        <Route
          path="/student/dashboard"
          element={
            <StudentRoute>
              <MyLearning />
            </StudentRoute>
          }
        />
        {/* Parent Portal Routes */}
        <Route
          path="/parent"
          element={
            <ParentRoute>
              <ParentDashboard />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/dashboard"
          element={
            <ParentRoute>
              <ParentDashboard />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/attendance"
          element={
            <ParentRoute>
              <ParentAttendance />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/progress"
          element={
            <ParentRoute>
              <ParentAcademicProgress />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/assignments"
          element={
            <ParentRoute>
              <ParentAssignments />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/tests"
          element={
            <ParentRoute>
              <ParentTestResults />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/alerts"
          element={
            <ParentRoute>
              <ParentAlerts />
            </ParentRoute>
          }
        />
        <Route
          path="/parent/fees"
          element={
            <ParentRoute>
              <ParentFees />
            </ParentRoute>
          }
        />
          <Route path="*" element={<Navigate to={getDefaultRoute(user)} replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}

function PortalDenied({ message }: { message: string }) {
  const { signOut } = useAuth();
  const isStudentDenial = message.includes('student');
  const isParentDenial = message.includes('parent');
  const portalName = isStudentDenial ? 'Student Portal' : isParentDenial ? 'Parent Portal' : 'Portal';

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-3xl border border-orange-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-[0.24em] text-orange-700">Access Denied</p>
        <h1 className="mt-3 text-2xl font-bold text-slate-900">{portalName} Access Unavailable</h1>
        <p className="mt-3 text-sm text-slate-600">
          This account is not linked to an active {isStudentDenial ? 'student profile' : isParentDenial ? 'parent account' : 'portal identity'}.
        </p>
        <div className="mt-4 rounded-xl border border-orange-100 bg-orange-50 px-4 py-3">
          <p className="text-xs font-medium text-orange-800">{message}</p>
        </div>
        <div className="mt-6 flex flex-col gap-3">
          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center justify-center rounded-full border border-slate-300 bg-white px-6 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            Back to portal selection
          </button>
          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center justify-center rounded-full bg-sky-600 px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-sky-700"
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const { user, loading, initialized, getDefaultRoute, authStatus, sessionRegistrationError } = useAuth();

  if (authStatus === 'PORTAL_DENIED') {
    return (
      <ErrorBoundary>
        <PortalDenied message={sessionRegistrationError || 'Access denied for this portal.'} />
      </ErrorBoundary>
    );
  }

  if (authStatus === 'REGISTRATION_ERROR') {
    return (
      <ErrorBoundary>
        <RegistrationError errorMessage={sessionRegistrationError || 'Session registration failed'} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <Router>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route
              path="/login"
              element={
                initialized && !loading && user ? <Navigate to={user.must_change_password ? '/force-password-change' : getDefaultRoute(user)} replace /> : <Login />
              }
            />
            <Route
              path="/force-password-change"
              element={
                <ProtectedRoute>
                  <ForcePasswordChange />
                </ProtectedRoute>
              }
            />
            <Route
              path="/*"
              element={
                <ProtectedRoute>
                  <AppShell />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </Router>
    </ErrorBoundary>
  );
}

export default App;
