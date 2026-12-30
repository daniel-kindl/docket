// Slice 16, part C: what the roadmap gets from the server (R-039, R-034, R-008, AC-039, AC-034).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;

const LIMIT = 20_000;

async function open(options: { time?: Date } = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
}

afterEach(async () => {
  await docket.stop();
});

interface Milestone {
  milestone: number;
  name: string;
  state: string;
  target: string | null;
  horizon: string | null;
  progress: { completed: number; total: number };
  actions: string[];
}

interface Roadmap {
  today: string;
  range: { from: string; to: string };
  next: { days: number; total: number; names: string[] } | null;
  without: { key: string; name: string }[];
  rows: { project: { key: string; name: string }; milestones: Milestone[] }[];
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
  expect(text.length).toBeLessThanOrEqual(LIMIT);
  return result.data as unknown as Data;
}

const create = async (project: string, name: string, more: object): Promise<number> =>
  (await use<{ milestone: number }>('save_milestone', { project, name, ...more })).milestone;

const roadmap = async (): Promise<Roadmap> => (await ok(owner.get('/api/roadmap'))) as Roadmap;

const viewPage = async (view: number): Promise<Roadmap & { layout: string }> =>
  (await ok(owner.get(`/api/views/${view}`))) as Roadmap & { layout: string };

const saveView = async (input: object): Promise<number> =>
  (
    await use<{ view: number }>('save_view', {
      name: 'Plan',
      scope: 'all',
      layout: 'roadmap',
      ...input,
    })
  ).view;

/** The keys of the rows with the names of their milestones. */
/** The rows, then the projects without a milestone. */
const shown = ({ rows, without }: Roadmap): [string, string[]][] => [
  ...rows.map(({ project, milestones }): [string, string[]] => [
    project.key,
    milestones.map(({ name }) => name),
  ]),
  ...without.map(({ key }): [string, string[]] => [key, []]),
];

const entry = ({ rows }: Roadmap, name: string): Milestone | undefined =>
  rows.flatMap(({ milestones }) => milestones).find((other) => other.name === name);

