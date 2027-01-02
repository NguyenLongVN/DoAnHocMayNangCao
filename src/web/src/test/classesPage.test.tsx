import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClassDetailPage, SettingsTab } from '../pages/ClassDetailPage';
import { ClassesPage } from '../pages/ClassesPage';
import { useAuthStore } from '../stores/authStore';
import * as apiClient from '../lib/api-client';
import { useToastStore } from '../stores/toastStore';
import { formatUserFriendlyError } from '../lib/displayLabels';
import { AppShell, type ClassItemDto } from '../components/layout/AppShell';

function makeClass(
  id: string,
  name: string,
  ownerTeacherId: string,
  status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE',
  maxActiveClasses?: number,
): ClassItemDto {
  return {
    id,
    subjectId: 'subj-1',
    ownerTeacherId,
    joinCode: 'MATH11A3',
    joinCodeExpiresAt: '2026-12-31T00:00:00Z',
    name,
    status,
    settings: '{}',
    maxActiveClasses,
    rowVersion: 1,
  };
}

function renderClassesPage(withSidebar = false) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/classes']}>
        {withSidebar ? <AppShell><ClassesPage /></AppShell> : <ClassesPage />}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ClassesPage STUDENT vs TEACHER view', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('hides Create Class and Teaching section for STUDENT and shows enrolled classes', async () => {
    useAuthStore.setState({
      user: { id: 'stu-1', email: 'student1@gmail.com', fullName: 'Học sinh 1', sysRole: 'STUDENT', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c-11a3', 'Toán 11A3', 'teacher-1')];
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Lớp tôi đang học (1)')).toBeInTheDocument();
    expect(screen.getByText('Tham gia lớp học bằng mã lớp do giáo viên cung cấp.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tham gia bằng mã lớp/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Toán 11A3/i })).toHaveAttribute('href', '/classes/c-11a3');

    expect(screen.queryByRole('button', { name: /Tạo lớp mới/i })).toBeNull();
    expect(screen.queryByText(/Lớp tôi dạy/i)).toBeNull();
    expect(screen.queryByText(/Bạn chưa tạo lớp nào/i)).toBeNull();
  });

  it('keeps Create Class and Teaching section for TEACHER', async () => {
    useAuthStore.setState({
      user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'TEACHER', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [makeClass('c-11a3', 'Toán 11A3', 'teacher-1')];
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(screen.queryByRole('button', { name: /Tham gia bằng mã lớp/ })).toBeNull();
    expect(await screen.findByText('Lớp tôi dạy (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Toán 11A3/i })).toHaveAttribute('href', '/classes/c-11a3');
  });
});

describe('ClassesPage ADMIN all-classes management & ClassDetailPage Admin view', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.getState().clearToasts();
    useAuthStore.setState({
      user: { id: 'admin-1', email: 'admin@gmail.com', fullName: 'Quản trị viên', sysRole: 'ADMIN', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  function mockAdminClasses(initial: ClassItemDto[]) {
    let classes = initial;
    return vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (path === '/api/v1/classes/teachers') return [
        { id: 'admin-1', fullName: 'Quản trị viên', email: 'admin@gmail.com', sysRole: 'ADMIN' },
        { id: 'teacher-1', fullName: 'Cô Lan', email: 'lan@example.org', sysRole: 'TEACHER' },
      ];
      if (path === '/api/v1/classes/admin-summary') return {
        totalClasses: classes.length, activeClasses: classes.filter(c => c.status === 'ACTIVE').length,
        uniqueStudentCount: 8, uniqueTeacherCount: new Set(classes.map(c => c.ownerTeacherId)).size,
      };
      if (path === '/api/v1/classes?ownedOnly=true') return classes.filter(c => c.ownerTeacherId === 'admin-1');
      if (path === '/api/v1/classes' && init?.method === 'POST') {
        const created = { ...makeClass('new', body.name, body.teacherId ?? 'admin-1'), subjectName: body.subjectName };
        classes = [created, ...classes];
        return created;
      }
      if (path === '/api/v1/classes') return classes;
      if (path === '/api/v1/classes/new' || path === '/api/v1/classes/new/restore') {
        const update = path.endsWith('/restore') ? { status: 'ACTIVE' } : body;
        const changed = { ...classes[0], ...update, rowVersion: classes[0].rowVersion + 1 };
        classes = [changed, ...classes.slice(1)];
        return changed;
      }
      return [];
    });
  }

  it('creates a self-taught class and refreshes the table, statistics and mounted sidebar together', async () => {
    useAuthStore.setState({ accessToken: null });
    const request = mockAdminClasses([makeClass('other', 'Toán 10', 'teacher-1')]);
    renderClassesPage(true);
    const nav = within(screen.getByRole('navigation', { name: 'Điều hướng chính' }));
    const main = within(screen.getByRole('main'));
    expect(await main.findByText('Toán 10')).toBeInTheDocument();
    expect(nav.queryByText('Toán 10')).toBeNull();
    fireEvent.change(main.getByLabelText('Tìm theo tên lớp hoặc mã lớp'), { target: { value: 'Toán' } });
    fireEvent.click(main.getByRole('button', { name: 'Tạo lớp học mới' }));
    const form = within(screen.getByRole('dialog'));
    expect(form.getByLabelText('Giáo viên phụ trách')).toHaveDisplayValue('Chính tôi (Quản trị viên)');
    expect(form.getByLabelText('Môn học')).not.toHaveAttribute('list');
    fireEvent.change(form.getByLabelText('Môn học'), { target: { value: '  Khoa   học  ' } });
    fireEvent.change(form.getByLabelText('Tên lớp học'), { target: { value: 'Khoa học 10B' } });
    fireEvent.click(form.getByRole('button', { name: 'Tạo lớp' }));
    expect(await nav.findByRole('link', { name: 'Khoa học 10B' })).toHaveAttribute('href', '/classes/new');
    expect(await main.findByText('Khoa học 10B')).toBeInTheDocument();
    expect(nav.getByText('Lớp tôi dạy (1)')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    const post = request.mock.calls.find(([url, init]) => url === '/api/v1/classes' && init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      name: 'Khoa học 10B', subjectName: 'Khoa học', description: null, requireApproval: false,
    });
    const stats = main.getByLabelText('Thống kê toàn bộ lớp học');
    await waitFor(() => expect(Array.from(stats.querySelectorAll('dd'), el => el.textContent)).toEqual(['2', '2', '8', '2']));
    for (const url of ['/api/v1/classes/admin-summary', '/api/v1/classes?ownedOnly=true'])
      expect(request.mock.calls.filter(([path]) => path === url).length).toBeGreaterThan(1);
  });

  it('allows delegation at the personal limit and edits, archives and restores the assigned class', async () => {
    useAuthStore.setState({ accessToken: null });
    const request = mockAdminClasses(Array.from({ length: 20 }, (_, i) => makeClass(String(i), 'Lớp ' + i, 'admin-1')));
    renderClassesPage(true);
    const nav = within(screen.getByRole('navigation', { name: 'Điều hướng chính' }));
    const main = within(screen.getByRole('main'));
    expect(await main.findByText('Danh sách lớp học (20)')).toBeInTheDocument();
    fireEvent.click(main.getByRole('button', { name: 'Tạo lớp học mới' }));
    let form = within(screen.getByRole('dialog'));
    expect(form.getByRole('button', { name: 'Tạo lớp' })).toBeDisabled();
    await form.findByRole('option', { name: /Cô Lan/ });
    fireEvent.change(form.getByLabelText('Giáo viên phụ trách'), { target: { value: 'teacher-1' } });
    fireEvent.change(form.getByLabelText('Môn học'), { target: { value: 'Tin học' } });
    fireEvent.change(form.getByLabelText('Tên lớp học'), { target: { value: 'Tin 11A' } });
    fireEvent.click(form.getByRole('button', { name: 'Tạo lớp' }));
    expect(await main.findByText('Tin 11A')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/api/v1/classes', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"teacherId":"teacher-1"'),
    }));
    expect(nav.queryByText('Tin 11A')).toBeNull();
    expect(nav.getByText('Lớp tôi dạy (20)')).toBeInTheDocument();
    const row = (name: string) => within(main.getByText(name).closest('tr')!);
    fireEvent.click(row('Tin 11A').getByRole('button', { name: /Thao tác khác cho lớp Tin 11A/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sửa' }));
    form = within(screen.getByRole('dialog'));
    fireEvent.change(form.getByLabelText('Tên lớp học'), { target: { value: 'Tin 11B' } });
    fireEvent.click(form.getByRole('button', { name: 'Lưu thay đổi' }));
    await main.findByText('Tin 11B');
    fireEvent.click(row('Tin 11B').getByRole('button', { name: /Thao tác khác cho lớp Tin 11B/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Lưu trữ' }));
    expect(request.mock.calls.filter(([path]) => path === '/api/v1/classes/new')).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lưu trữ' }));
    await waitFor(() => expect(row('Tin 11B').getByText('Đã lưu trữ')).toBeInTheDocument());
    expect(request).toHaveBeenCalledWith('/api/v1/classes/new', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ status: 'ARCHIVED', rowVersion: 2 }),
    }));
    fireEvent.click(row('Tin 11B').getByRole('button', { name: /Thao tác khác cho lớp Tin 11B/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Khôi phục' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Khôi phục' }));
    await waitFor(() => expect(row('Tin 11B').getByText('Đang hoạt động')).toBeInTheDocument());
    expect(request).toHaveBeenCalledWith('/api/v1/classes/new/restore', { method: 'POST' });
    expect(nav.queryByText('Tin 11B')).toBeNull();
  });

  it('shows Tất cả lớp học, 4 summary cards, Tạo lớp học mới, filters, edit, archive and restore actions for ADMIN', async () => {
    const adminClasses: ClassItemDto[] = [
      {
        ...makeClass('c-t1', 'Tin học 11A1', 'teacher-1', 'ACTIVE'),
        subjectId: 'subj-cs',
        subjectName: 'Tin học',
        ownerTeacherName: 'Thầy Minh Tuấn',
        ownerTeacherEmail: 'tuan@school.edu.vn',
        joinCode: 'CS11A101',
        studentCount: 28,
      },
      {
        ...makeClass('c-t2', 'Toán 12A2 (Lưu trữ)', 'teacher-2', 'ARCHIVED'),
        subjectId: 'subj-math',
        subjectName: 'Toán học',
        ownerTeacherName: 'Cô Lan',
        ownerTeacherEmail: 'lan@school.edu.vn',
        joinCode: 'MT12A202',
        studentCount: 15,
      },
    ];

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/classes') return adminClasses;
      if (path === '/api/v1/classes/admin-summary') {
        return {
          totalClasses: 2,
          activeClasses: 1,
          archivedClasses: 1,
          uniqueStudentCount: 35,
          uniqueTeacherCount: 2,
        };
      }
      if (path === '/api/v1/subjects') {
        return [
          { id: 'subj-cs', code: 'CS', name: 'Tin học' },
          { id: 'subj-math', code: 'MATH', name: 'Toán học' },
        ];
      }
      if (path === '/api/v1/classes/c-t1' && init?.method === 'PATCH') {
        return { ...adminClasses[0], name: 'Tin học 11A1 Mới', rowVersion: 2 };
      }
      if (path === '/api/v1/classes/c-t2/restore' && init?.method === 'POST') {
        return { ...adminClasses[1], status: 'ACTIVE', rowVersion: 2 };
      }
      return [];
    });

    renderClassesPage();

    const heading = await screen.findByRole('heading', { name: 'Tất cả lớp học' });
    expect(heading).toBeInTheDocument();
    expect(heading.className).toContain('leading-snug');
    expect(heading).toHaveClass('scroll-mt-20');
    expect(heading.closest('section')).toHaveClass('pt-2');
    expect(screen.getByRole('button', { name: /Tạo lớp học mới/i })).toBeInTheDocument();
    expect(screen.getByText('Tổng số lớp học')).toBeInTheDocument();
    expect(screen.getByText('Tổng giáo viên phụ trách')).toBeInTheDocument();
    expect(await screen.findByText('35')).toBeInTheDocument();

    expect(await screen.findByText('Tin học 11A1')).toBeInTheDocument();
    expect(screen.getByText('Toán 12A2 (Lưu trữ)')).toBeInTheDocument();

    // Filter by status ARCHIVED -> hides ACTIVE row
    fireEvent.change(screen.getByLabelText('Lọc theo trạng thái'), { target: { value: 'ARCHIVED' } });
    expect(screen.queryByText('Tin học 11A1')).toBeNull();
    expect(screen.getByText('Toán 12A2 (Lưu trữ)')).toBeInTheDocument();

    // Restore archived class with confirmation from row action menu
    fireEvent.click(screen.getByRole('button', { name: /Thao tác khác cho lớp Toán 12A2/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Khôi phục' }));
    expect(await screen.findByText(/Khôi phục lớp Toán 12A2/i)).toBeInTheDocument();
    const restoreConfirmBtns = screen.getAllByRole('button', { name: 'Khôi phục' });
    fireEvent.click(restoreConfirmBtns[restoreConfirmBtns.length - 1]);
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith('/api/v1/classes/c-t2/restore', expect.objectContaining({ method: 'POST' })),
    );

    // Clear filter and edit c-t1
    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    expect(await screen.findByText('Tin học 11A1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Thao tác khác cho lớp Tin học 11A1/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sửa' }));
    expect(await screen.findByText('Chỉnh sửa thông tin lớp')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tên lớp học'), { target: { value: 'Tin học 11A1 Mới' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/classes/c-t1',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('"name":"Tin học 11A1 Mới"'),
        }),
      ),
    );
  });

  it('resets the scroll position when entering the admin list from a long page', async () => {
    mockAdminClasses([]);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.stubGlobal('scrollY', 640);
    try {
      renderClassesPage();
      await screen.findByRole('heading', { name: 'Tất cả lớp học' });
      expect(scroll).toHaveBeenCalledWith(0, 0);
    } finally {
      vi.unstubAllGlobals();
      scroll.mockRestore();
    }
  });

  it('manages another teacher’s class and students directly from class details', async () => {
    const path = '/api/v1/classes/foreign';
    let cls = {
      ...makeClass('foreign', 'Toán 11B', 'teacher-2'), subjectName: 'Toán',
      studentCount: 1, homeworkCount: 2, materialCount: 3, pendingStudentCount: 0,
    };
    const request = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (url, init) => {
      if (url === path + '/members') return cls.studentCount
        ? [{ id: 'm1', full_name: 'Mai Anh', role: 'STUDENT', status: 'ACTIVE' }] : [];
      if (url === path + '/members/m1' && init?.method === 'PATCH') {
        cls = { ...cls, studentCount: 0 };
        return {};
      }
      if (url === path + '/restore' && init?.method === 'POST') {
        cls = { ...cls, status: 'ACTIVE', rowVersion: cls.rowVersion + 1 };
        return cls;
      }
      if (url === path) {
        if (init?.method === 'PATCH') {
          cls = { ...cls, ...JSON.parse(String(init.body)), rowVersion: cls.rowVersion + 1 };
        }
        return cls;
      }
      return [];
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/classes/foreign?tab=quizzes']}>
          <Routes><Route path="/classes/:classId" element={<ClassDetailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('1 học sinh · 3 học liệu · 2 bài tập')).toBeInTheDocument();
    expect(screen.getByText(/MATH11A3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa lớp' }));
    fireEvent.change(screen.getByDisplayValue('Toán 11B'), { target: { value: 'Toán 11C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await screen.findByRole('heading', { name: 'Toán 11C' });
    fireEvent.click(screen.getByRole('button', { name: 'Quản lý thành viên' }));
    await screen.findByText('Mai Anh');
    fireEvent.click(screen.getByRole('button', { name: 'Xóa khỏi lớp' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
    await screen.findByText('0 học sinh · 3 học liệu · 2 bài tập');
    expect(request).toHaveBeenCalledWith(path + '/members/m1', {
      method: 'PATCH', body: JSON.stringify({ action: 'REMOVE' }),
    });
    for (const action of ['Lưu trữ', 'Khôi phục']) {
      fireEvent.click(await screen.findByRole('button', { name: action + ' lớp' }));
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(action + ' lớp Toán 11C?')).toBeInTheDocument();
      fireEvent.click(dialog.getByRole('button', { name: action }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }
    expect(screen.getByRole('button', { name: 'Lưu trữ lớp' })).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(path + '/quizzes');
  });

  it('allows ADMIN to open foreign ClassDetailPage without 403 on quizzes tab and exposes SettingsTab', async () => {
    const foreignClass: ClassItemDto = {
      ...makeClass('cls-foreign', 'Vật lý 11A1', 'teacher-other', 'ACTIVE'),
      subjectId: 'subj-phys',
      subjectName: 'Vật lý',
      ownerTeacherName: 'Thầy Hải',
      ownerTeacherEmail: 'hai@school.edu.vn',
    };

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/cls-foreign') return foreignClass;
      if (path === '/api/v1/subjects') return [{ id: 'subj-phys', code: 'PHYS', name: 'Vật lý' }];
      if (path === '/api/v1/classes/cls-foreign/materials') return [
        { id: 'm', title: 'Đề cương', isPublished: true, materialType: 'LINK', scanStatus: 'CLEAN', createdAt: '2026-01-01' },
      ];
      if (path === '/api/v1/classes/cls-foreign/members') return [];
      return [];
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/classes/cls-foreign?tab=quizzes']}>
          <Routes>
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Vật lý 11A1' })).toBeInTheDocument();
    expect(screen.getByText(/Giáo viên phụ trách: Thầy Hải/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tạo đề thi mới' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Duyệt lộ trình AI' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Phân tích lớp' })).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/classes/cls-foreign/quizzes');

    fireEvent.click(screen.getByRole('button', { name: 'Bài tập' }));
    expect(await screen.findByRole('button', { name: 'Giao bài tập mới' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Học liệu' }));
    expect(await screen.findByRole('button', { name: 'Đăng học liệu' })).toBeEnabled();
    fireEvent.click(await screen.findByRole('button', { name: 'Thu hồi' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Thu hồi' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/materials/m/revoke', { method: 'POST' }));

    // Settings tab is accessible for ADMIN on foreign class
    fireEvent.click(screen.getByRole('button', { name: 'Cài đặt lớp' }));
    expect(await screen.findByRole('button', { name: 'Lưu thay đổi' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu trữ lớp' })).toBeInTheDocument();
  });
});

it('lets a new teacher request approval when creating the first class with free-text subject input', async () => {
  vi.restoreAllMocks();
  useAuthStore.setState({ user: { id: 'new', fullName: 'An', email: 'an@example.org', sysRole: 'TEACHER', status: 'ACTIVE' } });
  const request = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path, init) => {
    if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'CS', name: 'Tin học' }];
    return init?.method === 'POST' ? makeClass('c1', 'Tin học', 'new') : [];
  });
  renderClassesPage();
  fireEvent.click(screen.getByRole('button', { name: /Tạo lớp mới/ }));
  const subjectInput = screen.getByLabelText('Môn học');
  expect(subjectInput.tagName).toBe('INPUT');
  expect(subjectInput).toHaveAttribute('type', 'text');
  expect(subjectInput).not.toHaveAttribute('list');
  expect(document.querySelector('datalist')).toBeNull();
  fireEvent.change(subjectInput, { target: { value: 'Tin học' } });
  const approval = screen.getByLabelText(/Yêu cầu duyệt thành viên/);
  expect(approval).not.toBeChecked();
  fireEvent.click(approval);
  fireEvent.change(screen.getByLabelText('Tên lớp học'), { target: { value: 'Tin học' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo lớp' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/classes', expect.objectContaining({
    method: 'POST',
    body: expect.stringContaining('"subjectName":"Tin học"'),
  })));
  expect(request).toHaveBeenCalledWith('/api/v1/classes', expect.objectContaining({
    body: expect.stringContaining('"requireApproval":true'),
  }));
});

it('allows typing any custom subject even when /subjects is empty and validates empty subject inline in Vietnamese', async () => {
  vi.restoreAllMocks();
  useAuthStore.setState({ user: { id: 't-custom', fullName: 'Cô Lan', email: 'lan@gmail.com', sysRole: 'TEACHER', status: 'ACTIVE' } });
  const request = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (_path, init) => {
    if (init?.method === 'POST') return makeClass('c-phys', 'Vật lý 12A1', 't-custom');
    return [];
  });

  renderClassesPage();
  fireEvent.click(await screen.findByRole('button', { name: /Tạo lớp mới/ }));

  // Submit empty -> shows Vietnamese inline validation errors without calling POST
  fireEvent.click(screen.getByRole('button', { name: 'Tạo lớp' }));
  expect(screen.getByText('Vui lòng nhập tên môn học.')).toBeInTheDocument();
  expect(screen.getByText('Vui lòng nhập tên lớp học.')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith('/api/v1/classes', expect.objectContaining({ method: 'POST' }));

  // Type a custom subject not in the list -> clears error and submits subjectName
  fireEvent.change(screen.getByLabelText('Môn học'), { target: { value: '  Vật lý 12  ' } });
  expect(screen.queryByText('Vui lòng nhập tên môn học.')).toBeNull();
  fireEvent.change(screen.getByLabelText('Tên lớp học'), { target: { value: '12A1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo lớp' }));

  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/api/v1/classes',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"subjectName":"Vật lý 12"'),
      }),
    ),
  );
});

it('saves manual approval with the current version and preserves other settings', async () => {
  vi.restoreAllMocks();
  const request = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({});
  render(<QueryClientProvider client={new QueryClient()}>
    <SettingsTab cls={makeClass('c1', 'Tin học', 'teacher')} parsedSettings={{ allow_late: false }} />
  </QueryClientProvider>);
  const toggle = screen.getByRole('checkbox', { name: 'Duyệt thành viên thủ công' });
  expect(screen.getByLabelText('Môn học')).not.toHaveAttribute('list');
  expect(document.querySelector('datalist')).toBeNull();
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(screen.getByText('Đang bật duyệt thủ công')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/ }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/classes/c1', expect.objectContaining({ method: 'PATCH' })));
  const call = request.mock.calls.find(([path]) => path === '/api/v1/classes/c1');
  expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
    rowVersion: 1, requireApproval: true, settings: { require_approval: true, allow_late: false },
  });
});

it('shows expired status and disables join code actions when class is ARCHIVED on ClassesPage', async () => {
  vi.restoreAllMocks();
  useAuthStore.setState({
    user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'TEACHER', status: 'ACTIVE' },
    accessToken: 'tok',
    isBootstrapped: true,
    isAccountLocked: false,
  });

  vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
    if (path === '/api/v1/classes') {
      return [
        { ...makeClass('c-act', 'Lớp đang mở', 'teacher-1'), joinCode: 'ACT111', joinCodeExpiresAt: null, status: 'ACTIVE' },
        { ...makeClass('c-arc', 'Lớp lưu trữ', 'teacher-1'), joinCode: 'ARC222', joinCodeExpiresAt: null, status: 'ARCHIVED' },
      ];
    }
    if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
    return [];
  });

  renderClassesPage();

  expect(await screen.findByText('Lớp tôi dạy (2)')).toBeInTheDocument();
  expect(screen.getByText('ACT111')).toBeInTheDocument();
  expect(screen.getByText('ARC222')).toBeInTheDocument();
  expect(screen.getByText('Mã đã hết hạn (Lớp đã lưu trữ)')).toBeInTheDocument();
});

describe('20 active classes limit (ARCHIVED excluded)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.getState().clearToasts();
    useAuthStore.setState({
      user: { id: 'teacher-1', email: 'teacher@gmail.com', fullName: 'Giáo viên 1', sysRole: 'TEACHER', status: 'ACTIVE' },
      accessToken: 'tok',
      isBootstrapped: true,
      isAccountLocked: false,
    });
  });

  it('shows active/20 excluding ARCHIVED classes and allows creating at 15/20', async () => {
    const classes: ClassItemDto[] = [
      ...Array.from({ length: 15 }, (_, i) => makeClass(`a-${i}`, `Lớp ${i + 1}`, 'teacher-1', 'ACTIVE', 20)),
      makeClass('arch-1', 'Lớp cũ 1', 'teacher-1', 'ARCHIVED', 20),
      makeClass('arch-2', 'Lớp cũ 2', 'teacher-1', 'ARCHIVED', 20),
    ];

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return classes;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Lớp tôi dạy (17)')).toBeInTheDocument();
    expect(screen.getByText(/Đang dùng/)).toHaveTextContent('Đang dùng 15/20 lớp hoạt động');
    expect(screen.queryByText(/\/ 5/)).toBeNull();
    expect(screen.queryByText(/\/ 30/)).toBeNull();
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).not.toBeDisabled();
    expect(screen.getByText('Lớp đã lưu trữ')).toBeInTheDocument();
  });

  it('disables Create Class and shows Vietnamese message when reaching 20/20 active classes', async () => {
    const classes: ClassItemDto[] = [
      ...Array.from({ length: 20 }, (_, i) => makeClass(`a-${i}`, `Lớp ${i + 1}`, 'teacher-1', 'ACTIVE', 20)),
      makeClass('arch-1', 'Lớp cũ 1', 'teacher-1', 'ARCHIVED', 20),
    ];

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return classes;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    renderClassesPage();

    expect(await screen.findByText('Lớp tôi dạy (21)')).toBeInTheDocument();
    expect(screen.getByText(/Đang dùng/)).toHaveTextContent('Đang dùng 20/20 lớp hoạt động');
    expect(screen.getByRole('button', { name: /Tạo lớp mới/i })).toBeDisabled();
    expect(
      screen.getByText('Bạn đã đạt giới hạn 20 lớp đang hoạt động. Hãy lưu trữ bớt lớp cũ trước khi tạo lớp mới.'),
    ).toBeInTheDocument();
  });

  it('shows clean Vietnamese toast when restore fails with MAX_ACTIVE_CLASSES_REACHED', async () => {
    const msg = 'Bạn đã đạt giới hạn 20 lớp đang hoạt động. Hãy lưu trữ bớt một lớp trước khi khôi phục.';
    vi.spyOn(apiClient, 'apiFetch').mockRejectedValue({
      statusCode: 409,
      errorCode: 'MAX_ACTIVE_CLASSES_REACHED',
      message: formatUserFriendlyError('MAX_ACTIVE_CLASSES_REACHED', msg, 409),
      requestId: 'req-1',
    });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsTab cls={makeClass('arch-1', 'Toán cũ', 'teacher-1', 'ARCHIVED', 20)} parsedSettings={{}} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Khôi phục lớp' }));
    await waitFor(() => expect(useToastStore.getState().items).toHaveLength(1));
    const toast = useToastStore.getState().items[0];
    expect(toast.title).toBe('Không thể khôi phục lớp');
    expect(toast.description).toBe(msg);
    expect(toast.description).not.toContain('MAX_ACTIVE_CLASSES_REACHED');
  });
});

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{`${loc.pathname}${loc.search}`}</div>;
}

