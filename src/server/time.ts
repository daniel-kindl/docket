// The time of a task (SPEC.md, R-031 to R-033). An entry is stored when its time has passed,
// because some calls that count as activity leave no other trace. The rules call this inside of
// their transactions.
import type {
  Actor,
  CalendarTime,
  Period,
  TimeChange,
  TimeEntry,
  TimeKind,
  TimeMinutes,
  TimePage,
  TimeReport,
  TimerState,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import type { Days } from './days.ts';
import { Refusal, WrongFields } from './errors.ts';

/** A longer pause between two activities is not work. */
const LONGEST_PAUSE = 2 * 60 * 60 * 1000;
const MINUTE = 60_000;
/** The most bars that a chart shows, so that each one has room. */
const MOST_BARS = 31;

interface StoredEntry {
  number: number;
  task: string;
  kind: TimeKind;
  key_name: string | null;
  claim: number | null;
  started_at: string;
  ended_at: string | null;
}

type Durations = Record<TimeKind, number>;
const KINDS = ['working', 'review', 'timer', 'waiting'] as const;

function nothing(): Durations {
  return { working: 0, review: 0, timer: 0, waiting: 0 };
}

function toMinutes(durations: Durations): TimeMinutes {
  return {
    working: Math.floor(durations.working / MINUTE),
    review: Math.floor(durations.review / MINUTE),
    timer: Math.floor(durations.timer / MINUTE),
    waiting: Math.floor(durations.waiting / MINUTE),
  };
}

/** An entry with its task and its project. */
type InPeriod = Pick<StoredEntry, 'kind' | 'started_at' | 'ended_at'> & {
  id: string;
  title: string;
  project: string;
  name: string;
};

/** The part of an entry between two moments. An open one goes on until now. */
function duration(
  { started_at, ended_at }: Pick<StoredEntry, 'started_at' | 'ended_at'>,
  now: number,
  from = -Infinity,
  to = Infinity,
): number {
  const end = Math.min(ended_at === null ? now : Date.parse(ended_at), now, to);
  return Math.max(0, end - Math.max(Date.parse(started_at), from));
}

function toActor({ kind, key_name, claim }: StoredEntry): Actor {
  if (kind === 'timer') {
    return { kind: 'owner' };
  }
  return key_name === null
    ? { kind: 'system' }
    : { kind: 'agent', name: key_name, ...(claim === null ? {} : { claim }) };
}

export class TimeLog {
  constructor(
    private readonly db: Db,
    private readonly days: Days,
  ) {}

  /**
   * An activity of the claim that a task has now. The time since the last one counts for the
   * category that the task had since then. From now on, `category` counts.
   */
  recordActivity(task: string, at: string, category?: string): void {
    const claim = this.db
      .prepare<
        [string],
        { number: number; key: number; active_at: string; active_category: 'active' | 'review' }
      >(
        `SELECT number, key, active_at, active_category FROM claims
         WHERE task = ? AND ended_at IS NULL`,
      )
      .get(task);
    if (claim === undefined) {
      return;
    }
    const { number, key, active_at, active_category } = claim;
    const passed = Date.parse(at) - Date.parse(active_at);
    if (passed > 0 && passed < LONGEST_PAUSE) {
      const kind: TimeKind = active_category === 'review' ? 'review' : 'working';
      const { changes } = this.db
        .prepare(
          `UPDATE time_entries SET ended_at = ?
           WHERE task = ? AND claim = ? AND kind = ? AND ended_at = ?`,
        )
        .run(at, task, number, kind, active_at);
      if (changes === 0) {
        this.db
          .prepare(
            `INSERT INTO time_entries (task, kind, key, claim, started_at, ended_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(task, kind, key, number, active_at, at);
      }
    }
    this.db
      .prepare(`UPDATE claims SET active_at = ?, active_category = ? WHERE task = ? AND number = ?`)
      .run(at, category ?? active_category, task, number);
  }

  /** A task waits for the owner in Done and while a question is open. */
  recordWaiting(task: string, at: string): void {
    const waits =
      this.db
        .prepare(
          `SELECT 1 FROM tasks WHERE id = ? AND (category = 'done' OR EXISTS (
             SELECT 1 FROM questions WHERE task = tasks.id AND ended_at IS NULL))`,
        )
        .get(task) !== undefined;
    if (!waits) {
      this.end('waiting', at, task);
    } else if (this.findOpen('waiting', task) === undefined) {
      this.begin(task, 'waiting', at);
    }
  }

  /** When the wait of a task began that goes on now. */
  waitsSince(task: string): string | undefined {
    return this.findOpen('waiting', task)?.started_at;
  }

  /** The wait that ended last goes on, as if it had not ended. */
  resumeWaiting(task: string, since: string): void {
    this.db
      .prepare(`DELETE FROM time_entries WHERE task = ? AND kind = 'waiting' AND started_at = ?`)
      .run(task, since);
    this.begin(task, 'waiting', since);
  }

  /** One timer runs at most, so this stops the one of another task, and returns that task. */
  startTimer(task: string, at: string): string | null {
    const before = this.findOpen('timer')?.task ?? null;
    if (before === task) {
      return null;
    }
    this.end('timer', at);
    this.begin(task, 'timer', at);
    return before;
  }

  stopTimer(task: string, at: string): void {
    if (this.findOpen('timer', task) === undefined) {
      throw new Refusal('conflict', `No timer runs on ${task}.`, 'Load the task again.', task);
    }
    this.end('timer', at, task);
  }

  private begin(task: string, kind: 'timer' | 'waiting', at: string): void {
    this.db
      .prepare('INSERT INTO time_entries (task, kind, started_at) VALUES (?, ?, ?)')
      .run(task, kind, at);
  }

  private end(kind: 'timer' | 'waiting', at: string, task?: string): void {
    const open = this.findOpen(kind, task);
    if (open === undefined) {
      return;
    }
    if (open.started_at < at) {
      this.db.prepare('UPDATE time_entries SET ended_at = ? WHERE number = ?').run(at, open.number);
    } else {
      this.remove(open.number);
    }
  }

  private findOpen(kind: TimeKind, task?: string): StoredEntry | undefined {
    return this.list('kind = ? AND ended_at IS NULL AND (? IS NULL OR task = ?)', [
      kind,
      task ?? null,
      task ?? null,
    ])[0];
  }

  private list(where: string, values: unknown[]): StoredEntry[] {
    return this.db
      .prepare<unknown[], StoredEntry>(
        `SELECT time_entries.number, task, kind, claim, started_at, ended_at, name AS key_name
         FROM time_entries LEFT JOIN keys ON keys.number = time_entries.key
         WHERE ${where} ORDER BY started_at DESC, time_entries.number DESC`,
      )
      .all(...values);
  }

  private remove(number: number): void {
    this.db.prepare('DELETE FROM time_entries WHERE number = ?').run(number);
  }

  /** Only the owner's own entries can change. The others come from the state of the task. */
  private findOwn(number: number): StoredEntry {
    const [entry] = this.list('time_entries.number = ?', [number]);
    if (entry === undefined) {
      const text = `There is no time entry ${number}.`;
      throw new Refusal('not_found', text, 'Load the task again.');
    }
    if (entry.kind !== 'timer') {
      const text = 'Docket measured this time, so nobody can change it.';
      throw new Refusal('not_allowed', text, 'Change only your own entries.', entry.task);
    }
    return entry;
  }

  /** Changes the start or the end of an entry, in local time. Returns the task. */
  correct(number: number, change: TimeChange, at: string): string {
    const entry = this.findOwn(number);
    const { task, started_at, ended_at } = entry;
    const refuse = (field: 'from' | 'to', problem: string): never => {
      throw new WrongFields([{ field, problem }], 'Correct the time.', { task });
    };
    if (ended_at === null && change.to !== undefined) {
      refuse('to', 'the timer still runs. Stop it first.');
    }
    const from = change.from === undefined ? started_at : this.toTime(change.from);
    const to = change.to === undefined ? ended_at : this.toTime(change.to);
    if (to !== null && to > at) {
      refuse('to', 'must not be in the future');
    }
    if (from >= (to ?? at)) {
      if (change.to === undefined) {
        refuse('from', 'must be before the end');
      }
      refuse('to', 'must be after the start');
    }
    this.db
      .prepare('UPDATE time_entries SET started_at = ?, ended_at = ? WHERE number = ?')
      .run(from, to, number);
    return task;
  }

  private toTime(local: string): string {
    return new Date(this.days.fromLocal(local)).toISOString();
  }

  delete(number: number): string {
    const { task } = this.findOwn(number);
    this.remove(number);
    return task;
  }

  /** What the page of a task shows. The newest entry is first. */
  ofTask(
    task: string,
    now: string,
  ): { time: TimeMinutes; time_entries: TimeEntry[]; timer_runs: boolean } {
    const entries = this.list('task = ?', [task]);
    const sum = nothing();
    const time_entries = entries.map((entry): TimeEntry => {
      const passed = duration(entry, Date.parse(now));
      sum[entry.kind] += passed;
      return {
        number: entry.number,
        kind: entry.kind,
        by: toActor(entry),
        from: entry.started_at,
        to: entry.ended_at,
        local_from: this.days.toLocal(entry.started_at),
        local_to: entry.ended_at === null ? null : this.days.toLocal(entry.ended_at),
        minutes: Math.floor(passed / MINUTE),
        own: entry.kind === 'timer',
      };
    });
    return {
      time: toMinutes(sum),
      time_entries,
      timer_runs: entries.some(({ kind, ended_at }) => kind === 'timer' && ended_at === null),
    };
  }

  runningTimer(now: string): TimerState | null {
    const open = this.findOpen('timer');
    if (open === undefined) {
      return null;
    }
    const title =
      this.db
        .prepare<[string], string>('SELECT title FROM tasks WHERE id = ?')
        .pluck()
        .get(open.task) ?? '';
    const minutes = Math.floor(duration(open, Date.parse(now)) / MINUTE);
    return { task: open.task, title, minutes };
  }

  /** The entries with time between two moments, of these projects or of all, by project. */
  private between(from: number, to: number, projects: string[] | null): InPeriod[] {
    const chosen = projects === null ? null : JSON.stringify(projects);
    return this.db
      .prepare<[string, string, string | null, string | null], InPeriod>(
        `SELECT kind, started_at, ended_at, tasks.id, title, project, projects.name
         FROM time_entries JOIN tasks ON tasks.id = task JOIN projects ON projects.key = project
         WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?)
           AND (? IS NULL OR project IN (SELECT value FROM json_each(?)))
         ORDER BY projects.name COLLATE NOCASE, project, tasks.row`,
      )
      .all(new Date(to).toISOString(), new Date(from).toISOString(), chosen, chosen);
  }

  /**
   * The time of each project on each of these days, which follow each other. It is the time that
   * `report` counts for the one day, without the waiting.
   */
  byDay(dates: string[], projects: string[] | null, now: number): Map<string, CalendarTime[]> {
    const days = dates.map((date) => ({
      date,
      from: this.days.startOf(date),
      to: this.days.startOf(this.days.add(date, 1)),
      sums: new Map<string, { name: string; sum: Durations }>(),
    }));
    const [first, last] = [days[0], days.at(-1)];
    if (first === undefined || last === undefined) {
      return new Map();
    }
    const rows = this.between(first.from, last.to, projects).filter(
      ({ kind }) => kind !== 'waiting',
    );
    for (const row of rows) {
      for (const { from, to, sums } of days) {
        const passed = duration(row, now, from, to);
        if (passed > 0) {
          const inProject = sums.get(row.project) ?? { name: row.name, sum: nothing() };
          inProject.sum[row.kind] += passed;
          sums.set(row.project, inProject);
        }
      }
    }
    return new Map(
      days.map(({ date, sums }) => [
        date,
        [...sums].map(([key, { name, sum }]) => {
          const { working, review, timer } = toMinutes(sum);
          return { key, name, minutes: { working, review, timer } };
        }),
      ]),
    );
  }

  /** The time of a period, with both days. An entry over midnight belongs to both of its days. */
  report(period: Period, project: string | undefined, now: number): TimeReport {
    const from = this.days.startOf(period.from);
    const to = this.days.startOf(this.days.add(period.to, 1));
    const rows = this.between(from, to, project === undefined ? null : [project]);
    const total = nothing();
    const projects = new Map<
      string,
      { name: string; sum: Durations; tasks: Map<string, { title: string; sum: Durations }> }
    >();
    for (const row of rows) {
      const passed = duration(row, now, from, to);
      if (passed === 0) {
        continue;
      }
      const inProject = projects.get(row.project) ?? {
        name: row.name,
        sum: nothing(),
        tasks: new Map<string, { title: string; sum: Durations }>(),
      };
      const inTask = inProject.tasks.get(row.id) ?? { title: row.title, sum: nothing() };
      projects.set(row.project, inProject);
      inProject.tasks.set(row.id, inTask);
      for (const sum of [total, inProject.sum, inTask.sum]) {
        sum[row.kind] += passed;
      }
    }
    return {
      ...period,
      time_zone: this.days.zone,
      minutes: toMinutes(total),
      projects: [...projects].map(([key, { name, sum, tasks }]) => ({
        key,
        name,
        minutes: toMinutes(sum),
        tasks: [...tasks].map(([id, task]) => ({
          id,
          title: task.title,
          minutes: toMinutes(task.sum),
        })),
      })),
    };
  }

  /** The parts of a period that follow each other. The first and the last one can be short. */
  private partsOf(period: Period): { bar: TimePage['bar']; parts: Period[] } {
    const yearOf = (day: string): number => Number(day.slice(0, 4));
    const years = Math.ceil((yearOf(period.to) - yearOf(period.from) + 1) / MOST_BARS);
    const split = (endOf: (day: string) => string): Period[] => {
      const parts: Period[] = [];
      for (let from = period.from; from <= period.to;) {
        const end = endOf(from);
        const to = end < period.to ? end : period.to;
        parts.push({ from, to });
        from = this.days.add(to, 1);
      }
      return parts;
    };
    const kinds = [
      { bar: 'day', days: 1, endOf: (day: string) => day },
      { bar: 'week', days: 7, endOf: (day: string) => this.days.weekAround(day).to },
      { bar: 'month', days: 31, endOf: (day: string) => this.days.monthOf(day, 0).to },
    ] as const;
    const length = this.days.count(period);
    for (const { bar, days, endOf } of kinds) {
      if (length <= MOST_BARS * days) {
        const parts = split(endOf);
        // A short first and last one can make them too many.
        if (parts.length <= MOST_BARS) {
          return { bar, parts };
        }
      }
    }
    // In a very long period, a bar has some years.
    const endOfYears = (day: string): string =>
      yearOf(day) + years > yearOf(period.to)
        ? period.to
        : `${String(yearOf(day) + years - 1).padStart(4, '0')}-12-31`;
    return { bar: 'year', parts: split(endOfYears) };
  }

  /** The page shows this week first, and leads to the periods of the same length around it. */
  page(chosen: Period | undefined, project: string | undefined, at: string): TimePage {
    const period = chosen ?? this.days.weekOf(at);
    const { from, to } = period;
    const now = Date.parse(at);
    const length = this.days.count(period);
    const isPeriod = (other: Period): boolean => other.from === from && other.to === to;
    const isMonth = isPeriod(this.days.monthOf(from, 0));
    const today = this.days.toLocal(at).slice(0, 10);
    const shown = today >= from && today <= to ? today : from;
    const report = this.report(period, project, now);
    const workOf = ({ minutes }: { minutes: TimeMinutes }): number =>
      minutes.working + minutes.review + minutes.timer;
    const { bar, parts } = this.partsOf(period);
    const sums = this.sumsOf(parts, project === undefined ? null : [project], now);
    return {
      ...report,
      // The waiting has no total here, so a project that only waited says nothing.
      projects: report.projects
        .filter((inProject) => workOf(inProject) > 0)
        .map((inProject) => ({
          ...inProject,
          tasks: inProject.tasks.filter((task) => workOf(task) > 0),
        }))
        .sort((one, other) => workOf(other) - workOf(one)),
      agents: this.agentsOf(period, project, now),
      typical_wait: this.typicalWait(period, project),
      span: isMonth ? 'month' : isPeriod(this.days.weekAround(from)) ? 'week' : 'dates',
      week: this.days.weekAround(shown),
      month: this.days.monthOf(shown, 0),
      previous: isMonth
        ? this.days.monthOf(from, -1)
        : { from: this.days.add(from, -length), to: this.days.add(from, -1) },
      next: isMonth
        ? this.days.monthOf(from, 1)
        : { from: this.days.add(to, 1), to: this.days.add(to, length) },
      bar,
      bars: this.toBars(parts, sums),
    };
  }

  /** Each key is one agent, also after a new name. */
  private agentsOf(period: Period, project: string | undefined, now: number): TimePage['agents'] {
    const from = this.days.startOf(period.from);
    const to = this.days.startOf(this.days.add(period.to, 1));
    const rows = this.db
      .prepare<
        [string, string, string | null, string | null],
        Pick<StoredEntry, 'started_at' | 'ended_at'> & {
          key: number;
          name: string;
          kind: 'working' | 'review';
        }
      >(
        `SELECT kind, started_at, ended_at, keys.number AS key, keys.name
         FROM time_entries JOIN keys ON keys.number = time_entries.key
           JOIN tasks ON tasks.id = task
         WHERE kind IN ('working', 'review') AND started_at < ? AND (ended_at IS NULL OR ended_at > ?)
           AND (? IS NULL OR project = ?)
         ORDER BY keys.number`,
      )
      .all(
        new Date(to).toISOString(),
        new Date(from).toISOString(),
        project ?? null,
        project ?? null,
      );
    const sums = new Map<number, { name: string; working: number; review: number }>();
    for (const row of rows) {
      const sum = sums.get(row.key) ?? { name: row.name, working: 0, review: 0 };
      sum[row.kind] += duration(row, now, from, to);
      sums.set(row.key, sum);
    }
    return [...sums]
      .sort(([, one], [, other]) => other.working + other.review - (one.working + one.review))
      .map(([key, { name, working, review }]) => ({
        key,
        by: { kind: 'agent' as const, name },
        minutes: { working: Math.floor(working / MINUTE), review: Math.floor(review / MINUTE) },
      }))
      .filter(({ minutes }) => minutes.working + minutes.review > 0);
  }

  private typicalWait(period: Period, project: string | undefined): number | null {
    const waits = this.db
      .prepare<
        [string, string, string | null, string | null],
        Pick<StoredEntry, 'started_at' | 'ended_at'>
      >(
        `SELECT started_at, ended_at FROM time_entries JOIN tasks ON tasks.id = task
         WHERE kind = 'waiting' AND ended_at >= ? AND ended_at < ?
           AND (? IS NULL OR project = ?)`,
      )
      .all(
        new Date(this.days.startOf(period.from)).toISOString(),
        new Date(this.days.startOf(this.days.add(period.to, 1))).toISOString(),
        project ?? null,
        project ?? null,
      )
      // Each one has ended, so the time of now does not count.
      .map((row) => duration(row, Infinity))
      .sort((one, other) => one - other);
    const middle = waits.slice(Math.ceil(waits.length / 2) - 1, Math.floor(waits.length / 2) + 1);
    return middle.length === 0
      ? null
      : Math.floor(middle.reduce((sum, wait) => sum + wait, 0) / middle.length / MINUTE);
  }

  /** The seconds that a bar leaves count in the next one, so the bars together have the total. */
  private toBars(parts: Period[], sums: Durations[]): TimePage['bars'] {
    const before = nothing();
    return parts.map((part, index) => {
      const passed = toMinutes(before);
      for (const kind of KINDS) {
        before[kind] += sums[index]?.[kind] ?? 0;
      }
      const minutes = toMinutes(before);
      for (const kind of KINDS) {
        minutes[kind] -= passed[kind];
      }
      return { ...part, minutes };
    });
  }

  /** The time in each of these periods, which follow each other, over the projects. */
  private sumsOf(parts: Period[], projects: string[] | null, now: number): Durations[] {
    const ranges = parts.map(({ from, to }) => ({
      from: this.days.startOf(from),
      to: this.days.startOf(this.days.add(to, 1)),
      sum: nothing(),
    }));
    const [first, last] = [ranges[0], ranges.at(-1)];
    if (first !== undefined && last !== undefined) {
      for (const row of this.between(first.from, last.to, projects)) {
        for (const { from, to, sum } of ranges) {
          sum[row.kind] += duration(row, now, from, to);
        }
      }
    }
    return ranges.map(({ sum }) => sum);
  }
}
