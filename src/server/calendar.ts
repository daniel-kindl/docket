// The days of the calendar (SPEC.md, R-037): which ones a month or a week shows, and the due dates
// and completions on them. The rules add the targets and the tracked time.
import type {
  Calendar,
  CalendarDay,
  CalendarEntry,
  CalendarSpan,
  Category,
  Period,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import type { Days } from './days.ts';
import { daysLate, listOrder, WAITS, type Condition } from './find.ts';

const DAY = 24 * 60 * 60 * 1000;
/** The first and the last day that a date can have. */
const FIRST = Date.parse('0000-01-01') / DAY;
const LAST = Date.parse('9999-12-31') / DAY;
/** Docket has stored nothing before this day, and its time zone needs no older one. */
const OLDEST_RECORD = '1970-01-01';

/** A day as a number, so that a week can begin and end outside of all dates. */
const toNumber = (date: string): number => Date.parse(date) / DAY;
const toDate = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);
const exists = (day: number): boolean => day >= FIRST && day <= LAST;
/** The Monday of the week. Day 0 was a Thursday. */
const mondayOf = (day: number): number => day - ((((day + 3) % 7) + 7) % 7);

function monthOf(date: string): [number, number] {
  const first = toNumber(`${date.slice(0, 7)}-01`);
  const end = new Date(first * DAY);
  // The day 0 of the next month. `Date.UTC` would read the year 1 as 1901.
  end.setUTCFullYear(end.getUTCFullYear(), end.getUTCMonth() + 1, 0);
  return [first, end.getTime() / DAY];
}

export interface Grid extends Pick<Calendar, 'span' | 'date' | 'period' | 'previous' | 'next'> {
  /** Whole weeks from Monday. */
  weeks: (string | null)[][];
  /** The first and the last day that is shown. */
  shown: Period;
}

export function gridOf(span: CalendarSpan, date: string): Grid {
  const day = toNumber(date);
  const monday = mondayOf(day);
  const [first, last] = span === 'month' ? monthOf(date) : [monday, monday + 6];
  const weeks: (string | null)[][] = [];
  for (let week = mondayOf(first); week <= last; week += 7) {
    weeks.push(
      Array.from({ length: 7 }, (_, index) => (exists(week + index) ? toDate(week + index) : null)),
    );
  }
  const all = weeks.flat().filter((one) => one !== null);
  const before = span === 'month' ? monthOf(toDate(Math.max(first - 1, FIRST)))[0] : day - 7;
  const after = span === 'month' ? last + 1 : day + 7;
  const hasNext = (span === 'month' ? after : monday + 7) <= LAST;
  return {
    span,
    date,
    period: { from: toDate(Math.max(first, FIRST)), to: toDate(Math.min(last, LAST)) },
    previous: first > FIRST ? toDate(Math.max(before, FIRST)) : null,
    next: hasNext ? toDate(Math.min(after, LAST)) : null,
    weeks,
    shown: { from: all[0] ?? date, to: all.at(-1) ?? date },
  };
}

/** The days of a period that Docket can have recorded something on: not after today. */
export function recordedDays({ from, to }: Period, today: string): string[] {
  const first = toNumber(from < OLDEST_RECORD ? OLDEST_RECORD : from);
  const last = toNumber(to > today ? today : to);
  return Array.from({ length: Math.max(last - first + 1, 0) }, (_, index) => toDate(first + index));
}

interface TaskRow {
  id: string;
  title: string;
  project: string;
  project_name: string;
  day: string;
}

interface DueRow extends TaskRow {
  category: Category;
  waits: number;
}

/** An entry and the day that it is on. */
export type Placed = [string, CalendarEntry];

const PROJECT_NAME =
  '(SELECT name FROM projects WHERE projects.key = tasks.project) AS project_name';

/** The tasks that are due on the shown days. A finished one is not due any more. */
export function readDue(
  db: Db,
  { from, to }: Period,
  today: string,
  chosen: Condition,
  order: string | null,
): Placed[] {
  return db
    .prepare<(string | number)[], DueRow>(
      `SELECT tasks.id, tasks.title, tasks.project, tasks.due AS day, tasks.category,
         ${WAITS} AS waits, ${PROJECT_NAME}
       FROM tasks
       WHERE tasks.due >= ? AND tasks.due <= ?
         AND tasks.category NOT IN ('completed', 'cancelled') AND ${chosen.where}
       ORDER BY ${listOrder(order)}`,
    )
    .all(from, to, ...chosen.values)
    .map(({ id, title, project, project_name, day, category, waits }) => [
      day,
      {
        kind: 'due',
        project,
        project_name,
        task: id,
        title,
        category,
        waiting: waits === 1,
        late: daysLate({ due: day, category }, today),
        actions: ['move'],
      },
    ]);
}

/** The completed tasks, each on the day of its completion in the time zone of Docket. */
export function readCompleted(
  db: Db,
  days: Days,
  recorded: string[],
  chosen: Condition,
  order: string | null,
): Placed[] {
  const [first, last] = [recorded[0], recorded.at(-1)];
  if (first === undefined || last === undefined) {
    return [];
  }
  const start = (date: string): string => new Date(days.startOf(date)).toISOString();
  return db
    .prepare<(string | number)[], TaskRow>(
      `SELECT tasks.id, tasks.title, tasks.project, tasks.since AS day, ${PROJECT_NAME}
       FROM tasks
       WHERE tasks.category = 'completed' AND tasks.since >= ? AND tasks.since < ?
         AND ${chosen.where}
       ORDER BY ${listOrder(order)}`,
    )
    .all(start(first), start(days.add(last, 1)), ...chosen.values)
    .map(({ id, title, project, project_name, day }) => [
      days.toLocal(day).slice(0, 10),
      { kind: 'completed', project, project_name, task: id, title, actions: [] },
    ]);
}

/** The time of a day over its projects. */
export function totalOf(time: CalendarDay['time']): CalendarDay['total'] {
  const total = { agents: 0, owner: 0, both: 0 };
  for (const { minutes } of time) {
    total.agents += minutes.working + minutes.review;
    total.owner += minutes.timer;
  }
  total.both = total.agents + total.owner;
  return total;
}
