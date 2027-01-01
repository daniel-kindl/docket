// What is next in all projects, in the order of the owner (SPEC.md, R-040 and R-087).
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { useMutation, useMutationState, useQuery } from '@tanstack/react-query';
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
import { Link } from 'wouter';
import type { Plan, PlanProject, PlanTask } from '../../shared/schemas.ts';
import { queries, send } from '../api.ts';
import { chunk } from '../chunk.tsx';
import { Icon, StatusCircle } from '../icons.tsx';
import {
  ActorLabel,
  DueMark,
  LaterError,
  Pending,
  PriorityMark,
  showProblem,
  StaleMark,
} from '../parts.tsx';
import { keepInPage, usePopup } from '../popup.tsx';
import { InboxContext } from '../waiting.tsx';
import '../head.css';
import '../plan.css';

// Only an empty Docket has it.
const First = chunk('first', async () => (await import('../first.tsx')).First);

/** The projects, or the tasks of one project in one state. Only these change places. */
type Group = 'projects' | `${string} ${'doing' | 'next'}`;
type Edge = 'before' | 'after';

interface Placing {
  group: Group;
  id: string;
  edge: Edge;
  /** What it goes beside. */
  other: string;
}

const PLACING = ['place'];

function putBeside<Item>(
  list: Item[],
  idOf: (item: Item) => string,
  { id, edge, other }: Placing,
): Item[] {
  const moved = list.find((item) => idOf(item) === id);
  const rest = list.filter((item) => item !== moved);
  const place = rest.findIndex((item) => idOf(item) === other);
  return moved === undefined || place === -1
    ? list
    : rest.toSpliced(edge === 'before' ? place : place + 1, 0, moved);
}

const keyOf = ({ key }: PlanProject): string => key;
const idOf = ({ id }: PlanTask): string => id;

/** The plan with a change that the server did not answer yet. */
function withPlace(plan: Plan, placing: Placing): Plan {
  if (placing.group === 'projects') {
    return { ...plan, projects: putBeside(plan.projects, keyOf, placing) };
  }
  const projects = plan.projects.map((project) => {
    for (const state of ['doing', 'next'] as const) {
      if (placing.group === `${project.key} ${state}`) {
        return { ...project, [state]: putBeside(project[state], idOf, placing) };
      }
    }
    return project;
  });
  return { ...plan, projects };
}

/** What an item of a list needs to change its place. */
interface Mover {
  group: Group;
  ids: string[];
  onPlace: (placing: Placing) => void;
}

/** Makes an element take its neighbors, and its handle start a drag. */
function useDrag(
  id: string,
  { group, onPlace }: Mover,
  targetRef: RefObject<HTMLElement | null>,
  handleRef = targetRef,
): string {
  const [isDragged, setIsDragged] = useState(false);
  const [edge, setEdge] = useState<Edge>();
  const place = useEffectEvent(onPlace);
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
        getInitialData: () => ({ group, id }),
        onDragStart: () => {
          setIsDragged(true);
        },
        onDrop: () => {
          setIsDragged(false);
        },
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => source.data['group'] === group && source.data['id'] !== id,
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
          place({
            group,
            id: source.data['id'] as string,
            edge: self.data['edge'] as Edge,
            other: id,
          });
        },
      }),
    );
  }, [id, group, targetRef, handleRef]);
  return `${isDragged ? 'dragged' : ''} ${edge ?? ''}`;
}

