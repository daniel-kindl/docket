// Slice 17: what the calendar gets from the server (R-037, R-034, R-008, AC-037, AC-034, AC-008).
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;

async function open(
  options: { time?: Date; database?: string; env?: Record<string, string> } = {},
): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  // The fixtures have a key with the name Claude already.
  const name = options.database === undefined ? 'Claude' : 'Upgrade';
  claude = await Agent.connect(docket, (await owner.key(name)).key);
}

async function openWithProjects(time?: Date, env: Record<string, string> = {}): Promise<void> {
  await open(time === undefined ? { env } : { time, env });
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
}

afterEach(async () => {
  await docket.stop();
});

type Kind = 'target' | 'due' | 'completed';
interface Entry {
  kind: Kind;
  project: string;
  task?: string;
  milestone?: number;
  title?: string;
  name?: string;
  state?: string;
  actions: string[];
}
interface Minutes {
  working: number;
  review: number;
  timer: number;
}
interface Day {
  date: string;
  entries: Entry[];
  time: { key: string; name: string; minutes: Minutes }[];
  total: { agents: number; owner: number; both: number };
}
interface Calendar {
  today: string;
  span: string;
  date: string;
  period: { from: string; to: string };
  previous: string | null;
  next: string | null;
  weeks: (Day | null)[][];
}

async function ok(answer: Promise<Answer>): Promise<unknown> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as unknown;
}

async function use<Data = Record<string, unknown>>(name: string, input: object): Promise<Data> {
  const result = await claude.use(name, input as Record<string, unknown>);
  const text = JSON.stringify(result.data);
  expect(result.ok, text).toBe(true);
  expect(text.length).toBeLessThanOrEqual(20_000);
  return result.data as unknown as Data;
}

const calendar = async (query = ''): Promise<Calendar> =>
  (await ok(owner.get(`/api/calendar${query}`))) as Calendar;

const days = ({ weeks }: Calendar): Day[] => weeks.flat().filter((day) => day !== null);

const day = (data: Calendar, date: string): Day => {
  const found = days(data).find((other) => other.date === date);
  if (found === undefined) {
    throw new Error(`The calendar has no day ${date}.`);
  }
  return found;
};

/** An entry in a few words, such as "due HARB-1". */
const word = ({ kind, task, name }: Entry): string => `${kind} ${task ?? name ?? ''}`;

/** Each day with entries, with these entries. */
const shown = (data: Calendar): Record<string, string[]> =>
  Object.fromEntries(
    days(data)
      .filter(({ entries }) => entries.length > 0)
      .map(({ date, entries }) => [date, entries.map(word)]),
  );

const task = async (title: string, due?: string, project = 'HARB'): Promise<string> =>
  owner.task(project, title, '', due === undefined ? {} : { due });

const complete = async (id: string): Promise<void> => {
  await ok(owner.post(`/api/tasks/${id}/state`, { to: 'done' }));
};

const milestone = async (name: string, more: object, project = 'HARB'): Promise<number> =>
  (await use<{ milestone: number }>('save_milestone', { project, name, ...more })).milestone;

const saveView = async (input: object): Promise<number> =>
  (
    await use<{ view: number }>('save_view', {
      name: 'When',
      scope: 'all',
      layout: 'calendar',
      ...input,
    })
  ).view;

const move = async (body: object): Promise<Answer> => owner.post('/api/calendar/move', body);

const taskData = async (
  id: string,
): Promise<{ due: string | null; category: string; activity: unknown[] }> =>
  (await ok(owner.get(`/api/tasks/${id}`))) as {
    due: string | null;
    category: string;
    activity: unknown[];
  };

const code = (answer: Answer): [number, string] => [
  answer.status,
  (answer.json() as { error: { code: string } }).error.code,
];

/** Changes the database while the server does not run. */
async function fill(sql: string): Promise<void> {
  await docket.crash();
  const db = new Database(join(docket.data, 'docket.db'));
  db.exec(sql);
  db.close();
  await docket.resume();
}

/** Tasks of HARB in Ready with numbers from 1000, all from one statement. */
const many = (count: number, due: string): string => `
  WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})
  INSERT INTO tasks (id, project, title, description, category, since, created_at, actor, due, status)
  SELECT 'HARB-' || (1000 + i), 'HARB', 'Task ' || i, '', 'ready', '2027-01-04T09:00:00.000Z',
    '2027-01-04T09:00:00.000Z', 'owner', ${due},
    (SELECT number FROM statuses WHERE project = 'HARB' AND category = 'ready' LIMIT 1) FROM n;`;

