// Slice 8: the time of agents, the timer of the owner and the totals.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    await owner.post(`/api/tasks/${id}/complete`);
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
      projects,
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
  await owner.post('/api/tasks/HARB-1/complete');
  await owner.post('/api/tasks/HARB-2/move', { to: 'ready' });
  await owner.post('/api/tasks/HARB-3/move', { to: 'ready' });
  docket.advance(30);
  expect(await times(1)).toEqual({ ...NOTHING, waiting: 30 });
  expect(await times(2)).toEqual({ ...NOTHING, working: 30 });
  expect(await times(3)).toEqual({ ...NOTHING, review: 30 });
});
