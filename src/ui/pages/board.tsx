// The board of one project or of all projects (SPEC.md, R-035). The server says which columns
// there are, what is in them and where a card can go. This page draws it and sends each move.
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';
import {
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import {
  WAITING,
  type Board,
  type BoardBy,
  type BoardCard,
  type BoardColumn,
  type ColumnId,
} from '../../shared/schemas.ts';
import { ApiError, boardIn, queries, send } from '../api.ts';
import { BoardList } from '../board-list.tsx';
import { canFold, FoldButton, inOrder, useFolding } from '../columns.tsx';
import { useDraft } from '../draft.ts';
import { followEdge } from '../drag.ts';
import { FilterForm } from '../filter-form.tsx';
import { useIsPhone } from '../media.ts';
import { formatMinutes } from '../format.ts';
import {
  ActorLabel,
  DialogButton,
  DueMark,
  Field,
  FormEnd,
  Pending,
  PriorityMark,
  StaleMark,
} from '../parts.tsx';
import { StatusCircle } from '../icons.tsx';
import { MORE_CARDS, useMore } from '../more.ts';
import { useAreaPlace } from '../place.ts';
import { ProjectMenu } from '../project-menu.tsx';
import { WriteTaskContext } from '../quick.tsx';
import { NewTask } from '../new-task.tsx';
import '../board.css';
import '../head.css';
import { ProjectWay } from '../way.tsx';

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
function place(board: Columns, moves: Placed[]): Columns {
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
        const cards = [...column.cards, card].toSorted((a, b) => a.rank - b.rank);
        return { ...column, total: column.total + 1, cards };
      }
      const cards = column.cards.filter((other) => other.id !== id || !isLeft(column.column));
      return cards.length === column.cards.length
        ? column
        : { ...column, total: column.total - 1, cards };
    });
  }
  return { ...board, columns };
}

/** What is known about a task, in one line. */
function CardFacts({ card, hasProject }: { card: BoardCard; hasProject: boolean }): JSX.Element {
  const { project, status, needs_you, state, blocked_by, priority, checked, waiting, minutes } =
    card;
  return (
    <span className="meta">
      {hasProject && <span>{project}</span>}
      {(waiting || status !== null) && <span>{state}</span>}
      {needs_you && status !== null && <span>{status.name}</span>}
      {blocked_by.length > 0 && <span className="strong">Blocked by {blocked_by.join(', ')}</span>}
      {priority !== null && <PriorityMark priority={priority} />}
      <DueMark task={card} isNamed />
      {waiting && minutes !== null && <span>{formatMinutes(minutes)}</span>}
      {!waiting && checked !== null && (
        <span>
          {checked.done} of {checked.total}
        </span>
      )}
    </span>
  );
}

function Card({
  card,
  column,
  hasProject,
  canDrag,
  onMove,
}: {
  card: BoardCard;
  column: ColumnId;
  hasProject: boolean;
  canDrag: boolean;
  onMove: (card: BoardCard) => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const ref = useRef<HTMLLIElement>(null);
  const [isDragged, setIsDragged] = useState(false);
  const { id, title, holder, waiting, minutes, silent, moves } = card;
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
      {/* The card is what the owner drags, not the link. */}
      <Link href={`/tasks/${id}`} className="card-title" draggable={false}>
        {title}
      </Link>
      <CardFacts card={card} hasProject={hasProject} />
      {!waiting && (holder !== null || minutes !== null) && (
        <span className="meta">
          {holder !== null && <ActorLabel actor={holder} />}
          {silent === null ? (
            minutes !== null && <span>{formatMinutes(minutes)}</span>
          ) : (
            <StaleMark silent={silent} />
          )}
        </span>
      )}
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
          Move
        </button>
      )}
    </li>
  );
}

/** Makes an element take the cards for a column, and says whether one is over it. */
function useCardTarget(ref: RefObject<HTMLElement | null>, column: ColumnId): boolean {
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    const leave = (): void => {
      setIsOver(false);
    };
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => typeof source.data['card'] === 'string',
      getData: () => ({ column }),
      onDragEnter: () => {
        setIsOver(true);
      },
      onDragLeave: leave,
      onDrop: leave,
    });
  }, [ref, column]);
  return isOver;
}

function Column({
  column,
  by,
  hasProject,
  isReady,
  onMove,
  onMore,
  end,
}: {
  column: BoardColumn;
  by: BoardBy;
  /** Whether the cards name their project. */
  hasProject: boolean;
  /** Whether these are the cards of the address. */
  isReady: boolean;
  onMove: (card: BoardCard) => void;
  onMore: () => void;
  /** What is below the cards. */
  end: ReactNode;
}): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const { name, total, cards } = column;
  const isOver = useCardTarget(ref, column.column);
  const cardsRef = useRef<HTMLUListElement>(null);
  useAreaPlace(cardsRef, `column ${column.column}`, isReady);
  return (
    <section
      ref={ref}
      className={`board-column${isOver ? ' over' : ''}`}
      aria-label={name}
      data-column={column.column}
    >
      <h2>
        {(column.waits || column.category !== null) && (
          <StatusCircle of={column.category ?? 'waiting'} />
        )}
        {name} <span className="muted">{total}</span>
      </h2>
      <ul ref={cardsRef}>
        {cards.map((card) => (
          <Card
            key={card.id}
            card={card}
            column={column.column}
            hasProject={hasProject}
            // A task stays in its project.
            canDrag={by !== 'project'}
            onMove={onMove}
          />
        ))}
      </ul>
      {cards.length < total && (
        <button
          type="button"
          className="end-task"
          aria-label={`Show more of ${name}`}
          onClick={onMore}
        >
          Show more
        </button>
      )}
      {end}
    </section>
  );
}

