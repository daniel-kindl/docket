// The widths at which a page has another structure, the same as in the styles.
import { useCallback, useSyncExternalStore } from 'react';

const PHONE = window.matchMedia('(max-width: 800px)');

function useMatches(query: MediaQueryList): boolean {
  const follow = useCallback(
    (notify: () => void) => {
      query.addEventListener('change', notify);
      return () => {
        query.removeEventListener('change', notify);
      };
    },
    [query],
  );
  return useSyncExternalStore(follow, () => query.matches);
}

export function useIsPhone(): boolean {
  return useMatches(PHONE);
}
