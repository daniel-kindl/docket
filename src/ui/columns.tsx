// What the board and its list have in common: the folded columns, and the marks of a card.
import { useState, type JSX } from 'react';
import type { BoardCard, BoardColumn, Category, ColumnId } from '../shared/schemas.ts';
import { formatDay, formatMinutes } from './format.ts';
import { PriorityMark } from './parts.tsx';

const FOLDING: Category[] = ['backlog', 'completed', 'cancelled'];
const STORAGE = 'docket.unfolded';
/** The browser remembers which columns the owner unfolded. */
function readUnfolded(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? '[]');
    return Array.isArray(stored) ? stored.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

const ICONS: Record<Category, JSX.Element> = {
  backlog: <circle cx="8" cy="8" r="6" strokeDasharray="2 2.4" />,
  ready: <circle cx="8" cy="8" r="6" />,
  active: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path className="fill" d="M8 5a3 3 0 0 1 0 6z" />
    </>
  ),
  review: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path className="fill" d="M8 8V5a3 3 0 1 1-3 3z" />
    </>
  ),
  done: (
    <>
      <circle cx="8" cy="8" r="6" />
      <circle className="fill" cx="8" cy="8" r="3" />
    </>
  ),
  completed: (
    <>
      <circle className="fill" cx="8" cy="8" r="7" />
      <path className="cut-out" d="m5 8 2 2 4-4" />
    </>
  ),
  cancelled: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="m6 6 4 4m0-4-4 4" />
    </>
  ),
};

export function CategoryIcon({ category }: { category: Category }): JSX.Element {
  return (
    <svg className={`category ${category}`} viewBox="0 0 16 16" aria-hidden="true">
      {ICONS[category]}
    </svg>
  );
}

export const canFold = ({ category }: BoardColumn): boolean =>
  category !== null && FOLDING.includes(category);

/** Which columns are folded, on the board and in its list. */
export function useFolding(): {
  isFolded: (column: BoardColumn) => boolean;
  toggle: (column: ColumnId) => void;
} {
  const [unfolded, setUnfolded] = useState(readUnfolded);
  return {
    isFolded: (column) => canFold(column) && !unfolded.includes(String(column.column)),
    toggle: (column) => {
      const key = String(column);
      const next = unfolded.includes(key)
        ? unfolded.filter((other) => other !== key)
        : [...unfolded, key];
      localStorage.setItem(STORAGE, JSON.stringify(next));
      setUnfolded(next);
    },
  };
}

/**
 * The order where the columns are one below the other: what waits for the owner first, and what
 * folds last.
 */
export const inOrder = (columns: BoardColumn[]): BoardColumn[] => {
  const rank = (column: BoardColumn): number => (column.waits ? 0 : canFold(column) ? 2 : 1);
  return columns.toSorted((a, b) => rank(a) - rank(b));
};

/** Why a task waits for the owner, or why no agent can start it. */
export function StateMarks({ card }: { card: BoardCard }): JSX.Element {
  const { status, waiting, needs_you, blocked } = card;
  return (
    <>
      {status !== null && (
        <span className="card-status">
          <CategoryIcon category={status.category} />
          {status.name}
        </span>
      )}
      {needs_you && <span className="attention">Question</span>}
      {waiting && !needs_you && <span className="approved">Approved</span>}
      {blocked && <span className="strong">Blocked</span>}
    </>
  );
}

/** The marks of a card. A card without one has no line for them. */
export function CardMarks({ card }: { card: BoardCard }): JSX.Element | null {
  const { status, waiting, needs_you, blocked, priority, due, minutes, checked } = card;
  const isPlain = priority === null && due === null && minutes === null && checked === null;
  return isPlain && status === null && !waiting && !needs_you && !blocked ? null : (
    <span className="meta card-marks">
      <StateMarks card={card} />
      {priority !== null && priority !== 'normal' && <PriorityMark priority={priority} />}
      {due !== null && <span>Due {formatDay(due)}</span>}
      {checked !== null && (
        <span>
          {checked.done} of {checked.total}
        </span>
      )}
      {minutes !== null && <span>{formatMinutes(minutes)}</span>}
    </span>
  );
}
