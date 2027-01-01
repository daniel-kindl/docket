// Which tasks a filter and a search select, as SQL (SPEC.md, R-034, R-043). Each value of a caller
// is bound, so none of it is read as SQL or as the query syntax of the index.
import {
  isTaskId,
  type DayWord,
  type Filter,
  type FindChoices,
  type FindKind,
  type Period,
  type Excerpt,
  type TaskState,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import type { Days } from './days.ts';
import { Refusal } from './errors.ts';
import { MILESTONE_ORDER } from './milestones.ts';
import { WORK_ORDER } from './order.ts';
import { ARCHIVED_PROJECTS, type Structure } from './projects.ts';

/** A claim without activity for this long is stale (SPEC.md, R-021). */
const STALE_AFTER = 2 * 60 * 60 * 1000;

/** Labels that differ in small and capital letters only are one. SQLite folds only A to Z. */
export const fold = (label: string): string => label.toLowerCase();

/** The labels, each in one spelling. */
const distinct = (labels: string[]): string[] =>
  [
    ...new Map(
      labels
        .toSorted((a, b) => a.localeCompare(b))
        .toReversed()
        .map((label) => [fold(label), label]),
    ).values(),
  ].toReversed();

/** What the page Search can limit the tasks to. */
export function choicesOf({ projects, labels, milestones }: Structure): FindChoices {
  const shown = projects.filter(({ archived }) => !archived);
  const labelsOf = (key: string): string[] =>
    labels.filter(({ project }) => project === key).flatMap((one) => one.labels);
  return {
    labels: distinct(shown.flatMap(({ key }) => labelsOf(key))),
    projects: shown.map(({ key, name }) => ({
      key,
      name,
      labels: distinct(labelsOf(key)),
      milestones: milestones
        .filter(({ project }) => project === key)
        .map((one) => ({ milestone: one.milestone, name: one.name })),
    })),
  };
}

/** Whether a claim with this last activity is stale. */
export const isStale = (activeAt: string | null, now: string): boolean =>
  activeAt !== null && Date.parse(now) - Date.parse(activeAt) >= STALE_AFTER;

/** A part of a WHERE clause about the table `tasks`, and the values of its placeholders. */
export interface Condition {
  where: string;
  values: (string | number)[];
}

/** The moment, and the time zone of the days. */
export interface Moment {
  now: string;
  days: Days;
}

const inList = (column: string, list: (string | number)[]): Condition => ({
  where: `${column} IN (SELECT value FROM json_each(?))`,
  values: [JSON.stringify(list)],
});

export const todayOf = ({ now, days }: Moment): string => days.toLocal(now).slice(0, 10);

/** The live tasks (SPEC.md, section 5) with a due date before this day. */
const LATE = `(tasks.due < ? AND tasks.state <> 'done')`;

/** How many days a live task is past its due date, or null when it is not. */
export function daysLate(
  { due, state }: { due: string | null; state: TaskState },
  today: string,
): number | null {
  return due === null || due >= today || state === 'done'
    ? null
    : Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
}

const join = (conditions: Condition[], operator: 'AND' | 'OR'): Condition => ({
  where:
    conditions.length === 0
      ? '1'
      : `(${conditions.map(({ where }) => where).join(` ${operator} `)})`,
  values: conditions.flatMap(({ values }) => values),
});

/** A word as the index has it. */
const WORDS = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

/** The rows of each index that have a word. */
const TASKS_WITH_WORD = 'tasks.row IN (SELECT task FROM search WHERE search MATCH ?)';
const IDEAS_WITH_WORD = 'ideas.number IN (SELECT idea FROM idea_search WHERE idea_search MATCH ?)';
const MILESTONES_WITH_WORD = `milestones.number IN (
  SELECT rowid FROM milestone_search WHERE milestone_search MATCH ?)`;

/** The words between the spaces of a text. A word with a sign in it, such as don't, has parts. */
const wordsOf = (text: string): string[] =>
  text.split(/[\s\p{Cc}]+/u).filter((word) => /[\p{L}\p{N}]/u.test(word));

/** A word for the index, also as the start of a longer word. */
const prefixOf = (word: string): string => `"${word.replaceAll('"', '""')}"*`;

/** Each word of the text must be somewhere in the row, also as the start of a longer word. */
function textCondition(text: string, where = TASKS_WITH_WORD): Condition {
  const words = wordsOf(text);
  if (words.length === 0) {
    return { where: '0', values: [] };
  }
  return join(
    [...new Set(words)].map((word) => ({
      where,
      values: [prefixOf(word)],
    })),
    'AND',
  );
}

/** The accents that the index leaves out. */
const ACCENTS = /[\u0300-\u0331]/g;

/** A letter without its accent. The index knows the ones of the Latin letters only. */
function withoutAccent(letter: string): string {
  const [first = '', ...marks] = letter.normalize('NFD');
  return marks.length > 0 && /[a-z]/i.test(first) ? first : letter;
}

/** Small letters as the index compares them. */
const plain = (text: string): string =>
  text
    .replace(ACCENTS, '')
    .replace(/\p{L}/gu, withoutAccent)
    .toLowerCase()
    // The index has one small sigma, also at the end of a word.
    .replaceAll('ς', 'σ');

/** The end of the first letters of a word that are as long as this start of it. */
function endOf(word: string, start: string): number {
  let end = 0;
  // A letter can be several characters, and an accent can be one of its own.
  for (const letter of word.match(/\P{M}\p{M}*/gu) ?? []) {
    if (plain(word.slice(0, end)).length >= start.length) {
      break;
    }
    end += letter.length;
  }
  return end;
}

/**
 * Where a title has the words of the query, as the index finds them: the parts of a word follow
 * each other, and the last one can be the start of a longer word.
 */
export function matchesIn(title: string, query = ''): [number, number][] {
  const words = [...title.matchAll(WORDS)].map(({ 0: word, index }) => ({
    word,
    index,
    text: plain(word),
    end: 0,
  }));
  for (const parts of wordsOf(query).map((word) => (word.match(WORDS) ?? []).map(plain))) {
    for (let first = 0; first + parts.length <= words.length; first++) {
      const found = words.slice(first, first + parts.length);
      const isLast = (place: number): boolean => place === parts.length - 1;
      if (
        found.every(({ text }, place) =>
          isLast(place) ? text.startsWith(parts[place] ?? '') : text === parts[place],
        )
      ) {
        for (const [place, entry] of found.entries()) {
          entry.end = Math.max(entry.end, endOf(entry.word, parts[place] ?? ''));
        }
      }
    }
  }
  return words.filter(({ end }) => end > 0).map(({ index, end }) => [index, index + end]);
}

/** So much of a text is before its first match, and so much is shown in all. */
const EXCERPT = { before: 40, length: 160 };

/** The start of a word at this place or after it, so that an excerpt does not cut one. */
function wordAt(text: string, place: number): number {
  const space = text.indexOf(' ', Math.max(place - 1, 0));
  // Without a space, the place can be inside of a character with two units, such as an emoji.
  const whole = /[\uDC00-\uDFFF]/.test(text.charAt(place)) ? place + 1 : place;
  return place <= 0 ? 0 : space < 0 ? whole : space + 1;
}

/** The words of the query that a title does not have. */
export const missingIn = (title: string, query = ''): string =>
  wordsOf(query)
    .filter((word) => matchesIn(title, word).length === 0)
    .join(' ');

/** The part of a text around its first match, or null without one. */
export function excerptOf(text: string, query?: string): Excerpt | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const [first, ...others] = matchesIn(flat, query);
  if (first === undefined) {
    return null;
  }
  // The parts of one word, such as "a-b", are matches that follow each other.
  const parts = Math.max(...wordsOf(query ?? '').map((word) => word.match(WORDS)?.length ?? 1));
  let matchEnd = first[1];
  for (const [from, to] of others.slice(0, parts - 1)) {
    if (flat.slice(matchEnd, from).search(WORDS) !== -1) {
      break;
    }
    matchEnd = to;
  }
  const start = Math.min(wordAt(flat, first[0] - EXCERPT.before), first[0]);
  // The match is always whole, also a longer one.
  const length = Math.max(EXCERPT.length, matchEnd - start);
  const whole = flat.slice(start, start + length);
  const isCut = start + length < flat.length;
  const end = isCut ? Math.max(whole.lastIndexOf(' '), matchEnd - start) : whole.length;
  const shown = `${start > 0 ? '… ' : ''}${whole.slice(0, end)}${isCut ? ' …' : ''}`;
  return { text: shown, matches: matchesIn(shown, query) };
}

