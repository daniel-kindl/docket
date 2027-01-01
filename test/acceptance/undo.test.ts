// Slice 35: the owner takes the last change back (SPEC.md, R-078).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectPage, Task, Undo } from '../../src/shared/schemas.ts';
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
  ['a move on the board', 'column', { column: 'completed' }],
] as const;

describe('AC-078: Undo of the move of a task that waits for its merge', () => {
  it.each(MOVES)('after %s brings the wait back', async (_, action, body) => {
    const id = await waiting();
    const before = await read(id);
    docket.advance(20);
    const token = await change(`/api/tasks/${id}/${action}`, body);
    expect(await read(id)).toMatchObject({ waits_for_merge: false });
    expect((await read(id)).category).not.toBe('active');
    docket.advance(29 * SECOND);
    expect((await undo(token)).status).toBe(200);

    const after = await read(id);
    const { category, since, notes, images, pull_requests } = before;
    expect(after).toMatchObject({
      category,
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
      change: { field: 'category', old: moved?.change?.new, new: 'active' },
    });
    expect(moved).toMatchObject({ by: { kind: 'owner' }, change: { old: 'active' } });

    github.set(PULL, { state: 'MERGED' });
    await github.round(docket);
    await expect.poll(async () => (await read(id)).category).toBe('completed');
    expect((await read(id)).completion?.by).toEqual({ kind: 'system' });
  });

  it('a merge during the move does not complete it', async () => {
    const id = await waiting();
    await change(`/api/tasks/${id}/state`, { to: 'later' });
    github.set(PULL, { state: 'MERGED' });
    await github.round(docket);
    expect((await read(id)).category).toBe('backlog');
  });
});

