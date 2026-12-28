import { API_BASE_URL } from './api-client';

const HONORIFIC_PREFIXES = new Set(['thầy', 'cô', 'gv', 'admin', 'bs', 'ts', 'ths']);

/**
 * Resolves a stored avatar URL for <img src>. Relative API paths (e.g. /api/v1/users/avatars/...)
 * are prefixed with API_BASE_URL so Vite dev server and separate-origin deployments render them directly.
 */
export function resolveAvatarUrl(avatarUrl?: string | null): string | null {
  const trimmed = (avatarUrl ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/')) {
    return `${API_BASE_URL}${trimmed}`;
  }
  return trimmed;
}

/**
 * Returns 2-letter uppercase initials for a user's avatar, ignoring common Vietnamese honorifics
 * such as "Thầy" or "Cô" so "Thầy Nguyễn Minh Tuấn" resolves consistently to "MT".
 */
export function getAvatarInitials(fullName?: string | null, email?: string | null): string {
  const raw = (fullName ?? '').trim();
  if (!raw) {
    const emailChar = (email ?? '').trim()[0];
    return emailChar ? emailChar.toUpperCase() : 'SC';
  }

  const words = raw.split(/\s+/).filter(Boolean);
  const meaningful =
    words.length > 2 && HONORIFIC_PREFIXES.has(words[0].toLowerCase()) ? words.slice(1) : words;

  if (meaningful.length === 1) {
    return meaningful[0].slice(0, 2).toUpperCase();
  }
  const secondLast = meaningful[meaningful.length - 2][0] ?? '';
  const last = meaningful[meaningful.length - 1][0] ?? '';
  return `${secondLast}${last}`.toUpperCase();
}
