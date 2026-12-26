// A board: its columns, its cards in their order, and where each card can go (SPEC.md, R-035).
import type {
  BoardCard,
  BoardColumn,
  BoardMove,
  Category,
  ColumnId,
  Priority,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { OPEN_BLOCKERS, WORK_ORDER } from './order.ts';
import { minutesBetween } from './view.ts';

/** A column without its cards. */
export type Place = Pick<BoardColumn, 'column' | 'name' | 'category'>;

/** Completed and Cancelled tasks stay for ever, so their columns show only the newest ones. */
const FINISHED_CARDS = 100;

/** Only a hand-over leads to Done (SPEC.md, Table 2). Inside Done, only the status changes. */
export function entersDone(from: Category, to: Category): boolean {
  return to === 'done' && from !== 'done';
}

/** The send-back of R-027. */
export function needsComment(from: Category, to: Category): boolean {
  return from === 'done' && to === 'ready';
}

function movesFrom(places: Place[], column: ColumnId, category: Category): BoardMove[] {
  return places
    .filter((place) => place.column !== column && !entersDone(category, place.category))
    .map((place) => ({ column: place.column, comment: needsComment(category, place.category) }));
}

interface Row {
  id: string;
  title: string;
  category: Category;
  status: number;
  priority: Priority;
  due: string | null;
  since: string;
  needs_you: 0 | 1;
  blocked: 0 | 1;
  holder: string | null;
  holder_claim: number | null;
  handed_by: string | null;
  total: number;
}

/**
 * The newest finished tasks come first, the longest in the step in Active, Review and Done, and
 * the others in the order in which `next_task` takes them.
 */
const CARD_ORDER = `
  CASE WHEN category IN ('backlog', 'ready') THEN returned END DESC,
  CASE WHEN category IN ('active', 'review', 'done') THEN since END,
  CASE WHEN category IN ('completed', 'cancelled') THEN since END DESC,
  CASE WHEN category IN ('completed', 'cancelled') THEN tasks.row END DESC,
  ${WORK_ORDER}`;

/** Which tasks a board has, and the order of the cards before the one of a board. */
export interface Cards {
  where: string;
  values: (string | number)[];
  order?: string | null;
}

/** One query for all cards. `by` says what a column is. */
function readRows(db: Db, by: 'category' | 'status', { where, values, order }: Cards): Row[] {
  return db
    .prepare<(string | number)[], Row>(
      `WITH ranked AS (
         SELECT tasks.row, count(*) OVER (PARTITION BY ${by}) AS total,
           row_number() OVER (PARTITION BY ${by}
             ORDER BY ${order === undefined || order === null ? '' : `${order},`} ${CARD_ORDER}) AS place
         FROM tasks WHERE ${where})
       SELECT tasks.id, title, category, status, priority, due, since, total,
         questions.number IS NOT NULL AS needs_you, EXISTS (SELECT 1 ${OPEN_BLOCKERS}) AS blocked,
         holders.name AS holder, claims.number AS holder_claim,
         CASE WHEN category = 'done' THEN (
           SELECT keys.name FROM handovers JOIN keys ON keys.number = handovers.key
           WHERE handovers.task = tasks.id ORDER BY submission DESC LIMIT 1) END AS handed_by
       FROM ranked
       JOIN tasks ON tasks.row = ranked.row
       LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
       LEFT JOIN keys AS holders ON holders.number = claims.key
       LEFT JOIN questions ON questions.task = tasks.id AND questions.ended_at IS NULL
       WHERE place <= ${FINISHED_CARDS} OR category NOT IN ('completed', 'cancelled')
       ORDER BY place`,
    )
    .all(...values);
}

function toCard(row: Row, now: string, moves: BoardMove[]): BoardCard {
  const { category, holder, holder_claim, handed_by } = row;
  const isFinished = category === 'completed' || category === 'cancelled';
  return {
    id: row.id,
    title: row.title,
    holder:
      holder === null || holder_claim === null
        ? null
        : { kind: 'agent', name: holder, claim: holder_claim },
    handed_by: handed_by === null ? null : { kind: 'agent', name: handed_by },
    minutes: category === 'active' || category === 'review' ? minutesBetween(row.since, now) : null,
    priority: row.priority === 'normal' ? null : row.priority,
    due: row.due,
    blocked: row.blocked === 1 && !isFinished,
    needs_you: row.needs_you === 1,
    waiting: row.needs_you === 1 || category === 'done',
    moves,
  };
}

/** Puts the tasks of the board into its columns. */
export function readColumns(
  db: Db,
  now: string,
  places: Place[],
  by: 'category' | 'status',
  cards: Cards,
): BoardColumn[] {
  const columns = new Map<ColumnId, BoardColumn>(
    places.map((place) => [place.column, { ...place, total: 0, cards: [] }]),
  );
  // Each card of one column can go to the same places.
  const moves = new Map(
    places.map(({ column, category }) => [column, movesFrom(places, column, category)]),
  );
  for (const row of readRows(db, by, cards)) {
    const id = by === 'category' ? row.category : row.status;
    const column = columns.get(id);
    if (column !== undefined) {
      column.total = row.total;
      column.cards.push(toCard(row, now, moves.get(id) ?? []));
    }
  }
  return [...columns.values()];
}
