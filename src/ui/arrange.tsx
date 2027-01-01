// What the Plan and the page of a project share: the owner puts tasks and projects in their order,
// with a drag, a finger or the keyboard (SPEC.md, R-035, R-040 and R-087).
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useMutation, useMutationState } from '@tanstack/react-query';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link } from 'wouter';
import type { Category, PlanTask, TaskState } from '../shared/schemas.ts';
import { send } from './api.ts';
import { CopyPrompt } from './copy.tsx';
import { PULL_WARNINGS } from './format.ts';
import { StatusCircle } from './icons.tsx';
import { useIsPhone } from './media.ts';
import { ActorLabel, DueMark, PriorityMark, showProblem, StaleMark } from './parts.tsx';
import { keepInPage, usePopup } from './popup.tsx';

export const STATE_NAMES: Record<TaskState, string> = {
  doing: 'Doing',
  next: 'Next',
  later: 'Later',
  done: 'Done',
};

const CIRCLE_OF: Record<TaskState, Category> = {
  doing: 'active',
  next: 'ready',
  later: 'backlog',
  done: 'completed',
};

type Edge = 'before' | 'after';

/** What it goes beside. */
export interface Spot {
  edge: Edge;
  other: string;
}

export interface Move {
  /** The list that it comes from. Only the things of one list change places there. */
  group: string;
  id: string;
  /** Without it, the thing goes to the end. */
  spot?: Spot | undefined;
  /** The new state of a task. Without it, only the place changes. */
  to?: TaskState | undefined;
}

export type OnMove = (move: Move) => void;

/** The group of the projects. Each other group has tasks. */
export const PROJECTS = 'projects';

/** The list with one entry at its new place. An entry of another list comes in. */
export function putInto<Item>(
  list: Item[],
  nameOf: (item: Item) => string,
  item: Item | undefined,
  spot: Spot | undefined,
): Item[] {
  if (item === undefined) {
    return list;
  }
  const rest = list.filter((other) => nameOf(other) !== nameOf(item));
  const place = rest.findIndex((other) => nameOf(other) === spot?.other);
  return place === -1
    ? [...rest, item]
    : rest.toSpliced(spot?.edge === 'before' ? place : place + 1, 0, item);
}

const MOVING = ['place'];

async function sendMove({ group, id, spot, to }: Move): Promise<unknown> {
  const beside = spot === undefined ? undefined : { [spot.edge]: spot.other };
  if (group === PROJECTS) {
    return send('POST', `/api/projects/${id}/place`, beside);
  }
  return to === undefined
    ? send('POST', `/api/tasks/${id}/place`, beside)
    : send('POST', `/api/tasks/${id}/state`, { to, beside });
}

