import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * false during SSR and the hydration pass, true afterwards. Gates UI that depends on React Query
 * data which may already be in the cache when a streamed page chunk hydrates (e.g. the role from
 * useMe, fetched by the shell), which would otherwise mismatch the server-rendered skeleton.
 */
export function useMounted(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
