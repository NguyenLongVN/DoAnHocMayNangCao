import React, { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Link, useLocation, useParams, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { refreshAccessToken } from './lib/api-client';
import { useAuthStore } from './stores/authStore';
import { Skeleton } from './components/ui/Primitives';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { RouteHistoryTracker } from './lib/navigation';
import { ToastContainer } from './components/ui/ToastContainer';
import { AppShell } from './components/layout/AppShell';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { GoogleCallbackPage, LoginPage } from './pages/LoginPage';
import { LockedAccountPage } from './pages/LockedAccountPage';
import { ProfilePage } from './pages/ProfilePage';
import { ClassesPage } from './pages/ClassesPage';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const AdminPage = lazy(() => import('./pages/AdminPage').then(m => ({ default: m.AdminPage })));
const QuestionBankPage = lazy(() => import('./pages/QuestionBankPage').then(m => ({ default: m.QuestionBankPage })));
const QuestionDetailPage = lazy(() => import('./pages/QuestionDetailPage').then(m => ({ default: m.QuestionDetailPage })));
const QuestionEditorPage = lazy(() => import('./pages/QuestionEditorPage').then(m => ({ default: m.QuestionEditorPage })));
const QuizBuilderPage = lazy(() => import('./pages/QuizBuilderPage').then(m => ({ default: m.QuizBuilderPage })));
const QuizDetailPage = lazy(() => import('./pages/QuizDetailPage').then(m => ({ default: m.QuizDetailPage })));
const ExamsHubPage = lazy(() => import('./pages/ExamsHubPage').then(m => ({ default: m.ExamsHubPage })));
const AssignmentBuilderPage = lazy(() => import('./pages/AssignmentBuilderPage').then(m => ({ default: m.AssignmentBuilderPage })));
const ExamAttemptPage = lazy(() => import('./pages/ExamAttemptPage').then(m => ({ default: m.ExamAttemptPage })));
const StudentLearningPathsHubPage = lazy(() => import('./pages/StudentLearningPathsHubPage').then(m => ({ default: m.StudentLearningPathsHubPage })));
const StudentSchedulePage = lazy(() => import('./pages/StudentSchedulePage').then(m => ({ default: m.StudentSchedulePage })));
const TeacherDashboardPage = lazy(() => import('./pages/TeacherDashboardPage').then(m => ({ default: m.TeacherDashboardPage })));
const AssignmentWorkPage = lazy(() => import('./pages/AssignmentWorkPage').then(m => ({ default: m.AssignmentWorkPage })));
const StudentLearningPathPage = lazy(() => import('./pages/StudentLearningPathPage').then(m => ({ default: m.StudentLearningPathPage })));
const TeacherLearningPathsPage = lazy(() => import('./pages/TeacherLearningPathsPage').then(m => ({ default: m.TeacherLearningPathsPage })));
const AttemptResultPage = lazy(() => import('./pages/AttemptResultPage').then(m => ({ default: m.AttemptResultPage })));
const ClassDetailPage = lazy(() => import('./pages/ClassDetailPage').then(m => ({ default: m.ClassDetailPage })));
const SimpleAssignmentEditorPage = lazy(() => import('./pages/SimpleAssignmentEditorPage').then(m => ({ default: m.SimpleAssignmentEditorPage })));

function PageOutlet() {
  return (
    <Suspense fallback={
      <div role="status" className="space-y-3 p-6">
        <span className="sr-only">Đang tải trang…</span>
        <Skeleton className="h-6 w-48 motion-reduce:animate-none" />
        <Skeleton className="h-24 w-full motion-reduce:animate-none" />
      </div>
    }>
      <Outlet />
    </Suspense>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
});

function ProtectedShell() {
  const { user, isBootstrapped, isAccountLocked } = useAuthStore();

  if (!isBootstrapped) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F9FC] text-sm text-[#475569]">
        Đang khôi phục phiên đăng nhập…
      </div>
    );
  }

  if (isAccountLocked) {
    return <Navigate to="/account-locked" replace />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <AppShell>
      <PageOutlet />
    </AppShell>
  );
}

function ProtectedBare() {
  const { user, isBootstrapped, isAccountLocked } = useAuthStore();

  if (!isBootstrapped) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F9FC] text-sm text-[#475569]">
        Đang khôi phục phiên đăng nhập…
      </div>
    );
  }

  if (isAccountLocked) {
    return <Navigate to="/account-locked" replace />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <PageOutlet />;
}