/** Changes the place without a drag: with the keyboard, or with a finger. */
function PlaceMenu({
  id,
  name,
  mover: { group, ids, onPlace },
  children,
}: {
  id: string;
  name: string;
  mover: Mover;
  children: ReactNode;
}): JSX.Element {
  const { areaRef, buttonRef, isOpen, setIsOpen } = usePopup();
  const place = ids.indexOf(id);
  const first = ids[0];
  const before = ids[place - 1];
  const after = ids[place + 1];
  const choices: [string, Edge, string | undefined][] = [
    ['Move to the top', 'before', place > 1 ? first : undefined],
    ['Move up', 'before', before],
    ['Move down', 'after', after],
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
          {choices.map(
            ([label, edge, other]) =>
              other !== undefined && (
                <button
                  key={label}
                  type="button"
                  className="button"
                  onClick={() => {
                    setIsOpen(false);
                    buttonRef.current?.focus();
                    onPlace({ group, id, edge, other });
                  }}
                >
                  {label}
                </button>
              ),
          )}
        </div>
      )}
    </div>
  );
}

const WAITS = { question: 'Question', review: 'In review', accept: 'To accept' };

function Facts({ task }: { task: PlanTask }): JSX.Element {
  const { priority, blocked_by, waits, holder, silent } = task;
  return (
    <span className="plan-facts">
      {holder !== null && <ActorLabel actor={holder} />}
      {silent !== null && <StaleMark silent={silent} isShort />}
      {priority !== null && <PriorityMark priority={priority} />}
      <DueMark task={task} isNamed />
      {blocked_by.length > 0 && <span>After {blocked_by.join(', ')}</span>}
      {waits !== null && <span className="strong">{WAITS[waits]}</span>}
    </span>
  );
}

function TaskLine({
  task,
  isNext,
  mover,
}: {
  task: PlanTask;
  isNext: boolean;
  mover: Mover;
}): JSX.Element {
  const ref = useRef<HTMLLIElement>(null);
  const { id, title } = task;
  const look = useDrag(id, mover, ref);
  const circle = <StatusCircle of={isNext ? 'ready' : 'active'} />;
  return (
    <li ref={ref} className={`plan-task ${look}`}>
      {mover.ids.length > 1 ? (
        <PlaceMenu id={id} name={id} mover={mover}>
          {circle}
        </PlaceMenu>
      ) : (
        <span className="place-menu">{circle}</span>
      )}
      <Link href={`/tasks/${id}`} draggable={false}>
        {title}
      </Link>
      <Facts task={task} />
    </li>
  );
}

function Milestone({ of }: { of: NonNullable<PlanProject['milestone']> }): JSX.Element {
  const { name, progress } = of;
  const { completed, total } = progress;
  return (
    <div className="plan-goal">
      <p>{name}</p>
      {total > 0 && (
        <>
          <span className="plan-bar" aria-hidden="true">
            <span style={{ width: `${(completed / total) * 100}%` }} />
          </span>
          <p>
            {completed} of {total}
          </p>
        </>
      )}
    </div>
  );
}

function ProjectRow({
  project,
  mover,
  onPlace,
}: {
  project: PlanProject;
  mover: Mover;
  onPlace: (placing: Placing) => void;
}): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const { key, name, milestone, doing, next, more, later } = project;
  const look = useDrag(key, mover, ref, headRef);
  const path = `/projects/${key}/board`;
  const lines = (state: 'doing' | 'next', tasks: PlanTask[]): JSX.Element | null =>
    tasks.length === 0 ? null : (
      <ul aria-label={`${state === 'doing' ? 'Doing' : 'Next'} in ${name}`}>
        {tasks.map((task) => (
          <TaskLine
            key={task.id}
            task={task}
            isNext={state === 'next'}
            mover={{ group: `${key} ${state}`, ids: tasks.map(idOf), onPlace }}
          />
        ))}
      </ul>
    );
  return (
    <section ref={ref} className={`plan-project ${look}`} aria-label={name}>
      <div className="plan-name" ref={headRef}>
        <h2>
          <Link href={path} draggable={false}>
            {name}
          </Link>
        </h2>
        {mover.ids.length > 1 && (
          <PlaceMenu id={key} name={name} mover={mover}>
            <Icon name="grip" />
          </PlaceMenu>
        )}
        {milestone !== null && <Milestone of={milestone} />}
      </div>
      <div>
        {lines('doing', doing)}
        {lines('next', next)}
        {more + later > 0 && (
          <p className="plan-rest">
            {more > 0 && <Link href={path}>{more} more</Link>}
            {later > 0 && <Link href={path}>{later} later</Link>}
          </p>
        )}
      </div>
    </section>
  );
}

