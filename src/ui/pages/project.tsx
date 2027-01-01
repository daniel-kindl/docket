// The tasks of one project by state, and its milestones (SPEC.md, R-035).
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type JSX, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type {
  DoneTask,
  ListedMilestone,
  PlanTask,
  ProjectTask,
  ProjectTasks,
  TaskState,
} from '../../shared/schemas.ts';
import { ApiError, queries, send } from '../api.ts';
import {
  MoveMenu,
  putInto,
  STATE_NAMES,
  TaskRow,
  useArrange,
  useDrag,
  useStateDrop,
  type Move,
  type OnMove,
} from '../arrange.tsx';
import { CopyPrompt } from '../copy.tsx';
import { formatDay, milestoneWhen } from '../format.ts';
import { StatusCircle } from '../icons.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { NewProjectMilestone } from '../milestones.tsx';
import { useMoveKey } from '../move-to.tsx';
import { LaterError, Pending } from '../parts.tsx';
import { focusInPlace } from '../place.ts';
import '../plan.css';
import { ProjectWay } from '../way.tsx';
import { toHeadline } from './plan.tsx';

const idOf = ({ id }: { id: string }): string => id;

/** The list of a task. Later has one for each milestone. */
const laterGroup = (milestone: number | null): string => `later ${milestone ?? 'none'}`;

/** What a task of Done has in another state, until the server says more. */
const reopened = ({ id, title, milestone }: DoneTask): ProjectTask => ({
  id,
  title,
  milestone,
  priority: null,
  due: null,
  late: null,
  blocked_by: [],
  holder: null,
  silent: null,
  waits_for_merge: false,
  warnings: [],
  for_owner: false,
  startable: false,
});

/** The tasks with a move that the server did not answer yet. */
function withMove(tasks: ProjectTasks, { id, spot, to }: Move): ProjectTasks {
  const { doing, next, later, done } = tasks;
  const open = [...doing, ...next, ...later].find((task) => task.id === id);
  const ended = done.find((task) => task.id === id);
  const task = open ?? (ended === undefined ? undefined : reopened(ended));
  if (task === undefined) {
    return tasks;
  }
  const from = (['doing', 'next', 'later'] as const).find((state) =>
    tasks[state].some((one) => one.id === id),
  );
  const state = to ?? from ?? 'done';
  const without = <Item extends { id: string }>(list: Item[]): Item[] =>
    list.filter((one) => one.id !== id);
  const place = <Item extends { id: string }>(own: TaskState, list: Item[], item: Item): Item[] =>
    own === state ? putInto(list, idOf, item, spot) : without(list);
  return {
    ...tasks,
    doing: place('doing', doing, { ...task, startable: false }),
    next: place('next', next, task),
    later: place('later', later, task),
    done:
      state === 'done' && ended === undefined
        ? [
            {
              id,
              title: task.title,
              milestone: task.milestone,
              at: new Date().toISOString(),
              cancelled: false,
            },
            ...done,
          ]
        : state === 'done'
          ? done
          : without(done),
  };
}

/** Adds a task at the end of a state, with a title and Enter. */
function AddTask({
  project,
  state,
  milestone,
}: {
  project: string;
  state: 'next' | 'later';
  milestone: number | undefined;
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (title: string) =>
      send('POST', '/api/tasks', {
        project,
        title,
        column: state === 'next' ? 'ready' : 'backlog',
        ...(milestone === undefined ? {} : { milestone }),
      }),
    onSuccess: (_, sent) => {
      const input = inputRef.current;
      // The owner can write the next one already.
      if (input?.value.trim() === sent) {
        input.value = '';
      }
    },
  });
  return (
    <form
      className="plan-add"
      onSubmit={(event) => {
        event.preventDefault();
        const title = inputRef.current?.value.trim() ?? '';
        if (title !== '' && !isPending) {
          mutate(title);
        }
      }}
    >
      <input
        ref={inputRef}
        aria-label={`Add a task in ${STATE_NAMES[state]}`}
        placeholder="Add a task"
        maxLength={200}
        autoComplete="off"
        enterKeyHint="done"
      />
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
    </form>
  );
}

