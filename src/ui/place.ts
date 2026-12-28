// Where a page is after it opens.
import { useLayoutEffect, useRef, type RefObject, type UIEventHandler } from 'react';
import { MOVES } from './api.ts';

/** Whether the browser opened this page with Back or Forward. */
let isReturn = false;

for (const move of MOVES) {
  // Before the router, which then shows the other page.
  window.addEventListener(
    move,
    ({ type }) => {
      isReturn = type === 'popstate';
    },
    { capture: true },
  );
}

/** For the focus that a page sets when it opens. After Back, the old position is stronger. */
export function focusOnOpen(element: HTMLElement | null | undefined): void {
  element?.focus({ preventScroll: isReturn });
}

/** With these, the owner takes over the position. */
const INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/** Keeps the position while the content that it needs is not there yet. Returns how to stop. */
function holdPlace(area: HTMLElement, top: number, onEnd: () => void): () => void {
  const observer = new MutationObserver(() => {
    apply();
  });
  const stop = (): void => {
    observer.disconnect();
    for (const input of INPUTS) {
      window.removeEventListener(input, end, { capture: true });
    }
  };
  function end(): void {
    stop();
    onEnd();
  }
  function apply(): void {
    area.scrollTo({ top });
    // A position can have a fraction.
    if (Math.abs(area.scrollTop - top) <= 1) {
      end();
    }
  }
  observer.observe(area, { childList: true, subtree: true });
  for (const input of INPUTS) {
    window.addEventListener(input, end, { capture: true, passive: true });
  }
  apply();
  return stop;
}

/**
 * A page opens at its top, and Back and Forward open it where the owner left it. The browser does
 * this only for a whole document, and here `main` scrolls. A column of the board that scrolls by
 * itself starts at its top.
 */
export function usePlace(path: string): {
  ref: RefObject<HTMLElement | null>;
  onScroll: UIEventHandler<HTMLElement>;
} {
  const ref = useRef<HTMLElement>(null);
  const placesRef = useRef(new Map<string, number>());
  const isHeldRef = useRef(false);
  useLayoutEffect(() => {
    const area = ref.current;
    if (area === null) {
      return undefined;
    }
    const top = isReturn ? (placesRef.current.get(path) ?? 0) : 0;
    // At the top already, no event of the area tells the new position.
    placesRef.current.set(path, top);
    isHeldRef.current = true;
    return holdPlace(area, top, () => {
      isHeldRef.current = false;
    });
  }, [path]);
  return {
    ref,
    onScroll: ({ currentTarget }) => {
      if (!isHeldRef.current) {
        placesRef.current.set(path, currentTarget.scrollTop);
      }
    },
  };
}
