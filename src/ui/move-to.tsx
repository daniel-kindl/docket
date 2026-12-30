// Where the owner moves a task to without dragging (SPEC.md, R-035). The server says which places
// there are.
import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type JSX } from 'react';
import type { BoardMove, ColumnId, Undo } from '../shared/schemas.ts';
import { send } from './api.ts';
import { useDraft } from './draft.ts';
import { StatusCircle } from './icons.tsx';
import { useSingleKey } from './keys.ts';
import { Form } from './form.tsx';
import { Field, FormEnd, showProblem } from './parts.tsx';

/** Moves a task. The answer can offer to take it back. */
export async function sendMove(
  id: string,
  column: ColumnId,
  { isPriority, ...more }: { isPriority: boolean; comment?: string; from?: string },
): Promise<Undo | null> {
  const path = `/api/tasks/${encodeURIComponent(id)}`;
  const answer = await (isPriority
    ? send('POST', `${path}/group`, { group: 'priority', to: column })
    : send('POST', `${path}/column`, { column, ...more }));
  return (answer as { undo: Undo | null }).undo;
}

/** The targets of a move. One from Done back to Ready asks what is wrong first. */
export function MoveForm({
  moves,
  target,
  draft,
  onMove,
  close,
}: {
  moves: BoardMove[];
  /** Where a drag went already, when only the words are missing. */
  target?: BoardMove | undefined;
  /** The name of the text that the owner writes, to keep it. */
  draft?: string;
  onMove: (move: BoardMove, comment?: string) => Promise<unknown>;
  close: () => void;
}): JSX.Element {
  const [chosen, setChosen] = useState(target);
  const formRef = useRef<HTMLFormElement>(null);
  const { keep, forget, sending } = useDraft(formRef, chosen === undefined ? undefined : draft);
  const { mutate, isPending, error, reset } = useMutation({
    mutationFn: async ({ move, comment }: { move: BoardMove; comment?: string }) => {
      await onMove(move, comment);
    },
  });
  if (chosen !== undefined) {
    return (
      <Form
        error={error}
        isPending={isPending}
        ref={formRef}
        onChange={keep}
        onSend={(form) => {
          const comment = new FormData(form).get('comment');
          const onSent = sending();
          mutate(
            { move: chosen, comment: typeof comment === 'string' ? comment : '' },
            {
              onSuccess: () => {
                onSent();
                close();
              },
            },
          );
        }}
      >
        <Field label="What is wrong" name="comment">
          <textarea name="comment" rows={4} maxLength={1_200} required autoFocus />
        </Field>
        <FormEnd
          label="Send back"
          error={error}
          isPending={isPending}
          onCancel={() => {
            forget();
            close();
          }}
        />
      </Form>
    );
  }
  return (
    <div className="choices">
      {moves.map((move) => (
        <button
          key={move.column}
          type="button"
          className="button target"
          disabled={isPending}
          onClick={() => {
            if (move.comment) {
              reset();
              setChosen(move);
            } else {
              mutate({ move }, { onSuccess: close });
            }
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
