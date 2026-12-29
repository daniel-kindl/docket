// The widths at which a page has another structure, the same as in the styles.
import { useCallback, useSyncExternalStore } from 'react';

const PHONE = window.matchMedia('(max-width: 800px)');
/** A finger is the main pointer. */
const TOUCH = window.matchMedia('(pointer: coarse)');
/** Beside the sidebar, there is no room for two columns or a time line here. */
const NARROW = window.matchMedia('(max-width: 1100px)');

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

export function useIsNarrow(): boolean {
  return useMatches(NARROW);
}

export function useIsPhone(): boolean {
  return useMatches(PHONE);
}

export function useIsTouch(): boolean {
  return useMatches(TOUCH);
}
