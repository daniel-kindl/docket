// What is next in all projects, for the home page (SPEC.md, R-038 and R-040).
import type {
  DoneTask,
  ListedMilestone,
  Plan,
  PlanProject,
  PlanTask,
  Priority,
  ProjectTask,
  ProjectTasks,
  PullWarning,
  TaskState,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { daysLate, isStale, todayOf, type Moment } from './find.ts';
import { OPEN_BLOCKERS, WORK_ORDER } from './order.ts';
import { ARCHIVED_PROJECTS } from './projects.ts';
import { minutesBetween, pullWarnings } from './view.ts';

/** How many tasks of Next each project shows. */
const SHOWN = 5;

interface Row {
  id: string;
  project: string;
  title: string;
  state: TaskState;
  priority: Priority;
  due: string | null;
  milestone: number | null;
  /** The IDs, as JSON. */
  blocked_by: string;
  holder: string | null;
  claim: number | null;
  active_at: string | null;
  waits: number | null;
  /** The pull requests, as JSON. */
  pulls: string;
  for_owner: 0 | 1;
  archived: 0 | 1;
}

/** The open tasks of the condition, in the order of work. */
function readRows(db: Db, where: string, ...values: (string | number)[]): Row[] {
  return db
    .prepare<(string | number)[], Row>(
      `SELECT tasks.id, project, title, state, priority, due, milestone,
         (SELECT json_group_array(blocking.id ORDER BY blocking.row) ${OPEN_BLOCKERS}) AS blocked_by,
         keys.name AS holder, claims.number AS claim, claims.active_at,
         waits, (SELECT json_group_array(json_object('state', pulls.state, 'checks', checks))
           FROM task_pulls JOIN pulls ON number = pull WHERE task = tasks.id) AS pulls,
         for_owner, project IN (${ARCHIVED_PROJECTS}) AS archived
       FROM tasks
       LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
       LEFT JOIN keys ON keys.number = claims.key
       WHERE ${where} ORDER BY ${WORK_ORDER}`,
    )
    .all(...values);
}

/** What could stop the merge that a task waits for, each once. */
function warningsOf({ waits, pulls }: Row): PullWarning[] {
  const linked = JSON.parse(pulls) as Parameters<typeof pullWarnings>[0][];
  return waits === null ? [] : [...new Set(linked.flatMap(pullWarnings))];
}

function toTask(row: Row, moment: Moment): PlanTask {
  const { id, title, priority, due, holder, claim, active_at } = row;
  const blockers = JSON.parse(row.blocked_by) as string[];
  const isSilent = active_at !== null && isStale(active_at, moment.now);
  return {
    id,
    title,
    priority: priority === 'urgent' || priority === 'high' ? priority : null,
    due,
    late: daysLate(row, todayOf(moment)),
    blocked_by: blockers,
    holder: holder === null || claim === null ? null : { kind: 'agent', name: holder, claim },
    silent: isSilent ? minutesBetween(active_at, moment.now) : null,
    waits_for_merge: row.waits !== null,
    warnings: warningsOf(row),
    for_owner: row.for_owner === 1,
    startable:
      (row.state === 'later' || row.state === 'next') &&
      blockers.length === 0 &&
      row.for_owner + row.archived === 0,
  };
}

/**
 * The milestone that a project works on: the one of its first task in Doing that has an open one,
 * else one that is Now, else the one with the earliest date. Of several, the oldest.
 */
function currentOf(milestones: ListedMilestone[], doing: Row[]): PlanProject['milestone'] {
  const open = milestones
    .filter(({ state }) => state === 'open')
    .toSorted((a, b) => a.milestone - b.milestone);
  const inWork = doing
    .map((task) => open.find(({ milestone }) => milestone === task.milestone))
    .find((milestone) => milestone !== undefined);
  const dates = open.flatMap(({ target }) => target ?? []).sort();
  const current =
    inWork ??
    open.find(({ horizon }) => horizon === 'now') ??
    open.find(({ target }) => target !== null && target === dates[0]);
  if (current === undefined) {
    return null;
  }
  const { milestone, name, target, horizon, progress } = current;
  return { milestone, name, target, horizon, progress };
}

/** `projects` has those that are not archived, in the order of the owner. */
export function readPlan(
  db: Db,
  projects: { key: string; name: string }[],
  milestones: ListedMilestone[],
  moment: Moment,
): Plan {
  const rows = readRows(db, `state IN ('next', 'doing') AND project NOT IN (${ARCHIVED_PROJECTS})`);
  const later = new Map(
    db
      .prepare<[], { project: string; total: number }>(
        `SELECT project, count(*) AS total FROM tasks WHERE state = 'later' GROUP BY project`,
      )
      .all()
      .map(({ project, total }) => [project, total]),
  );
  const isNext = ({ state }: Row): boolean => state === 'next';
  const all = projects.map(({ key, name }) => {
    const own = rows.filter(({ project }) => project === key);
    const doing = own.filter((row) => !isNext(row));
    const next = own.filter(isNext);
    return {
      key,
      name,
      milestone: currentOf(
        milestones.filter(({ project }) => project === key),
        doing,
      ),
      doing: doing.map((row) => toTask(row, moment)),
      next: next.slice(0, SHOWN).map((row) => toTask(row, moment)),
      more: Math.max(0, next.length - SHOWN),
      later: later.get(key) ?? 0,
    };
  });
  const hasWork = ({ doing, next }: PlanProject): boolean => doing.length + next.length > 0;
  const next = rows.filter(isNext).length;
  return {
    doing: rows.length - next,
    next,
    projects: all.filter(hasWork),
    quiet: all
      .filter((project) => !hasWork(project))
      .map(({ key, name, later: total }) => ({ key, name, later: total })),
  };
}

/** How many tasks of Done the page of a project shows first. */
const LAST_DONE = 10;

/** The tasks of one project by state, or only those of one milestone. */
export function readProjectTasks(
  db: Db,
  project: string,
  { milestone, done }: { milestone?: number | undefined; done?: 'all' | undefined },
  moment: Moment,
): Pick<ProjectTasks, 'doing' | 'next' | 'later' | 'done' | 'done_total'> {
  const where = `project = ?${milestone === undefined ? '' : ' AND milestone = ?'}`;
  const values = [project, ...(milestone === undefined ? [] : [milestone])];
  const rows = readRows(db, `${where} AND state <> 'done'`, ...values);
  const inState = (state: TaskState): Row[] => rows.filter((row) => row.state === state);
  const toTasks = (own: Row[]): ProjectTask[] =>
    own.map((row) => ({ ...toTask(row, moment), milestone: row.milestone }));
  const finished = db
    .prepare<(string | number)[], Omit<DoneTask, 'cancelled'> & { cancelled: 0 | 1 }>(
      `SELECT id, title, milestone, since AS at, cancelled FROM tasks WHERE ${where} AND state = 'done'
       ORDER BY since DESC, row DESC`,
    )
    .all(...values);
  return {
    doing: toTasks(inState('doing')),
    next: toTasks(inState('next')),
    later: toTasks(inState('later')),
    done: (done === 'all' ? finished : finished.slice(0, LAST_DONE)).map(
      ({ cancelled, ...task }) => ({ ...task, cancelled: cancelled === 1 }),
    ),
    done_total: finished.length,
  };
}
