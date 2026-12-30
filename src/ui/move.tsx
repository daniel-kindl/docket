// What the roadmap and the calendar share when the owner moves something to another place.
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { Form } from './form.tsx';
import { FormEnd } from './parts.tsx';

/** A thing that is shown in its new place before the server has said it. */
interface Placed<Move> {
  move: Move;
  /**
   * Set when the request is done: the time of the answer of the page before it. A newer one says
   * where the thing is.
   */
  until?: number;
}

/** How the last move of a thing ended. A move that a later one has replaced says neither. */
export interface Sent {
  error: Error | null;
  isDone: boolean;
}

/** What moves, with one name on each page that can move it. */
export type MovedName = `target-${number}` | `due-${string}`;

/** The last request for each thing. It outlives the page, which can be left and opened again. */
const lastRequests = new Map<MovedName, Promise<unknown>>();

/** Sends one request after the other, or an earlier move that arrives late undoes a later one. */
async function inOrder(name: MovedName, request: () => Promise<unknown>): Promise<void> {
  const before = lastRequests.get(name);
  const own = (async () => {
    await before?.catch(() => undefined);
    await request();
  })();
  lastRequests.set(name, own);
  try {
    await own;
  } finally {
    if (lastRequests.get(name) === own) {
      lastRequests.delete(name);
    }
  }
}

/**
 * The moves that the page shows ahead of the server, each under the key of what moved.
 * `updatedAt` is when the server gave what the page shows.
 */
export function useMoves<Key, Move>(
  updatedAt: number,
  request: (move: Move) => Promise<unknown>,
  nameOf: (key: Key) => MovedName,
): { moves: Map<Key, Move>; send: (key: Key, move: Move) => Promise<Sent> } {
  const updatedRef = useRef(updatedAt);
  useEffect(() => {
    updatedRef.current = updatedAt;
  }, [updatedAt]);
  const { mutateAsync } = useMutation({
    mutationFn: async ({ key, move }: { key: Key; move: Move }) => {
      await inOrder(nameOf(key), async () => request(move));
      // Before the page loads its data again, which is a part of the mutation.
      return updatedRef.current;
    },
  });
  const [placed, setPlaced] = useState(() => new Map<Key, Placed<Move>>());
  const latestRef = useRef(new Map<Key, Placed<Move>>());

  const send = async (key: Key, move: Move): Promise<Sent> => {
    const own: Placed<Move> = { move };
    latestRef.current.set(key, own);
    // A later move of the same thing has its place, whichever answer comes first.
    const settle = (next?: Placed<Move>): void => {
      setPlaced((old) => {
        if (old.get(key) !== own) {
          return old;
        }
        const others = [...old].filter(([other]) => other !== key);
        return new Map(next === undefined ? others : [...others, [key, next]]);
      });
    };
    setPlaced((old) => new Map(old).set(key, own));
    let error: Error | null = null;
    try {
      settle({ move, until: await mutateAsync({ key, move }) });
    } catch (problem) {
      settle();
      error = problem instanceof Error ? problem : new Error('Docket does not answer.');
    }
    const isLast = latestRef.current.get(key) === own;
    return { error: isLast ? error : null, isDone: isLast && error === null };
  };

  // For good: the page can show an older answer again, such as that of another month.
  const isOver = ({ until }: Placed<Move>): boolean => until !== undefined && updatedAt > until;
  if ([...placed.values()].some(isOver)) {
    setPlaced(new Map([...placed].filter(([, one]) => !isOver(one))));
  }
  const moves = new Map(
    [...placed].filter(([, one]) => !isOver(one)).map(([key, { move }]) => [key, move]),
  );
  return { moves, send };
}

/**
 * The focus goes where the moved thing went: to the element with `data-move` and the key that the
 * caller puts into the answer, or else to the area.
 */
export function useMoveFocus(
  areaRef: RefObject<HTMLElement | null>,
  isAsking: boolean,
): RefObject<string | undefined> {
  const focusRef = useRef<string>(undefined);
  useEffect(() => {
    const key = focusRef.current;
    // A modal dialog keeps the focus inside, so this waits until it is closed.
    if (key === undefined || isAsking) {
      return;
    }
    const area = areaRef.current;
    const moved = area?.querySelector<HTMLElement>(`[data-move="${key}"]`);
    // It can be outside of what the area shows now.
    (moved?.checkVisibility() === true ? moved : area)?.focus();
    focusRef.current = undefined;
  });
  return focusRef;
}

/** A move in a dialog, the way without dragging. */
export function MoveDialog({
  name,
  about,
  isUnchanged,
  onMove,
  onClose,
  children,
}: {
  name: string;
  /** What tells it from another thing with the same name. */
  about?: string;
  isUnchanged: boolean;
  /** The answer says what went wrong. */
  onMove: () => Promise<Error | null>;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(false);
  useEffect(() => {
    if (ref.current?.open === false) {
      ref.current.showModal();
    }
  }, []);
  const close = (): void => {
    ref.current?.close();
  };
  const save = async (): Promise<void> => {
    if (isUnchanged) {
      close();
      return;
    }
    setError(null);
    setIsPending(true);
    const problem = await onMove();
    setError(problem);
    setIsPending(false);
    if (problem === null) {
      close();
    }
  };
  const title = `Move ${name}`;
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose}>
      <h2>{title}</h2>
      {about !== undefined && <p className="muted">{about}</p>}
      <Form
        error={error}
        isPending={isPending}
        onSend={() => {
          void save();
        }}
      >
        {children}
        <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
      </Form>
    </dialog>
  );
}
