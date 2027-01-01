// Slice 35: the owner takes the last change back (SPEC.md, R-078).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ProjectList,
  ProjectPage,
  ProjectTasks,
  Task,
  Undo,
} from '../../src/shared/schemas.ts';
import { Agent, type Answer, Docket, type Owner } from '../support/docket.ts';
import { address, FakeGitHub } from '../support/github.ts';
import { picture } from '../support/pictures.ts';
import { code, finish } from '../support/steps.ts';

let github: FakeGitHub;
let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const PULL = 'octo/harbor#1';
const SECOND = 1 / 60;

beforeEach(async () => {
  github = await FakeGitHub.start();
  github.set(PULL);
  docket = await Docket.start({ env: github.env });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
  await github.queried(1);
});

afterEach(async () => {
  await docket.stop();
  await github.stop();
});

async function read(id: string): Promise<Task> {
  return (await owner.get(`/api/tasks/${id}`)).json() as Task;
}

type Word = string | null;

/** Sends a change that must work, and returns what takes it back, or null. */
async function change(path: string, body: unknown = {}, method = 'POST'): Promise<Word> {
  const answer = await owner.send(method, path, body);
  expect(answer.status, answer.text).toBe(200);
  return (answer.json() as { undo: Undo | null }).undo?.word ?? null;
}

async function undo(token: Word): Promise<Answer> {
  return owner.post('/api/undo', { undo: token });
}

/** A task that waits for the merge of its pull request. */
async function waiting(title = 'A task'): Promise<string> {
  const id = await owner.task('HARB', title);
  await owner.upload(id, 'proof.png', await picture(40, 30));
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  const finished = await finish(claude, id, claim, [address(PULL)]);
  expect(finished.data).toMatchObject({ waits_for_merge: true });
  return id;
}

async function next(): Promise<string | undefined> {
  const { data } = await codex.use('next_task', {});
  return (data as { task: { id: string } | null }).task?.id;
}

const MOVES = [
  ['a move to Done', 'state', { to: 'done' }],
  ['a cancellation', 'cancel', {}],
  ['a move to Later', 'state', { to: 'later' }],
] as const;

describe('AC-078: Undo of the move of a task that waits for its merge', () => {
  it.each(MOVES)('after %s brings the wait back', async (_, action, body) => {
    const id = await waiting();
    const before = await read(id);
    docket.advance(20);
    const token = await change(`/api/tasks/${id}/${action}`, body);
    expect(await read(id)).toMatchObject({ waits_for_merge: false });
    expect((await read(id)).state).not.toBe('doing');
    docket.advance(29 * SECOND);
    expect((await undo(token)).status).toBe(200);

    const after = await read(id);
    const { state, since, notes, images, pull_requests } = before;
    expect(after).toMatchObject({
      state,
      since,
      notes,
      images,
      pull_requests,
      waits_for_merge: true,
      completion: null,
      cancellation: null,
      reopening: null,
    });
    expect(await next()).toBeUndefined();

    // The history has the change and the Undo, also in the same millisecond.
    const [undone, moved] = after.activity;
    expect(undone).toMatchObject({
      by: { kind: 'owner' },
      text: 'Took the change back',
      change: { field: 'state', old: moved?.change?.new, new: 'doing' },
    });
    expect(moved).toMatchObject({ by: { kind: 'owner' }, change: { old: 'doing' } });

    github.set(PULL, { state: 'MERGED' });
    await github.round(docket);
    await expect.poll(async () => (await read(id)).state).toBe('done');
    expect((await read(id)).completion?.by).toEqual({ kind: 'system' });
  });

  it('a merge during the move does not complete it', async () => {
    const id = await waiting();
    await change(`/api/tasks/${id}/state`, { to: 'later' });
    github.set(PULL, { state: 'MERGED' });
    await github.round(docket);
    expect((await read(id)).state).toBe('later');
  });
});

