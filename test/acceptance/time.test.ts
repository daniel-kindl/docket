// Slice 8: the time of agents, the timer of the owner and the totals.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TimePage } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { approve, code, finish, requestChanges, submit, takeOver } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const DAY = '2027-01-04';

async function open(options: { database?: string } = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
}

beforeEach(async () => {
  // It is Monday, 4 January 2027, 09:00 UTC. The time zone of the tests is one hour ahead.
  await open();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

interface Entry {
  number: number;
  kind: string;
}

async function read(id: string): Promise<{ time: unknown; time_entries: Entry[] }> {
  return (await owner.get(`/api/tasks/${id}`)).json() as never;
}

async function page(query = ''): Promise<unknown> {
  return (await owner.get(`/api/time${query}`)).json();
}

async function start(title = 'A task'): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  return { id, claim };
}

const NOTHING = { working: 0, review: 0, timer: 0, waiting: 0 };

describe('AC-031: Docket records time from the state of a task', () => {
  it('for the sequence of the specification', async () => {
    const { id, claim } = await start();
    docket.advance(30);
    await claude.use('log_progress', { claim_id: claim, note: 'Half' });
    docket.advance(30);
    await submit(claude, claim);
    docket.advance(20);
    await requestChanges(codex, id, 1);
    docket.advance(160);
    const { claim_id: second } = (await takeOver(codex, id)).data;
    docket.advance(30);
    await submit(codex, second);
    docket.advance(10);
    await approve(claude, id, 2);
    docket.advance(5);
    await finish(codex, second);
    docket.advance(75);
    expect((await read(id)).time).toEqual({ working: 90, review: 35, timer: 0, waiting: 75 });
    await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
    docket.advance(60);
    const { time, time_entries } = await read(id);
    expect(time).toEqual({ working: 90, review: 35, timer: 0, waiting: 75 });
    // AC-067 in part: each entry names who it belongs to. The newest is first.
    const [one, two] = [
      { kind: 'agent', name: 'Claude', claim: 1 },
      { kind: 'agent', name: 'Codex', claim: 2 },
    ];
    expect(time_entries).toMatchObject([
      { kind: 'waiting', by: { kind: 'system' }, minutes: 75, own: false },
      { kind: 'review', by: two, minutes: 15 },
      { kind: 'working', by: two, minutes: 30 },
      { kind: 'review', by: one, minutes: 20 },
      {
        kind: 'working',
        by: one,
        minutes: 60,
        from: `${DAY}T09:00:00.000Z`,
        to: `${DAY}T10:00:00.000Z`,
      },
    ]);
  });

  it('and the waiting for an answer', async () => {
    const { id, claim } = await start();
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    docket.advance(20);
    expect((await read(id)).time).toMatchObject({ waiting: 20 });
    docket.advance(5);
    await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'This' });
    docket.advance(60);
    expect((await read(id)).time).toEqual({ ...NOTHING, waiting: 25 });
  });

  it.each([
    ['cancel', {}],
    ['complete', {}],
    ['move', { to: 'backlog' }],
  ])(
    'AC-022: and no more waiting after the owner closes the question with %s',
    async (path, body) => {
      const { id, claim } = await start();
      await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
      docket.advance(10);
      expect((await owner.post(`/api/tasks/${id}/${path}`, body)).status).toBe(200);
      docket.advance(60);
      expect((await read(id)).time).toEqual({ ...NOTHING, waiting: 10 });
      expect((await owner.get('/api/home')).json()).toMatchObject({ questions: [] });
    },
  );

  it('but not a pause of two hours, and not after the last activity', async () => {
    const { id, claim } = await start();
    docket.advance(119);
    await claude.use('log_progress', { claim_id: claim });
    docket.advance(120);
    await claude.use('log_progress', { claim_id: claim });
    docket.advance(30);
    expect((await read(id)).time).toEqual({ ...NOTHING, working: 119 });
    await claude.use('comment', { task: id, text: 'Still here', claim_id: claim });
    expect((await read(id)).time).toMatchObject({ working: 149 });
  });

  it('and not for a repeated call, a refused call or a call without the claim', async () => {
    const { id, claim } = await start();
    const call = { claim_id: claim, request_id: 'q1' };
    await claude.use('log_progress', call);
    docket.advance(30);
    await claude.use('log_progress', call);
    await claude.use('comment', { task: id, text: 'No claim' });
    expect(code(await finish(claude, claim))).toBe('not_ready_to_finish');
    expect((await read(id)).time).toEqual(NOTHING);
  });

  it('until each end of a claim', async () => {
    const release = await start('Release');
    const move = await start('Move');
    const cancel = await start('Cancel');
    docket.advance(15);
    await claude.use('release_task', { claim_id: release.claim, note: 'Stop' });
    await owner.post(`/api/tasks/${move.id}/move`, { to: 'review' });
    await owner.post(`/api/tasks/${cancel.id}/cancel`);
    docket.advance(15);
    for (const { id } of [release, move, cancel]) {
      expect((await read(id)).time).toEqual({ ...NOTHING, working: 15 });
    }
    // Without a claim, Review is nobody's time.
    await claude.use('start_task', { task: move.id });
    docket.advance(10);
    await approve(codex, move.id);
    expect((await read(move.id)).time).toEqual({ ...NOTHING, working: 15 });
  });

  it('and no tool takes a duration', async () => {
    for (const { inputSchema } of await claude.tools()) {
      expect(JSON.stringify(inputSchema)).not.toMatch(/"(minutes|duration|hours|seconds)"/);
    }
  });
});

