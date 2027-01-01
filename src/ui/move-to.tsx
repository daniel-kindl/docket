// Where the owner moves a task to without dragging (SPEC.md, R-035). The server says which places
// there are.
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import type { BoardMove, ColumnId, Undo } from '../shared/schemas.ts';
import { send } from './api.ts';
import { StatusCircle } from './icons.tsx';
import { useSingleKey } from './keys.ts';
import { showProblem } from './parts.tsx';

/** Moves a task. The answer can offer to take it back. */
export async function sendMove(
  id: string,
  column: ColumnId,
  { isPriority }: { isPriority: boolean },
): Promise<Undo | null> {
  const path = `/api/tasks/${encodeURIComponent(id)}`;
  const answer = await (isPriority
    ? send('POST', `${path}/group`, { group: 'priority', to: column })
    : send('POST', `${path}/column`, { column }));
  return (answer as { undo: Undo | null }).undo;
}

/** The targets of a move. */
export function MoveForm({
  moves,
  onMove,
  close,
}: {
  moves: BoardMove[];
  onMove: (move: BoardMove) => Promise<unknown>;
  close: () => void;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({ mutationFn: onMove, onSuccess: close });
  return (
    <div className="choices">
      {moves.map((move) => (
        <button
          key={move.column}
          type="button"
          className="button target"
          disabled={isPending}
          onClick={() => {
            mutate(move);
          }}
        >
          {move.category !== null && <StatusCircle of={move.category} />}
          {move.name}
        </button>
      ))}
      {error !== null && (
        <p ref={showProblem} className="danger" role="alert">
          {error.message}
        </p>
      )}
      <div className="buttons">
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** M opens Move for the card or the row that has the focus. */
export function useMoveKey(open: (id: string, element: Element) => void): void {
  useSingleKey('m', () => {
    const element = document.activeElement?.closest<HTMLElement>('[data-card], [data-task]');
    const id = element?.dataset['card'] ?? element?.dataset['task'];
    if (element !== null && element !== undefined && id !== undefined) {
      open(id, element);
    }
  });
}
