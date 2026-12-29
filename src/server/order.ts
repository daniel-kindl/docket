// The order of work and the open blockers, as SQL for the queries of the tasks.
import { PRIORITIES } from '../shared/schemas.ts';

/** The unfinished tasks that must be finished before the task of the outer query. */
export const OPEN_BLOCKERS = `
  FROM blockers JOIN tasks AS blocking ON blocking.id = blockers.blocker
  WHERE blockers.task = tasks.id AND blocking.category NOT IN ('completed', 'cancelled')`;

/** By due date with the tasks without one last, then the oldest first. */
export const DUE_ORDER = 'due IS NULL, due, tasks.created_at, tasks.row';

export const PRIORITY_RANK = `CASE priority ${PRIORITIES.map((name, rank) => `WHEN '${name}' THEN ${rank}`).join(' ')} END`;

// The order of work (SPEC.md, R-011).
export const WORK_ORDER = `${PRIORITY_RANK}, ${DUE_ORDER}`;