describe('AC-032: the timer of the owner', () => {
  const timer = async (id: string, action: 'start' | 'stop'): Promise<number> =>
    (await owner.post(`/api/tasks/${id}/${action}-timer`)).status;

  it('runs once, over a restart, and a start stops the other one', async () => {
    const first = await owner.task('HARB', 'First');
    const second = await owner.task('HARB', 'Second');
    expect(await timer(first, 'start')).toBe(200);
    docket.advance(10);
    // A second start on the same task changes nothing.
    expect(await timer(first, 'start')).toBe(200);
    docket.advance(10);
    await docket.restart();
    docket.advance(10);
    expect((await owner.get('/api/home')).json()).toMatchObject({
      timer: { task: first, title: 'First', minutes: 30 },
    });
    expect(await read(first)).toMatchObject({
      timer_runs: true,
      time: { timer: 30 },
      time_entries: [{ kind: 'timer', by: { kind: 'owner' }, to: null, minutes: 30, own: true }],
    });
    expect(await timer(second, 'start')).toBe(200);
    docket.advance(5);
    expect(await read(first)).toMatchObject({ timer_runs: false, time: { timer: 30 } });
    expect(await read(second)).toMatchObject({ timer_runs: true, time: { timer: 5 } });
    expect(await timer(first, 'stop')).toBe(409);
    expect(await timer(second, 'stop')).toBe(200);
    expect(await timer(second, 'stop')).toBe(409);
    docket.advance(5);
    expect(await read(second)).toMatchObject({ timer_runs: false, time: { timer: 5 } });
    expect((await owner.get('/api/home')).json()).toMatchObject({ timer: null });
    expect(await timer('HARB-99', 'start')).toBe(404);
    expect(docket.log).toContain(`"action":"start_timer","id":"${first}","result":"ok"`);
  });

  it('names the other task that a start stops', async () => {
    const first = await owner.task('HARB', 'First');
    const second = await owner.task('HARB', 'Second');
    const startOf = async (id: string): Promise<unknown> =>
      (await owner.post(`/api/tasks/${id}/start-timer`)).json();
    expect(await startOf(first)).toEqual({ stopped: null });
    expect(await startOf(first)).toEqual({ stopped: null });
    docket.advance(5);
    expect(await startOf(second)).toEqual({ stopped: first });
  });

  it('is corrected and deleted by the owner, which changes the totals', async () => {
    const id = await owner.task('HARB', 'A task');
    await timer(id, 'start');
    docket.advance(60);
    await timer(id, 'stop');
    const [entry] = (await read(id)).time_entries;
    expect(entry).toMatchObject({ local_from: `${DAY}T10:00`, local_to: `${DAY}T11:00` });
    const path = `/api/time/${entry?.number ?? 0}`;
    expect((await owner.send('PATCH', path, { to: `${DAY}T10:20` })).status).toBe(200);
    expect(await read(id)).toMatchObject({ time: { timer: 20 } });
    expect(await page()).toMatchObject({ minutes: { timer: 20 } });
    expect((await owner.send('PATCH', path, { from: `${DAY}T09:50` })).status).toBe(200);
    expect(await read(id)).toMatchObject({
      time: { timer: 30 },
      time_entries: [{ from: `${DAY}T08:50:00.000Z`, to: `${DAY}T09:20:00.000Z` }],
    });
    for (const wrong of [
      { from: `${DAY}T10:20` },
      { to: `${DAY}T09:00` },
      // Not in the future.
      { to: `${DAY}T11:01` },
      { to: 'yesterday' },
      { to: '2027-02-30T10:00' },
      {},
    ]) {
      expect((await owner.send('PATCH', path, wrong)).status, JSON.stringify(wrong)).toBe(400);
    }
    expect(await read(id)).toMatchObject({ time: { timer: 30 } });
    expect((await owner.send('DELETE', path)).status).toBe(200);
    expect(await read(id)).toMatchObject({ time: NOTHING, time_entries: [] });
    expect((await owner.send('DELETE', path)).status).toBe(404);
    expect((await owner.send('PATCH', path, { to: `${DAY}T10:20` })).status).toBe(404);
    expect(docket.log).toMatch(/"action":"update_time","id":"HARB-1","result":"ok","item":"time-/);
    expect(docket.log).toMatch(/"action":"delete_time","id":"HARB-1","result":"ok","item":"time-/);
  });

  it('can start earlier while it runs, but gets no end by a correction', async () => {
    const id = await owner.task('HARB', 'A task');
    await timer(id, 'start');
    docket.advance(10);
    const path = `/api/time/${(await read(id)).time_entries[0]?.number ?? 0}`;
    expect((await owner.send('PATCH', path, { from: `${DAY}T09:30` })).status).toBe(200);
    expect(await read(id)).toMatchObject({ timer_runs: true, time: { timer: 40 } });
    expect((await owner.send('PATCH', path, { to: `${DAY}T10:05` })).status).toBe(400);
  });

  it('leaves the time of agents and the waiting as they are', async () => {
    const { id, claim } = await start();
    docket.advance(10);
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    docket.advance(10);
    const { time, time_entries } = await read(id);
    expect(time_entries).toHaveLength(2);
    for (const { number } of time_entries) {
      const path = `/api/time/${number}`;
      expect((await owner.send('PATCH', path, { from: `${DAY}T09:00` })).status).toBe(403);
      expect((await owner.send('DELETE', path)).status).toBe(403);
    }
    expect((await read(id)).time).toEqual(time);
  });

  it('goes with its task', async () => {
    const id = await owner.task('HARB', 'A task');
    await timer(id, 'start');
    docket.advance(10);
    expect((await owner.send('DELETE', `/api/tasks/${id}`)).status).toBe(200);
    expect((await owner.get('/api/home')).json()).toMatchObject({ timer: null });
    expect(await page()).toMatchObject({ minutes: NOTHING, projects: [] });
  });
});

describe('AC-033: totals', () => {
  it('are the same for the owner and for agents, and equal the entries', async () => {
    await owner.project('Dock', 'DOCK');
    const dock = await owner.task('DOCK', 'Other project');
    const { id, claim } = await start('Work');
    await owner.post(`/api/tasks/${dock}/start-timer`);
    docket.advance(45);
    await submit(claude, claim);
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(15);
    await approve(codex, id);
    await finish(claude, claim);
    docket.advance(10);
    await owner.post(`/api/tasks/${id}/stop-timer`);
    const harbor = { working: 45, review: 15, timer: 25, waiting: 10 };
    const total = { working: 45, review: 15, timer: 70, waiting: 10 };
    const projects = [
      {
        key: 'DOCK',
        name: 'Dock',
        minutes: { ...NOTHING, timer: 45 },
        tasks: [{ id: dock, title: 'Other project', minutes: { ...NOTHING, timer: 45 } }],
      },
      { key: 'HARB', minutes: harbor, tasks: [{ id, title: 'Work', minutes: harbor }] },
    ];
    // Without a period, the page shows this week.
    expect(await page()).toMatchObject({
      from: '2027-01-04',
      to: '2027-01-10',
      time_zone: 'Europe/Prague',
      minutes: total,
      // The page has the project with the most time first.
      projects: projects.toReversed(),
      previous: { from: '2026-12-28', to: '2027-01-03' },
      next: { from: '2027-01-11', to: '2027-01-17' },
    });
    const week = { from: '2027-01-04', to: '2027-01-10' };
    const report = await codex.use('report_time', week);
    expect(report.data).toMatchObject({
      ...week,
      time_zone: 'Europe/Prague',
      minutes: total,
      projects: projects.map(({ key, minutes }) => ({ key, minutes })),
      tasks: [
        { id: dock, minutes: { timer: 45 } },
        { id, minutes: harbor },
      ],
      cursor: null,
    });
    const one = await codex.use('report_time', { ...week, project: 'HARB' });
    expect(one.data).toMatchObject({
      minutes: harbor,
      projects: [{ key: 'HARB' }],
      tasks: [{ id }],
    });
    expect(await page('?from=2027-01-04&to=2027-01-10&project=HARB')).toMatchObject({
      minutes: harbor,
      projects: [{ key: 'HARB' }],
    });
    expect(await page('?from=2027-01-05&to=2027-01-05')).toMatchObject({ projects: [] });
  });

  it('have the median of the waits that ended, each with its whole length', async () => {
    const wait = async (hours: number): Promise<void> => {
      const { id, claim } = await start();
      await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
      docket.advance(hours * 60);
      await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'This' });
    };
    expect(await page()).toMatchObject({ typical_wait: null });
    // Monday, from 10:00
    for (const hours of [1, 9, 2]) {
      await wait(hours);
    }
    const day = { from: DAY, to: DAY };
    expect(await page(`?from=${DAY}&to=${DAY}`)).toMatchObject({ typical_wait: 120, projects: [] });
    const report = await codex.use('report_time', day);
    expect(report.data).toMatchObject({ minutes: { waiting: 12 * 60 } });
    // From 23:30 to 02:30
    docket.advance(90);
    await wait(3);
    await wait(1);
    expect(await page('?from=2027-01-05&to=2027-01-05')).toMatchObject({ typical_wait: 120 });
    // The wait that goes on has no length yet.
    const { claim } = await start();
    await claude.use('ask_owner', { claim_id: claim, question: 'Which?' });
    docket.advance(600);
    expect(await page('?from=2027-01-05&to=2027-01-05')).toMatchObject({ typical_wait: 120 });
    await owner.project('Dock', 'DOCK');
    expect(await page('?project=DOCK')).toMatchObject({ typical_wait: null });
  });

  // The time in review belongs to the claim, as in R-031.
  it('keep the agents apart, also while one works', async () => {
    const { id, claim } = await start();
    docket.advance(30);
    await submit(claude, claim);
    docket.advance(10);
    await approve(codex, id);
    await finish(claude, claim);
    const other = await owner.task('HARB', 'Other');
    const second = (await codex.use('start_task', { task: other })).data;
    docket.advance(50);
    await codex.use('log_progress', { claim_id: second.claim_id, note: 'Half' });
    expect(await page()).toMatchObject({
      minutes: { working: 80, review: 10 },
      agents: [
        { by: { kind: 'agent', name: 'Codex' }, minutes: { working: 50, review: 0 } },
        { by: { kind: 'agent', name: 'Claude' }, minutes: { working: 30, review: 10 } },
      ],
    });
  });

  it('keep one row for each key, also after a new name, and only those of the project', async () => {
    const work = async (agent: Agent, minutes: number): Promise<void> => {
      const id = await owner.task('HARB', 'Work');
      const { data } = await agent.use('start_task', { task: id });
      docket.advance(minutes);
      await agent.use('release_task', { claim_id: data.claim_id, note: 'Stop' });
    };
    const first = await owner.key('Night');
    const agent = await Agent.connect(docket, first.key);
    await work(agent, 20);
    await owner.send('PATCH', `/api/keys/${first.number}`, { name: 'Day' });
    await work(agent, 5);
    // Another key can have the name that is free now.
    await work(await Agent.connect(docket, (await owner.key('Night')).key), 10);
    const agents = [
      { by: { kind: 'agent', name: 'Day' }, minutes: { working: 25, review: 0 } },
      { by: { kind: 'agent', name: 'Night' }, minutes: { working: 10, review: 0 } },
    ];
    expect(await page()).toMatchObject({ agents });
    await owner.project('Dock', 'DOCK');
    expect(await page('?project=HARB')).toMatchObject({ agents });
    expect(await page('?project=DOCK')).toMatchObject({ agents: [] });
  });

  it('split an entry at midnight in the time zone of Docket', async () => {
    const id = await owner.task('HARB', 'Late');
    // 22:30 UTC is 23:30 in Prague.
    docket.advance(13 * 60 + 30);
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(75);
    await owner.post(`/api/tasks/${id}/stop-timer`);
    for (const [day, timer] of [
      ['2027-01-03', 0],
      ['2027-01-04', 30],
      ['2027-01-05', 45],
      ['2027-01-06', 0],
    ] as const) {
      const report = await claude.use('report_time', { from: day, to: day });
      expect(report.data, day).toMatchObject({ minutes: { ...NOTHING, timer } });
      expect(await page(`?from=${day}&to=${day}`)).toMatchObject({ minutes: { timer } });
    }
    const both = await claude.use('report_time', { from: '2027-01-04', to: '2027-01-05' });
    expect(both.data).toMatchObject({ minutes: { timer: 75 } });
  });

  it('count a day of 23 hours and one of 25', async () => {
    const id = await owner.task('HARB', 'Long');
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(400 * 24 * 60);
    for (const [day, hours] of [
      ['2027-03-27', 24],
      ['2027-03-28', 23],
      ['2027-10-31', 25],
    ] as const) {
      const report = await claude.use('report_time', { from: day, to: day });
      expect(report.data, day).toMatchObject({ minutes: { timer: hours * 60 } });
    }
  });

  it('come with bars that together have the whole period', async () => {
    const id = await owner.task('HARB', 'Long');
    // From Monday 4 January, 10:00 in Prague, over both changes of the clock.
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(400 * 24 * 60);
    owner = await docket.login();
    const read = async (from: string, to: string): Promise<TimePage> =>
      (await page(`?from=${from}&to=${to}`)) as TimePage;
    const hours = ({ bars }: TimePage): number[] => bars.map(({ minutes }) => minutes.timer / 60);

    const week = await read('2027-01-04', '2027-01-10');
    expect(week).toMatchObject({ span: 'week', bar: 'day' });
    expect(week.bars[0]).toMatchObject({ from: '2027-01-04', to: '2027-01-04' });
    expect(hours(week)).toEqual([14, 24, 24, 24, 24, 24, 24]);

    const march = await read('2027-03-01', '2027-03-31');
    expect(march).toMatchObject({
      span: 'month',
      bar: 'day',
      previous: { from: '2027-02-01', to: '2027-02-28' },
      next: { from: '2027-04-01', to: '2027-04-30' },
    });
    expect(hours(march)).toEqual(march.bars.map(({ from }) => (from === '2027-03-28' ? 23 : 24)));
    expect(march.bars).toHaveLength(31);

    // The first and the last week are short.
    const weeks = await read('2027-03-03', '2027-04-06');
    expect(weeks).toMatchObject({ span: 'dates', bar: 'week' });
    expect(weeks.bars.map(({ from, to }) => [from, to])).toEqual([
      ['2027-03-03', '2027-03-07'],
      ['2027-03-08', '2027-03-14'],
      ['2027-03-15', '2027-03-21'],
      ['2027-03-22', '2027-03-28'],
      ['2027-03-29', '2027-04-04'],
      ['2027-04-05', '2027-04-06'],
    ]);
    expect(hours(weeks)).toEqual([120, 168, 168, 167, 168, 48]);

    const year = await read('2027-01-01', '2027-12-31');
    expect(year).toMatchObject({ span: 'dates', bar: 'month' });
    expect(year.bars).toHaveLength(12);
    expect(year.bars[1]).toMatchObject({ from: '2027-02-01', to: '2027-02-28' });
    expect(hours(year)[9]).toBe(31 * 24 + 1);
    const decade = await read('2020-06-01', '2029-06-30');
    expect(decade).toMatchObject({ span: 'dates', bar: 'year' });
    expect(decade.bars.map(({ from }) => from.slice(0, 4))).toHaveLength(10);
    // Never more than 31 bars, also with a short first and last one.
    const months = await read('2027-01-31', '2027-09-04');
    expect(months).toMatchObject({ bar: 'month', bars: { length: 9 } });
    const years = await read('2027-01-31', '2029-09-01');
    expect(years).toMatchObject({ bar: 'year', bars: { length: 3 } });
    // With more than 31 years, a bar has some of them.
    const century = await read('2000-03-01', '2099-12-31');
    expect(century.bars).toHaveLength(25);
    expect(century.bars[0]).toMatchObject({ from: '2000-03-01', to: '2003-12-31' });
    expect(century.bars.at(-1)).toMatchObject({ from: '2096-01-01', to: '2099-12-31' });
    for (const { bars, minutes } of [week, march, weeks, year, decade, months, years, century]) {
      expect(bars.reduce((sum, bar) => sum + bar.minutes.timer, 0)).toBe(minutes.timer);
    }
  });

  it('come with bars that lose no minute at midnight', async () => {
    const id = await owner.task('HARB', 'Late');
    // Half a minute before midnight in Prague, for one minute.
    docket.advance(13 * 60 + 59.5);
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(1);
    await owner.post(`/api/tasks/${id}/stop-timer`);
    const { bars, minutes } = (await page()) as TimePage;
    expect(minutes.timer).toBe(1);
    expect(bars.map((bar) => bar.minutes.timer)).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  it('lead to the week and the month around today, or around the first day', async () => {
    docket.advance(9 * 24 * 60);
    owner = await docket.login();
    expect(await page('?from=2027-01-01&to=2027-01-31')).toMatchObject({
      span: 'month',
      week: { from: '2027-01-11', to: '2027-01-17' },
      month: { from: '2027-01-01', to: '2027-01-31' },
    });
    expect(await page('?from=2027-03-03&to=2027-03-05')).toMatchObject({
      span: 'dates',
      week: { from: '2027-03-01', to: '2027-03-07' },
      month: { from: '2027-03-01', to: '2027-03-31' },
      previous: { from: '2027-02-28', to: '2027-03-02' },
      next: { from: '2027-03-06', to: '2027-03-08' },
    });
  });

  it('have the bars of the chosen project, and agents get no chart', async () => {
    await owner.project('Dock', 'DOCK');
    const dock = await owner.task('DOCK', 'Other project');
    await owner.post(`/api/tasks/${dock}/start-timer`);
    docket.advance(45);
    await owner.post(`/api/tasks/${dock}/stop-timer`);
    const week = { from: '2027-01-04', to: '2027-01-10' };
    const query = '?from=2027-01-04&to=2027-01-10&project=';
    const first = async (key: string): Promise<unknown> =>
      ((await page(query + key)) as TimePage).bars[0]?.minutes;
    expect(await first('DOCK')).toEqual({ ...NOTHING, timer: 45 });
    expect(await first('HARB')).toEqual(NOTHING);
    const { data } = await claude.use('report_time', week);
    expect(Object.keys(data)).not.toContain('bars');
    expect(JSON.stringify(data)).not.toContain('color');
  });

  it('refuse a wrong period and an unknown project', async () => {
    for (const input of [
      { from: '2027-01-05', to: '2027-01-04' },
      { from: '2027-02-30', to: '2027-03-01' },
    ]) {
      expect(code(await claude.use('report_time', input))).toBe('invalid_input');
      expect((await owner.get(`/api/time?from=${input.from}&to=${input.to}`)).status).toBe(400);
    }
    expect((await owner.get('/api/time?from=2027-01-04')).status).toBe(400);
    const other = { from: DAY, to: DAY, project: 'NONE' };
    expect(code(await claude.use('report_time', other))).toBe('not_found');
  });

  it('AC-015 in part: come in parts when they are long', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 90; index++) {
      const id = await owner.task('HARB', `${index} ${'"'.repeat(190)}`);
      ids.push(id);
      await owner.post(`/api/tasks/${id}/start-timer`);
      docket.advance(1);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const input = { from: DAY, to: DAY, ...(cursor === null ? {} : { cursor }) };
      const { data, ok } = await claude.use('report_time', input);
      expect(ok).toBe(true);
      expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
      const rows = data.tasks as unknown as { id: string; minutes: unknown }[];
      seen.push(...rows.map(({ id }) => id));
      cursor = data.cursor;
      // The parts are of one moment, also when the time goes on.
      docket.advance(1);
      if (cursor === null) {
        expect(rows.at(-1)?.minutes).toMatchObject({ timer: 1 });
      }
    } while (cursor !== null);
    expect(seen).toEqual(ids);
    const wrong = { from: DAY, to: DAY, cursor: 'wrong' };
    expect(code(await claude.use('report_time', wrong))).toBe('invalid_input');
  });
});

