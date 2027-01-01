// What is next in all projects, for the home page (SPEC.md, R-038 and R-040).
import type {
  Category,
  ListedMilestone,
  Plan,
  PlanProject,
  PlanTask,
  Priority,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { daysLate, isStale, todayOf, type Moment } from './find.ts';
import { OPEN_BLOCKERS, STATE_OF, WORK_ORDER } from './order.ts';
import { ARCHIVED_PROJECTS } from './projects.ts';
import { minutesBetween } from './view.ts';

/** How many tasks of Next each project shows. */
const SHOWN = 5;

interface Row {
  id: string;
  project: string;
  title: string;
  category: Category;
  priority: Priority;
  due: string | null;
  milestone: number | null;
  /** The IDs, as JSON. */
  blocked_by: string;
  holder: string | null;
  claim: number | null;
  active_at: string | null;
  has_question: 0 | 1;
}

function readRows(db: Db): Row[] {
  return db
    .prepare<[], Row>(
      `SELECT tasks.id, project, title, category, priority, due, milestone,
         (SELECT json_group_array(blocking.id ORDER BY blocking.row) ${OPEN_BLOCKERS}) AS blocked_by,
         keys.name AS holder, claims.number AS claim, claims.active_at,
         EXISTS (SELECT 1 FROM questions WHERE task = tasks.id AND ended_at IS NULL) AS has_question
       FROM tasks
       LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
       LEFT JOIN keys ON keys.number = claims.key
       WHERE category IN ('ready', 'active', 'review', 'done')
         AND project NOT IN (${ARCHIVED_PROJECTS})
       ORDER BY ${WORK_ORDER}`,
    )
    .all();
}

function waitsFor({ has_question, category }: Row): PlanTask['waits'] {
  if (has_question === 1) {
    return 'question';
  }
  if (category === 'review') {
    return 'review';
  }
  return category === 'done' ? 'accept' : null;
}

function toTask(row: Row, moment: Moment): PlanTask {
  const { id, title, priority, due, holder, claim, active_at } = row;
  const isSilent = active_at !== null && isStale(active_at, moment.now);
  return {
    id,
    title,
    priority: priority === 'urgent' || priority === 'high' ? priority : null,
    due,
    late: daysLate(row, todayOf(moment)),
    blocked_by: JSON.parse(row.blocked_by) as string[],
    holder: holder === null || claim === null ? null : { kind: 'agent', name: holder, claim },
    silent: isSilent ? minutesBetween(active_at, moment.now) : null,
    waits: waitsFor(row),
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
  const rows = readRows(db);
  const later = new Map(
    db
      .prepare<[], { project: string; total: number }>(
        `SELECT project, count(*) AS total FROM tasks WHERE category = 'backlog' GROUP BY project`,
      )
      .all()
      .map(({ project, total }) => [project, total]),
  );
  const isNext = ({ category }: Row): boolean => STATE_OF[category] === 'next';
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