describe('AC-078: Undo of another change', () => {
  it('sets the earlier state and the time of it', async () => {
    const id = await owner.task('HARB', 'A task');
    const first = await change(`/api/tasks/${id}/state`, { to: 'later' });
    const { since } = await read(id);
    docket.advance(SECOND);
    const second = await change(`/api/tasks/${id}/state`, { to: 'doing' });
    expect((await undo(second)).status).toBe(200);
    expect(await read(id)).toMatchObject({ state: 'later', since });
    // Another change of the state came after this one.
    expect((await undo(first)).status).toBe(409);
  });

  it('sets the earlier place of a task, also when others changed the order since', async () => {
    const ids: string[] = [];
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      ids.push(await owner.task('HARB', title));
    }
    const [one = '', two = '', three = '', four = ''] = ids;
    const order = async (): Promise<string[]> => {
      const page = (await owner.get('/api/projects/HARB/tasks')).json() as ProjectTasks;
      return page.next.map(({ id }) => id);
    };
    expect(await order()).toEqual([one, two, three, four]);
    const first = await change(`/api/tasks/${three}/place`, { before: one });
    expect(await order()).toEqual([three, one, two, four]);
    expect((await undo(first)).status).toBe(200);
    expect(await order()).toEqual([one, two, three, four]);
    expect((await read(three)).activity[0]).toMatchObject({
      by: { kind: 'owner' },
      change: { field: 'position', old: '1', new: '3' },
    });

    const second = await change(`/api/tasks/${three}/place`, { before: one });
    await change(`/api/tasks/${four}/place`, { before: one });
    expect(await order()).toEqual([three, four, one, two]);
    expect((await undo(second)).status).toBe(200);
    expect(await order()).toEqual([four, one, three, two]);

    // An agent gives the same number again, which is another change.
    const third = await change(`/api/tasks/${two}/place`, { before: four });
    await claude.use('update_task', { task: two, changes: { position: 4 } });
    await claude.use('update_task', { task: two, changes: { position: 1 } });
    expect((await undo(third)).status).toBe(409);
    // Its place is in another state now.
    const fourth = await change(`/api/tasks/${two}/place`, { after: four });
    await change(`/api/tasks/${two}/state`, { to: 'later' });
    expect((await undo(fourth)).status).toBe(409);
    expect(await order()).toEqual([four, one, three]);
    // A new place in the new state is a change of what the move set.
    const moved = await change(`/api/tasks/${three}/state`, { to: 'later' });
    await change(`/api/tasks/${three}/place`, { before: two });
    expect((await undo(moved)).status).toBe(409);
  });

  it('sets the earlier place also after a claim and a new pull request', async () => {
    const first = await owner.task('HARB', 'One');
    const second = await owner.task('HARB', 'Two');
    for (const id of [first, second]) {
      await change(`/api/tasks/${id}/state`, { to: 'doing' });
    }
    const order = async (): Promise<string[]> => {
      const page = (await owner.get('/api/projects/HARB/tasks')).json() as ProjectTasks;
      return page.doing.map(({ id }) => id);
    };
    const token = await change(`/api/tasks/${second}/place`, { before: first });
    expect(await order()).toEqual([second, first]);
    expect(code(await claude.use('start_task', { task: second }))).toBe('ok');
    const changes = { pull_requests: [address(PULL)] };
    expect(code(await claude.use('update_task', { task: second, changes }))).toBe('ok');
    expect((await undo(token)).status).toBe(200);
    expect(await order()).toEqual([first, second]);
  });

  it('sets the earlier place when an agent made the move of the owner first', async () => {
    const first = await owner.task('HARB', 'One');
    const late = await owner.task('HARB', 'Two');
    await change(`/api/tasks/${late}/state`, { to: 'later' });
    await claude.use('move_task', { task: late, to: 'next' });
    const order = async (): Promise<string[]> => {
      const page = (await owner.get('/api/projects/HARB/tasks')).json() as ProjectTasks;
      return page.next.map(({ id }) => id);
    };
    const drag = { to: 'next', beside: { before: first } };
    const token = await change(`/api/tasks/${late}/state`, drag);
    expect(await order()).toEqual([late, first]);
    expect((await undo(token)).status).toBe(200);
    expect(await order()).toEqual([first, late]);
  });

  it('sets the earlier place of a project', async () => {
    await owner.project('Anchor', 'ANCH');
    await owner.project('Buoy', 'BUOY');
    const order = async (): Promise<string[]> =>
      ((await owner.get('/api/projects')).json() as ProjectList).projects.map(({ key }) => key);
    const place = async (key: string, spot: object): Promise<Word> =>
      change(`/api/projects/${key}/place`, spot);
    expect(await order()).toEqual(['HARB', 'ANCH', 'BUOY']);
    const first = await place('BUOY', { before: 'HARB' });
    expect(await order()).toEqual(['BUOY', 'HARB', 'ANCH']);
    expect((await undo(first)).status).toBe(200);
    expect(await order()).toEqual(['HARB', 'ANCH', 'BUOY']);
    expect((await undo(first)).status).toBe(409);

    const second = await place('BUOY', { before: 'HARB' });
    await claude.use('save_project', { project: 'BUOY', position: 2 });
    await claude.use('save_project', { project: 'BUOY', position: 1 });
    expect((await undo(second)).status).toBe(409);
    expect(await order()).toEqual(['BUOY', 'HARB', 'ANCH']);
    const third = await place('BUOY', { after: 'ANCH' });
    await owner.send('PATCH', '/api/projects/BUOY', { archived: true });
    expect((await undo(third)).status).toBe(409);
    expect(await place('HARB', { before: 'ANCH' })).toBeNull();
  });

  it('sets the earlier date and group of a milestone', async () => {
    const make = async (body: unknown): Promise<number> => {
      const answer = await owner.post('/api/projects/HARB/milestones', body);
      return (answer.json() as { milestone: number }).milestone;
    };
    const when = async (number: number): Promise<unknown> => {
      const page = (await owner.get('/api/projects/HARB')).json() as ProjectPage;
      const found = page.milestones.find(({ milestone }) => milestone === number);
      return [found?.target, found?.horizon];
    };
    const dated = await make({ name: 'Dated', target: '2027-02-01' });
    const later = await make({ name: 'Later', horizon: 'later' });
    const path = '/api/projects/HARB/milestones';
    const target = await change(`${path}/${dated}`, { target: '2027-03-01' }, 'PATCH');
    const group = await change(`${path}/${later}`, { horizon: 'now' }, 'PATCH');
    const again = await change(`${path}/${dated}`, { target: '2027-04-01' }, 'PATCH');
    expect((await undo(target)).status).toBe(409);
    expect((await undo(again)).status).toBe(200);
    expect(await when(dated)).toEqual(['2027-03-01', null]);
    expect((await undo(group)).status).toBe(200);
    expect(await when(later)).toEqual([null, 'later']);

    // An edit that changes no date has none, and a value that is the same again is another change.
    expect(await change(`${path}/${later}`, { name: 'Last' }, 'PATCH')).toBeNull();
    const last = await change(`${path}/${later}`, { horizon: 'next' }, 'PATCH');
    await claude.use('save_milestone', { milestone: later, horizon: 'now' });
    await claude.use('save_milestone', { milestone: later, horizon: 'next' });
    expect((await undo(last)).status).toBe(409);
    expect(await when(later)).toEqual([null, 'next']);
  });
});