it('shows the settings in one column', () => {
  const [, settings = ''] = docket.command([]).stderr.split('Settings:\n');
  expect(settings).toContain('DOCKET_TIME_ZONE');
  for (const line of settings.trimEnd().split('\n')) {
    expect(line).toMatch(/^(?: {2}DOCKET_\w+| {19}\S.*| {2}(?=DOCKET_).{16} \S.*)$/);
  }
});

it('refuses an unknown time zone', () => {
  const result = docket.command(['serve'], '', { DOCKET_TIME_ZONE: 'Harbor/Town' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('DOCKET_TIME_ZONE');
});

it('AC-060 in part: updates a database of version 6 and goes on with its state', async () => {
  await docket.stop();
  await open({ database: 'version-6.sql' });
  docket.advance(30);
  const times = async (number: number): Promise<unknown> => (await read(`HARB-${number}`)).time;
  expect(await times(1)).toEqual({ ...NOTHING, waiting: 30 });
  expect(await times(4)).toEqual({ ...NOTHING, waiting: 30 });
  expect(await times(5)).toEqual(NOTHING);
  await owner.post('/api/tasks/HARB-1/state', { to: 'done' });
  await owner.post('/api/tasks/HARB-2/state', { to: 'next' });
  await owner.post('/api/tasks/HARB-3/state', { to: 'next' });
  docket.advance(30);
  expect(await times(1)).toEqual({ ...NOTHING, waiting: 30 });
  expect(await times(2)).toEqual({ ...NOTHING, working: 30 });
  expect(await times(3)).toEqual({ ...NOTHING, review: 30 });
});
