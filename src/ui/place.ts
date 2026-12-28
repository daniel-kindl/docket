// Where a page is after it opens.
import { useLayoutEffect, useRef, type RefObject, type UIEventHandler } from 'react';
import { useLocation } from 'wouter';
import { MOVES } from './api.ts';

/** With these, the owner takes over the position. */
const INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/** Whether the browser just opened this page with Back or Forward. */
let isReturn = false;

// Before the router, which then shows the other page.
for (const move of MOVES) {
  window.addEventListener(
    move,
    ({ type }) => {
      isReturn = type === 'popstate';
    },
    { capture: true },
  );
}
for (const input of INPUTS) {
  window.addEventListener(
    input,
    () => {
      isReturn = false;
    },
    { capture: true, passive: true },
  );
}

/** For a focus that the page sets itself. When it opens after Back, its old position stays. */
export function focusInPlace(element: HTMLElement | null | undefined): void {
  element?.focus({ preventScroll: isReturn });
}

/** Keeps the position while the content that it needs is not there yet. Returns how to stop. */
function holdPlace(area: HTMLElement, top: number, onEnd: () => void): () => void {
  let last = 0;
  const observer = new MutationObserver(() => {
    apply();
  });
  const stop = (): void => {
    observer.disconnect();
    area.removeEventListener('scroll', check);
    for (const input of INPUTS) {
      window.removeEventListener(input, end, { capture: true });
    }
  };
  function end(): void {
    stop();
    onEnd();
  }
  // A position can have a fraction.
  const isAt = (place: number): boolean => Math.abs(area.scrollTop - place) <= 1;
  /** A screen reader scrolls without an input. */
  function check(): void {
    if (!isAt(last)) {
      end();
    }
  }
  function apply(): void {
    area.scrollTo({ top });
    last = area.scrollTop;
    if (isAt(top)) {
      end();
    }
  }
  observer.observe(area, { childList: true, subtree: true });
  area.addEventListener('scroll', check, { passive: true });
  for (const input of INPUTS) {
    window.addEventListener(input, end, { capture: true, passive: true });
  }
  apply();
  return stop;
}

/**
 * A page opens at its top, and Back and Forward open it where the owner left it. The browser does
 * this only for a whole document, and here `main` scrolls. `useAreaPlace` does it for an area inside
 * the page.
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
    // An address with a part of the page shows that part.
    const top = isReturn && location.hash === '' ? (placesRef.current.get(path) ?? 0) : 0;
    placesRef.current.set(path, top);
    isHeldRef.current = true;
    return holdPlace(area, top, () => {
      isHeldRef.current = false;
      placesRef.current.set(path, area.scrollTop);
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

/** Where the owner left the areas inside the pages. */
const areas = new Map<string, ScrollToOptions>();

/** Like `usePlace`, for an area that scrolls by itself. It is shown together with its content. */
export function useAreaPlace(
  ref: RefObject<HTMLElement | null>,
  name: string,
  isShown = true,
): void {
  const [path] = useLocation();
  useLayoutEffect(() => {
    const area = ref.current;
    if (area === null) {
      return undefined;
    }
    const key = `${path} ${name}`;
    const start = { top: 0, left: 0 };
    area.scrollTo(isReturn ? (areas.get(key) ?? start) : start);
    return () => {
      areas.set(key, { top: area.scrollTop, left: area.scrollLeft });
    };
  }, [ref, path, name, isShown]);
}