function Part({
  state,
  count,
  onMove,
  children,
}: {
  state: TaskState;
  count: number;
  onMove: OnMove;
  children: ReactNode;
}): JSX.Element {
  const { ref, isOver } = useStateDrop(state, onMove);
  return (
    <section
      ref={ref}
      className={`state-part ${isOver ? 'over' : ''}`}
      aria-label={STATE_NAMES[state]}
    >
      <h2>
        {STATE_NAMES[state]} <span className="muted">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function Rows({
  name,
  tasks,
  group,
  state,
  takes,
  onMove,
}: {
  name: string;
  tasks: PlanTask[];
  group: string;
  state: TaskState;
  takes: (id: string) => boolean;
  onMove: OnMove;
}): JSX.Element | null {
  return tasks.length === 0 ? null : (
    <ul aria-label={name}>
      {tasks.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          state={state}
          mover={{ group, ids: tasks.map(idOf), state, takes, onMove }}
        />
      ))}
    </ul>
  );
}

function DoneRow({ task, onMove }: { task: DoneTask; onMove: OnMove }): JSX.Element {
  const { id, title, at, cancelled } = task;
  const ref = useRef<HTMLLIElement>(null);
  const mover = { group: 'done', ids: [], state: 'done' as const, onMove };
  const look = useDrag(id, { ...mover, takes: () => false }, ref);
  return (
    <li ref={ref} className={`plan-task ${look}`} data-task={id}>
      <MoveMenu id={id} name={id} mover={mover}>
        <StatusCircle of={cancelled ? 'cancelled' : 'completed'} />
      </MoveMenu>
      <Link href={`/tasks/${id}`} draggable={false}>
        {title}
      </Link>
      <span className="plan-facts">
        {cancelled && <span>Cancelled</span>}
        <span>{formatDay(at)}</span>
      </span>
    </li>
  );
}

/** Later, in the order of the milestones. Those without one are last. */
function Later({
  tasks,
  milestones,
  milestoneOf,
  onMove,
}: {
  tasks: ProjectTask[];
  milestones: ListedMilestone[];
  /** The milestone of a task of any state. */
  milestoneOf: (id: string) => number | null | undefined;
  onMove: OnMove;
}): JSX.Element {
  const groups = [...milestones, null]
    .map((milestone) => ({
      number: milestone?.milestone ?? null,
      name: milestone?.name ?? 'No milestone',
      own: tasks.filter((task) => task.milestone === (milestone?.milestone ?? null)),
    }))
    .filter(({ own }) => own.length > 0);
  const isGrouped = groups.some(({ number }) => number !== null);
  return (
    <>
      {groups.map(({ number, name, own }) => (
        <div key={number}>
          {isGrouped && <h3>{name}</h3>}
          <Rows
            name={isGrouped ? `Later in ${name}` : 'Later'}
            tasks={own}
            group={laterGroup(number)}
            state="later"
            // A task keeps its milestone, so one of another group goes to the end of its own.
            takes={(id) => milestoneOf(id) === number}
            onMove={onMove}
          />
        </div>
      ))}
    </>
  );
}

