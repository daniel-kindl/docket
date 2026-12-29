// The icons of the frame. Each stands next to a word, or its button has a name.
import type { JSX } from 'react';

const SHAPES = {
  back: <path d="M12 5l-5 5 5 5" />,
  plus: <path d="M10 4v12M4 10h12" />,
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
