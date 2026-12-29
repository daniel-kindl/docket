import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * For `inert` of a form whose answer closes it: what the owner writes on the way would be lost.
 * When the form stays, the focus is again where it was.
 */
export function useHold(isPending: boolean): boolean {
  const heldRef = useRef<Element>(null);
  useLayoutEffect(() => {
    if (isPending) {
      heldRef.current = document.activeElement;
    }
  }, [isPending]);
  useEffect(() => {
    const held = heldRef.current;
    if (isPending || held === null) {
      return;
    }
    heldRef.current = null;
    // Not when something else has the focus now, such as the heading of a conflict.
    if (held instanceof HTMLElement && document.activeElement?.contains(held) !== false) {
      held.focus();
    }
  }, [isPending]);
  return isPending;
}