/** The task that a text names by its ID, if it is one. */
const namedBy = (text: string | undefined): string | undefined =>
  text !== undefined && isTaskId(text) ? text.toUpperCase() : undefined;

function searchCondition(text: string): Condition {
  const id = namedBy(text);
  const words = textCondition(text);
  return id === undefined ? words : join([{ where: 'tasks.id = ?', values: [id] }, words], 'OR');
}

function periodOf(word: DayWord, moment: Moment): Period {
  const { now, days } = moment;
  const today = todayOf(moment);
  const day = (shift: number): Period => {
    const at = days.add(today, shift);
    return { from: at, to: at };
  };
  const week = (shift: number): Period => {
    const from = days.add(days.weekOf(now).from, 7 * shift);
    return { from, to: days.add(from, 6) };
  };
  switch (word) {
    case 'yesterday':
      return day(-1);
    case 'today':
      return day(0);
    case 'tomorrow':
      return day(1);
    case 'last_week':
      return week(-1);
    case 'this_week':
      return week(0);
    case 'next_week':
      return week(1);
    case 'last_month':
      return days.monthOf(today, -1);
    case 'this_month':
      return days.monthOf(today, 0);
    case 'next_month':
      return days.monthOf(today, 1);
  }
}

function dueCondition(due: NonNullable<Filter['due']>, moment: Moment): Condition {
  if (due === 'none') {
    return { where: 'tasks.due IS NULL', values: [] };
  }
  if (due === 'overdue') {
    return { where: LATE, values: [todayOf(moment)] };
  }
  const { from, to } = typeof due === 'string' ? periodOf(due, moment) : due;
  return join(
    [
      { where: 'tasks.due IS NOT NULL', values: [] },
      ...(from === undefined ? [] : [{ where: 'tasks.due >= ?', values: [from] }]),
      ...(to === undefined ? [] : [{ where: 'tasks.due <= ?', values: [to] }]),
    ],
    'AND',
  );
}

