// The board of one project or of all projects (SPEC.md, R-035). The server says which columns
// there are, what is in them and where a card can go. This page draws it and sends each move.
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type {
  Board,
  BoardBy,
  BoardCard,
  BoardColumn,
  Category,
  ColumnId,
} from '../../shared/schemas.ts';
import { ApiError, queries, send } from '../api.ts';
import { formatMinutes } from '../format.ts';
import { useIsPhone } from '../nav.tsx';
import { ActorIcon, Field, FormEnd, Pending, TaskMarks } from '../parts.tsx';
import { NewTaskOfAll } from '../quick.tsx';
import { ViewButton } from '../view-button.tsx';
import { NewTask } from './projects.tsx';
import '../board.css';

const FOLDING: Category[] = ['backlog', 'completed', 'cancelled'];
const STORAGE = 'docket.unfolded';
/** A card that is held this near to the side of the board scrolls it, in pixels. */
const EDGE = 40;
/** In pixels for each second. */
const SCROLL_SPEED = 450;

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

function CategoryIcon({ category }: { category: Category }): JSX.Element {
  return (
    <svg className={`category ${category}`} viewBox="0 0 16 16" aria-hidden="true">
      {ICONS[category]}
    </svg>
  );
}

/** Scrolls the board while a card is held at its side. For a mouse, the browser does this. */
function followEdge(board: HTMLElement): () => void {
  let x: number | undefined;
  let frame = 0;
  let last = 0;
  const step = (time: number): void => {
    const { left, right } = board.getBoundingClientRect();
    // A page that was not drawn for a while must not jump.
    const distance = (SCROLL_SPEED * Math.min(time - last, 50)) / 1_000;
    last = time;
    if (x !== undefined && x > right - EDGE) {
      board.scrollLeft += distance;
    } else if (x !== undefined && x < left + EDGE) {
      board.scrollLeft -= distance;
    }
    frame = requestAnimationFrame(step);
  };
  const stop = (): void => {
    cancelAnimationFrame(frame);
    x = undefined;
  };
  return combine(
    monitorForElements({
      onDragStart: () => {
        if (window.matchMedia('(pointer: coarse)').matches) {
          frame = requestAnimationFrame(step);
        }
      },
      onDrag: ({ location }) => {
        x = location.current.input.clientX;
      },
      onDrop: stop,
    }),
    stop,
  );
}

/**
 * A card that is shown in another column before the server has said it. A card of a grouped board
 * can be in several columns, so a card is known by its ID and its column.
 */
interface Placed {
  id: string;
  from: ColumnId;
  to: ColumnId;
  /**
   * Set when the request is done: the time of the answer for the board before it. A newer one says
   * where the card is.
   */
  until?: number;
}

/** A label cannot contain the character between the two. */
const placeOf = (id: string, from: ColumnId): string => `${from}\u0000${id}`;

const cardAt = (columns: BoardColumn[], column: ColumnId, id: string): BoardCard | undefined =>
  columns.find((other) => other.column === column)?.cards.find((card) => card.id === id);

/** The board with the cards where the owner put them. */
function place(board: Board, moves: Placed[]): Board {
  let { columns } = board;
  for (const { id, from, to } of moves) {
    const card = cardAt(columns, from, id);
    // A column that has the card already does not take it again. The server says why.
    const isThere = cardAt(columns, to, id) !== undefined;
    if (card === undefined || isThere || !columns.some((column) => column.column === to)) {
      continue;
    }
    // A card that loses all its labels leaves each column.
    const isLeft = (column: ColumnId): boolean =>
      column === from || (board.by === 'label' && to === '');
    columns = columns.map((column) => {
      if (column.column === to) {
        return { ...column, total: column.total + 1, cards: [...column.cards, card] };
      }
      const cards = column.cards.filter((other) => other.id !== id || !isLeft(column.column));
      return cards.length === column.cards.length
        ? column
        : { ...column, total: column.total - 1, cards };
    });
  }
  return { ...board, columns };
}