/** Shows each move at once, and takes it back when the server refuses it. */
export function useArrange<Data>(
  saved: Data,
  apply: (data: Data, move: Move) => Data,
  nameOf: (move: Pick<Move, 'group'>, id: string) => string,
): { shown: Data; onMove: OnMove; rootRef: RefObject<HTMLDivElement | null>; status: JSX.Element } {
  const rootRef = useRef<HTMLDivElement>(null);
  /** What moved without a drag. It keeps the focus. */
  const movedRef = useRef<string>(undefined);
  const [announced, setAnnounced] = useState('');
  /** The data when a drag began. A row that leaves the page would end the drag. */
  const [held, setHeld] = useState<Data>();
  const waiting = useMutationState({
    filters: { mutationKey: MOVING, status: 'pending' },
    select: ({ state }) => state.variables as Move,
  });
  const shown = waiting.reduce(apply, held ?? saved);
  /** Why the server refused a move, also one that is not the last. */
  const [problem, setProblem] = useState<Error>();
  const { mutate } = useMutation({
    mutationKey: MOVING,
    // One after the other, in the order of the owner.
    scope: { id: 'place' },
    mutationFn: sendMove,
    onError: (error) => {
      setProblem(error);
      setAnnounced('');
    },
  });
  const hold = useEffectEvent(() => {
    setHeld(shown);
  });
  useEffect(
    () =>
      monitorForElements({
        onDragStart: () => {
          hold();
        },
        onDrop: () => {
          setHeld(undefined);
        },
      }),
    [],
  );
  useEffect(() => {
    if (movedRef.current !== undefined && document.activeElement === document.body) {
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-place="${movedRef.current}"]`)
        ?.focus({ preventScroll: true });
    }
  });
  const moves = waiting.length;
  useEffect(() => {
    // The place changes when a move starts and when a refused one ends. With the keyboard, the page
    // follows the focus. With a pointer, it stays.
    const button = document.activeElement;
    if (
      button instanceof HTMLElement &&
      button.dataset['place'] === movedRef.current &&
      button.matches('[data-place]:focus-visible')
    ) {
      button.scrollIntoView({ block: 'nearest' });
    }
  }, [moves]);
  useEffect(() => {
    // The newer data can move the row once more, so only the owner ends this.
    const forget = ({ target }: Event): void => {
      if (target instanceof HTMLElement && target.dataset['place'] !== movedRef.current) {
        movedRef.current = undefined;
      }
    };
    document.addEventListener('focusin', forget);
    document.addEventListener('pointerdown', forget);
    return () => {
      document.removeEventListener('focusin', forget);
      document.removeEventListener('pointerdown', forget);
    };
  }, []);
  const onMove: OnMove = (move) => {
    const { id, spot, to } = move;
    movedRef.current = id;
    setProblem(undefined);
    const place = spot === undefined ? undefined : `${spot.edge} ${nameOf(move, spot.other)}`;
    const state = to === undefined ? undefined : `in ${STATE_NAMES[to]}`;
    const where = [state, place].filter((part) => part !== undefined).join(', ');
    setAnnounced(`${nameOf(move, id)} is ${where}`);
    mutate(move);
  };
  const status = (
    <>
      <p role="status" className="hidden-text">
        {announced}
      </p>
      {problem !== undefined && (
        <p ref={showProblem} className="danger" role="alert">
          {problem.message}
        </p>
      )}
    </>
  );
  return { shown, onMove, rootRef, status };
}

/** What an item of a list needs to change its place. */
export interface Mover {
  group: string;
  /** The things of the list, in their order. */
  ids: string[];
  /** The state of the tasks of the list. Without it, it has projects. */
  state?: TaskState;
  /** Whether this task of another list can come here, to this place. */
  takes?: (id: string) => boolean;
  onMove: OnMove;
}

/** Makes an element take its neighbors, and its handle start a drag. */
export function useDrag(
  id: string,
  { group, state, takes, onMove }: Mover,
  targetRef: RefObject<HTMLElement | null>,
  handleRef = targetRef,
): string {
  const [isDragged, setIsDragged] = useState(false);
  const [edge, setEdge] = useState<Edge>();
  const move = useEffectEvent(onMove);
  const canTake = useEffectEvent(
    ({ group: from, id: other }: Record<string, unknown>): boolean =>
      // The order of Done is the time.
      (from === group && state !== 'done') || takes?.(other as string) === true,
  );
  useEffect(() => {
    const element = targetRef.current;
    const handle = handleRef.current;
    if (element === null || handle === null) {
      return undefined;
    }
    const leave = (): void => {
      setEdge(undefined);
    };
    return combine(
      draggable({
        element: handle,
        getInitialData: () => ({ group, state, id }),
        onDragStart: () => {
          setIsDragged(true);
        },
        onDrop: () => {
          setIsDragged(false);
        },
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => source.data['id'] !== id && canTake(source.data),
        getData: ({ input }) => {
          const { top, height } = element.getBoundingClientRect();
          return { edge: input.clientY < top + height / 2 ? 'before' : 'after' };
        },
        onDrag: ({ self }) => {
          setEdge(self.data['edge'] as Edge);
        },
        onDragLeave: leave,
        onDrop: ({ self, source }) => {
          leave();
          move({
            group: source.data['group'] as string,
            id: source.data['id'] as string,
            spot: { edge: self.data['edge'] as Edge, other: id },
            to: source.data['state'] === state ? undefined : state,
          });
        },
      }),
    );
  }, [id, group, state, targetRef, handleRef]);
  return `${isDragged ? 'dragged' : ''} ${edge ?? ''}`;
}

/** Makes the area of a state take the tasks of the other states, at its end. */
export function useStateDrop(
  state: TaskState,
  onMove: OnMove,
): { ref: RefObject<HTMLElement | null>; isOver: boolean } {
  const ref = useRef<HTMLElement>(null);
  const [isOver, setIsOver] = useState(false);
  const move = useEffectEvent(onMove);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => source.data['state'] !== undefined && source.data['state'] !== state,
      onDragEnter: () => {
        setIsOver(true);
      },
      onDragLeave: () => {
        setIsOver(false);
      },
      onDrop: ({ source, location }) => {
        setIsOver(false);
        // A row that took the task has its place.
        if (location.current.dropTargets[0]?.element === element) {
          const { group, id } = source.data as { group: string; id: string };
          move({ group, id, to: state });
        }
      },
    });
  }, [state]);
  return { ref, isOver };
}

/** Moves a thing without a drag: with the keyboard, or with a finger. */
export function MoveMenu({
  id,
  name,
  mover: { group, ids, state, onMove },
  prompt,
  children,
}: {
  id: string;
  name: string;
  mover: Mover;
  /** What the menu copies, where a row has no room for the button. */
  prompt?: string | undefined;
  children: ReactNode;
}): JSX.Element {
  const { areaRef, buttonRef, isOpen, setIsOpen } = usePopup();
  const place = ids.indexOf(id);
  const isLast = place === ids.length - 1;
  const spots: [string, Spot | undefined][] = [
    ['Move to the top', place > 1 ? { edge: 'before', other: ids[0] ?? '' } : undefined],
    ['Move up', place > 0 ? { edge: 'before', other: ids[place - 1] ?? '' } : undefined],
    ['Move down', isLast ? undefined : { edge: 'after', other: ids[place + 1] ?? '' }],
  ];
  return (
    <div className="place-menu" ref={areaRef}>
      <button
        ref={buttonRef}
        type="button"
        data-place={id}
        aria-label={`Move ${name}`}
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(!isOpen);
        }}
      >
        {children}
      </button>
      {isOpen && (
        <div className="popup" ref={keepInPage}>
          {prompt !== undefined && <CopyPrompt text={prompt} label="Copy for T3" />}
          {/* The order of Done is the time. */}
          {state !== 'done' &&
            spots.map(
              ([label, spot]) =>
                spot !== undefined && (
                  <button
                    key={label}
                    type="button"
                    className="button"
                    onClick={() => {
                      setIsOpen(false);
                      buttonRef.current?.focus();
                      onMove({ group, id, spot });
                    }}
                  >
                    {label}
                  </button>
                ),
            )}
          {state !== undefined &&
            (Object.keys(STATE_NAMES) as TaskState[])
              .filter((to) => to !== state)
              .map((to) => (
                <button
                  key={to}
                  type="button"
                  className="button"
                  onClick={() => {
                    setIsOpen(false);
                    buttonRef.current?.focus();
                    onMove({ group, id, to });
                  }}
                >
                  <StatusCircle of={CIRCLE_OF[to]} />
                  {STATE_NAMES[to]}
                </button>
              ))}
        </div>
      )}
    </div>
  );
}

/** That a task waits for its merge, and what could stop that (SPEC.md, R-029). */
export function MergeMark({
  task: { waits_for_merge, warnings },
}: {
  task: Pick<PlanTask, 'waits_for_merge' | 'warnings'>;
}): JSX.Element | null {
  return waits_for_merge ? (
    <>
      <span>Waits for its merge</span>
      {warnings.map((warning) => (
        <span key={warning} className="danger">
          {PULL_WARNINGS[warning]}
        </span>
      ))}
    </>
  ) : null;
}

/** The mark of a task that only the owner can do. */
export function YouMark(): JSX.Element {
  return (
    <span className="you-mark">
      <span aria-hidden="true" />
      You
    </span>
  );
}

function Facts({ task }: { task: PlanTask }): JSX.Element {
  const { priority, blocked_by, holder, silent, for_owner } = task;
  return (
    <span className="plan-facts">
      {holder !== null && <ActorLabel actor={holder} />}
      {silent !== null && <StaleMark silent={silent} isShort />}
      {priority !== null && <PriorityMark priority={priority} />}
      <DueMark task={task} isNamed />
      {blocked_by.length > 0 && <span>After {blocked_by.join(', ')}</span>}
      <MergeMark task={task} />
      {for_owner && <YouMark />}
    </span>
  );
}

/** What the owner pastes into T3 Code to start a task (SPEC.md, R-089). */
export const promptOf = ({ id, title }: Pick<PlanTask, 'id' | 'title'>): string =>
  `Work on ${id}: ${title}`;

export function TaskRow({
  task,
  state,
  mover,
}: {
  task: PlanTask;
  state: TaskState;
  mover: Mover;
}): JSX.Element {
  const ref = useRef<HTMLLIElement>(null);
  const isPhone = useIsPhone();
  const { id, title, startable } = task;
  const look = useDrag(id, mover, ref);
  const prompt = startable ? promptOf(task) : undefined;
  return (
    <li ref={ref} className={`plan-task ${look}`} data-task={id}>
      <MoveMenu id={id} name={id} mover={mover} prompt={isPhone ? prompt : undefined}>
        <StatusCircle of={CIRCLE_OF[state]} />
      </MoveMenu>
      <Link href={`/tasks/${id}`} draggable={false}>
        {title}
      </Link>
      <Facts task={task} />
      {prompt !== undefined && !isPhone && (
        <span className="plan-copy">
          <CopyPrompt text={prompt} label="Copy for T3" about={id} />
        </span>
      )}
    </li>
  );
}
