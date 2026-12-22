import type { components, paths } from '../types/api';
import { formatUserFriendlyError } from './displayLabels';
import { useAuthStore, type AuthUser } from '../stores/authStore';

export type Schemas = components['schemas'];
export type ApiPaths = paths;

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

export interface ApiError {
  statusCode: number;
  errorCode: string;
  message: string;
  requestId: string;
}

export function isApiError(err: unknown): err is ApiError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'statusCode' in err &&
    'errorCode' in err
  );
}

let refreshPromise: Promise<string | null> | null = null;

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        if (res.status === 403) {
          const body = (await res.json().catch(() => null)) as ApiError | null;
          if (body?.errorCode === 'ACCOUNT_LOCKED') {
            useAuthStore.getState().setAccountLocked(true);
            return null;
          }
        }
        useAuthStore.getState().clearSession();
        return null;
      }
      const data = (await res.json()) as { accessToken: string; user: AuthUser };
      useAuthStore.getState().setSession(data.accessToken, data.user);
      return data.accessToken;
    } catch {
      useAuthStore.getState().markBootstrapped();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export interface ApiFetchOptions extends RequestInit {
  skipAuthRefresh?: boolean;
}

export async function apiFetch<TResponse = unknown>(
  path: keyof paths | string,
  options: ApiFetchOptions = {},
): Promise<TResponse> {
  const { skipAuthRefresh, ...init } = options;
  const doRequest = async (token: string | null): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
  };

  let res = await doRequest(useAuthStore.getState().accessToken);

  if (res.status === 401 && !skipAuthRefresh && !String(path).startsWith('/api/v1/auth/')) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      res = await doRequest(newToken);
    }
  }

  if (!res.ok) {
    const err = (await res.json().catch(() => ({
      statusCode: res.status,
      errorCode: 'HTTP_ERROR',
      message: res.statusText || 'Lỗi kết nối máy chủ.',
      requestId: '',
    }))) as ApiError;

    if (path !== '/api/v1/auth/reset-password' && res.status === 403 && err.errorCode === 'ACCOUNT_LOCKED') {
      useAuthStore.getState().setAccountLocked(true);
    }
    err.message = formatUserFriendlyError(err.errorCode, err.message, res.status);
    throw err;
  }

  if (res.status === 204) {
    return undefined as TResponse;
  }

  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as TResponse;
}

export async function devLogin(body: Schemas['DevLoginRequest']): Promise<{ accessToken: string; user: AuthUser }> {
  const res = await apiFetch<{ accessToken: string; user: AuthUser }>('/api/v1/auth/dev-login', {
    method: 'POST',
    body: JSON.stringify(body),
    skipAuthRefresh: true,
  });
  useAuthStore.getState().setSession(res.accessToken, res.user);
  return res;
}

export async function logout(): Promise<void> {
  try {
    await apiFetch('/api/v1/auth/logout', { method: 'POST', skipAuthRefresh: true });
  } finally {
    useAuthStore.getState().clearSession();
  }
}
