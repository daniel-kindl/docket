// The icons of the frame. Each stands next to a word, or its button has a name.
import type { JSX } from 'react';

const SHAPES = {
  add: <path d="M10 4v12M4 10h12" />,
  back: <path d="M12 5l-5 5 5 5" />,
  board: (
    <>
      <rect x="3" y="3.5" width="4" height="13" rx="1" />
      <rect x="8.5" y="3.5" width="4" height="8" rx="1" />
      <path d="M15 4.5v6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4.5" width="14" height="12" rx="2" />
      <path d="M3 8.5h14M7 3v3M13 3v3" />
    </>
  ),
  copy: <path d="M7 7V3.5h9.5V13H13M3.5 7H13v9.5H3.5z" />,
  minus: <path d="M5 10h10" />,
  settings: (
    <path d="M10 7.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M15.3 4.7l-1.6 1.6M6.3 13.7l-1.6 1.6" />
  ),
  warning: <path d="M10 3.2 17.5 16h-15zM10 8.2v3.6M10 13.9v.1" />,
  check: <path d="M4.5 10.5l3.6 3.6L15.5 6" />,
  dump: <path d="M10 3a5 5 0 0 0-2.6 9.3V14h5.2v-1.7A5 5 0 0 0 10 3zM8 17h4" />,
  flag: <path d="M5 17V3.5h10l-2.5 3.5L15 10.5H5" />,
  filter: <path d="M3 5.5h14M6 10h8M8.5 14.5h3" />,
  inbox: <path d="M3 11l2.2-6.5h9.6L17 11v4.5H3zM3 11h4l1 2h4l1-2h4" />,
  key: (
    <>
      <circle cx="7" cy="13" r="3" />
      <path d="M9.2 10.8L16 4M13 7l2 2" />
    </>
  ),
  link: (
    <path d="M8.5 11.5a3 3 0 0 0 4.3 0l2.4-2.4a3 3 0 0 0-4.3-4.3l-1 1M11.5 8.5a3 3 0 0 0-4.3 0l-2.4 2.4a3 3 0 0 0 4.3 4.3l1-1" />
  ),
  list: <path d="M3 5.5h14M3 10h14M3 14.5h14" />,
  move: <path d="M3 6.5h12l-3.5-3.5M17 13.5H5l3.5 3.5" />,
  more: <path d="M5 10h.01M10 10h.01M15 10h.01" />,
  open: <path d="M8 5l5 5-5 5" />,
  priority: <path d="M4 16v-3M10 16V9M16 16V5" />,
  question: <path d="M4 4.5h12v8.5H9.5L6 16v-3H4z" />,
  roadmap: <path d="M3 5h8M6 10h9M9 15h8" />,
  search: (
    <>
      <circle cx="9" cy="9" r="5.2" />
      <path d="M13 13l4 4" />
    </>
  ),
  time: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4l2.6 1.6" />
    </>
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
