// A long press of a finger. For a mouse, the browser has its drag.
import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

/** Before the browser of a phone opens its own menu, in milliseconds. */
const HOLD = 450;
/** A finger that goes further scrolls, in pixels. */
const STILL = 10;

interface Press {
  x: number;
  y: number;
  timer: number;
  isHeld: boolean;
  isDown: boolean;
}

export function useLongPress(onHold: (() => void) | undefined): {
  onPointerDown: (event: PointerEvent) => void;
  onPointerMove: (event: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onContextMenu: (event: MouseEvent) => void;
  onClickCapture: (event: MouseEvent) => void;
} {
  const pressRef = useRef<Press>(undefined);
  const stop = (): void => {
    window.clearTimeout(pressRef.current?.timer);
  };
  const end = (): void => {
    stop();
    pressRef.current = undefined;
  };
  // The card can leave under the finger.
  useEffect(
    () => () => {
      window.clearTimeout(pressRef.current?.timer);
    },
    [],
  );
  return {
    onPointerDown: ({ pointerType, isPrimary, clientX: x, clientY: y }) => {
      end();
      if (pointerType !== 'touch' || !isPrimary || onHold === undefined) {
        return;
      }
      const press: Press = { x, y, timer: 0, isHeld: false, isDown: true };
      press.timer = window.setTimeout(() => {
        press.isHeld = true;
        onHold();
      }, HOLD);
      pressRef.current = press;
    },
    onPointerMove: ({ clientX, clientY }) => {
      const press = pressRef.current;
      if (press !== undefined && Math.hypot(clientX - press.x, clientY - press.y) > STILL) {
        end();
      }
    },
    onPointerUp: () => {
      stop();
      if (pressRef.current !== undefined) {
        pressRef.current.isDown = false;
      }
    },
    onPointerCancel: end,
    onContextMenu: (event) => {
      if (pressRef.current?.isDown === true) {
        event.preventDefault();
      }
    },
    onClickCapture: (event) => {
      // The finger that leaves after a long press is no tap. A click of the keyboard has no count.
      if (pressRef.current?.isHeld === true && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }
      pressRef.current = undefined;
    },
  };
}
