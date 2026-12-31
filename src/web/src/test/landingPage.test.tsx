import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';
import { useAuthStore } from '../stores/authStore';
import { useThemeStore } from '../stores/themeStore';

describe('Landing page & public routing', () => {
  beforeEach(() => {
    localStorage.clear();
    useThemeStore.getState().setTheme('light');
    useAuthStore.setState({
      accessToken: null,
      user: null,
      isBootstrapped: true,
      isAccountLocked: false,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify([]), { status: 200 }))),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
  });

  it('renders LandingPage at / for guests, switches learning cycle steps manually, and toggles theme', async () => {
    window.history.pushState({}, '', '/');
    render(<App />);

    expect(await screen.findByText('“Học, học nữa, học mãi”', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('— V.I. Lênin')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /Biết học sinh\s*đang hổng ở đâu,\s*và ôn đúng chỗ đó/,
    );
    const registerLinks = screen.getAllByRole('link', { name: 'Đăng ký tài khoản' });
    expect(registerLinks).toHaveLength(2);
    registerLinks.forEach((link) => expect(link).toHaveAttribute('href', '/register'));
    const loginLinks = screen.getAllByRole('link', { name: 'Đăng nhập' });
    expect(loginLinks.length).toBeGreaterThanOrEqual(1);
    loginLinks.forEach((link) => expect(link).toHaveAttribute('href', '/login'));
    expect(screen.getByRole('link', { name: 'Xem cách hoạt động' })).toHaveAttribute('href', '#vong-hoc-that');
    expect(screen.getAllByText('Giao diện minh họa với dữ liệu mẫu').length).toBeGreaterThanOrEqual(4);

    // Chuyển bước thủ công ở phần Một vòng học thật
    fireEvent.click(screen.getByRole('tab', { name: /Học sinh làm bài/ }));
    expect(screen.getByText(/y = x³ − 3x \+ 2/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Giáo viên duyệt/ }));
    expect(screen.getByText('Duyệt và gửi học sinh')).toBeInTheDocument();

    // Đổi chế độ Sáng/Tối qua themeStore
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang chế độ tối' }));
    expect(useThemeStore.getState().theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('never flashes LandingPage while restoring session on /', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    useAuthStore.setState({
      accessToken: null,
      user: null,
      isBootstrapped: false,
      isAccountLocked: false,
    });
    window.history.pushState({}, '', '/');
    render(<App />);

    expect(screen.getByText('Đang khôi phục phiên đăng nhập…')).toBeInTheDocument();
    expect(screen.queryByText('“Học, học nữa, học mãi”')).toBeNull();
  });

  it('redirects authenticated users from / straight to /classes without showing LandingPage', async () => {
    useAuthStore.setState({
      accessToken: 'tok',
      user: {
        id: 'u-teacher',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      isBootstrapped: true,
      isAccountLocked: false,
    });
    window.history.pushState({}, '', '/');
    render(<App />);

    await waitFor(() => expect(window.location.pathname).toBe('/classes'));
    expect(screen.queryByText('“Học, học nữa, học mãi”')).toBeNull();
  });

  it('opens register tab at /register and logo on /login and /register links back to /', async () => {
    window.history.pushState({}, '', '/register');
    const { unmount } = render(<App />);

    expect(screen.getByRole('button', { name: 'Tạo tài khoản' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Giáo viên' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Học sinh' })).toBeInTheDocument();
    expect(screen.getByTitle('Về trang giới thiệu SmartClass')).toHaveAttribute('href', '/');

    unmount();
    window.history.pushState({}, '', '/login');
    render(<App />);
    expect(screen.getByTitle('Về trang giới thiệu SmartClass')).toHaveAttribute('href', '/');
    fireEvent.click(screen.getByTitle('Về trang giới thiệu SmartClass'));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await screen.findByText('“Học, học nữa, học mãi”', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('navigates to LandingPage (/) when logging out', async () => {
    useAuthStore.setState({
      accessToken: 'tok',
      user: {
        id: 'u-teacher',
        email: 'teacher@gmail.com',
        fullName: 'Thầy Nguyễn Minh Tuấn',
        sysRole: 'TEACHER',
        status: 'ACTIVE',
      },
      isBootstrapped: true,
      isAccountLocked: false,
    });
    window.history.pushState({}, '', '/classes');
    render(<App />);

    const logoutBtn = await screen.findByRole('button', { name: /Đăng xuất/i });
    fireEvent.click(logoutBtn);

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await screen.findByText('“Học, học nữa, học mãi”', {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