function Quiet({ projects }: { projects: Plan['quiet'] }): JSX.Element {
  return (
    <section className="plan-project" aria-labelledby="quiet">
      <h2 id="quiet">Nothing next</h2>
      <ul className="plan-quiet">
        {projects.map(({ key, name, later }) => (
          <li key={key}>
            <Link href={`/projects/${key}/board`}>{name}</Link>
            {later > 0 && (
              <>
                {' '}
                <span className="muted">{later} later</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function toHeadline({ doing, next }: Plan): string {
  if (doing + next === 0) {
    return 'Nothing planned';
  }
  return doing === 0
    ? `${next} next`
    : `${doing} in progress, ${next === 0 ? 'nothing' : next} next`;
}

function PlanView({ plan: saved }: { plan: Plan }): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  /** What took its place without a drag. It keeps the focus. */
  const movedRef = useRef<string>(undefined);
  const [announced, setAnnounced] = useState('');
  /** The plan when a drag began. A row that leaves the page would end the drag. */
  const [held, setHeld] = useState<Plan>();
  const waiting = useMutationState({
    filters: { mutationKey: PLACING, status: 'pending' },
    select: ({ state }) => state.variables as Placing,
  });
  const plan = waiting.reduce(withPlace, held ?? saved);
  const { mutate, error, reset } = useMutation({
    mutationKey: PLACING,
    // One after the other, in the order of the owner.
    scope: { id: 'place' },
    mutationFn: async ({ group, id, edge, other }: Placing) =>
      send('POST', `/api/${group === 'projects' ? 'projects' : 'tasks'}/${id}/place`, {
        [edge]: other,
      }),
  });
  const hold = useEffectEvent(() => {
    setHeld(plan);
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
  const onPlace = (placing: Placing): void => {
    const { group, id, edge, other } = placing;
    movedRef.current = id;
    reset();
    const name = (of: string): string =>
      group === 'projects' ? (plan.projects.find(({ key }) => key === of)?.name ?? of) : of;
    setAnnounced(`${name(id)} is ${edge} ${name(other)}`);
    mutate(placing, {
      onError: () => {
        setAnnounced('');
      },
      onSettled: () => {
        movedRef.current = undefined;
      },
    });
  };
  return (
    <div ref={rootRef} className="plan-rows">
      <p role="status" className="hidden-text">
        {announced}
      </p>
      {error !== null && (
        <p ref={showProblem} className="danger" role="alert">
          {error.message}
        </p>
      )}
      {plan.projects.map((project) => (
        <ProjectRow
          key={project.key}
          project={project}
          mover={{ group: 'projects', ids: plan.projects.map(keyOf), onPlace }}
          onPlace={onPlace}
        />
      ))}
      {plan.quiet.length > 0 && <Quiet projects={plan.quiet} />}
    </div>
  );
}

export function PlanPage(): JSX.Element {
  const { data: home, error: homeError } = use(InboxContext);
  const { data, error } = useQuery(queries.plan);
  const isLoaded = data !== undefined && home !== undefined;
  return (
    <>
      <title>Plan · Docket</title>
      <div className="way">
        <span className="here">Plan</span>
      </div>
      <header className="top">
        <h1 tabIndex={-1}>{data === undefined ? 'Plan' : toHeadline(data)}</h1>
      </header>
      {isLoaded && <LaterError error={error} />}
      {!isLoaded && <Pending error={error ?? homeError} />}
      {isLoaded && (home.has_tasks ? <PlanView plan={data} /> : <First home={home} />)}
    </>
  );
}
