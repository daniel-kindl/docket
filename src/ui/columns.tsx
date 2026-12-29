// What the board and its list have in common: the columns that fold, and the words for them.
import { useState, type JSX } from 'react';
import { StatusCircle } from './icons.tsx';
import type { BoardColumn, Category, ColumnId } from '../shared/schemas.ts';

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

/** A column that folds, as words below the others. They stay when it is unfolded. */
export function FoldButton({
  column: { column, name, total, category },
  isFolded,
  onFold,
}: {
  column: BoardColumn;
  isFolded: boolean;
  onFold: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="fold"
      data-fold={column}
      aria-label={`${isFolded ? 'Unfold' : 'Fold'} ${name} ${total}`}
      aria-expanded={!isFolded}
      onClick={onFold}
    >
      {category !== null && <StatusCircle of={category} />}
      {name} {total}
    </button>
  );
}