function Milestones({
  project,
  milestones,
  selected,
}: {
  project: string;
  milestones: ListedMilestone[];
  selected: number | undefined;
}): JSX.Element {
  const [path, navigate] = useLocation();
  return (
    <aside className="goals" aria-label="Milestones">
      <h2>Milestones</h2>
      <ul>
        {milestones.map(({ milestone, name, state, progress, ...when }) => {
          const facts = [
            ...(state === 'reached' ? ['Reached'] : []),
            milestoneWhen(when),
            `${progress.completed} of ${progress.total}`,
          ];
          const isSelected = milestone === selected;
          return (
            <li key={milestone}>
              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  navigate(isSelected ? path : `${path}?milestone=${milestone}`, { replace: true });
                }}
              >
                <span className="goal-name">{name}</span>
                <span className="muted">{facts.join(' · ')}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <NewProjectMilestone project={project} />
    </aside>
  );
}

function Tasks({
  tasks: saved,
  milestone,
}: {
  tasks: ProjectTasks;
  milestone: number | undefined;
}): JSX.Element {
  const { shown, onMove, rootRef, status } = useArrange(saved, withMove, (_, id) => id);
  const [path] = useLocation();
  const { key, doing, next, later, done } = shown;
  useMoveKey((id) => {
    const button = rootRef.current?.querySelector<HTMLElement>(`[data-place="${id}"]`);
    // The menu follows the button, so Tab leads into it.
    button?.focus();
    button?.click();
  });
  const total = saved.done_total + done.length - saved.done.length;
  const isAny = (): boolean => true;
  const more = new URLSearchParams(milestone === undefined ? {} : { milestone: String(milestone) });
  more.set('done', 'all');
  return (
    <div ref={rootRef} className="project-tasks">
      {status}
      <Part state="doing" count={doing.length} onMove={onMove}>
        <Rows
          name="Doing"
          tasks={doing}
          group="doing"
          state="doing"
          takes={isAny}
          onMove={onMove}
        />
      </Part>
      <Part state="next" count={next.length} onMove={onMove}>
        <Rows name="Next" tasks={next} group="next" state="next" takes={isAny} onMove={onMove} />
        {!saved.archived && <AddTask project={key} state="next" milestone={milestone} />}
      </Part>
      <Part state="later" count={later.length} onMove={onMove}>
        <Later
          tasks={later}
          milestones={saved.milestones}
          milestoneOf={(id) =>
            [...doing, ...next, ...later, ...done].find((task) => task.id === id)?.milestone
          }
          onMove={onMove}
        />
        {!saved.archived && <AddTask project={key} state="later" milestone={milestone} />}
      </Part>
      <Part state="done" count={total} onMove={onMove}>
        {done.length > 0 && (
          <ul aria-label="Done">
            {done.map((task) => (
              <DoneRow key={task.id} task={task} onMove={onMove} />
            ))}
          </ul>
        )}
        {saved.done_total > saved.done.length && (
          <p className="plan-rest">
            <Link href={`${path}?${more.toString()}`} replace>
              Show all {saved.done_total}
            </Link>
          </p>
        )}
      </Part>
    </div>
  );
}

export function ProjectPage({ projectKey }: { projectKey: string }): JSX.Element {
  const search = new URLSearchParams(useSearch());
  const chosen = Number(search.get('milestone'));
  const milestone = Number.isInteger(chosen) && chosen > 0 ? chosen : undefined;
  const { data, error } = useQuery(
    queries.projectTasks(projectKey, milestone, search.get('done') === 'all'),
  );
  const { headingRef, onFocus } = useKeptFocus();
  const isLoaded = data !== undefined;
  useEffect(() => {
    // A link to a milestone leads to the title, which names it.
    if (isLoaded && milestone !== undefined && document.activeElement === document.body) {
      focusInPlace(headingRef.current);
    }
  }, [isLoaded, milestone, headingRef]);
  // A project that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  const { key, name, archived, doing, next, milestones } = data;
  const selected = milestones.find((one) => one.milestone === milestone);
  return (
    <div onFocus={onFocus}>
      <title>{`${name} · Docket`}</title>
      <ProjectWay project={data}>
        <span className="space" />
        <Link href={`/projects/${key}/settings`} className="button quiet">
          Settings
        </Link>
      </ProjectWay>
      <header className="top project-top">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>
            {name}
          </h1>
          <p className="muted">
            {selected !== undefined && <span className="strong">{selected.name} </span>}
            {archived ? 'Archived' : toHeadline({ doing: doing.length, next: next.length })}
          </p>
        </div>
        {!archived && (
          <CopyPrompt
            text={`Plan the next work of ${name} with me. Read its tasks in Docket.`}
            label="Copy a planning prompt"
          />
        )}
      </header>
      <LaterError error={error} />
      <div className="project-plan">
        <Tasks tasks={data} milestone={milestone} />
        <Milestones project={key} milestones={milestones} selected={milestone} />
      </div>
    </div>
  );
}