/** A folded column takes cards too. */
function FoldedColumn({
  column,
  onFold,
}: {
  column: BoardColumn;
  onFold: () => void;
}): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const isOver = useCardTarget(ref, column.column);
  return (
    <section
      ref={ref}
      className={isOver ? 'over' : undefined}
      aria-label={column.name}
      data-column={column.column}
    >
      <h2>
        <FoldButton column={column} isFolded onFold={onFold} />
      </h2>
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
  const formRef = useRef<HTMLFormElement>(null);
  // The same text as in "Send back" on the page of the task.
  const { keep, forget, sending } = useDraft(
    formRef,
    chosen === undefined ? undefined : `send-back ${card.id}`,
  );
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
          ref={formRef}
          onChange={keep}
          onSubmit={(event) => {
            event.preventDefault();
            const comment = new FormData(event.currentTarget).get('comment');
            setIsPending(true);
            const onSent = sending();
            void (async () => {
              const problem = await onDropped(chosen, typeof comment === 'string' ? comment : '');
              setError(problem);
              setIsPending(false);
              if (problem === null) {
                onSent();
                close();
              }
            })();
          }}
        >
          <Field label="Comment" name="comment">
            <textarea name="comment" rows={4} maxLength={1_200} required autoFocus />
          </Field>
          <FormEnd
            label="Move task"
            error={error}
            isPending={isPending}
            onCancel={() => {
              forget();
              close();
            }}
          />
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

/** A board of a page or of a saved view. */
type Columns = Pick<Board, 'project' | 'by' | 'columns'>;

/** The columns of a board with their dragging, below the head of its page. */
export function BoardView({
  query,
  head,
  onMore,
  newTask,
}: {
  query: UseQueryResult<Columns>;
  head: ReactNode;
  /** Asks for more of the finished tasks. */
  onMore: () => void;
  /** The button below the cards of Ready. */
  newTask?: ReactNode;
}): JSX.Element {
  const { mutateAsync } = useMutation({
    mutationFn: async ({ id, ...move }: Move) => {
      const task = `/api/tasks/${encodeURIComponent(id)}`;
      const { by, from, to, comment } = move;
      if (by === 'status' || by === 'category') {
        const left = from === WAITING ? { from } : {};
        return send('POST', `${task}/column`, { column: to, comment, ...left });
      }
      const body = by === 'label' ? { group: by, from, to } : { group: by, to };
      return send('POST', `${task}/group`, body);
    },
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();
  const { isFolded, toggle } = useFolding();
  const [placed, setPlaced] = useState(() => new Map<string, Placed>());
  const [asked, setAsked] = useState<Asked>();
  /** The board as it was when the drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<Columns>();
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
  const isReady = isLoaded && !query.isPlaceholderData;
  useAreaPlace(rootRef, 'board', isReady);
  useEffect(() => {
    const element = rootRef.current;
    // On the phone, the columns are one below the other, and the page scrolls.
    const area = isPhone ? element?.closest('main') : element;
    return area === null || area === undefined || !isLoaded
      ? undefined
      : followEdge(area, { vertical: isPhone });
  }, [isLoaded, isPhone]);

  // The focus goes where the card went, or to the button that unfolds its column.
  useEffect(() => {
    const target = focusRef.current;
    // A modal dialog keeps the focus inside, so this waits until it is closed.
    if (target === undefined || asked !== undefined) {
      return;
    }
    // A label can contain each character.
    const column = CSS.escape(String(target.column));
    const area = rootRef.current?.closest('main');
    const element =
      area?.querySelector<HTMLElement>(
        `[data-column="${column}"] [data-move="${target.card ?? ''}"]`,
      ) ?? area?.querySelector<HTMLElement>(`[data-fold="${column}"]`);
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

  // A project that was deleted a moment ago is still in the memory of the page. Any other error
  // keeps the board, which the next answer brings up to date.
  if (board === undefined || (query.error instanceof ApiError && query.error.status === 404)) {
    return <Pending error={query.error} />;
  }
  const { columns } = board;
  const folding = columns.filter(canFold);
  const ready = columns.find(({ category }) => category === 'ready');
  return (
    <>
      {head}
      {problem !== '' && (
        <p className="board-problem danger" role="alert">
          {problem}
        </p>
      )}
      <p className="hidden-text" role="status">
        {announced}
      </p>
      <div className="board" ref={rootRef}>
        {inOrder(columns)
          .filter((column) => !isFolded(column))
          .map((column) => (
            <Column
              key={column.column}
              column={column}
              by={board.by}
              hasProject={board.project === null && board.by !== 'project'}
              isReady={isReady}
              onMove={(card) => {
                setAsked({ card, from: column.column });
              }}
              onMore={onMore}
              end={column === ready && newTask}
            />
          ))}
      </div>
      {folding.length > 0 && (
        <div className="folding">
          {folding.map((column) => {
            const onFold = (): void => {
              toggle(column.column);
              focusRef.current = { column: column.column };
            };
            return isFolded(column) ? (
              <FoldedColumn key={column.column} column={column} onFold={onFold} />
            ) : (
              <FoldButton key={column.column} column={column} isFolded={false} onFold={onFold} />
            );
          })}
        </div>
      )}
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

/** The address of a board with its filter and its layout. */
function addressOf(path: string, filter: string, isList: boolean): string {
  const params = new URLSearchParams(filter);
  if (isList) {
    params.set('layout', 'list');
  }
  return params.size === 0 ? path : `${path}?${params.toString()}`;
}

const tasks = (count: number): string => `${count} ${count === 1 ? 'task' : 'tasks'}`;

/** What the owner needs to know first (SPEC.md, R-084). */
function toHeadline({ filtered, total, all, waiting, late }: Board): string {
  if (filtered) {
    return total === 0 ? 'No task matches' : `${total} of ${tasks(all)}`;
  }
  if (all === 0) {
    return 'No tasks yet';
  }
  const first =
    waiting === 0 ? 'Nothing needs you' : `${waiting} ${waiting === 1 ? 'needs' : 'need'} you`;
  return late === 0 ? first : `${first}, ${tasks(late)} ${late === 1 ? 'is' : 'are'} late`;
}

/** The same tasks as columns or as rows, the boards of the projects, and the filter. */
function BoardHead({
  board,
  filter,
  isList,
}: {
  board: Board;
  filter: string;
  isList: boolean;
}): JSX.Element {
  const [path, navigate] = useLocation();
  const { project } = board;
  const params = new URLSearchParams(filter);
  params.delete('descending');
  const fields = params.size;
  const isPhone = useIsPhone();
  const clear = fields > 0 && (
    <Link href={addressOf(path, '', isList)} className="button bare">
      Clear
    </Link>
  );
  const places = (
    <>
      <ProjectMenu
        label={project?.name ?? 'All projects'}
        project={project?.key}
        addressOf={(to) => addressOf(to, filter, isList)}
      />
      {project !== null && (
        <Link href={`/projects/${project.key}`} className="button">
          Project
        </Link>
      )}
    </>
  );
  const tools = (
    <>
      <span className="space" />
      {!isPhone && places}
      <div className="segments" role="group" aria-label="Layout">
        <Link href={addressOf(path, filter, false)} aria-current={isList ? undefined : 'true'}>
          Board
        </Link>
        <Link href={addressOf(path, filter, true)} aria-current={isList ? 'true' : undefined}>
          List
        </Link>
      </div>
      {!isPhone && clear}
      <DialogButton
        label={<>Filter {fields > 0 && <span className="fields">{fields}</span>}</>}
        title="Filter"
      >
        {(close) => (
          <FilterForm
            address={filter}
            project={project?.key}
            isList={isList}
            close={close}
            onShow={(next) => {
              close();
              navigate(addressOf(path, next, isList));
            }}
            onSaved={(view) => {
              close();
              navigate(`/views/${view}`);
            }}
          />
        )}
      </DialogButton>
    </>
  );
  return (
    <>
      <title>{`${project?.name ?? 'Board'} · Docket`}</title>
      {project === null ? (
        <div className="way">
          <span className="here">Board</span>
          {tools}
        </div>
      ) : (
        <ProjectWay project={project}>{tools}</ProjectWay>
      )}
      <header className="top">
        <h1>{toHeadline(board)}</h1>
        {project?.archived === true && <span className="muted">Archived</span>}
        {isPhone && places}
        {isPhone && clear}
      </header>
    </>
  );
}

export function BoardPage({ projectKey }: { projectKey?: string }): JSX.Element {
  const search = useSearch();
  const filter = boardIn(search);
  const [more, setMore] = useMore(filter);
  const onMore = (): void => {
    setMore(more + MORE_CARDS);
  };
  const query = useQuery({
    ...queries.board(projectKey, filter, more),
    // The board of before stays until the filtered one is there.
    placeholderData: keepPreviousData,
  });
  const isList = new URLSearchParams(search).get('layout') === 'list';
  const writeTask = use(WriteTaskContext);
  const { data, error } = query;
  const head =
    data === undefined ? null : <BoardHead board={data} filter={filter} isList={isList} />;
  const newTask =
    projectKey === undefined ? (
      <button type="button" className="end-task" onClick={writeTask}>
        New task
      </button>
    ) : (
      <NewTask project={projectKey} className="end-task" />
    );
  if (!isList) {
    return <BoardView query={query} head={head} onMore={onMore} newTask={newTask} />;
  }
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  return (
    <>
      {head}
      <BoardList
        columns={data.columns}
        hasProject={data.project === null}
        onMore={onMore}
        newTask={newTask}
      />
    </>
  );
}