describe('AC-037: the days of the two layouts', () => {
  it('has the month of today in whole weeks from Monday', async () => {
    await openWithProjects();
    const data = await calendar();
    expect(data).toMatchObject({
      today: '2027-01-04',
      span: 'month',
      date: '2027-01-04',
      period: { from: '2027-01-01', to: '2027-01-31' },
      previous: '2026-12-01',
      next: '2027-02-01',
    });
    expect(data.weeks.map((week) => week.length)).toEqual([7, 7, 7, 7, 7]);
    expect(data.weeks[0]?.[0]?.date).toBe('2026-12-28');
    expect(data.weeks[4]?.[6]?.date).toBe('2027-01-31');
    expect(shown(data)).toEqual({});
    expect(days(data).every(({ time }) => time.length === 0)).toBe(true);
  });

  it('says how late a task is, and that an open question waits for the owner', async () => {
    await openWithProjects();
    const late = await task('Late', '2027-01-01');
    const asked = await task('Asked', '2027-01-04');
    const { claim_id } = await use<{ claim_id: string }>('start_task', { task: asked });
    await use('ask_owner', { claim_id, question: 'Which one?' });
    const month = await calendar();
    expect(day(month, '2027-01-01').entries).toMatchObject([
      { task: late, waiting: false, late: 3 },
    ]);
    expect(day(month, '2027-01-04').entries).toMatchObject([
      { task: asked, waiting: true, late: null },
    ]);
  });

  it('has the week of a day', async () => {
    await openWithProjects();
    const data = await calendar('?span=week&date=2027-01-07');
    expect(data).toMatchObject({
      span: 'week',
      date: '2027-01-07',
      period: { from: '2027-01-04', to: '2027-01-10' },
      previous: '2026-12-31',
      next: '2027-01-14',
    });
    expect(data.weeks).toHaveLength(1);
    expect(days(data).map(({ date }) => date)).toEqual([
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-09',
      '2027-01-10',
    ]);
  });

  it('has each prepared entry on its day, with what the owner can do', async () => {
    await openWithProjects();
    const open = await task('Open', '2027-01-06');
    const handed = await task('Handed over', '2027-01-06');
    const finished = await task('Finished', '2027-01-20');
    const cancelled = await task('Cancelled', '2027-01-06');
    const outside = await task('Outside', '2027-03-01');
    await task('Without a date');
    await complete(finished);
    await ok(owner.post(`/api/tasks/${cancelled}/cancel`, {}));
    const pier = await milestone('Pier', { target: '2027-01-06', state: 'reached' });
    await milestone('Quay', { horizon: 'now' });
    await fill(`UPDATE tasks SET category = 'done' WHERE id = '${handed}'`);
    const month = await calendar();
    expect(shown(month)).toEqual({
      '2027-01-04': [`completed ${finished}`],
      '2027-01-06': ['target Pier', `due ${open}`, `due ${handed}`],
    });
    expect(day(month, '2027-01-06').entries).toEqual([
      {
        kind: 'target',
        project: 'HARB',
        project_name: 'Harbor',
        milestone: pier,
        name: 'Pier',
        state: 'reached',
        actions: ['move'],
      },
      {
        kind: 'due',
        project: 'HARB',
        project_name: 'Harbor',
        task: open,
        title: 'Open',
        category: 'ready',
        waiting: false,
        late: null,
        actions: ['move'],
      },
      {
        kind: 'due',
        project: 'HARB',
        project_name: 'Harbor',
        task: handed,
        title: 'Handed over',
        category: 'done',
        waiting: true,
        late: null,
        actions: ['move'],
      },
    ]);
    expect(day(month, '2027-01-04').entries).toEqual([
      {
        kind: 'completed',
        project: 'HARB',
        project_name: 'Harbor',
        task: finished,
        title: 'Finished',
        actions: [],
      },
    ]);
    const week = await calendar('?span=week&date=2027-01-04');
    expect(shown(week)).toEqual(shown(month));
    expect(outside).toBe('HARB-5');
    expect(shown(await calendar('?date=2027-03-15'))).toEqual({ '2027-03-01': [`due ${outside}`] });
  });

  it.each([
    ['2027-03-29', '2027-03-28', ['2027-03-27', '2027-03-28', '2027-03-29']],
    ['2027-11-01', '2027-10-31', ['2027-10-30', '2027-10-31', '2027-11-01']],
  ])('keeps each date around the change of the clocks before %s', async (_, change, dates) => {
    await openWithProjects();
    for (const date of dates) {
      await task(date, date);
      await milestone(date, { target: date });
    }
    for (const query of [`?date=${change}`, `?span=week&date=${change}`]) {
      const data = await calendar(query);
      const all = days(data).map(({ date }) => date);
      expect(new Set(all).size).toBe(all.length);
      for (const date of dates.filter((other) => all.includes(other))) {
        expect(day(data, date).entries.map(({ title, name }) => title ?? name)).toEqual([
          date,
          date,
        ]);
      }
      expect(all).toContain(change);
    }
  });

  // Europe/Prague is one hour ahead of UTC in winter and two in summer.
  it.each([
    ['2027-07-01T23:30:00Z', '2027-07-02'],
    ['2027-03-27T22:30:00Z', '2027-03-27'],
    ['2027-03-27T23:30:00Z', '2027-03-28'],
    ['2027-03-28T22:30:00Z', '2027-03-29'],
    ['2027-10-30T22:30:00Z', '2027-10-31'],
    ['2027-10-31T22:30:00Z', '2027-10-31'],
    ['2027-10-31T23:30:00Z', '2027-11-01'],
  ])('AC-008: a task completed at %s is on %s', async (moment, date) => {
    await openWithProjects(new Date(moment));
    const id = await task('Finished');
    await complete(id);
    for (const span of ['month', 'week']) {
      const data = await calendar(`?span=${span}&date=${date}`);
      expect(shown(data)).toEqual({ [date]: [`completed ${id}`] });
    }
    expect((await calendar()).today).toBe(date);
  });
});