function completedCondition(
  completed: NonNullable<Filter['completed']>,
  moment: Moment,
): Condition {
  const { from, to } = typeof completed === 'string' ? periodOf(completed, moment) : completed;
  const { days } = moment;
  const start = (day: string): string => new Date(days.startOf(day)).toISOString();
  // After the last date, the text of a moment has another form, and nothing is stored there.
  const end = to === undefined || to === '9999-12-31' ? undefined : start(days.add(to, 1));
  return join(
    [
      { where: `tasks.state = 'done' AND tasks.cancelled = 0`, values: [] },
      ...(from === undefined ? [] : [{ where: 'tasks.since >= ?', values: [start(from)] }]),
      ...(end === undefined ? [] : [{ where: 'tasks.since < ?', values: [end] }]),
    ],
    'AND',
  );
}

function claimCondition(state: NonNullable<Filter['claim']>, { now }: Moment): Condition {
  const open = 'SELECT 1 FROM claims WHERE task = tasks.id AND ended_at IS NULL';
  if (state === 'none') {
    return { where: `NOT EXISTS (${open})`, values: [] };
  }
  // The same border as for the rows: stale from the moment when two hours have passed.
  const border = new Date(Date.parse(now) - STALE_AFTER).toISOString();
  const compare = state === 'stale' ? '<=' : '>';
  return { where: `EXISTS (${open} AND active_at ${compare} ?)`, values: [border] };
}

const SEE_PROJECTS = 'Call list_projects to see what there is, or leave the value out.';
// No tool lists the keys.
const SEE_KEYS = 'Use a name or a key number that answers show in created_by, or leave it out.';

function missing(field: string, thing: string, next = SEE_PROJECTS): Refusal {
  return new Refusal('not_found', `filter.${field}: there is no ${thing}.`, next);
}

/** A filter that names a thing which does not exist is a mistake, not an empty result. */
function checkNamed(db: Db, field: string, thing: string, sql: string, list: unknown[]): void {
  const statement = db.prepare<[unknown], number>(sql).pluck();
  for (const value of list) {
    if (statement.get(value) === undefined) {
      throw missing(field, `${thing} ${String(value)}`);
    }
  }
}

/** The number of the key that a creator names. A number counts more than a name. */
function keyOf(
  db: Db,
  { key, name }: { key?: number | undefined; name?: string | undefined },
): number | undefined {
  if (key === undefined && name === undefined) {
    return undefined;
  }
  const [column, value, thing] =
    key === undefined ? (['name', name, 'name'] as const) : (['number', key, 'number'] as const);
  const found = db
    .prepare<[unknown], number>(`SELECT number FROM keys WHERE ${column} = ?`)
    .pluck()
    .get(value);
  if (found === undefined) {
    throw missing('created_by', `key with the ${thing} ${value}`, SEE_KEYS);
  }
  return found;
}

