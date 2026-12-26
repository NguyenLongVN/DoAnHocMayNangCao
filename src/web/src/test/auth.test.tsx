import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { apiFetch } from '../lib/api-client';
import { useAuthStore } from '../stores/authStore';
import { MasteryBadge } from '../components/ui/MasteryBadge';

describe('Step 1 Auth & Design System', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('automatically refreshes access token on 401 and never writes tokens to localStorage/sessionStorage', async () => {
    useAuthStore.getState().setSession('expired-token', {
      id: 'u1',
      email: 'sv@gmail.com',
      fullName: 'Sinh Vien',
      sysRole: 'STUDENT',
      status: 'ACTIVE',
    });

    const fetchMock = vi
      .fn()
      // 1st call -> 401
      .mockResolvedValueOnce(new Response(JSON.stringify({ statusCode: 401 }), { status: 401 }))
      // refresh call -> 200 with new token
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'fresh-token',
            user: {
              id: 'u1',
              email: 'sv@gmail.com',
              fullName: 'Sinh Vien',
              sysRole: 'STUDENT',
              status: 'ACTIVE',
            },
          }),
          { status: 200 },
        ),
      )
      // retried call -> 200
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    const res = await apiFetch<{ ok: boolean }>('/api/v1/users/me');
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useAuthStore.getState().accessToken).toBe('fresh-token');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('sets accountLocked on 403 ACCOUNT_LOCKED', async () => {
    useAuthStore.getState().setSession('tok', {
      id: 'u1',
      email: 'sv@gmail.com',
      fullName: 'SV',
      sysRole: 'STUDENT',
      status: 'ACTIVE',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            statusCode: 403,
            errorCode: 'ACCOUNT_LOCKED',
            message: 'Locked',
            requestId: 'r1',
          }),
          { status: 403 },
        ),
      ),
    );

    await expect(apiFetch('/api/v1/users/me')).rejects.toMatchObject({ errorCode: 'ACCOUNT_LOCKED' });
    expect(useAuthStore.getState().isAccountLocked).toBe(true);
  });

  it('renders colorblind-safe MasteryBadge labels', () => {
    render(
      <div>
        <MasteryBadge status="GAP" score={0.35} />
        <MasteryBadge status="SHAKY" score={0.65} />
        <MasteryBadge status="STRONG" score={0.92} />
        <MasteryBadge status="INSUFFICIENT_DATA" />
      </div>,
    );
    expect(screen.getByText('Cần củng cố')).toBeInTheDocument();
    expect(screen.getByText('Chưa vững')).toBeInTheDocument();
    expect(screen.getByText('Thành thạo')).toBeInTheDocument();
    expect(screen.getByText('Chưa đủ dữ liệu')).toBeInTheDocument();
  });
});
