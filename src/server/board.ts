// A board: its columns, its cards in their order, and where each card can go (SPEC.md, R-035).
import {
  PRIORITIES,
  WAITING,
  type BoardCard,
  type BoardColumn,
  type BoardMove,
  type Category,
  type ListGroup,
  type Priority,
  type ViewGroup,
  type ViewScope,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { daysLate, fold, isStale, listOrder, PROJECT_ORDER, todayOf, type Moment } from './find.ts';
import { MILESTONE_ORDER } from './milestones.ts';
import { OPEN_BLOCKERS, PRIORITY_RANK } from './order.ts';
import { ARCHIVED_PROJECTS } from './projects.ts';
import { minutesBetween } from './view.ts';

/** A column of statuses or categories, without its cards. */
export interface Place {
  column: Category | number | typeof WAITING;
  name: string;
  category: Category;
}

/** Only a hand-over leads to Done (SPEC.md, Table 2). Inside Done, only the status changes. */
export function entersDone(from: Category, to: Category): boolean {
  return to === 'done' && from !== 'done';
}

/** The send-back of R-027. */
export function needsComment(from: Category, to: Category): boolean {
  return from === 'done' && to === 'ready';
}

const isCapped = (category: Category): boolean =>
  category === 'completed' || category === 'cancelled';

function movesFrom(places: Place[], { column, category }: Place): BoardMove[] {
  return places
    .filter((place) => place.column !== column && !entersDone(category, place.category))
    .map((place) => ({ column: place.column, comment: needsComment(category, place.category) }));
}

/** From the column "Needs you", a card goes to another category. */
function movesOfWaiting(places: Place[], category: Category): BoardMove[] {
  return movesFrom(
    places.filter((place) => place.category !== category),
    { column: WAITING, name: '', category },
  );
}

interface CardRow {
  id: string;
  title: string;
  category: Category;
  status: number;
  priority: Priority;
  due: string | null;
  since: string;
  needs_you: 0 | 1;
  /** The IDs, as JSON. */
  blocked_by: string;
  active_at: string | null;
  holder: string | null;
  holder_claim: number | null;
  handed_by: string | null;
  handed_claim: number | null;
  project: string;
  milestone: string | null;
  checks: number;
  checked: number;
}

/** A row of a board of statuses or categories. */
interface Row extends CardRow {
  total: number;
  waits: 0 | 1;
  rank: number;
  status_name: string;
  /** How many statuses its category has in its project. */
  choices: number;
}

const HAS_QUESTION = `EXISTS (
  SELECT 1 FROM questions WHERE questions.task = tasks.id AND questions.ended_at IS NULL)`;

/** The tasks of the column "Needs you". */
export const WAITS = `(category = 'done' OR ${HAS_QUESTION})`;

const isFinished = `category IN ('completed', 'cancelled')`;

/**
 * By priority and due date (SPEC.md, R-035). Of those that are else equal, the finished ones come
 * last with the newest first, before them the longest in the step, or the oldest.
 */
const SAME_PRIORITY_ORDER = `due IS NULL, due, ${isFinished},
  CASE WHEN ${isFinished} THEN since END DESC,
  CASE WHEN ${isFinished} THEN tasks.row END DESC,
  CASE WHEN ${WAITS} OR category IN ('active', 'review') THEN since END,
  tasks.created_at, tasks.row`;
const CARD_ORDER = `${PRIORITY_RANK}, ${SAME_PRIORITY_ORDER}`;

/** Of the finished tasks, a column has the newest ones, unless the view sorts in another way. */
const NEWEST = 'since DESC, tasks.row DESC';

/** Which tasks a board has, and the order of the cards before the one of a board. */
export interface Cards {
  where: string;
  values: (string | number)[];
  order?: string | null;
}

/** Completed and Cancelled tasks stay for ever, so each column has the newest ones first. */
const FINISHED_CARDS = 100;

export interface BoardCards extends Cards {
  /** How many finished cards each column has besides the first ones. */
  more: number;
}

/** What a card shows, for the tasks that a query joins with `tasks`. */
const CARD_FIELDS = `tasks.id, title, category, status, priority, due, since,
  questions.number IS NOT NULL AS needs_you, claims.active_at,
  (SELECT json_group_array(blocking.id ORDER BY blocking.row) ${OPEN_BLOCKERS}) AS blocked_by,
  holders.name AS holder, claims.number AS holder_claim,
  handers.name AS handed_by, ifnull(questions.claim, handovers.claim) AS handed_claim,
  projects.name AS project, milestones.name AS milestone, json_array_length(checklist) AS checks,
  (SELECT count(*) FROM json_each(checklist) WHERE value ->> 'done') AS checked`;

const CARD_JOINS = `
  JOIN projects ON projects.key = tasks.project
  LEFT JOIN milestones ON milestones.number = tasks.milestone
  LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
  LEFT JOIN keys AS holders ON holders.number = claims.key
  LEFT JOIN handovers ON category = 'done' AND handovers.task = tasks.id AND handovers.submission = (
    SELECT max(submission) FROM handovers AS others WHERE others.task = tasks.id)
  LEFT JOIN questions ON questions.task = tasks.id AND questions.ended_at IS NULL
  LEFT JOIN keys AS handers ON handers.number = ifnull(questions.key, handovers.key)`;

/** One query for all cards. `by` says what a column is, besides the one of the waiting tasks. */
function readRows(
  db: Db,
  by: 'category' | 'status',
  { where, values, order, more }: BoardCards,
): Row[] {
  const isSorted = order !== undefined && order !== null;
  const ranks = isSorted ? `${order}, ${CARD_ORDER}` : CARD_ORDER;
  return db
    .prepare<(string | number)[], Row>(
      `WITH ranked AS (
         SELECT tasks.row, ${WAITS} AS waits,
           count(*) OVER (PARTITION BY ${WAITS}, ${by}) AS total,
           row_number() OVER (PARTITION BY ${WAITS}, CASE WHEN ${WAITS} THEN 0 ELSE ${by} END
             ORDER BY ${isSorted ? ranks : NEWEST}) AS place,
           row_number() OVER (ORDER BY ${ranks}) AS rank
         FROM tasks WHERE ${where})
       SELECT ${CARD_FIELDS}, waits, total, rank,
         (SELECT name FROM statuses WHERE number = tasks.status) AS status_name,
         (SELECT count(*) FROM statuses AS other WHERE other.project = tasks.project
            AND other.category = tasks.category) AS choices
       FROM ranked
       JOIN tasks ON tasks.row = ranked.row
       ${CARD_JOINS}
       WHERE place <= ? OR NOT ${isFinished}
       ORDER BY rank`,
    )
    .all(...values, FINISHED_CARDS + more);
}

function toCard(
  row: CardRow,
  moment: Moment,
  rank: number,
  moves: BoardMove[],
  state: string,
  status: BoardCard['status'] = null,
): BoardCard {
  const { now } = moment;
  const { category, holder, holder_claim, handed_by, handed_claim, active_at } = row;
  const isWaiting = row.needs_you === 1 || category === 'done';
  const isWork = category === 'active' || category === 'review';
  return {
    id: row.id,
    title: row.title,
    project: row.project,
    milestone: row.milestone,
    checked: row.checks === 0 ? null : { done: row.checked, total: row.checks },
    holder:
      holder === null || holder_claim === null
        ? null
        : { kind: 'agent', name: holder, claim: holder_claim },
    handed_by:
      handed_by === null || handed_claim === null
        ? null
        : { kind: 'agent', name: handed_by, claim: handed_claim },
    minutes: isWaiting || isWork ? minutesBetween(row.since, now) : null,
    priority: row.priority === 'normal' ? null : row.priority,
    due: row.due,
    late: daysLate(row, todayOf(moment)),
    silent: active_at !== null && isStale(active_at, now) ? minutesBetween(active_at, now) : null,
    blocked_by: isCapped(category) ? [] : (JSON.parse(row.blocked_by) as string[]),
    needs_you: row.needs_you === 1,
    waiting: isWaiting,
    category,
    state: row.needs_you === 1 ? 'Question' : state,
    status,
    moves,
    rank,
  };
}

/**
 * Puts the tasks of the board into its columns. The tasks that wait for the owner have a column
 * together, in the place of Done (SPEC.md, R-035).
 */
export function readColumns(
  db: Db,
  moment: Moment,
  places: Place[],
  by: 'category' | 'status',
  cards: BoardCards,
): BoardColumn[] {
  const isDone = ({ category }: Place): boolean => category === 'done';
  const open = places.filter((place) => !isDone(place));
  const needsYou: BoardColumn = {
    column: WAITING,
    name: 'Needs you',
    category: null,
    waits: true,
    total: 0,
    more: false,
    cards: [],
  };
  const columns = new Map<Place['column'], BoardColumn>(
    open.map((place) => [
      place.column,
      { ...place, waits: false, total: 0, more: false, cards: [] },
    ]),
  );
  // Each card of one column can go to the same places.
  const moves = new Map(open.map((place) => [place.column, movesFrom(open, place)]));
  for (const row of readRows(db, by, cards)) {
    const id = by === 'category' ? row.category : row.status;
    const column = columns.get(id);
    if (row.waits === 1) {
      // The mark of the card says the category, but not which of its statuses.
      const status = row.choices > 1 ? { name: row.status_name, category: row.category } : null;
      needsYou.total += 1;
      needsYou.cards.push(
        toCard(row, moment, row.rank, movesOfWaiting(open, row.category), row.status_name, status),
      );
    } else if (column !== undefined) {
      column.total = row.total;
      column.cards.push(toCard(row, moment, row.rank, moves.get(id) ?? [], row.status_name));
    }
  }
  return [
    needsYou,
    ...[...columns.values()].map((column) => ({
      ...column,
      more: column.cards.length < column.total,
    })),
  ];
}

/** A task of a grouped board, before it is known whether it has a card. */
interface Member {
  id: string;
  row: number;
  category: Category;
  priority: Priority;
  project: string;
  labels: string;
  milestone: number | null;
}

interface Group {
  column: string;
  name: string;
  /** The only project whose tasks the column can take. */
  project?: string;
}

/** The projects of the scope, the archived ones only when the scope names them. */
function projectGroups(db: Db, scope: ViewScope): Group[] {
  const open = `projects.key NOT IN (${ARCHIVED_PROJECTS})`;
  const [where, values] =
    scope === 'all'
      ? [open, []]
      : 'workspaces' in scope
        ? [`${open} AND workspace IN (SELECT value FROM json_each(?))`, scope.workspaces]
        : ['projects.key IN (SELECT value FROM json_each(?))', scope.projects];
  return db
    .prepare<string[], Group>(
      `SELECT projects.key AS "column", projects.name
       FROM projects JOIN workspaces ON workspaces.number = projects.workspace
       WHERE ${where} ORDER BY ${PROJECT_ORDER}`,
    )
    .all(...(scope === 'all' ? [] : [JSON.stringify(values)]));
}

const byLetters = new Intl.Collator('en', { sensitivity: 'accent' });

/**
 * A column for each label of these tasks, in the spelling of the oldest one, then the column of
 * the tasks without a label.
 */
function labelGroups(tasks: Member[]): Group[] {
  const names = new Map<string, { name: string; row: number }>();
  for (const { labels, row } of tasks) {
    for (const name of JSON.parse(labels) as string[]) {
      const known = names.get(fold(name));
      if (known === undefined || row < known.row) {
        names.set(fold(name), { name, row });
      }
    }
  }
  const columns = [...names.values()]
    .map(({ name }) => ({ column: name, name }))
    .toSorted((one, other) => byLetters.compare(one.name, other.name));
  return [...columns, { column: '', name: 'No label' }];
}

/**
 * A column for each milestone of the projects of the scope that is open or has one of these tasks,
 * then the column of the tasks without one. With several projects, the name says which.
 */
function milestoneGroups(db: Db, scope: ViewScope, tasks: Member[]): Group[] {
  const projects = new Map(projectGroups(db, scope).map(({ column, name }) => [column, name]));
  const used = tasks.flatMap(({ milestone }) => milestone ?? []);
  const columns = db
    .prepare<[string, string], { number: number; name: string; project: string }>(
      `SELECT number, name, project FROM milestones
       WHERE project IN (SELECT value FROM json_each(?))
         AND (state = 'open' OR number IN (SELECT value FROM json_each(?)))
       ORDER BY ${MILESTONE_ORDER}`,
    )
    .all(JSON.stringify([...projects.keys()]), JSON.stringify(used))
    .map(({ number, name, project }) => ({
      column: String(number),
      name: projects.size > 1 ? `${projects.get(project) ?? ''}: ${name}` : name,
      project,
    }));
  return [...columns, { column: '', name: 'No milestone' }];
}

function groupsOf(db: Db, by: ViewGroup, scope: ViewScope, tasks: Member[]): Group[] {
  if (by === 'label') {
    return labelGroups(tasks);
  }
  if (by === 'milestone') {
    return milestoneGroups(db, scope, tasks);
  }
  return by === 'project'
    ? projectGroups(db, scope)
    : PRIORITIES.map((priority) => ({
        column: priority,
        name: `${priority.charAt(0).toUpperCase()}${priority.slice(1)}`,
      }));
}

/** A column as the target of a move, with its name in the form that the keys of a task have. */
interface Target {
  key: string;
  project: string | undefined;
  move: BoardMove;
}

/** A card of a column, with what says where it can go. */
interface Placement {
  id: string;
  project: string;
  keys: string[];
  rank: number;
}

/** The folded labels of a task, or else what stands for its column. */
function keysOf(by: ViewGroup, task: Member): string[] {
  if (by === 'milestone') {
    return [String(task.milestone ?? '')];
  }
  if (by !== 'label') {
    return [task[by]];
  }
  const labels = JSON.parse(task.labels) as string[];
  return labels.length === 0 ? [''] : [...new Set(labels.map(fold))];
}

/**
 * The other columns that the rule of a move accepts. A move to another project or to its milestone
 * is refused, and a label that the task has already is no target.
 */
function groupMoves(
  by: ViewGroup,
  targets: Target[],
  column: string,
  { project, keys }: Placement,
): BoardMove[] {
  if (by === 'project') {
    return [];
  }
  const has = new Set(by === 'label' ? keys.filter((key) => key !== '') : []);
  return targets
    .filter((target) => target.project === undefined || target.project === project)
    .filter(({ key, move }) => move.column !== column && !has.has(key))
    .map(({ move }) => move);
}

/** The statuses of these tasks, by their numbers. */
function statusNames(db: Db, numbers: number[]): Map<number, string> {
  return new Map(
    db
      .prepare<[string], { number: number; name: string }>(
        'SELECT number, name FROM statuses WHERE number IN (SELECT value FROM json_each(?))',
      )
      .all(JSON.stringify(numbers))
      .map(({ number, name }) => [number, name]),
  );
}

function readMembers(db: Db, ranks: string, { where, values }: Cards): Member[] {
  return db
    .prepare<(string | number)[], Member>(
      `SELECT tasks.id, tasks.row, category, priority, project, labels, milestone FROM tasks
       WHERE ${where} ORDER BY ${ranks}`,
    )
    .all(...values);
}

/**
 * The tasks of a grouped list, group after group in the order of the columns of the board, and in
 * a group in the order of the sort of the view, else as `find` lists them. A task
 * is there once, so one with several labels is in the first of their groups.
 */
export function readGroupedList(
  db: Db,
  by: ViewGroup,
  scope: ViewScope,
  cards: Cards,
): { ids: string[]; groups: ListGroup[] } {
  const tasks = readMembers(db, listOrder(cards.order ?? null), cards);
  const groups = groupsOf(db, by, scope, tasks).map(({ column, name }) => ({
    column,
    name,
    ids: [] as string[],
  }));
  const places = new Map(groups.map(({ column }, place) => [fold(column), place]));
  for (const task of tasks) {
    const own = keysOf(by, task).flatMap((key) => places.get(fold(key)) ?? []);
    groups[Math.min(...own)]?.ids.push(task.id);
  }
  const filled = groups.filter(({ ids }) => ids.length > 0);
  return {
    ids: filled.flatMap(({ ids }) => ids),
    groups: filled.map(({ column, name, ids }) => ({ column, name, total: ids.length })),
  };
}

/**
 * The columns of a grouped board. All tasks of a column of priorities have the same one, so there
 * the order leaves it out: a card can take its place in another column with it.
 */
export function readGroups(
  db: Db,
  moment: Moment,
  by: ViewGroup,
  scope: ViewScope,
  cards: BoardCards,
): BoardColumn[] {
  const order = by === 'priority' ? SAME_PRIORITY_ORDER : CARD_ORDER;
  const isSorted = cards.order !== undefined && cards.order !== null;
  const ranks = isSorted ? `${cards.order}, ${order}` : order;
  const ranked = readMembers(db, ranks, cards);
  const rankOf = new Map(ranked.map(({ id }, rank) => [id, rank]));
  const tasks = isSorted ? ranked : readMembers(db, NEWEST, cards);
  const groups = groupsOf(db, by, scope, tasks);
  const targets = groups.map(({ column, project }) => ({
    key: fold(column),
    project,
    move: { column, comment: false },
  }));
  const columns = new Map(
    groups.map((group) => [
      fold(group.column),
      { ...group, total: 0, finished: 0, members: [] as Placement[] },
    ]),
  );
  for (const task of tasks) {
    const keys = keysOf(by, task);
    for (const key of keys) {
      const column = columns.get(fold(key));
      if (column === undefined) {
        continue;
      }
      column.total += 1;
      if (isCapped(task.category)) {
        column.finished += 1;
        if (column.finished > FINISHED_CARDS + cards.more) {
          continue;
        }
      }
      const { id, project } = task;
      column.members.push({ id, project, keys, rank: rankOf.get(id) ?? 0 });
    }
  }
  const shown = [...columns.values()].flatMap(({ members }) => members.map(({ id }) => id));
  const rows = new Map(
    db
      .prepare<[string], CardRow>(
        `SELECT ${CARD_FIELDS} FROM tasks ${CARD_JOINS}
         WHERE tasks.id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify([...new Set(shown)]))
      .map((row) => [row.id, row]),
  );
  const statuses = statusNames(
    db,
    [...rows.values()].map(({ status }) => status),
  );
  return [...columns.values()].map(({ column, name, total, members }) => ({
    column,
    name,
    category: null,
    waits: false,
    total,
    more: members.length < total,
    cards: members
      .toSorted((one, other) => one.rank - other.rank)
      .flatMap((member) => {
        const row = rows.get(member.id);
        if (row === undefined) {
          return [];
        }
        const status = { name: statuses.get(row.status) ?? '', category: row.category };
        return [
          toCard(
            row,
            moment,
            member.rank,
            groupMoves(by, targets, column, member),
            status.name,
            status,
          ),
        ];
      }),
  }));
}
