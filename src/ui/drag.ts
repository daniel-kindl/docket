// What the lists of tasks and the roadmap have in common when the owner drags.
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';

/** A card that is held this near to the side of an area scrolls it, in pixels. */
const EDGE = 40;
/** In pixels for each second. */
const SCROLL_SPEED = 450;

/** Scrolls an area while a card is held at its edge. For a mouse, the browser does this. */
export function followEdge(area: HTMLElement, { vertical = false } = {}): () => void {
  let point: { x: number; y: number } | undefined;
  let frame = 0;
  let last = 0;
  const step = (time: number): void => {
    const { left, right, top, bottom } = area.getBoundingClientRect();
    // A page that was not drawn for a while must not jump.
    const distance = (SCROLL_SPEED * Math.min(time - last, 50)) / 1_000;
    last = time;
    const toward = (value: number, start: number, end: number): number => {
      if (value > end - EDGE) {
        return distance;
      }
      return value < start + EDGE ? -distance : 0;
    };
    if (point !== undefined) {
      area.scrollBy(toward(point.x, left, right), vertical ? toward(point.y, top, bottom) : 0);
    }
    frame = requestAnimationFrame(step);
  };
  const stop = (): void => {
    cancelAnimationFrame(frame);
    point = undefined;
  };
  return combine(
    monitorForElements({
      onDragStart: () => {
        if (window.matchMedia('(pointer: coarse)').matches) {
          frame = requestAnimationFrame(step);
        }
      },
      onDrag: ({ location }) => {
        const { clientX, clientY } = location.current.input;
        point = { x: clientX, y: clientY };
      },
      onDrop: stop,
    }),
    stop,
  );
}
