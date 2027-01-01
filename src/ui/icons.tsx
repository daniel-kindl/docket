// The icons of the frame. Each stands next to a word, or its button has a name.
import type { JSX } from 'react';
import type { TaskState } from '../shared/schemas.ts';

const SHAPES = {
  back: <path d="M12 5l-5 5 5 5" />,
  plus: <path d="M10 4v12M4 10h12" />,
  grip: <path d="M7.5 5v.1M12.5 5v.1M7.5 10v.1M12.5 10v.1M7.5 15v.1M12.5 15v.1" />,
  warning: <path d="M10 3.2 17.5 16h-15zM10 8.2v3.6M10 13.9v.1" />,
  link: (
    <path d="M8.5 11.5a3 3 0 0 0 4.3 0l2.4-2.4a3 3 0 0 0-4.3-4.3l-1 1M11.5 8.5a3 3 0 0 0-4.3 0l-2.4 2.4a3 3 0 0 0 4.3 4.3l1-1" />
  ),
};

export type IconName = keyof typeof SHAPES;

export function Icon({ name }: { name: IconName }): JSX.Element {
  return (
    <svg className="glyph" viewBox="0 0 20 20" aria-hidden="true">
      {SHAPES[name]}
    </svg>
  );
}

const ring = <circle cx="7" cy="7" r="5.6" />;
const full = <circle className="full" cx="7" cy="7" r="6.4" />;

/** A task in Done can be there because nobody should do it. */
type Circle = TaskState | 'cancelled';

const CIRCLES: Record<Circle, JSX.Element> = {
  later: <circle cx="7" cy="7" r="5.6" strokeDasharray="2 2.4" />,
  next: ring,
  doing: (
    <>
      {ring}
      <path className="full" d="M7 7V3.4a3.6 3.6 0 0 1 0 7.2z" />
    </>
  ),
  done: (
    <>
      {full}
      <path className="sign" d="M4.3 7.2l1.9 1.9 3.6-3.9" />
    </>
  ),
  cancelled: (
    <>
      {ring}
      <path d="M4.6 9.4l4.8-4.8" />
    </>
  ),
};

/** The circle of a task. */
export const circleOf = ({ state, cancelled }: { state: TaskState; cancelled: boolean }): Circle =>
  cancelled ? 'cancelled' : state;

/** The state of a task as a circle. The word for it is beside it. */
export function StatusCircle({ of }: { of: Circle }): JSX.Element {
  return (
    <svg className={`circle ${of}`} viewBox="0 0 14 14" aria-hidden="true">
      {CIRCLES[of]}
    </svg>
  );
}
