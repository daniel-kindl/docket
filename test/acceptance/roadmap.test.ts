// What the roadmap gets from the server (SPEC.md, R-039).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Roadmap, RoadmapMilestone } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
  await owner.project('Buoy', 'BUOY');
});

afterEach(async () => {
  await docket.stop();
});

async function ok(answer: Promise<Answer>): Promise<unknown> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as unknown;
}

async function use<Data = Record<string, unknown>>(name: string, input: object): Promise<Data> {
  const result = await claude.use(name, input as Record<string, unknown>);
  expect(result.ok, JSON.stringify(result.data)).toBe(true);
  return result.data as unknown as Data;
}

const create = async (project: string, name: string, more: object): Promise<number> =>
  (await use<{ milestone: number }>('save_milestone', { project, name, ...more })).milestone;

const roadmap = async (): Promise<RoadmapMilestone[]> =>
  ((await ok(owner.get('/api/roadmap'))) as Roadmap).milestones;

const shown = async (): Promise<string[]> =>
  (await roadmap()).map(
    ({ project, name, target, horizon }) => `${project.key} ${name} ${target ?? horizon ?? ''}`,
  );

describe('the roadmap', () => {
  it('AC-039: has the open milestones of all projects, those with a date first', async () => {
    await create('HARB', 'Pier', { target: '2027-03-15' });
    await create('HARB', 'Quay', { horizon: 'later' });
    await create('ANCH', 'Chain', { horizon: 'now' });
    await create('BUOY', 'Lamp', { target: '2027-02-28' });
    await create('BUOY', 'Bell', { horizon: 'next' });
    await create('HARB', 'Mole', { horizon: 'now' });
    await create('ANCH', 'Rope', { target: '9999-12-31' });
    const reached = await create('ANCH', 'Hook', { target: '2027-01-02' });
    await use('save_milestone', { milestone: reached, state: 'reached' });
    expect(await shown()).toEqual([
      'BUOY Lamp 2027-02-28',
      'HARB Pier 2027-03-15',
      'ANCH Rope 9999-12-31',
      'ANCH Chain now',
      'HARB Mole now',
      'BUOY Bell next',
      'HARB Quay later',
    ]);
    expect((await roadmap())[0]?.project).toEqual({ key: 'BUOY', name: 'Buoy' });
    await use('save_milestone', { milestone: reached, state: 'open' });
    expect((await shown())[0]).toBe('ANCH Hook 2027-01-02');
  });

  it('counts the progress of each milestone', async () => {
    const number = await create('HARB', 'Pier', { horizon: 'now' });
    const ids: string[] = [];
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      const id = await owner.task('HARB', title);
      await use('update_task', { task: id, changes: { milestone: number } });
      ids.push(id);
    }
    await ok(owner.post(`/api/tasks/${ids[0]}/state`, { to: 'done' }));
    await ok(owner.post(`/api/tasks/${ids[1]}/cancel`, {}));
    expect((await roadmap())[0]?.progress).toEqual({ completed: 1, total: 3 });
  });

  it('leaves out archived projects and workspaces', async () => {
    await create('HARB', 'Pier', { horizon: 'now' });
    await create('ANCH', 'Chain', { horizon: 'now' });
    const { workspace } = await use<{ workspace: number }>('save_workspace', { name: 'Old' });
    await use('save_project', { workspace, name: 'Wreck', key: 'WRCK' });
    await create('WRCK', 'Hull', { horizon: 'now' });
    await use('save_project', { project: 'ANCH', archived: true });
    await use('save_workspace', { workspace, archived: true });
    expect(await shown()).toEqual(['HARB Pier now']);
  });

  it('has 200 milestones, many on one day', async () => {
    const names = Array.from({ length: 200 }, (_, index) => `Goal ${index}`);
    for (const [index, name] of names.entries()) {
      await create(index % 2 === 0 ? 'HARB' : 'ANCH', name, { target: '2027-03-15' });
    }
    expect((await roadmap()).map(({ name }) => name)).toEqual(names);
  });

  it('keeps a move of the owner after a restart, and never changes the project', async () => {
    const number = await create('HARB', 'Pier', { horizon: 'later' });
    const path = `/api/projects/HARB/milestones/${number}`;
    await ok(owner.send('PATCH', path, { target: '2027-05-20' }));
    await docket.restart();
    expect(await shown()).toEqual(['HARB Pier 2027-05-20']);
    await ok(owner.send('PATCH', path, { horizon: 'now' }));
    const wrong = await owner.send('PATCH', `/api/projects/ANCH/milestones/${number}`, {
      horizon: 'next',
    });
    expect(wrong.status).toBe(404);
    expect(await shown()).toEqual(['HARB Pier now']);
  });

  it('needs the session of the owner', async () => {
    expect((await docket.call('/api/roadmap')).status).toBe(401);
  });
});
