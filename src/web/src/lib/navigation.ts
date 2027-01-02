import { useCallback, useLayoutEffect, type MouseEvent } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

const SESSION_STORAGE_KEY = 'smartclass_nav_history_v1';
const MAX_HISTORY_ENTRIES = 50;

const DISALLOWED_BACK_PATTERNS: RegExp[] = [
  /^\/$/,
  /^\/login(?:\/|$)/,
  /^\/register(?:\/|$)/,
  /^\/forgot-password(?:\/|$)/,
  /^\/reset-password(?:\/|$)/,
  /^\/account-locked(?:\/|$)/,
  /^\/auth\/google\/callback(?:\/|$)/,
  /^\/attempts\/[^/]+$/,
];

interface BrowserHistoryEntry {
  idx: number;
  path: string;
}

let browserHistoryCache: BrowserHistoryEntry[] | null = null;
let memoryHistoryStack: string[] = [];

function getBrowserHistoryIdx(): number | null {
  if (typeof window === 'undefined') return null;
  const state = window.history.state as { idx?: unknown } | null;
  return typeof state?.idx === 'number' ? state.idx : null;
}

function readBrowserHistory(): BrowserHistoryEntry[] {
  if (browserHistoryCache !== null) return browserHistoryCache;
  if (typeof window === 'undefined') {
    browserHistoryCache = [];
    return browserHistoryCache;
  }
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        browserHistoryCache = parsed.filter(
          (item): item is BrowserHistoryEntry =>
            Boolean(item) &&
            typeof (item as BrowserHistoryEntry).idx === 'number' &&
            typeof (item as BrowserHistoryEntry).path === 'string',
        );
        return browserHistoryCache;
      }
    }
  } catch {
    // Ignore sessionStorage errors (e.g. private mode / quota)
  }
  browserHistoryCache = [];
  return browserHistoryCache;
}

function writeBrowserHistory(entries: BrowserHistoryEntry[]): void {
  const trimmed = entries.slice(-MAX_HISTORY_ENTRIES);
  browserHistoryCache = trimmed;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore sessionStorage errors
  }
}

export function isSafeInternalPath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  return true;
}

function stripSearchAndHash(path: string): string {
  const idx = path.search(/[?#]/);
  return idx === -1 ? path : path.slice(0, idx);
}

function isDisallowedBackPath(path: string, extraPatterns?: RegExp[]): boolean {
  if (!isSafeInternalPath(path)) return true;
  const pathname = stripSearchAndHash(path);
  if (DISALLOWED_BACK_PATTERNS.some((re) => re.test(pathname))) return true;
  if (extraPatterns?.some((re) => re.test(pathname))) return true;
  return false;
}

/**
 * Records in-app route visits so back buttons can return to the actual
 * previous page (including query/tab state) and fall back safely when
 * opened directly or after login/reload.
 */
export function RouteHistoryTracker() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const currentPath = `${location.pathname}${location.search}`;

  useLayoutEffect(() => {
    const idx = getBrowserHistoryIdx();
    if (idx !== null) {
      const existing = readBrowserHistory().filter((entry) => entry.idx < idx);
      existing.push({ idx, path: currentPath });
      writeBrowserHistory(existing);
      return;
    }

    if (navigationType === 'REPLACE') {
      if (memoryHistoryStack.length === 0) {
        memoryHistoryStack = [currentPath];
      } else {
        memoryHistoryStack = [...memoryHistoryStack.slice(0, -1), currentPath];
      }
      return;
    }

    if (navigationType === 'POP') {
      const lastMatch = memoryHistoryStack.lastIndexOf(currentPath);
      if (lastMatch !== -1) {
        memoryHistoryStack = memoryHistoryStack.slice(0, lastMatch + 1);
      } else {
        memoryHistoryStack = [...memoryHistoryStack, currentPath].slice(-MAX_HISTORY_ENTRIES);
      }
      return;
    }

    if (memoryHistoryStack[memoryHistoryStack.length - 1] !== currentPath) {
      memoryHistoryStack = [...memoryHistoryStack, currentPath].slice(-MAX_HISTORY_ENTRIES);
    }
  }, [currentPath, navigationType]);

  return null;
}

export function resetNavigationHistory(): void {
  browserHistoryCache = null;
  memoryHistoryStack = [];
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

export interface UseBackNavigationOptions {
  disallowPreviousPatterns?: RegExp[];
}

export interface BackNavigationResult {
  to: string;
  onClick: (event: MouseEvent<HTMLElement>) => void;
  goBack: () => void;
}

export function useBackNavigation(
  fallbackTo: string,
  options?: UseBackNavigationOptions,
): BackNavigationResult {
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = `${location.pathname}${location.search}`;
  const extraPatterns = options?.disallowPreviousPatterns;

  const stateFrom = (location.state as { from?: unknown } | null)?.from;
  let resolvedTo = fallbackTo;
  let useHistoryBack = false;

  if (
    isSafeInternalPath(stateFrom) &&
    stateFrom !== currentPath &&
    !isDisallowedBackPath(stateFrom, extraPatterns)
  ) {
    resolvedTo = stateFrom;
    useHistoryBack = false;
  } else {
    const idx = getBrowserHistoryIdx();
    if (idx !== null) {
      if (idx > 0) {
        const entries = readBrowserHistory().filter((entry) => entry.idx < idx);
        const immediate = entries[entries.length - 1];
        if (
          immediate &&
          immediate.idx === idx - 1 &&
          immediate.path !== currentPath &&
          !isDisallowedBackPath(immediate.path, extraPatterns)
        ) {
          resolvedTo = immediate.path;
          useHistoryBack = true;
        } else {
          for (let i = entries.length - 1; i >= 0; i -= 1) {
            const candidate = entries[i];
            if (
              candidate.path !== currentPath &&
              !isDisallowedBackPath(candidate.path, extraPatterns)
            ) {
              resolvedTo = candidate.path;
              useHistoryBack = false;
              break;
            }
          }
        }
      }
    } else if (memoryHistoryStack.length > 0) {
      const top = memoryHistoryStack[memoryHistoryStack.length - 1];
      const endIndex = top === currentPath ? memoryHistoryStack.length - 2 : memoryHistoryStack.length - 1;
      if (endIndex >= 0) {
        const immediate = memoryHistoryStack[endIndex];
        if (
          immediate &&
          immediate !== currentPath &&
          !isDisallowedBackPath(immediate, extraPatterns)
        ) {
          resolvedTo = immediate;
          useHistoryBack = true;
        } else {
          for (let i = endIndex - 1; i >= 0; i -= 1) {
            const candidate = memoryHistoryStack[i];
            if (candidate !== currentPath && !isDisallowedBackPath(candidate, extraPatterns)) {
              resolvedTo = candidate;
              useHistoryBack = false;
              break;
            }
          }
        }
      }
    }
  }

  const goBack = useCallback(() => {
    if (useHistoryBack) {
      navigate(-1);
      return;
    }
    navigate(resolvedTo);
  }, [navigate, resolvedTo, useHistoryBack]);

  const onClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      if (useHistoryBack) {
        event.preventDefault();
        navigate(-1);
      }
    },
    [navigate, useHistoryBack],
  );

  return { to: resolvedTo, onClick, goBack };
}