describe('ClassDetailPage Back navigation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.setState({ items: [] });
  });

  it('shows "Quay lại Tất cả lớp học" for ADMIN and preserves location.state.from when navigating from ClassesPage', async () => {
    useAuthStore.setState({
      user: { id: 'admin-1', fullName: 'Quản trị', email: 'admin@gmail.com', sysRole: 'ADMIN', status: 'ACTIVE' },
    });
    const cls = makeClass('cls-1', 'Tin học 11A1', 'teacher-1', 'ACTIVE');
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes') return [cls];
      if (path === '/api/v1/classes/cls-1') return cls;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'CS', name: 'Tin học' }];
      if (path === '/api/v1/classes/admin-summary') {
        return { totalClasses: 1, activeClasses: 1, archivedClasses: 0, uniqueStudentCount: 0, uniqueTeacherCount: 1 };
      }
      return [];
    });

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/classes?status=ACTIVE']}>
          <Routes>
            <Route path="/classes" element={<><LocationProbe /><ClassesPage /></>} />
            <Route path="/classes/:classId" element={<><LocationProbe /><ClassDetailPage /></>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const detailLink = await screen.findByRole('link', { name: 'Xem chi tiết' });
    fireEvent.click(detailLink);

    expect(await screen.findByRole('heading', { name: 'Tin học 11A1' })).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/classes/cls-1');

    const backBtn = screen.getByRole('button', { name: 'Quay lại Tất cả lớp học' });
    fireEvent.click(backBtn);

    expect(await screen.findByTestId('location-probe')).toHaveTextContent('/classes?status=ACTIVE');
  });

  it('falls back to /classes when ADMIN opens ClassDetailPage directly or state.from is invalid', async () => {
    useAuthStore.setState({
      user: { id: 'admin-1', fullName: 'Quản trị', email: 'admin@gmail.com', sysRole: 'ADMIN', status: 'ACTIVE' },
    });
    const cls = makeClass('cls-2', 'Toán 12A1', 'teacher-2', 'ACTIVE');
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/cls-2') return cls;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'MATH', name: 'Toán' }];
      return [];
    });

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[{ pathname: '/classes/cls-2', state: { from: 'https://evil.example' } }]}>
          <Routes>
            <Route path="/classes" element={<LocationProbe />} />
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const backBtn = await screen.findByRole('button', { name: 'Quay lại Tất cả lớp học' });
    fireEvent.click(backBtn);
    expect(await screen.findByTestId('location-probe')).toHaveTextContent('/classes');
  });

  it('shows "Quay lại danh sách lớp" for TEACHER and STUDENT and returns to /classes', async () => {
    useAuthStore.setState({
      user: { id: 'stu-1', fullName: 'Học sinh', email: 'stu@gmail.com', sysRole: 'STUDENT', status: 'ACTIVE' },
    });
    const cls = makeClass('cls-3', 'Vật lý 11A1', 'teacher-1', 'ACTIVE');
    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/api/v1/classes/cls-3') return cls;
      if (path === '/api/v1/subjects') return [{ id: 'subj-1', code: 'PHYS', name: 'Vật lý' }];
      return [];
    });

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/classes/cls-3']}>
          <Routes>
            <Route path="/classes" element={<LocationProbe />} />
            <Route path="/classes/:classId" element={<ClassDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const backBtn = await screen.findByRole('button', { name: 'Quay lại danh sách lớp' });
    fireEvent.click(backBtn);
    expect(await screen.findByTestId('location-probe')).toHaveTextContent('/classes');
  });
});