describe('the ends of months, years and dates', () => {
  it.each([
    ['2027-02-15', '2027-02-01', '2027-02-28', 4],
    ['2028-02-15', '2028-02-01', '2028-02-29', 5],
    ['2027-05-31', '2027-05-01', '2027-05-31', 6],
    ['2027-12-31', '2027-12-01', '2027-12-31', 5],
  ])('has the month of %s', async (date, from, to, weeks) => {
    await openWithProjects();
    await task('First', from);
    await task('Last', to);
    const data = await calendar(`?date=${date}`);
    expect(data.period).toEqual({ from, to });
    expect(data.weeks).toHaveLength(weeks);
    expect(day(data, from).entries).toHaveLength(1);
    expect(day(data, to).entries).toHaveLength(1);
  });

  it('goes over the end of a year', async () => {
    await openWithProjects();
    expect((await calendar('?date=2027-12-05')).next).toBe('2028-01-01');
    expect((await calendar('?date=2027-01-31')).previous).toBe('2026-12-01');
    expect((await calendar('?span=week&date=2027-12-31')).period).toEqual({
      from: '2027-12-27',
      to: '2028-01-02',
    });
  });

  it('has the first year that a date can have', async () => {
    await openWithProjects();
    await task('First', '0000-01-01');
    await milestone('Start', { target: '0000-01-01' });
    const month = await calendar('?date=0000-01-01');
    expect(month).toMatchObject({
      period: { from: '0000-01-01', to: '0000-01-31' },
      previous: null,
      next: '0000-02-01',
    });
    // It was a Saturday.
    expect(month.weeks[0]?.map((one) => one?.date ?? null)).toEqual([
      null,
      null,
      null,
      null,
      null,
      '0000-01-01',
      '0000-01-02',
    ]);
    expect(day(month, '0000-01-01').entries).toHaveLength(2);
    const week = await calendar('?span=week&date=0000-01-01');
    expect(week).toMatchObject({
      period: { from: '0000-01-01', to: '0000-01-02' },
      previous: null,
      next: '0000-01-08',
    });
  });

  it('has the last year that a date can have', async () => {
    await openWithProjects();
    await task('Last', '9999-12-31');
    await milestone('End', { target: '9999-12-31' });
    const month = await calendar('?date=9999-12-31');
    expect(month).toMatchObject({
      period: { from: '9999-12-01', to: '9999-12-31' },
      previous: '9999-11-01',
      next: null,
    });
    // It is a Friday.
    expect(month.weeks.at(-1)?.map((one) => one?.date ?? null)).toEqual([
      '9999-12-27',
      '9999-12-28',
      '9999-12-29',
      '9999-12-30',
      '9999-12-31',
      null,
      null,
    ]);
    expect(day(month, '9999-12-31').entries).toHaveLength(2);
    expect((await calendar('?span=week&date=9999-12-31')).next).toBeNull();
    expect((await calendar('?span=week&date=9999-12-24')).next).toBe('9999-12-31');
  });

  it.each([
    'date=2027-02-29',
    'date=soon',
    'date=2027-13-01',
    'date=+010000-01-01',
    'span=year',
    'other=1',
  ])('refuses the address with %s', async (query) => {
    await openWithProjects();
    expect(code(await owner.get(`/api/calendar?${query}`))).toEqual([400, 'invalid_input']);
    const view = await saveView({});
    expect(code(await owner.get(`/api/views/${view}?${query}`))).toEqual([400, 'invalid_input']);
  });
});