function Card({
  card,
  column,
  canDrag,
  onMove,
}: {
  card: BoardCard;
  column: ColumnId;
  canDrag: boolean;
  onMove: (card: BoardCard) => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const ref = useRef<HTMLLIElement>(null);
  const [isDragged, setIsDragged] = useState(false);
  const { id, title, holder, handed_by, minutes, priority, due, blocked, needs_you, waiting } =
    card;
  const { status, moves } = card;
  useEffect(() => {
    const element = ref.current;
    return element === null || !canDrag
      ? undefined
      : draggable({
          element,
          getInitialData: () => ({ card: id, column }),
          onDragStart: () => {
            setIsDragged(true);
          },
          onDrop: () => {
            setIsDragged(false);
          },
        });
  }, [id, column, canDrag]);
  const actor = holder ?? handed_by;
  return (
    <li
      ref={ref}
      className={`card${waiting ? ' waiting' : ''}${isDragged ? ' dragged' : ''}`}
      onClick={({ target }) => {
        // The whole card opens the task. Its link and its button do their own.
        if (target instanceof Element && target.closest('a, button') === null) {
          navigate(`/tasks/${id}`);
        }
      }}
    >
      <div className="card-head">
        <span className="muted">{id}</span>
        <span className="space" />
        {actor !== null && <ActorIcon actor={actor} />}
        {moves.length > 0 && (
          <button
            type="button"
            className="move"
            data-move={id}
            aria-label={`Move ${id}`}
            onClick={() => {
              onMove(card);
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3" />
            </svg>
          </button>
        )}
      </div>
      {/* The card is what the owner drags, not the link. */}
      <Link href={`/tasks/${id}`} className="card-title" draggable={false}>
        {title}
      </Link>
      {status !== null && (
        <span className="card-status muted">
          <CategoryIcon category={status.category} />
          {status.name}
        </span>
      )}
      <TaskMarks task={{ priority: priority ?? 'normal', due, blocked, needs_you, stale: false }} />
      {minutes !== null && <span className="muted">{formatMinutes(minutes)}</span>}
    </li>
  );
}

function Column({
  column,
  by,
  isFolded,
  canFold,
  onFold,
  onMove,
}: {
  column: BoardColumn;
  by: BoardBy;
  isFolded: boolean;
  canFold: boolean;
  onFold: () => void;
  onMove: (card: BoardCard) => void;
}): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const [isOver, setIsOver] = useState(false);
  const { name, category, total, cards } = column;
  const id = column.column;
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    const leave = (): void => {
      setIsOver(false);
    };
    return combine(
      dropTargetForElements({
        element,
        canDrop: ({ source }) => typeof source.data['card'] === 'string',
        getData: () => ({ column: id }),
        onDragEnter: () => {
          setIsOver(true);
        },
        onDragLeave: leave,
        onDrop: leave,
      }),
    );
  }, [id]);
  return (
    <section
      ref={ref}
      className={`board-column${isFolded ? ' folded' : ''}${isOver ? ' over' : ''}`}
      aria-label={name}
      data-column={id}
    >
      {isFolded ? (
        <>
          {/* The button covers the column. The name below it is a heading, not its label. */}
          <button
            type="button"
            className="unfold"
            data-fold
            aria-label={`Unfold ${name}`}
            onClick={onFold}
          >
            {category !== null && <CategoryIcon category={category} />}
          </button>
          <h2>
            {name} <span className="muted">{total}</span>
          </h2>
        </>
      ) : (
        <>
          <div className="column-head">
            {category !== null && <CategoryIcon category={category} />}
            <h2>
              {name} <span className="muted">{total}</span>
            </h2>
            <span className="space" />
            {canFold && (
              <button
                type="button"
                className="fold"
                data-fold
                aria-label={`Fold ${name}`}
                onClick={onFold}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m7 4-4 4 4 4m6-8L9 8l4 4" />
                </svg>
              </button>
            )}
          </div>
          <ul>
            {cards.map((card) => (
              <Card
                key={card.id}
                card={card}
                column={id}
                // A task stays in its project.
                canDrag={by !== 'project'}
                onMove={onMove}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** A move that the owner makes in a dialog: from its button, or after a drop that needs words. */
interface Asked {
  card: BoardCard;
  /** The column that the card was taken from. */
  from: ColumnId;
  /** Where the card was dropped. */
  dropped?: ColumnId;
}

function MoveDialog({
  asked: { card, dropped },
  columns,
  onMove,
  onDropped,
  onClose,
}: {
  asked: Asked;
  columns: BoardColumn[];
  /** A move without words. */
  onMove: (column: ColumnId) => void;
  /** A move with a comment. The answer says what went wrong. */
  onDropped: (column: ColumnId, comment: string) => Promise<Error | null>;
  onClose: () => void;
}): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState(dropped);
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(false);
  useEffect(() => {
    if (ref.current?.open === false) {
      ref.current.showModal();
    }
  }, []);
  // The browser returns the focus when the dialog closes.
  const close = (): void => {
    ref.current?.close();
  };
  const name = (id: ColumnId): string => columns.find(({ column }) => column === id)?.name ?? '';
  return (
    <dialog ref={ref} aria-label={`Move ${card.id}`} onClose={onClose}>
      <h2>Move {card.id}</h2>
      {chosen === undefined ? (
        <div className="choices">
          {card.moves.map(({ column, comment }) => (
            <button
              key={column}
              type="button"
              className="button"
              onClick={() => {
                if (comment) {
                  setChosen(column);
                } else {
                  close();
                  onMove(column);
                }
              }}
            >
              {name(column)}
            </button>
          ))}
          <button type="button" className="button" onClick={close}>
            Back
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const comment = new FormData(event.currentTarget).get('comment');
            setIsPending(true);
            void (async () => {
              const problem = await onDropped(chosen, typeof comment === 'string' ? comment : '');
              setError(problem);
              setIsPending(false);
              if (problem === null) {
                close();
              }
            })();
          }}
        >
          <Field label="Comment" name="comment">
            <textarea name="comment" rows={4} maxLength={1_200} required autoFocus />
          </Field>
          <FormEnd label="Move task" error={error} isPending={isPending} onCancel={close} />
        </form>
      )}
    </dialog>
  );
}

/** A move as the owner makes it. */
interface Move {
  id: string;
  by: BoardBy;
  from: ColumnId;
  to: ColumnId;
  comment?: string;
}

/** The columns of a board with their dragging, below the head of its page. */
export function BoardView({
  query,
  head,
}: {
  query: UseQueryResult<Board>;
  head: (board: Board) => ReactNode;
}): JSX.Element {
  const { mutateAsync } = useMutation({
    mutationFn: async ({ id, ...move }: Move) => {
      const task = `/api/tasks/${encodeURIComponent(id)}`;
      const { by, from, to, comment } = move;
      if (by === 'status' || by === 'category') {
        return send('POST', `${task}/column`, { column: to, comment });
      }
      const body = by === 'label' ? { group: by, from, to } : { group: by, to };
      return send('POST', `${task}/group`, body);
    },
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const [unfolded, setUnfolded] = useState(readUnfolded);
  const [placed, setPlaced] = useState(() => new Map<string, Placed>());
  const [asked, setAsked] = useState<Asked>();
  /** The board as it was when the drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<Board>();
  const [announced, setAnnounced] = useState('');
  const [problem, setProblem] = useState('');
  const focusRef = useRef<{ column: ColumnId; card?: string }>(undefined);

  const shown = [...placed.values()].filter(
    ({ until }) => until === undefined || query.dataUpdatedAt <= until,
  );
  if (asked?.dropped !== undefined) {
    shown.push({ id: asked.card.id, from: asked.from, to: asked.dropped });
  }
  const data = held ?? query.data;
  const board = data === undefined ? undefined : place(data, shown);

  const isLoaded = data !== undefined;
  useEffect(() => {
    const element = rootRef.current;
    return element === null || !isLoaded ? undefined : followEdge(element);
  }, [isLoaded]);

  // The focus goes where the card went, or to the button that unfolds its column.
  useEffect(() => {
    const target = focusRef.current;
    // A modal dialog keeps the focus inside, so this waits until it is closed.
    if (target === undefined || asked !== undefined) {
      return;
    }
    // A label can contain each character.
    const column = rootRef.current?.querySelector(
      `[data-column="${CSS.escape(String(target.column))}"]`,
    );
    const element =
      column?.querySelector<HTMLElement>(`[data-move="${target.card ?? ''}"]`) ??
      column?.querySelector<HTMLElement>('[data-fold]');
    if (element !== null && element !== undefined) {
      element.focus();
      focusRef.current = undefined;
    }
  });

  /** Sends a move, and shows the card in its new column at once. */
  const move = async (
    id: string,
    from: ColumnId,
    to: ColumnId,
    comment?: string,
  ): Promise<Error | null> => {
    if (board === undefined) {
      return null;
    }
    const key = placeOf(id, from);
    setProblem('');
    setAnnounced('');
    setPlaced((old) => new Map(old).set(key, { id, from, to }));
    try {
      const more = comment === undefined ? {} : { comment };
      await mutateAsync({ id, by: board.by, from, to, ...more });
    } catch (error) {
      setPlaced((old) => new Map([...old].filter(([other]) => other !== key)));
      return error instanceof Error ? error : new Error('Docket does not answer.');
    }
    const until = query.dataUpdatedAt;
    setPlaced((old) => new Map(old).set(key, { id, from, to, until }));
    const name = board.columns.find((other) => other.column === to)?.name ?? '';
    setAnnounced(`${id} moved to ${name}`);
    return null;
  };

  const moveAndReport = async (id: string, from: ColumnId, to: ColumnId): Promise<void> => {
    const error = await move(id, from, to);
    setProblem(error?.message ?? '');
  };

  /** A move of the dialog leaves the focus on the card, wherever it is then. */
  const moveFromDialog = async (
    { card: { id }, from }: Asked,
    to: ColumnId,
    comment?: string,
  ): Promise<Error | null> => {
    focusRef.current = { column: to, card: id };
    const error = await move(id, from, to, comment);
    if (error !== null) {
      focusRef.current = { column: from, card: id };
    }
    return error;
  };

  const drop = useEffectEvent((id: string, from: ColumnId, to: ColumnId): void => {
    const card = cardAt(query.data?.columns ?? [], from, id);
    if (card === undefined || from === to) {
      return;
    }
    if (card.moves.some((other) => other.column === to && other.comment)) {
      setAsked({ card, from, dropped: to });
    } else {
      // Also a move that the board does not offer: the server says why it refuses.
      void moveAndReport(id, from, to);
    }
  });
  const hold = useEffectEvent((): void => {
    setHeld(query.data);
  });
  useEffect(
    () =>
      monitorForElements({
        onDragStart: () => {
          hold();
        },
        onDrop: ({ source, location }) => {
          setHeld(undefined);
          const id = source.data['card'];
          const from = source.data['column'] as ColumnId;
          const to = location.current.dropTargets[0]?.data['column'] as ColumnId | undefined;
          if (typeof id === 'string' && to !== undefined) {
            drop(id, from, to);
          }
        },
      }),
    [],
  );

  const toggle = (column: ColumnId): void => {
    const key = String(column);
    const next = unfolded.includes(key)
      ? unfolded.filter((other) => other !== key)
      : [...unfolded, key];
    localStorage.setItem(STORAGE, JSON.stringify(next));
    setUnfolded(next);
    focusRef.current = { column };
  };

  // A project that was deleted a moment ago is still in the memory of the page. Any other error
  // keeps the board, which the next answer brings up to date.
  if (board === undefined || (query.error instanceof ApiError && query.error.status === 404)) {
    return <Pending error={query.error} />;
  }
  const { columns } = board;
  return (
    <>
      {head(board)}
      {problem !== '' && (
        <p className="board-problem danger" role="alert">
          {problem}
        </p>
      )}
      <p className="hidden-text" role="status">
        {announced}
      </p>
      <div className="board" ref={rootRef}>
        {columns.map((column) => {
          const canFold = column.category !== null && FOLDING.includes(column.category);
          return (
            <Column
              key={column.column}
              column={column}
              by={board.by}
              canFold={canFold}
              isFolded={canFold && !unfolded.includes(String(column.column))}
              onFold={() => {
                toggle(column.column);
              }}
              onMove={(card) => {
                setAsked({ card, from: column.column });
              }}
            />
          );
        })}
      </div>
      {asked !== undefined && (
        <MoveDialog
          asked={asked}
          columns={columns}
          onMove={(column) => {
            void (async () => {
              const error = await moveFromDialog(asked, column);
              setProblem(error?.message ?? '');
            })();
          }}
          onDropped={async (column, comment) => moveFromDialog(asked, column, comment)}
          onClose={() => {
            setAsked(undefined);
          }}
        />
      )}
    </>
  );
}

function BoardHead({ project }: { project: Board['project'] }): JSX.Element {
  const isPhone = useIsPhone();
  const [, navigate] = useLocation();
  const title = project?.name ?? 'All projects';
  const newView = !isPhone && (
    <ViewButton
      scope={project === null ? 'all' : { projects: [project.key] }}
      onDone={(view) => {
        navigate(`/views/${view}`);
      }}
    />
  );
  return (
    <>
      <title>{`${title} · Docket`}</title>
      <header className="top">
        <h1>{title}</h1>
        {project?.archived === true && <span className="muted">Archived</span>}
        <span className="space" />
        {project === null ? (
          <>
            {newView}
            {!isPhone && <NewTaskOfAll />}
          </>
        ) : (
          <>
            <Link href={`/projects/${project.key}`} className="button">
              List
            </Link>
            {newView}
            <NewTask project={project.key} />
          </>
        )}
      </header>
    </>
  );
}

export function BoardPage({ projectKey }: { projectKey?: string }): JSX.Element {
  const query = useQuery(queries.board(projectKey));
  return <BoardView query={query} head={({ project }) => <BoardHead project={project} />} />;
}