function expectCovered({ range, today, rows }: Roadmap): void {
  const days = rows.flatMap(({ milestones }) => milestones.flatMap(({ target }) => target ?? []));
  expect(range.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(range.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  for (const day of [today, ...days]) {
    expect(range.from <= day, `${range.from} <= ${day}`).toBe(true);
    expect(range.to >= day, `${range.to} >= ${day}`).toBe(true);
  }
}

describe('the roadmap', () => {
  beforeEach(async () => {
    await open();
    await owner.project('Harbor', 'HARB');
    await owner.project('Anchor', 'ANCH');
    await owner.project('Buoy', 'BUOY');
    await owner.project('Empty', 'NONE');
  });

  it('AC-039: has one row for each project, in the order of the lists', async () => {
    await create('HARB', 'Pier', { target: '2027-03-15' });
    await create('HARB', 'Quay', { horizon: 'later' });
    await create('HARB', 'Slip', { target: '2027-02-10' });
    await create('HARB', 'Dock', { horizon: 'now', state: 'reached' });
    await create('ANCH', 'Chain', { horizon: 'next' });
    await create('BUOY', 'Lamp', { target: '2027-06-30' });
    await use('save_project', { project: 'BUOY', position: 1 });
    const data = await roadmap();
    expect(data.today).toBe('2027-01-04');
    expect(data.rows.map(({ project }) => project)).toEqual([
      { key: 'BUOY', name: 'Buoy' },
      { key: 'HARB', name: 'Harbor' },
      { key: 'ANCH', name: 'Anchor' },
    ]);
    expect(data.without).toEqual([{ key: 'NONE', name: 'Empty' }]);
    // Those with a date in its order, then Now, Next and Later.
    expect(shown(data)[1]).toEqual(['HARB', ['Slip', 'Pier', 'Dock', 'Quay']]);
    expect(entry(data, 'Pier')).toMatchObject({
      state: 'open',
      target: '2027-03-15',
      horizon: null,
      progress: { completed: 0, total: 0 },
      actions: ['move'],
    });
    // A reached milestone can be moved too.
    expect(entry(data, 'Dock')).toMatchObject({
      state: 'reached',
      target: null,
      horizon: 'now',
      actions: ['move'],
    });
    expectCovered(data);
  });

  it('counts the progress of each milestone', async () => {
    const number = await create('HARB', 'Pier', { horizon: 'now' });
    const ids: string[] = [];
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      const id = await owner.task('HARB', title);
      await use('update_task', { task: id, changes: { milestone: number } });
      ids.push(id);
    }
    await ok(owner.post(`/api/tasks/${ids[0]}/complete`));
    await ok(owner.post(`/api/tasks/${ids[1]}/cancel`, {}));
    expect(entry(await roadmap(), 'Pier')).toMatchObject({
      progress: { completed: 1, total: 3 },
    });
  });

  it('leaves out archived projects and workspaces', async () => {
    await create('HARB', 'Pier', { horizon: 'now' });
    await create('ANCH', 'Chain', { horizon: 'now' });
    const { workspace } = await use<{ workspace: number }>('save_workspace', { name: 'Old' });
    await use('save_project', { workspace, name: 'Wreck', key: 'WRCK' });
    await create('WRCK', 'Hull', { horizon: 'now' });
    await use('save_project', { project: 'ANCH', archived: true });
    await use('save_workspace', { workspace, archived: true });
    const data = await roadmap();
    expect(shown(data)).toEqual([
      ['HARB', ['Pier']],
      ['BUOY', []],
      ['NONE', []],
    ]);
  });

  it('has no rows without a milestone, with a range around today', async () => {
    const data = await roadmap();
    expect(data).toMatchObject({ rows: [], next: null });
    expect(data.without.map(({ key }) => key)).toEqual(['HARB', 'ANCH', 'BUOY', 'NONE']);
    expectCovered(data);
  });

  it('keeps each date at the end of a month, of a year and of February', async () => {
    const days = [
      '2027-01-31',
      '2027-02-01',
      '2027-02-28',
      '2027-12-31',
      '2028-01-01',
      '2028-02-29',
      '2028-03-26',
    ];
    for (const day of days) {
      await create('HARB', day, { target: day });
    }
    const data = await roadmap();
    expect(data.rows[0]?.milestones.map(({ target }) => target)).toEqual(days);
    expectCovered(data);
  });

  it('covers targets far in the past and in the future', async () => {
    await create('HARB', 'Old', { target: '1999-05-05' });
    await create('HARB', 'Far', { target: '2099-12-31' });
    expectCovered(await roadmap());
    await create('HARB', 'First', { target: '0001-01-01' });
    await create('HARB', 'Last', { target: '9999-12-31' });
    expectCovered(await roadmap());
    expect((await roadmap()).range).toEqual({ from: '0001-01-01', to: '9999-12-31' });
  });

  it('has 200 milestones, many on one day', async () => {
    for (let index = 0; index < 200; index++) {
      await create(index % 2 === 0 ? 'HARB' : 'ANCH', `Mark ${index}`, {
        target: index < 100 ? '2027-04-01' : '2027-04-02',
      });
    }
    const data = await roadmap();
    expect(data.rows.map(({ milestones }) => milestones.length)).toEqual([100, 100]);
    expect(data.without.map(({ key }) => key)).toEqual(['BUOY', 'NONE']);
    expect(data.next).toMatchObject({ total: 100, names: ['Mark 0', 'Mark 1'] });
  });

  it('keeps a move of the owner after a restart, and never changes the project', async () => {
    const number = await create('HARB', 'Pier', { horizon: 'later' });
    const path = `/api/projects/HARB/milestones/${number}`;
    await ok(owner.send('PATCH', path, { target: '2027-05-20' }));
    await docket.restart();
    expect(entry(await roadmap(), 'Pier')).toMatchObject({ target: '2027-05-20', horizon: null });
    await ok(owner.send('PATCH', path, { horizon: 'now' }));
    const wrong = await owner.send('PATCH', `/api/projects/ANCH/milestones/${number}`, {
      horizon: 'next',
    });
    expect(wrong.status).toBe(404);
    expect(shown(await roadmap())).toEqual([
      ['HARB', ['Pier']],
      ['ANCH', []],
      ['BUOY', []],
      ['NONE', []],
    ]);
    expect(entry(await roadmap(), 'Pier')).toMatchObject({ target: null, horizon: 'now' });
  });

  it('names the open milestones with the earliest date', async () => {
    await create('HARB', 'Rope', { horizon: 'now' });
    await create('HARB', 'Slip', { target: '2027-01-02', state: 'reached' });
    expect((await roadmap()).next).toBeNull();
    for (const [name, target, next] of [
      ['Pier', '2027-01-21', { days: 17, total: 1, names: ['Pier'] }],
      ['Chain', '2027-01-21', { days: 17, total: 2, names: ['Pier', 'Chain'] }],
      ['Lamp', '2027-01-21', { days: 17, total: 3, names: ['Pier', 'Chain'] }],
      ['Buoy', '2027-01-04', { days: 0, total: 1, names: ['Buoy'] }],
      ['Mole', '2027-01-01', { days: -3, total: 1, names: ['Mole'] }],
    ] as const) {
      await create('HARB', name, { target });
      expect((await roadmap()).next).toEqual(next);
    }
  });

  it('needs the session of the owner', async () => {
    const answer = await docket.call('/api/roadmap');
    expect(answer.status).toBe(401);
  });

  describe('a saved view', () => {
    let pier: number;
    let ids: string[];

    beforeEach(async () => {
      pier = await create('HARB', 'Pier', { target: '2027-03-15' });
      await create('HARB', 'Quay', { horizon: 'later' });
      await create('ANCH', 'Chain', { horizon: 'next' });
      ids = [];
      for (const [title, priority] of [
        ['One', 'high'],
        ['Two', 'high'],
        ['Three', 'low'],
      ] as const) {
        const id = await owner.task('HARB', title);
        await use('update_task', { task: id, changes: { milestone: pier, priority } });
        ids.push(id);
      }
      await ok(owner.post(`/api/tasks/${ids[0]}/complete`));
    });

    it('shows the projects of its scope', async () => {
      const view = await saveView({ scope: { projects: ['HARB'] } });
      const data = await viewPage(view);
      expect(data.layout).toBe('roadmap');
      expect(data.today).toBe('2027-01-04');
      expect(shown(data)).toEqual([['HARB', ['Pier', 'Quay']]]);
      expectCovered(data);
    });

    it('counts only the tasks of its filter, which find returns', async () => {
      const view = await saveView({ filter: { priorities: ['high'] } });
      const data = await viewPage(view);
      // The filter selects tasks, so each milestone of the scope stays.
      expect(shown(data)).toEqual([
        ['HARB', ['Pier', 'Quay']],
        ['ANCH', ['Chain']],
        ['BUOY', []],
        ['NONE', []],
      ]);
      expect(entry(data, 'Pier')?.progress).toEqual({ completed: 1, total: 2 });
      const found = await use<{ tasks: { id: string }[] }>('find', { view });
      expect(found.tasks.map(({ id }) => id).sort()).toEqual([ids[0], ids[1]]);
      // The roadmap of all projects counts each task.
      expect(entry(await roadmap(), 'Pier')?.progress).toEqual({ completed: 1, total: 3 });
    });

    it('takes a filter of milestones as one of tasks', async () => {
      const view = await saveView({ filter: { milestones: ['none'] } });
      const data = await viewPage(view);
      expect(entry(data, 'Pier')?.progress).toEqual({ completed: 0, total: 0 });
      expect([data.rows.length, data.without.length]).toEqual([2, 2]);
    });

    it('leaves out an archived project that its scope names', async () => {
      const view = await saveView({ scope: { projects: ['HARB', 'ANCH'] } });
      await use('save_project', { project: 'ANCH', archived: true });
      expect(shown(await viewPage(view))).toEqual([['HARB', ['Pier', 'Quay']]]);
    });

    it('can be made by the owner, and changed to another layout and back', async () => {
      const made = (await ok(
        owner.post('/api/views', { name: 'Mine', scope: { projects: ['ANCH'] }, layout: 'list' }),
      )) as { view: number };
      await ok(owner.send('PATCH', `/api/views/${made.view}`, { layout: 'roadmap' }));
      await docket.restart();
      expect(shown(await viewPage(made.view))).toEqual([['ANCH', ['Chain']]]);
    });
  });
});

describe('the day of the roadmap', () => {
  it('is today in the one time zone', async () => {
    await open({ time: new Date('2027-03-27T23:30:00Z') });
    expect((await roadmap()).today).toBe('2027-03-28');
  });
});