describe('R-033: the tracked time of each day', () => {
  const byDay = (data: Calendar, date: string): [string, Minutes][] =>
    day(data, date).time.map(({ key, minutes }) => [key, minutes]);

  /** What the time page says about one day. */
  const timePage = async (date: string, project = ''): Promise<[string, Minutes][]> => {
    const report = (await ok(owner.get(`/api/time?from=${date}&to=${date}${project}`))) as {
      projects: { key: string; minutes: Minutes }[];
    };
    return report.projects.map(({ key, minutes }) => [key, minutes]);
  };

  async function expectAsTimePage(query: string): Promise<void> {
    const data = await calendar(query);
    for (const { date } of days(data)) {
      // R-037: without the waiting. A project that only waited is not there.
      const page = (await timePage(date))
        .map(([key, { working, review, timer }]) => [key, { working, review, timer }] as const)
        .filter(([, minutes]) => Object.values(minutes).some((count) => count > 0));
      expect(byDay(data, date), date).toEqual(expect.arrayContaining(page));
      expect(byDay(data, date), date).toHaveLength(page.length);
    }
  }

  const nothing = { working: 0, review: 0, timer: 0 };

  it('splits the time over midnight between the two days', async () => {
    // 23:30 in Europe/Prague.
    await openWithProjects(new Date('2027-01-04T22:30:00Z'));
    const id = await task('Night');
    await ok(owner.post(`/api/tasks/${id}/start-timer`));
    docket.advance(75);
    await ok(owner.post(`/api/tasks/${id}/stop-timer`));
    const data = await calendar('?span=week');
    expect(day(data, '2027-01-04').time).toEqual([
      { key: 'HARB', name: 'Harbor', minutes: { ...nothing, timer: 30 } },
    ]);
    expect(byDay(data, '2027-01-05')).toEqual([['HARB', { ...nothing, timer: 45 }]]);
    expect(byDay(data, '2027-01-06')).toEqual([]);
    await expectAsTimePage('?span=week');
    await expectAsTimePage('');
  });

  it('has each project and kind apart, equal to the time page', async () => {
    await openWithProjects();
    const first = await task('Harbor work');
    const second = await task('Anchor work', undefined, 'ANCH');
    const { claim_id } = await use<{ claim_id: string }>('start_task', { task: first });
    docket.advance(30);
    await use('log_progress', { claim_id, note: 'Half' });
    await use('ask_owner', { claim_id, question: 'Which one?' });
    await ok(owner.post(`/api/tasks/${second}/start-timer`));
    docket.advance(50);
    const data = await calendar('?span=week');
    expect(byDay(data, '2027-01-04')).toEqual([
      ['ANCH', { ...nothing, timer: 50 }],
      ['HARB', { ...nothing, working: 30 }],
    ]);
    // R-033: the total of the day keeps the two apart too.
    expect(day(data, '2027-01-04').total).toEqual({ agents: 30, owner: 50, both: 80 });
    expect(day(data, '2027-01-05').total).toEqual({ agents: 0, owner: 0, both: 0 });
    // A review is a part of what agents did.
    const third = await task('Checked work');
    const { claim_id: other } = await use<{ claim_id: string }>('start_task', { task: third });
    docket.advance(10);
    await use('submit_for_review', { claim_id: other, revision: 'abc1234' });
    docket.advance(20);
    await use('log_progress', { claim_id: other, note: 'Still open' });
    const { total } = day(await calendar('?span=week'), '2027-01-04');
    expect(total.agents).toBe(60);
    await expectAsTimePage('?span=week');
  });

  it('counts the long day of the change to winter time', async () => {
    await openWithProjects(new Date('2027-10-30T21:00:00Z'));
    const id = await task('Long');
    const waits = await task('Waits', undefined, 'ANCH');
    await fill(`INSERT INTO time_entries (task, kind, started_at)
      VALUES ('${id}', 'timer', '2027-10-30T21:00:00.000Z'),
        ('${waits}', 'waiting', '2027-10-30T21:00:00.000Z')`);
    docket.advance(60 * 30);
    const data = await calendar('?date=2027-10-31');
    expect(byDay(data, '2027-10-31')).toEqual([['HARB', { ...nothing, timer: 25 * 60 }]]);
    await expectAsTimePage('?span=week&date=2027-10-31');
  });

  it('keeps the past time of an archived project, and leaves out its entries', async () => {
    await openWithProjects();
    const id = await task('Old work', '2027-01-04', 'ANCH');
    const finished = await task('Old finish', undefined, 'ANCH');
    await milestone('Chain', { target: '2027-01-04' }, 'ANCH');
    await ok(owner.post(`/api/tasks/${id}/start-timer`));
    docket.advance(15);
    await ok(owner.post(`/api/tasks/${id}/stop-timer`));
    await complete(finished);
    await use('save_project', { project: 'ANCH', archived: true });
    const data = await calendar();
    expect(shown(data)).toEqual({});
    expect(byDay(data, '2027-01-04')).toEqual([['ANCH', { ...nothing, timer: 15 }]]);
    await expectAsTimePage('?span=week');
    // A view that names the project has its tasks, as a board does.
    const view = await saveView({ scope: { projects: ['ANCH'] } });
    const named = (await ok(owner.get(`/api/views/${view}`))) as Calendar;
    expect(shown(named)).toEqual({ '2027-01-04': [`due ${id}`, `completed ${finished}`] });
  });
});

