import { useEffect, useState } from 'react';

export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

/** Compare editable fields only. Keep changes made while a save was in flight. */
export function useDraftChanges(fields: unknown[], ready: boolean) {
  const snapshot = JSON.stringify(fields);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) setSaved(null);
    else if (saved === null) setSaved(snapshot);
  }, [ready, snapshot, saved]);
  const dirty = ready && saved !== null && saved !== snapshot;
  useUnsavedWarning(dirty);
  return {
    dirty,
    capture: () => snapshot,
    markSaved: (value?: string) => setSaved(value ?? null),
  };
}