describe('AC-078: Undo of another change', () => {
  it('sets the earlier category, status and place among the returned tasks', async () => {
    const id = await owner.task('HARB', 'A task');
    const status = await owner.post('/api/projects/HARB/statuses', {
      name: 'Soon',
      category: 'ready',
    });
    const { status: number } = status.json() as { status: number };
    const first = await change(`/api/tasks/${id}/column`, { column: number });
    const { since } = await read(id);
    docket.advance(SECOND);
    const second = await change(`/api/tasks/${id}/state`, { to: 'doing' });
    expect((await undo(second)).status).toBe(200);
    expect(await read(id)).toMatchObject({ category: 'ready', status: { name: 'Soon' }, since });
    // Another change of the place came after this one.
    expect((await undo(first)).status).toBe(409);
  });

  it('sets the earlier status inside of a category', async () => {
    const id = await owner.task('HARB', 'A task');
    const status = await owner.post('/api/projects/HARB/statuses', {
      name: 'Soon',
      category: 'ready',
    });
    const { status: number } = status.json() as { status: number };
    const token = await change(`/api/tasks/${id}/column`, { column: number });
    expect((await undo(token)).status).toBe(200);
    expect((await read(id)).status.name).toBe('Ready');
  });

  it('names the status when the category stays', async () => {
    const id = await owner.task('HARB', 'A task');
    await owner.post('/api/projects/HARB/statuses', { name: 'Shipped', category: 'completed' });
    const { statuses } = (await owner.get('/api/projects/HARB')).json() as ProjectPage;
    const shipped = statuses.find(({ name }) => name === 'Shipped')?.status;
    await change(`/api/tasks/${id}/state`, { to: 'done' });
    const moved = await owner.post(`/api/tasks/${id}/column`, { column: shipped });
    expect(moved.json()).toMatchObject({ undo: { text: `${id} moved to Shipped` } });
  });

  it('sets the earlier priority and due date of a task', async () => {
    const id = await owner.task('HARB', 'A task', '', { priority: 'low', due: '2027-01-10' });
    const priority = await change(`/api/tasks/${id}/group`, { group: 'priority', to: 'urgent' });
    const due = await change('/api/calendar/move', { kind: 'due', task: id, date: '2027-01-20' });
    expect(await read(id)).toMatchObject({ priority: 'urgent', due: '2027-01-20' });
    // Each one takes back its own change only.
    expect((await undo(priority)).status).toBe(200);
    expect(await read(id)).toMatchObject({ priority: 'low', due: '2027-01-20' });
    expect((await undo(due)).status).toBe(200);
    expect(await read(id)).toMatchObject({ priority: 'low', due: '2027-01-10' });
    expect((await read(id)).activity.slice(0, 2)).toMatchObject([
      { by: { kind: 'owner' }, change: { field: 'due', old: '2027-01-20', new: '2027-01-10' } },
      { by: { kind: 'owner' }, change: { field: 'priority', old: 'urgent', new: 'low' } },
    ]);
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
    const drag = { kind: 'target', milestone: dated, date: '2027-04-01' };
    const calendar = await change('/api/calendar/move', drag);
    expect((await undo(target)).status).toBe(409);
    expect((await undo(calendar)).status).toBe(200);
    expect(await when(dated)).toEqual(['2027-03-01', null]);
    expect((await undo(group)).status).toBe(200);
    expect(await when(later)).toEqual([null, 'later']);

    // An edit that changes no date has none, and a value that is the same again is another change.
    expect(await change(`${path}/${later}`, { name: 'Last' }, 'PATCH')).toBeNull();
    const again = await change(`${path}/${later}`, { horizon: 'next' }, 'PATCH');
    await claude.use('save_milestone', { milestone: later, horizon: 'now' });
    await claude.use('save_milestone', { milestone: later, horizon: 'next' });
    expect((await undo(again)).status).toBe(409);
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
    await change(`/api/tasks/${id}/column`, { column: 'ready' });
    const once = await change(`/api/tasks/${id}/state`, { to: 'later' });
    expect((await undo(once)).status).toBe(200);
    await expectRefused(id, once);
    await expectRefused(id, 'something else', 409);
  });

  it('after another change of the value, also when it is the same again', async () => {
    const id = await owner.task('HARB', 'A task', '', { priority: 'low' });
    const token = await change(`/api/tasks/${id}/group`, { group: 'priority', to: 'high' });
    await claude.use('update_task', { task: id, changes: { priority: 'urgent' } });
    await claude.use('update_task', { task: id, changes: { priority: 'high' } });
    await expectRefused(id, token);
    const move = await change(`/api/tasks/${id}/state`, { to: 'later' });
    await claude.use('move_task', { task: id, to: 'ready' });
    await claude.use('move_task', { task: id, to: 'backlog' });
    await expectRefused(id, move);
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
    expect((await read(id)).category).toBe('completed');
  });

  it('when an agent has the task now', async () => {
    const id = await owner.task('HARB', 'A task');
    const token = await change(`/api/tasks/${id}/state`, { to: 'doing' });
    expect(code(await claude.use('start_task', { task: id }))).toBe('ok');
    await expectRefused(id, token);
    expect((await read(id)).holder).not.toBeNull();
  });

  it('when an agent has the task now, also after a change of the status alone', async () => {
    const id = await owner.task('HARB', 'A task');
    const input = { name: 'Playtest', category: 'active' };
    const { status } = (await owner.post('/api/projects/HARB/statuses', input)).json() as {
      status: number;
    };
    await owner.post(`/api/tasks/${id}/state`, { to: 'doing' });
    const token = await change(`/api/tasks/${id}/column`, { column: status });
    expect(token).not.toBeNull();
    expect(code(await claude.use('start_task', { task: id }))).toBe('ok');
    await expectRefused(id, token);
    // While the agent has it, a change of the status alone has no Undo either.
    const { statuses } = (await owner.get('/api/projects/HARB')).json() as ProjectPage;
    const first = statuses.find(({ category }) => category === 'active')?.status;
    expect(await change(`/api/tasks/${id}/column`, { column: first })).toBeNull();
    expect((await read(id)).holder).not.toBeNull();
  });

  it('when the earlier status is gone', async () => {
    const id = await owner.task('HARB', 'A task');
    const status = await owner.post('/api/projects/HARB/statuses', {
      name: 'Soon',
      category: 'ready',
    });
    const { status: number } = status.json() as { status: number };
    await owner.post(`/api/tasks/${id}/column`, { column: number });
    const token = await change(`/api/tasks/${id}/state`, { to: 'done' });
    const gone = await owner.send('DELETE', `/api/projects/HARB/statuses/${number}`);
    expect(gone.json()).toEqual({ undo: null });
    await expectRefused(id, token);
  });

  it('when the pull requests changed since the move', async () => {
    const id = await waiting();
    const token = await change(`/api/tasks/${id}/column`, { column: 'backlog' });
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

  it('after a change of several tasks, and after no change', async () => {
    const ids = [await owner.task('HARB', 'One'), await owner.task('HARB', 'Two')];
    const answer = await owner.post('/api/tasks/changes', {
      tasks: ids,
      changes: { column: 'backlog' },
    });
    expect(answer.json()).toMatchObject({ undo: null });
    const same = { group: 'priority', to: 'normal' };
    expect(await change(`/api/tasks/${ids[0]}/group`, same)).toBeNull();
  });
});

it('AC-078: a task that became startable through the completion stays with its agent', async () => {
  const blocker = await waiting('First');
  const id = await owner.task('HARB', 'Second');
  await claude.use('update_task', { task: id, changes: { blocked_by: [blocker] } });
  const token = await change(`/api/tasks/${blocker}/state`, { to: 'done' });
  expect(code(await claude.use('start_task', { task: id }))).toBe('ok');
  expect((await undo(token)).status).toBe(200);
  expect(await read(id)).toMatchObject({ category: 'active', blocked: true });
  expect((await read(id)).holder).not.toBeNull();
});