describe('the move of a due date or a target', () => {
  it('moves both, and keeps them after a restart', async () => {
    await openWithProjects();
    const id = await task('Open', '2027-01-06');
    const pier = await milestone('Pier', { target: '2027-01-06' });
    await ok(move({ kind: 'due', task: id, date: '2027-01-14' }));
    await ok(move({ kind: 'target', milestone: pier, date: '2027-01-15' }));
    await docket.restart();
    expect(shown(await calendar())).toEqual({
      '2027-01-14': [`due ${id}`],
      '2027-01-15': ['target Pier'],
    });
    const data = await taskData(id);
    expect(data.due).toBe('2027-01-14');
    expect(JSON.stringify(data.activity)).toContain('2027-01-14');
  });

  it.each(['complete', 'cancel'])(
    'never moves the date of a task after "%s", and no completion',
    async (action) => {
      await openWithProjects();
      const id = await task('Over', '2027-01-06');
      await ok(owner.post(`/api/tasks/${id}/${action}`, {}));
      expect(code(await move({ kind: 'due', task: id, date: '2027-01-14' }))).toEqual([
        403,
        'not_allowed',
      ]);
      expect(code(await move({ kind: 'completed', task: id, date: '2027-01-14' }))).toEqual([
        400,
        'invalid_input',
      ]);
      expect((await taskData(id)).due).toBe('2027-01-06');
    },
  );

  it('gives no date to what has none any more', async () => {
    await openWithProjects();
    const id = await task('Open');
    const quay = await milestone('Quay', { horizon: 'now' });
    for (const body of [
      { kind: 'due', task: id, date: '2027-01-14' },
      { kind: 'target', milestone: quay, date: '2027-01-14' },
    ]) {
      expect(code(await move(body))).toEqual([403, 'not_allowed']);
    }
    expect((await taskData(id)).due).toBeNull();
    expect(shown(await calendar())).toEqual({});
  });

  it('refuses what does not exist, a wrong date and a caller without a session', async () => {
    await openWithProjects();
    const id = await task('Open', '2027-01-06');
    expect(code(await move({ kind: 'due', task: 'HARB-99', date: '2027-01-14' }))).toEqual([
      404,
      'not_found',
    ]);
    expect(code(await move({ kind: 'target', milestone: 99, date: '2027-01-14' }))).toEqual([
      404,
      'not_found',
    ]);
    for (const date of ['2027-02-30', '', null]) {
      expect(code(await move({ kind: 'due', task: id, date }))).toEqual([400, 'invalid_input']);
    }
    const without = await docket.call('/api/calendar/move', {
      method: 'POST',
      headers: { origin: docket.origin },
      body: { kind: 'due', task: id, date: '2027-01-14' },
    });
    expect(without.status).toBe(401);
    expect((await taskData(id)).due).toBe('2027-01-06');
  });

  it('shows the date that an agent changed', async () => {
    await openWithProjects();
    const id = await task('Open', '2027-01-06');
    await use('update_task', { task: id, changes: { due: '2027-01-21' } });
    expect(shown(await calendar())).toEqual({ '2027-01-21': [`due ${id}`] });
  });
});

