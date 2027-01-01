// The order of work and the open blockers, as SQL for the queries of the tasks.
import { PRIORITIES, type Category, type TaskState } from '../shared/schemas.ts';
import type { Db } from './database.ts';

/** The unfinished tasks that must be finished before the task of the outer query. */
export const OPEN_BLOCKERS = `
  FROM blockers JOIN tasks AS blocking ON blocking.id = blockers.blocker
  WHERE blockers.task = tasks.id AND blocking.category NOT IN ('completed', 'cancelled')`;

export const PRIORITY_RANK = `CASE priority ${PRIORITIES.map((name, rank) => `WHEN '${name}' THEN ${rank}`).join(' ')} END`;

/** The order of the board, the calendar and the saved views of 0.3. They go away. */
export const PRIORITY_ORDER = `${PRIORITY_RANK},
  due IS NULL, due, tasks.created_at, tasks.row`;

/** The states of SPEC.md, Table 1. Until they are stored, they come from the categories. */
export const STATE_OF: Record<Category, TaskState> = {
  backlog: 'later',
  ready: 'next',
  active: 'doing',
  review: 'doing',
  done: 'doing',
  completed: 'done',
  cancelled: 'done',
};

/** Where a move to a state puts the task. */
export const CATEGORY_OF: Record<TaskState, Category> = {
  later: 'backlog',
  next: 'ready',
  doing: 'active',
  done: 'completed',
};

const STATE = `CASE category ${Object.entries(STATE_OF)
  .map(([category, state]) => `WHEN '${category}' THEN '${state}'`)
  .join(' ')} END`;

/** The order of the owner: the projects, in each one the states, and in each state the places. */
export const WORK_ORDER = `(SELECT position FROM projects WHERE projects.key = tasks.project),
  CASE ${STATE} WHEN 'doing' THEN 0 WHEN 'next' THEN 1 WHEN 'later' THEN 2 ELSE 3 END,
  tasks.position, tasks.row`;

/** Where a thing goes in a list: directly before or after another one, or at a place from 1. */
export type Spot<Id> = { before: Id } | { after: Id } | { position: number };

/**
 * The list with one entry at another place. `counted` are the entries that a place counts, in
 * their order: the others keep their places between them. A larger number means the end. A place
 * that changes nothing among the counted ones changes nothing at all.
 */
function putAt<Id>(all: Id[], counted: Id[], id: Id, spot: Spot<Id>): Id[] {
  const order = all.filter((other) => other !== id);
  const others = counted.filter((other) => other !== id);
  let index = order.length;
  if ('position' in spot) {
    const next = others[spot.position - 1];
    const last = others.at(-1);
    if (next !== undefined) {
      index = order.indexOf(next);
    } else if (last !== undefined) {
      index = order.indexOf(last) + 1;
    }
  } else {
    index = 'before' in spot ? order.indexOf(spot.before) : order.indexOf(spot.after) + 1;
  }
  const moved = order.toSpliced(index, 0, id);
  const shown = new Set(counted);
  const isSame = moved.filter((other) => shown.has(other)).join() === counted.join();
  return shown.has(id) && isSame ? all : moved;
}

const numberAll = (db: Db, update: string, order: string[]): void => {
  const statement = db.prepare(update);
  order.forEach((id, index) => {
    statement.run(index + 1, id);
  });
};

/** The open tasks beside this one: those of its project in its state, with itself. */
export function listBeside(db: Db, id: string): string[] {
  return db
    .prepare<[string, string], string>(
      `SELECT id FROM tasks WHERE project = (SELECT project FROM tasks WHERE id = ?)
         AND ${STATE} = (SELECT ${STATE} FROM tasks WHERE id = ?) ORDER BY position, row`,
    )
    .pluck()
    .all(id, id);
}

/** Puts a task at another place of its state. */
export function placeTask(db: Db, id: string, spot: Spot<string>): void {
  const all = listBeside(db, id);
  numberAll(db, 'UPDATE tasks SET position = ? WHERE id = ?', putAt(all, all, id, spot));
}

/** All projects in their order, and whether a place counts each. */
export function placeProject(
  db: Db,
  projects: { key: string; isCounted: boolean }[],
  key: string,
  spot: Spot<string>,
): void {
  const all = projects.map((project) => project.key);
  const counted = projects.filter(({ isCounted }) => isCounted).map((project) => project.key);
  numberAll(db, 'UPDATE projects SET position = ? WHERE key = ?', putAt(all, counted, key, spot));
}

/** The place after the last task of a state of a project, as SQL with the project and the state. */
export const LAST_PLACE = `(SELECT coalesce(max(position), 0) + 1 FROM tasks
  WHERE project = ? AND ${STATE} = ?)`;