describe('AC-078: Docket refuses an Undo and changes nothing', () => {
  /** The task is the same after the refusal. */
  async function expectRefused(id: string, token: string | null, status = 409): Promise<void> {
    const before = await read(id);
    const answer = await undo(token);
    expect(answer.status, answer.text).toBe(status);
    expect(await read(id)).toEqual(before);
  }

  it('after 31 seconds, for a second time, and for a text that is none', async () => {
    const id = await waiting();
    const late = await change(`/api/tasks/${id}/state`, { to: 'done' });
    docket.advance(31 * SECOND);
    await expectRefused(id, late);
    await change(`/api/tasks/${id}/state`, { to: 'next' });
    const once = await change(`/api/tasks/${id}/state`, { to: 'later' });
    expect((await undo(once)).status).toBe(200);
    await expectRefused(id, once);
    await expectRefused(id, 'something else', 409);
  });

  it('after another change of the value, also when it is the same again', async () => {
    const id = await owner.task('HARB', 'A task');
    const move = await change(`/api/tasks/${id}/state`, { to: 'later' });
    await claude.use('move_task', { task: id, to: 'next' });
    await claude.use('move_task', { task: id, to: 'later' });
    await expectRefused(id, move);
  });

  it('of a place, when the task left its state and came back', async () => {
    const first = await owner.task('HARB', 'One');
    const second = await owner.task('HARB', 'Two');
    const token = await change(`/api/tasks/${second}/place`, { before: first });
    const { claim_id } = (await claude.use('start_task', { task: second })).data;
    const back = { claim_id, to: 'next', note: 'I stop' };
    expect(code(await claude.use('release_task', back))).toBe('ok');
    expect((await read(second)).state).toBe('next');
    await expectRefused(second, token);
  });

  it('of a place, when another project has the key now', async () => {
    await owner.project('Anchor', 'ANCH');
    const token = await change('/api/projects/ANCH/place', { before: 'HARB' });
    expect((await owner.send('DELETE', '/api/projects/ANCH', { key: 'ANCH' })).status).toBe(200);
    await owner.project('Another', 'ANCH');
    const order = async (): Promise<string[]> =>
      ((await owner.get('/api/projects')).json() as ProjectList).projects.map(({ key }) => key);
    const before = await order();
    expect((await undo(token)).status).toBe(409);
    expect(await order()).toEqual(before);
  });

  it('with the key of an agent', async () => {
    const id = await waiting();
    const token = await change(`/api/tasks/${id}/state`, { to: 'done' });
    const { key } = await owner.key('Third');
    const answer = await docket.call('/api/undo', {
      method: 'POST',
      body: { undo: token },
      host: new URL(owner.origin).host,
      headers: { authorization: `Bearer ${key}`, origin: owner.origin },
    });
    expect(answer.status).toBe(401);
    expect((await read(id)).state).toBe('done');
  });

  it('when an agent has the task now', async () => {
    const id = await owner.task('HARB', 'A task');
    const token = await change(`/api/tasks/${id}/state`, { to: 'doing' });
    expect(code(await claude.use('start_task', { task: id }))).toBe('ok');
    await expectRefused(id, token);
    expect((await read(id)).holder).not.toBeNull();
  });

  it('when the pull requests changed since the move', async () => {
    const id = await waiting();
    const token = await change(`/api/tasks/${id}/state`, { to: 'later' });
    const changes = { pull_requests: [] };
    expect(code(await claude.use('update_task', { task: id, changes }))).toBe('ok');
    await expectRefused(id, token);
  });

  it('when the task is deleted', async () => {
    const id = await waiting();
    const token = await change(`/api/tasks/${id}/state`, { to: 'done' });
    await owner.send('DELETE', `/api/tasks/${id}`);
    expect((await undo(token)).status).toBe(409);
  });
});