describe('AC-034: a view with the layout calendar', () => {
  async function prepare(): Promise<{ urgent: string; normal: string; done: string }> {
    await openWithProjects();
    const urgent = await owner.task('HARB', 'Urgent', '', {
      due: '2027-01-06',
      priority: 'urgent',
    });
    const normal = await task('Normal', '2027-01-06');
    const done = await task('Done', undefined, 'ANCH');
    await complete(done);
    await milestone('Pier', { target: '2027-01-07' });
    await milestone('Chain', { target: '2027-01-08' }, 'ANCH');
    await ok(owner.post(`/api/tasks/${normal}/start-timer`));
    docket.advance(10);
    await ok(owner.post(`/api/tasks/${normal}/stop-timer`));
    return { urgent, normal, done };
  }

  it('selects the tasks with the filter, and the projects with the scope', async () => {
    const { urgent, done } = await prepare();
    const view = await saveView({ filter: { priorities: ['urgent'] } });
    const data = (await ok(owner.get(`/api/views/${view}`))) as Calendar & { layout: string };
    expect(data).toMatchObject({ layout: 'calendar', span: 'month', date: '2027-01-04' });
    // The filter selects tasks only. Milestones and time are those of the projects of the scope.
    expect(shown(data)).toEqual({
      '2027-01-06': [`due ${urgent}`],
      '2027-01-07': ['target Pier'],
      '2027-01-08': ['target Chain'],
    });
    expect(day(data, '2027-01-04').time.map(({ key }) => key)).toEqual(['HARB']);
    const found = await use<{ tasks: { id: string }[] }>('find', { view });
    expect(found.tasks.map(({ id }) => id)).toEqual([urgent]);

    await use('save_view', { view, filter: null, scope: { projects: ['ANCH'] } });
    const anchor = (await ok(owner.get(`/api/views/${view}`))) as Calendar;
    expect(shown(anchor)).toEqual({
      '2027-01-04': [`completed ${done}`],
      '2027-01-08': ['target Chain'],
    });
    expect(days(anchor).flatMap(({ time }) => time)).toEqual([]);
  });

  it('has the tasks, targets and time of the projects of a workspace', async () => {
    await prepare();
    const { workspace } = await use<{ workspace: number }>('save_workspace', { name: 'Sea' });
    await use('save_project', { workspace, name: 'Buoy', key: 'BUOY' });
    const id = await task('Light', '2027-01-09', 'BUOY');
    await milestone('Lamp', { target: '2027-01-10' }, 'BUOY');
    const read = async (number: number): Promise<Calendar> => {
      const view = await saveView({ scope: { workspaces: [number] } });
      return (await ok(owner.get(`/api/views/${view}`))) as Calendar;
    };
    const sea = await read(workspace);
    expect(shown(sea)).toEqual({ '2027-01-09': [`due ${id}`], '2027-01-10': ['target Lamp'] });
    expect(days(sea).flatMap(({ time }) => time)).toEqual([]);
    const rest = await read(1);
    expect(shown(rest)).toMatchObject({
      '2027-01-07': ['target Pier'],
      '2027-01-08': ['target Chain'],
    });
    expect(shown(rest)['2027-01-09']).toBeUndefined();
    expect(shown(rest)['2027-01-10']).toBeUndefined();
    expect(day(rest, '2027-01-04').time.map(({ key }) => key)).toEqual(['HARB']);
  });

  it.each(['UTC', 'America/New_York', 'Europe/Prague'])(
    'selects completions up to the last date in %s',
    async (zone) => {
      await openWithProjects(undefined, { DOCKET_TIME_ZONE: zone });
      const id = await task('Finished');
      await complete(id);
      const completed = { from: '2027-01-01', to: '9999-12-31' };
      const view = await saveView({ filter: { completed } });
      const data = (await ok(owner.get(`/api/views/${view}`))) as Calendar;
      expect(shown(data)).toEqual({ '2027-01-04': [`completed ${id}`] });
      const found = await use<{ tasks: { id: string }[] }>('find', { view });
      expect(found.tasks.map((other) => other.id)).toEqual([id]);
    },
  );

  it('shows nothing for a text without a letter or a digit', async () => {
    await prepare();
    const view = await saveView({ filter: { text: '---' } });
    const data = (await ok(owner.get(`/api/views/${view}`))) as Calendar;
    // The targets follow the scope.
    expect(shown(data)).toEqual({
      '2027-01-07': ['target Pier'],
      '2027-01-08': ['target Chain'],
    });
    const found = await use<{ tasks: unknown[] }>('find', { view });
    expect(found.tasks).toEqual([]);
  });

  it('keeps the span and the date of the address, and the order of its sort', async () => {
    const { urgent, normal } = await prepare();
    const view = await saveView({ sort: { by: 'title' } });
    const data = (await ok(owner.get(`/api/views/${view}?span=week&date=2027-01-06`))) as Calendar;
    expect(data).toMatchObject({ span: 'week', date: '2027-01-06' });
    expect(day(data, '2027-01-06').entries.map(word)).toEqual([`due ${normal}`, `due ${urgent}`]);
  });

  it('can be made by the owner, and is named to agents', async () => {
    await openWithProjects();
    const { view } = (await ok(
      owner.post('/api/views', { name: 'Mine', scope: 'all', layout: 'calendar' }),
    )) as { view: number };
    const listed = await use<{ views: { view: number; layout: string }[] }>('list_projects', {});
    expect(listed.views).toMatchObject([{ view, layout: 'calendar' }]);
    expect(claude.instructions).toContain('A calendar view');
  });
});