function creatorCondition(db: Db, creators: NonNullable<Filter['created_by']>): Condition {
  return join(
    creators.map((creator) => {
      const key = creator.kind === 'agent' ? keyOf(db, creator) : undefined;
      return key === undefined
        ? { where: 'tasks.actor = ?', values: [creator.kind] }
        : { where: `(tasks.actor = 'agent' AND tasks.key = ?)`, values: [key] };
    }),
    'OR',
  );
}

/** Each label in a spelling that a task has. */
function labelCondition(db: Db, labels: string[]): Condition {
  const wanted = new Set(labels.map(fold));
  const spellings = db
    .prepare<[], string>('SELECT DISTINCT value FROM tasks, json_each(tasks.labels)')
    .pluck()
    .all()
    .filter((label) => wanted.has(fold(label)));
  const own = inList('value', spellings);
  return {
    where: `EXISTS (SELECT 1 FROM json_each(tasks.labels) WHERE ${own.where})`,
    values: own.values,
  };
}

/** The tasks with one of these milestones, or without one. */
function milestoneCondition(db: Db, choices: NonNullable<Filter['milestones']>): Condition {
  const numbers = choices.filter((choice) => choice !== 'none');
  const sql = 'SELECT 1 FROM milestones WHERE number = ?';
  checkNamed(db, 'milestones', 'milestone', sql, numbers);
  const own = inList('tasks.milestone', numbers);
  return numbers.length === choices.length
    ? own
    : join([own, { where: 'tasks.milestone IS NULL', values: [] }], 'OR');
}

/** All fields of a filter. It does not leave out the tasks of archived projects. */
export function filterCondition(db: Db, filter: Filter, moment: Moment): Condition {
  const { workspaces, projects, text, states, priorities } = filter;
  const { labels, milestones, due, completed, created_by, claim, for_owner, cancelled } = filter;
  const conditions: Condition[] = [];
  if (workspaces !== undefined) {
    const sql = 'SELECT 1 FROM workspaces WHERE number = ?';
    checkNamed(db, 'workspaces', 'workspace', sql, workspaces);
    const own = inList('workspace', workspaces);
    conditions.push({
      where: `tasks.project IN (SELECT key FROM projects WHERE ${own.where})`,
      values: own.values,
    });
  }
  if (projects !== undefined) {
    checkNamed(db, 'projects', 'project', 'SELECT 1 FROM projects WHERE key = ?', projects);
    conditions.push(inList('tasks.project', projects));
  }
  if (text !== undefined) {
    conditions.push(searchCondition(text));
  }
  if (states !== undefined) {
    conditions.push(inList('tasks.state', states));
  }
  if (priorities !== undefined) {
    conditions.push(inList('tasks.priority', priorities));
  }
  if (labels !== undefined) {
    conditions.push(labelCondition(db, labels));
  }
  if (milestones !== undefined) {
    conditions.push(milestoneCondition(db, milestones));
  }
  if (due !== undefined) {
    conditions.push(dueCondition(due, moment));
  }
  if (completed !== undefined) {
    conditions.push(completedCondition(completed, moment));
  }
  if (created_by !== undefined) {
    conditions.push(creatorCondition(db, created_by));
  }
  if (claim !== undefined) {
    conditions.push(claimCondition(claim, moment));
  }
  if (for_owner !== undefined) {
    conditions.push({ where: 'tasks.for_owner = ?', values: [for_owner ? 1 : 0] });
  }
  if (cancelled !== undefined) {
    conditions.push({ where: 'tasks.cancelled = ?', values: [cancelled ? 1 : 0] });
  }
  return join(conditions, 'AND');
}

/** A task of an archived project is left out, unless its project is one of these. */
const unlessArchived = (named: string[]): Condition =>
  join(
    [
      { where: `tasks.project NOT IN (${ARCHIVED_PROJECTS})`, values: [] },
      inList('tasks.project', named),
    ],
    'OR',
  );

/** The open tasks in the order of the owner, then the finished ones, the newest first (R-087). */
const FIND_ORDER = `tasks.state = 'done',
  CASE WHEN tasks.state = 'done' THEN tasks.since END DESC,
  CASE WHEN tasks.state = 'done' THEN tasks.row END DESC, ${WORK_ORDER}`;

export interface Found {
  /** The IDs of all found tasks, in their order. */
  ids: string[];
  /** The task that the query names by its ID, when it is one of them. */
  opens: string | null;
}

