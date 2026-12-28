// An action often takes its own button away. Then the focus goes to the title, not to the start of
// the page.
import { useEffect, useRef, type FocusEvent, type RefObject } from 'react';
import { focusInPlace } from './place.ts';

export function useKeptFocus(): {
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** For the element around the title and all actions. */
  onFocus: (event: FocusEvent) => void;
} {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusedRef = useRef<Element>(undefined);
  useEffect(() => {
    if (focusedRef.current?.isConnected === false) {
      focusedRef.current = undefined;
      if (document.activeElement === document.body) {
        focusInPlace(headingRef.current);
      }
    }
  });
  return {
    headingRef,
    onFocus: ({ target }) => {
      focusedRef.current = target;
    },
  };
}
