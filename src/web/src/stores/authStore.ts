import { create } from 'zustand';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl?: string | null;
  sysRole: 'USER' | 'ADMIN' | string;
  status: 'ACTIVE' | 'LOCKED' | string;
}

interface AuthState {
  accessToken: string | null;
  user: AuthUser | null;
  isBootstrapped: boolean;
  isAccountLocked: boolean;
  setSession: (token: string, user: AuthUser) => void;
  setAccessToken: (token: string | null) => void;
  setUser: (user: AuthUser | null) => void;
  setAccountLocked: (locked: boolean) => void;
  markBootstrapped: () => void;
  clearSession: () => void;
}

// STRICT RULE: Access token is stored ONLY in memory (never localStorage/sessionStorage).
export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  isBootstrapped: false,
  isAccountLocked: false,
  setSession: (accessToken, user) =>
    set({ accessToken, user, isBootstrapped: true, isAccountLocked: user.status === 'LOCKED' }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setUser: (user) => set({ user, isAccountLocked: user?.status === 'LOCKED' }),
  setAccountLocked: (isAccountLocked) =>
    set({ isAccountLocked, accessToken: null, isBootstrapped: true }),
  markBootstrapped: () => set({ isBootstrapped: true }),
  clearSession: () => set({ accessToken: null, user: null, isBootstrapped: true }),
}));
