import { useEffect, useState } from 'react';

// Mark an explicit action only after its list has refreshed. Polling never marks a row.
export function useRowFeedback() {
  const [recentId, setRecentId] = useState<string>();

  useEffect(() => {
    if (!recentId) return;
    const timer = window.setTimeout(() => setRecentId(undefined), 300);
    return () => window.clearTimeout(timer);
  }, [recentId]);

  return [recentId, setRecentId] as const;
}
