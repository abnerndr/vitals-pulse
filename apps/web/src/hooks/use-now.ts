'use client';

import { useEffect, useState } from 'react';

/** Current time (ms), refreshed every `intervalMs`: keeps relative labels ("em 3 horas") fresh and render pure. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
