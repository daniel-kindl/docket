// The board of one project or of all projects (SPEC.md, R-035). The server says which columns
// there are, what is in them and where a card can go. This page draws it and sends each move.
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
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
  type BoardMove,
  type ColumnId,
} from '../../shared/schemas.ts';
import { ApiError, boardIn, queries } from '../api.ts';
import { BoardList } from '../board-list.tsx';
import { canFold, FoldButton, inOrder, useFolding } from '../columns.tsx';
import { useKeyName } from '../keys.ts';
import { useLongPress } from '../press.ts';
import { FilterChips, FilterForm, partsOf } from '../filter-form.tsx';
import { useIsPhone, useIsTouch } from '../media.ts';
import { formatMinutes } from '../format.ts';
import {
  ActorLabel,
  Dialog,
  DialogButton,
  DueMark,
  Pending,
  PriorityMark,
  StaleMark,
} from '../parts.tsx';
import { StatusCircle } from '../icons.tsx';
import { MORE_CARDS, useMore } from '../more.ts';
import { MoveForm, sendMove, useMoveKey } from '../move-to.tsx';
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

/** The board with the cards where the owner put them. The counts wait for the server. */
function place(board: Columns, moves: Placed[]): Columns {
  let { columns } = board;
  for (const { id, from, to } of moves) {
    const card = cardAt(columns, from, id);
    // A column that has the card already does not take it again. The server says why.
    const isThere = cardAt(columns, to, id) !== undefined;
    if (card === undefined || isThere || !columns.some((column) => column.column === to)) {
      continue;
    }
    columns = columns.map((column) => {
      if (column.column === to) {
        const cards = [...column.cards, card].toSorted((a, b) => a.rank - b.rank);
        return { ...column, cards };
      }
      const cards = column.cards.filter((other) => other.id !== id || column.column !== from);
      return cards.length === column.cards.length ? column : { ...column, cards };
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
  const moveKey = useKeyName('m');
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
  const hold = useLongPress(
    moves.length === 0
      ? undefined
      : () => {
          onMove(card);
        },
  );
  return (
    <li
      ref={ref}
      {...hold}
      data-card={id}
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
          aria-keyshortcuts={moveKey}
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
  const { name, total, more, cards } = column;
  const isOver = useCardTarget(ref, column.column);
  // A finger that holds a card opens Move. A label, a milestone or a project is no place to drag
  // a card to.
  const canDrag = !useIsTouch() && ['status', 'category', 'priority'].includes(by);
  const cardsRef = useRef<HTMLUListElement>(null);
  useAreaPlace(cardsRef, `column ${column.column}`, isReady);
  return (
    <section
      ref={ref}
      className={`board-column${isOver ? ' over' : ''}${column.waits ? ' waits' : ''}`}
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
            canDrag={canDrag}
            onMove={onMove}
          />
        ))}
      </ul>
      {more && (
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
  dropped?: BoardMove;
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
  query: Pick<UseQueryResult<Columns>, 'data' | 'error' | 'isPlaceholderData' | 'dataUpdatedAt'>;
  head: ReactNode;
  /** Asks for more of the finished tasks. */
  onMore: () => void;
  /** The button below the cards of Ready. */
  newTask?: ReactNode;
}): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const { isFolded, toggle } = useFolding();
  const [placed, setPlaced] = useState(() => new Map<string, Placed>());
  const [asked, setAsked] = useState<Asked>();
  /** The board as it was when the drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<Columns>();
  const [announced, setAnnounced] = useState('');
  const [problem, setProblem] = useState('');
  const focusRef = useRef<{ column: ColumnId; card?: string; isInPlace?: boolean }>(undefined);

  const shown = [...placed.values()].filter(
    ({ until }) => until === undefined || query.dataUpdatedAt <= until,
  );
  if (asked?.dropped !== undefined) {
    shown.push({ id: asked.card.id, from: asked.from, to: asked.dropped.column });
  }
  const data = held ?? query.data;
  const board = data === undefined ? undefined : place(data, shown);

  const isLoaded = data !== undefined;
  const isReady = isLoaded && !query.isPlaceholderData;
  useAreaPlace(rootRef, 'board', isReady);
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
      element.focus({ preventScroll: target.isInPlace === true });
      focusRef.current = undefined;
    }
  });

  /** Sends a move, and shows the card in its new column at once. */
  const move = async (
    id: string,
    from: ColumnId,
    { column: to, name, category }: Pick<BoardMove, 'column' | 'name' | 'category'>,
    comment?: string,
  ): Promise<void> => {
    const key = placeOf(id, from);
    setProblem('');
    setAnnounced('');
    setPlaced((old) => new Map(old).set(key, { id, from, to }));
    let undo;
    try {
      undo = await sendMove(id, to, {
        isPriority: category === null && to !== WAITING,
        ...(comment === undefined ? {} : { comment }),
        ...(from === WAITING ? { from } : {}),
      });
    } catch (error) {
      setPlaced((old) => new Map([...old].filter(([other]) => other !== key)));
      throw error;
    }
    const until = query.dataUpdatedAt;
    setPlaced((old) => new Map(old).set(key, { id, from, to, until }));
    // The offer to take it back says the same.
    setAnnounced(undo === null ? `${id} moved to ${name}` : '');
  };

  /**
   * A move of the dialog leaves the focus on the card, wherever it is then. Only the keyboard needs
   * to see it there. With a finger or a mouse, the next card to move is where the last one was.
   */
  const moveFromDialog = async (
    { card: { id }, from }: Asked,
    to: BoardMove,
    comment?: string,
  ): Promise<void> => {
    const isInPlace = document.activeElement?.matches(':focus-visible') !== true;
    await move(id, from, to, comment);
    const isShown = data?.columns.some((other) => other.column === to.column) === true;
    focusRef.current = { column: isShown ? to.column : from, card: id, isInPlace };
  };

  const drop = useEffectEvent((id: string, from: ColumnId, to: ColumnId): void => {
    const card = cardAt(query.data?.columns ?? [], from, id);
    if (card === undefined || from === to) {
      return;
    }
    const offered = card.moves.find((other) => other.column === to);
    if (offered?.comment === true) {
      setAsked({ card, from, dropped: offered });
      return;
    }
    // Also a move that the board does not offer: the server says why it refuses.
    const target = offered ?? query.data?.columns.find((other) => other.column === to);
    if (target !== undefined) {
      move(id, from, target).catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : 'Docket does not answer.');
      });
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

  useMoveKey((id, element) => {
    const from = element.closest<HTMLElement>('[data-column]')?.dataset['column'];
    const column = board?.columns.find((other) => String(other.column) === from);
    const card = column?.cards.find((other) => other.id === id);
    if (column !== undefined && card !== undefined && card.moves.length > 0) {
      setAsked({ card, from: column.column });
    }
  });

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
      <div className={held === undefined ? 'board' : 'board drags'} ref={rootRef}>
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
      {/* It stays on the page, so that the browser gives the focus back when it closes. */}
      <Dialog
        title={`Move ${asked?.card.id ?? ''}`}
        isOpen={asked !== undefined}
        onChange={(isOpen) => {
          if (!isOpen) {
            setAsked(undefined);
          }
        }}
      >
        {(close) =>
          asked !== undefined && (
            <MoveForm
              moves={asked.card.moves}
              target={asked.dropped}
              draft={`send-back ${asked.card.id}`}
              onMove={async (to, comment) => moveFromDialog(asked, to, comment)}
              close={close}
            />
          )
        }
      </Dialog>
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
  total,
  error,
}: {
  board: Board;
  filter: string;
  isList: boolean;
  /** How many tasks the filter of the address has, once the server has said it. */
  total: number | undefined;
  /** Why the page still shows the tasks of the filter before. */
  error: Error | null;
}): JSX.Element {
  const [path, navigate] = useLocation();
  const { project } = board;
  const isPhone = useIsPhone();
  const fields = partsOf(filter).length;
  const place = { address: filter, project: project?.key, isList };
  const show = (next: string, isReplaced = false): void => {
    navigate(addressOf(path, next, isList), { replace: isReplaced });
  };
  const onSaved = (view: number): void => {
    navigate(`/views/${view}`);
  };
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
      <DialogButton
        label={<>Filter {fields > 0 && <span>{fields}</span>}</>}
        title="Filter"
        className="button filter-button"
        panel="filter-panel"
      >
        {(close) => (
          <FilterForm
            {...place}
            total={total}
            error={error}
            close={close}
            onShow={show}
            onSaved={onSaved}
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
      </header>
      <FilterChips {...place} clear={addressOf(path, '', isList)} onShow={show} onSaved={onSaved} />
      {error !== null && (
        <p className="board-problem danger" role="alert">
          {error.message}
        </p>
      )}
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
  // It stays also when the server fails, so that the owner can choose again.
  const [last, setLast] = useState(query.data);
  if (query.data !== undefined && query.data !== last) {
    setLast(query.data);
  }
  const { error } = query;
  const isGone = error instanceof ApiError && error.status === 404;
  const isKept = query.data === undefined && !isGone && last?.project?.key === projectKey;
  const data = isKept ? last : query.data;
  // The tasks can be of before the failure. The page says it when the server does not answer at all.
  const isOld = isKept || (error instanceof ApiError && error.status !== 0);
  const isKnown = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === 'idle';
  const head =
    data === undefined ? null : (
      <BoardHead
        board={data}
        filter={filter}
        isList={isList}
        total={isKnown ? data.total : undefined}
        error={isOld ? error : null}
      />
    );
  const newTask =
    projectKey === undefined ? (
      <button type="button" className="end-task" onClick={writeTask}>
        New task
      </button>
    ) : (
      <NewTask project={projectKey} className="end-task" />
    );
  if (!isList) {
    return <BoardView query={{ ...query, data }} head={head} onMore={onMore} newTask={newTask} />;
  }
  if (data === undefined || isGone) {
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