describe('AC-078: there is no Undo', () => {
  it('after an edit of the value, and an edit of another one says nothing about it', async () => {
    const id = await owner.task('HARB', 'A task');
    const edit = async (changes: object): Promise<unknown> =>
      (await owner.send('PATCH', `/api/tasks/${id}`, { version: 1, changes })).json();
    expect(await edit({ due: '2027-01-06' })).toHaveProperty('undo', null);
    expect(await edit({ title: 'Another' })).not.toHaveProperty('undo');
    expect((await owner.send('DELETE', `/api/tasks/${id}`)).json()).toEqual({ undo: null });
  });

  it('after a move that ended a claim', async () => {
    const id = await owner.task('HARB', 'A task');
    await claude.use('start_task', { task: id });
    expect(await change(`/api/tasks/${id}/state`, { to: 'done' })).toBeNull();
  });

  it('after no change', async () => {
    const id = await owner.task('HARB', 'A task');
    const other = await owner.task('HARB', 'Another');
    expect(await change(`/api/tasks/${id}/state`, { to: 'next' })).toBeNull();
    expect(await change(`/api/tasks/${id}/place`, { before: other })).toBeNull();
  });
});

it('AC-078: a task that became startable through the completion stays with its agent', async () => {
  const blocker = await waiting('First');
  const id = await owner.task('HARB', 'Second');
  await claude.use('update_task', { task: id, changes: { blocked_by: [blocker] } });
  const token = await change(`/api/tasks/${blocker}/state`, { to: 'done' });
  expect(code(await claude.use('start_task', { task: id }))).toBe('ok');
  expect((await undo(token)).status).toBe(200);
  expect(await read(id)).toMatchObject({ state: 'doing', blocked: true });
  expect((await read(id)).holder).not.toBeNull();
});