function AdminGuard({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  if (user?.sysRole !== 'ADMIN') {
    return <Navigate to="/classes" replace />;
  }
  return <>{children}</>;
}

function LegacyExamCreateRedirect() {
  const { classId } = useParams();
  const { search } = useLocation();
  return <Navigate replace to={`/classes/${classId}/quizzes/new${search}`} />;
}

function TeacherOrAdminGuard({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const area = pathname.startsWith('/question-bank') ? 'Ngân hàng câu hỏi'
    : pathname.endsWith('/dashboard') ? 'Phân tích lớp'
    : pathname.endsWith('/learning-paths') ? 'Duyệt lộ trình'
    : pathname.includes('/assignments/') ? 'Quản lý bài tập' : 'Đề thi & Kiểm tra';
  const user = useAuthStore((s) => s.user);
  if (user?.sysRole !== 'ADMIN' && user?.sysRole !== 'TEACHER') {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-[#FECACA] bg-white p-8 text-center shadow-xs">
        <p className="font-mono-num text-sm font-bold text-[#B91C1C]">Truy cập bị hạn chế</p>
        <h1 className="mt-2 text-xl font-bold text-[#0F172A]">Không có quyền truy cập {area}</h1>
        <p className="mt-2 text-sm text-[#475569]">
          Chỉ quản trị viên hoặc giáo viên mới có quyền truy cập {area}.
        </p>
        <Link
          to="/classes"
          className="mt-5 inline-flex h-10 items-center rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF]"
        >
          Quay lại lớp học của tôi
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}

function HomeRoute() {
  const { user, isBootstrapped, isAccountLocked } = useAuthStore();

  if (!isBootstrapped) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FC] text-sm text-[#475569] dark:bg-[#0B0F14] dark:text-[#CBD5E1]">
        Đang khôi phục phiên đăng nhập…
      </div>
    );
  }

  if (isAccountLocked) {
    return <Navigate to="/account-locked" replace />;
  }

  if (user) {
    return <Navigate to="/classes" replace />;
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8F9FC] dark:bg-[#0B0F14]" />}>
      <LandingPage />
    </Suspense>
  );
}

const PUBLIC_AUTH_PATHS = new Set([
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/account-locked',
  '/auth/google/callback',
]);

function SessionBootstrap() {
  const isBootstrapped = useAuthStore((s) => s.isBootstrapped);
  useEffect(() => {
    if (isBootstrapped) return;
    if (PUBLIC_AUTH_PATHS.has(window.location.pathname)) {
      useAuthStore.getState().markBootstrapped();
      return;
    }
    void refreshAccessToken();
  }, [isBootstrapped]);
  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <RouteHistoryTracker />
        <SessionBootstrap />
        <ErrorBoundary>
          <Routes>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<LoginPage initialMode="register" />} />
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="/account-locked" element={<LockedAccountPage />} />

          <Route element={<ProtectedBare />}>
            <Route path="/attempts/:attemptId" element={<ExamAttemptPage />} />
          </Route>

          <Route element={<ProtectedShell />}>
            <Route path="/classes" element={<ClassesPage />} />
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
            <Route path="/classes/:classId/quizzes/new" element={<TeacherOrAdminGuard><QuizBuilderPage /></TeacherOrAdminGuard>} />
            <Route path="/quizzes/:quizId" element={<QuizDetailPage />} />
            <Route path="/quizzes/:quizId/manage" element={<TeacherOrAdminGuard><QuizBuilderPage /></TeacherOrAdminGuard>} />
            <Route path="/classes/:classId/exams/new" element={<TeacherOrAdminGuard><LegacyExamCreateRedirect /></TeacherOrAdminGuard>} />
            <Route path="/exams/:assignmentId/manage" element={<TeacherOrAdminGuard><AssignmentBuilderPage /></TeacherOrAdminGuard>} />
            <Route path="/exams/:assignmentId/work" element={<AssignmentWorkPage />} />
            <Route path="/classes/:classId/assignments/new" element={<TeacherOrAdminGuard><SimpleAssignmentEditorPage /></TeacherOrAdminGuard>} />
            <Route path="/assignments/:assignmentId/manage" element={<TeacherOrAdminGuard><SimpleAssignmentEditorPage /></TeacherOrAdminGuard>} />
            <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
            <Route path="/attempts/:attemptId/result" element={<AttemptResultPage />} />
            <Route path="/classes/:classId/my-learning-path" element={<StudentLearningPathPage />} />
            <Route path="/classes/:classId/my-progress" element={<StudentLearningPathPage />} />
            <Route path="/my-learning-paths" element={<StudentLearningPathsHubPage />} />
            <Route path="/my-schedule" element={<StudentSchedulePage />} />
            <Route path="/classes/:classId/learning-paths" element={<TeacherOrAdminGuard><TeacherLearningPathsPage /></TeacherOrAdminGuard>} />
            <Route path="/classes/:classId/dashboard" element={<TeacherOrAdminGuard><TeacherDashboardPage /></TeacherOrAdminGuard>} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/exams" element={<ExamsHubPage />} />
            <Route
              path="/question-bank"
              element={
                <TeacherOrAdminGuard>
                  <QuestionBankPage />
                </TeacherOrAdminGuard>
              }
            />
            <Route
              path="/question-bank/new"
              element={
                <TeacherOrAdminGuard>
                  <QuestionEditorPage />
                </TeacherOrAdminGuard>
              }
            />
            <Route
              path="/question-bank/:questionId"
              element={
                <TeacherOrAdminGuard>
                  <QuestionDetailPage />
                </TeacherOrAdminGuard>
              }
            />
            <Route
              path="/question-bank/:questionId/edit"
              element={
                <TeacherOrAdminGuard>
                  <QuestionEditorPage />
                </TeacherOrAdminGuard>
              }
            />
            <Route
              path="/admin"
              element={
                <AdminGuard>
                  <AdminPage />
                </AdminGuard>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/classes" replace />} />
          </Routes>
        </ErrorBoundary>
        <ToastContainer />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
