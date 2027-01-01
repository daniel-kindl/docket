// What is next in all projects, in the order of the owner (SPEC.md, R-040 and R-087).
import { useQuery } from '@tanstack/react-query';
import { use, useRef, type JSX } from 'react';
import { Link } from 'wouter';
import type { Plan, PlanProject, PlanTask } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import {
  MoveMenu,
  PROJECTS,
  putInto,
  TaskRow,
  useArrange,
  useDrag,
  type Move,
  type Mover,
  type OnMove,
} from '../arrange.tsx';
import { chunk } from '../chunk.tsx';
import { Icon } from '../icons.tsx';
import { LaterError, Pending } from '../parts.tsx';
import { InboxContext } from '../waiting.tsx';
import '../head.css';
import '../plan.css';

// Only an empty Docket has it.
const First = chunk('first', async () => (await import('../first.tsx')).First);

const keyOf = ({ key }: PlanProject): string => key;
const idOf = ({ id }: PlanTask): string => id;

/** The plan with a move that the server did not answer yet. */
function withMove(plan: Plan, { group, id, spot, to }: Move): Plan {
  if (group === PROJECTS) {
    const moved = plan.projects.find(({ key }) => key === id);
    return { ...plan, projects: putInto(plan.projects, keyOf, moved, spot) };
  }
  const projects = plan.projects.map((project) => {
    const task = [...project.doing, ...project.next].find((one) => one.id === id);
    if (task === undefined) {
      return project;
    }
    const without = (tasks: PlanTask[]): PlanTask[] => tasks.filter((one) => one !== task);
    if (to !== undefined) {
      // In its new state, it is where the server says. Later and Done are only numbers here.
      return { ...project, doing: without(project.doing), next: without(project.next) };
    }
    const state = project.doing.includes(task) ? 'doing' : 'next';
    return { ...project, [state]: putInto(project[state], idOf, task, spot) };
  });
  return { ...plan, projects };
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
  onMove,
}: {
  project: PlanProject;
  mover: Mover;
  onMove: OnMove;
}): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const { key, name, milestone, doing, next, more, later } = project;
  const look = useDrag(key, mover, ref, headRef);
  const path = `/projects/${key}`;
  const lines = (state: 'doing' | 'next', tasks: PlanTask[]): JSX.Element | null =>
    tasks.length === 0 ? null : (
      <ul aria-label={`${state === 'doing' ? 'Doing' : 'Next'} in ${name}`}>
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            state={state}
            mover={{ group: `${key} ${state}`, ids: tasks.map(idOf), state, onMove }}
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
          <MoveMenu id={key} name={name} mover={mover}>
            <Icon name="grip" />
          </MoveMenu>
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
            <Link href={`/projects/${key}`}>{name}</Link>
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

export function toHeadline({ doing, next }: Pick<Plan, 'doing' | 'next'>): string {
  if (doing + next === 0) {
    return 'Nothing planned';
  }
  return doing === 0
    ? `${next} next`
    : `${doing} in progress, ${next === 0 ? 'nothing' : next} next`;
}

function PlanView({ plan: saved }: { plan: Plan }): JSX.Element {
  const {
    shown: plan,
    onMove,
    rootRef,
    status,
  } = useArrange(saved, withMove, ({ group }, id) =>
    group === PROJECTS ? (saved.projects.find(({ key }) => key === id)?.name ?? id) : id,
  );
  const mover = { group: PROJECTS, ids: plan.projects.map(keyOf), onMove };
  return (
    <div ref={rootRef} className="plan-rows">
      {status}
      {plan.projects.map((project) => (
        <ProjectRow key={project.key} project={project} mover={mover} onMove={onMove} />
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