describe('much that is stored', () => {
  it('has 5,000 tasks of one month, and 300 of them on one day', async () => {
    await openWithProjects();
    await fill(
      many(5_000, `CASE WHEN i < 300 THEN '2027-01-15' ELSE '2027-01-' || (16 + i % 10) END`),
    );
    const data = await calendar();
    expect(days(data).flatMap(({ entries }) => entries)).toHaveLength(5_000);
    expect(day(data, '2027-01-15').entries).toHaveLength(300);
  });

  it('reads the due dates and the completions of the shown days from an index', async () => {
    await openWithProjects();
    const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
    const plan = (where: string): string =>
      db
        .prepare<[], { detail: string }>(`EXPLAIN QUERY PLAN SELECT id FROM tasks WHERE ${where}`)
        .all()
        .map(({ detail }) => detail)
        .join(' ');
    expect(plan(`due >= '2027-01-01' AND due <= '2027-01-31'`)).toContain('due>');
    expect(plan(`category = 'completed' AND since >= '2027' AND since < '2028'`)).toContain(
      'since>',
    );
    db.close();
  });

  it('keeps the rows of a database of version 19', async () => {
    // A day after the last entry of the fixture.
    await open({ database: 'version-19.sql', time: new Date('2027-01-05T09:00:00Z') });
    const data = await calendar('?date=2027-01-04');
    expect(shown(data)).toEqual({
      '2027-01-02': ['due HARB-2'],
      '2027-01-04': ['completed ANCH-2'],
      '2027-01-08': ['due HARB-1'],
    });
    expect(day(data, '2027-01-04').time.map(({ key }) => key)).toContain('HARB');
    expect(shown(await calendar('?date=2027-03-01'))).toEqual({ '2027-03-15': ['target Pier'] });
  });
});