/**
 * The named task first, then the unfinished ones in the order of work, then the finished ones with
 * the newest first. A task of an archived project is found only when the filter names the project,
 * or the query is its ID.
 */
export function findTasks(
  db: Db,
  {
    query,
    filter = {},
  }: {
    query?: string | undefined;
    filter?: Filter | undefined;
  },
  moment: Moment,
): Found {
  const named = namedBy(query) ?? '';
  const shown = join(
    [unlessArchived(filter.projects ?? []), { where: 'tasks.id = ?', values: [named] }],
    'OR',
  );
  const { where, values } = join(
    [
      ...(query === undefined ? [] : [searchCondition(query)]),
      filterCondition(db, filter, moment),
      shown,
    ],
    'AND',
  );
  const ids = db
    .prepare<(string | number)[], string>(
      `SELECT tasks.id FROM tasks WHERE ${where}
       ORDER BY tasks.id = ? DESC, ${FIND_ORDER}`,
    )
    .pluck()
    .all(...values, named);
  return { ids, opens: ids.includes(named) ? named : null };
}

/**
 * The numbers of the milestones that have each word of the query, or of all, in the order of the
 * lists. One of an archived project is left out, as its tasks are.
 */
export function findMilestones(
  db: Db,
  query: string | undefined,
  kinds: readonly FindKind[],
): number[] {
  if (!kinds.includes('milestone')) {
    return [];
  }
  const { where, values } = join(
    [
      ...(query === undefined ? [] : [textCondition(query, MILESTONES_WITH_WORD)]),
      { where: `milestones.project NOT IN (${ARCHIVED_PROJECTS})`, values: [] },
    ],
    'AND',
  );
  return db
    .prepare<(string | number)[], number>(
      `SELECT number FROM milestones WHERE ${where} ORDER BY ${MILESTONE_ORDER}`,
    )
    .pluck()
    .all(...values);
}

/**
 * The numbers of the comments that have each word, the newest first: of these tasks, or without
 * them, of projects in use.
 */
export function findComments(db: Db, query: string | undefined, tasks?: string[]): number[] {
  const words = wordsOf(query ?? '');
  return words.length === 0
    ? []
    : db
        .prepare<string[], number>(
          `SELECT comments.number FROM search
             JOIN comments ON comments.number = search.rowid / 8
             JOIN tasks ON tasks.id = comments.task
           WHERE search MATCH ? AND search.rowid % 8 = 1
             AND ${
               tasks === undefined
                 ? `tasks.project NOT IN (${ARCHIVED_PROJECTS})`
                 : 'tasks.id IN (SELECT value FROM json_each(?))'
             }
           ORDER BY comments.number DESC`,
        )
        .pluck()
        .all(
          words.map(prefixOf).join(' '),
          ...(tasks === undefined ? [] : [JSON.stringify(tasks)]),
        );
}

/** A comment always shows something: its start, when the index found it by another form of a word. */
export const commentExcerpt = (text: string, query?: string): Excerpt =>
  excerptOf(text, query) ?? { text: text.slice(0, EXCERPT.length).toWellFormed(), matches: [] };

export interface FoundIdeas {
  /** The numbers of all found items, the newest first. */
  ideas: number[];
  /** How many of them are archived. */
  archived: number;
}

/** The items of the Dump that have each word of the query, or all, of the kinds that are asked. */
export function findIdeas(
  db: Db,
  query: string | undefined,
  kinds: readonly FindKind[],
): FoundIdeas {
  const isKept = kinds.includes('idea');
  const isArchived = kinds.includes('archived_idea');
  if (!isKept && !isArchived) {
    return { ideas: [], archived: 0 };
  }
  const state: Condition[] =
    isKept && isArchived
      ? []
      : [{ where: `ideas.archived_at IS ${isKept ? '' : 'NOT '}NULL`, values: [] }];
  const { where, values } = join(
    [...(query === undefined ? [] : [textCondition(query, IDEAS_WITH_WORD)]), ...state],
    'AND',
  );
  const rows = db
    .prepare<(string | number)[], { number: number; is_archived: 0 | 1 }>(
      `SELECT number, archived_at IS NOT NULL AS is_archived FROM ideas WHERE ${where}
       ORDER BY number DESC`,
    )
    .all(...values);
  return {
    ideas: rows.map(({ number }) => number),
    archived: rows.filter(({ is_archived }) => is_archived === 1).length,
  };
}
