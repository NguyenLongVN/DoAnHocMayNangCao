import React, { useEffect } from 'react';
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { refreshAccessToken } from './lib/api-client';
import { useAuthStore } from './stores/authStore';
import { ToastContainer } from './components/ui/ToastContainer';
import { AppShell } from './components/layout/AppShell';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { GoogleCallbackPage, LoginPage } from './pages/LoginPage';
import { LockedAccountPage } from './pages/LockedAccountPage';
import { ProfilePage } from './pages/ProfilePage';
import { AdminPage } from './pages/AdminPage';
import { ClassesPage } from './pages/ClassesPage';
import { ClassDetailPage } from './pages/ClassDetailPage';
import { QuestionBankPage } from './pages/QuestionBankPage';
import { QuizBuilderPage } from './pages/QuizBuilderPage';
import { SimpleAssignmentEditorPage } from './pages/SimpleAssignmentEditorPage';
import { AssignmentBuilderPage } from './pages/AssignmentBuilderPage';
import { AssignmentWorkPage } from './pages/AssignmentWorkPage';
import { ExamAttemptPage } from './pages/ExamAttemptPage';
import { AttemptResultPage } from './pages/AttemptResultPage';
import { StudentLearningPathPage } from './pages/StudentLearningPathPage';
import { StudentLearningPathsHubPage } from './pages/StudentLearningPathsHubPage';
import { StudentSchedulePage } from './pages/StudentSchedulePage';
import { TeacherLearningPathsPage } from './pages/TeacherLearningPathsPage';
import { TeacherDashboardPage } from './pages/TeacherDashboardPage';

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
      <Outlet />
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

  return <Outlet />;
}

function AdminGuard({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  if (user?.sysRole !== 'ADMIN') {
    return <Navigate to="/classes" replace />;
  }
  return <>{children}</>;
}

function TeacherOrAdminGuard({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  if (user?.sysRole !== 'ADMIN' && user?.sysRole !== 'TEACHER') {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-[#FECACA] bg-white p-8 text-center shadow-xs">
        <p className="font-mono-num text-sm font-bold text-[#B91C1C]">403 FORBIDDEN</p>
        <h1 className="mt-2 text-xl font-bold text-[#0F172A]">Không có quyền truy cập Ngân hàng câu hỏi</h1>
        <p className="mt-2 text-sm text-[#475569]">
          Chỉ quản trị viên hoặc giáo viên mới có quyền truy cập Ngân hàng câu hỏi.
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

function SessionBootstrap() {
  const isBootstrapped = useAuthStore((s) => s.isBootstrapped);
  useEffect(() => {
    if (!isBootstrapped) {
      void refreshAccessToken();
    }
  }, [isBootstrapped]);
  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionBootstrap />
        <Routes>
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="/account-locked" element={<LockedAccountPage />} />

          <Route element={<ProtectedBare />}>
            <Route path="/attempts/:attemptId" element={<ExamAttemptPage />} />
          </Route>

          <Route element={<ProtectedShell />}>
            <Route path="/" element={<Navigate to="/classes" replace />} />
            <Route path="/classes" element={<ClassesPage />} />
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
            <Route path="/classes/:classId/quizzes/new" element={<QuizBuilderPage />} />
            <Route path="/quizzes/:quizId/manage" element={<QuizBuilderPage />} />
            <Route path="/classes/:classId/exams/new" element={<AssignmentBuilderPage />} />
            <Route path="/exams/:assignmentId/manage" element={<AssignmentBuilderPage />} />
            <Route path="/exams/:assignmentId/work" element={<AssignmentWorkPage />} />
            <Route path="/classes/:classId/assignments/new" element={<SimpleAssignmentEditorPage />} />
            <Route path="/assignments/:assignmentId/manage" element={<SimpleAssignmentEditorPage />} />
            <Route path="/assignments/:assignmentId/work" element={<AssignmentWorkPage />} />
            <Route path="/attempts/:attemptId/result" element={<AttemptResultPage />} />
            <Route path="/classes/:classId/my-learning-path" element={<StudentLearningPathPage />} />
            <Route path="/classes/:classId/my-progress" element={<StudentLearningPathPage />} />
            <Route path="/my-learning-paths" element={<StudentLearningPathsHubPage />} />
            <Route path="/my-schedule" element={<StudentSchedulePage />} />
            <Route path="/classes/:classId/learning-paths" element={<TeacherLearningPathsPage />} />
            <Route path="/classes/:classId/dashboard" element={<TeacherDashboardPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route
              path="/question-bank"
              element={
                <TeacherOrAdminGuard>
                  <QuestionBankPage />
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
        <ToastContainer />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
