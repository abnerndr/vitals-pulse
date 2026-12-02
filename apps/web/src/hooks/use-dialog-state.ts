import { useState } from 'react';

/** Increments each time `open` flips to true, to remount forms with fresh defaults. */
export function useOpenSession(open: boolean): number {
  const [state, setState] = useState({ prev: open, n: 0 });
  if (state.prev !== open) setState({ prev: open, n: open ? state.n + 1 : state.n });
  return state.n;
}

/** Last non-null value, so dialog content does not blank/flip while the close animation runs. */
export function useRetained<T>(value: T | null): T | null {
  const [kept, setKept] = useState<T | null>(value);
  if (value !== null && value !== kept) setKept(value);
  return value ?? kept;
}
