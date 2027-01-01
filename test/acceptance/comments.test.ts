// Slice 6: the owner and agents comment on a task.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { approve, code, finish, submit, takeOver } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const OWNER = { kind: 'owner' };

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function read(id: string): Promise<unknown> {
  return (await owner.get(`/api/tasks/${id}`)).json();
}

async function comment(task: string, text: string): Promise<number> {
  const answer = await owner.post(`/api/tasks/${task}/comments`, { text });
  expect(answer.status).toBe(201);
  return (answer.json() as { comment: number }).comment;
}

describe('a comment', () => {
  it('by both sides is on the page and in the answers, with its actor', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    const first = await claude.use('comment', { task: id, text: 'With a claim', claim_id: claim });
    expect(first.data).toMatchObject({ task: id, category: 'active' });
    expect(first.data.comment).toEqual(expect.any(Number));
    expect(first.data.next).not.toBe('');
    docket.advance(1);
    await comment(id, 'By the **owner**');
    docket.advance(121);
    const { claim_id: second } = (await takeOver(claude, id)).data;
    await claude.use('comment', { task: id, text: 'With the next claim', claim_id: second });
    docket.advance(1);
    await codex.use('comment', { task: id, text: 'Without a claim' });

    const newest = [
      { text: 'Without a claim', by: { kind: 'agent', name: 'Codex' } },
      { text: 'With the next claim', by: { kind: 'agent', name: 'Claude', claim: 2 } },
      { text: 'By the **owner**', by: OWNER, at: '2027-01-04T09:01:00.000Z' },
      { text: 'With a claim', by: { kind: 'agent', name: 'Claude', claim: 1 } },
    ];
    const { data } = await codex.use('get_task', { task: id });
    expect(data.comments).toMatchObject(newest);
    expect(data.comments[0]?.by).toEqual({ kind: 'agent', name: 'Codex' });
    expect(data.comments_left_out).toBe(0);
    expect(await read(id)).toMatchObject({
      comments: newest.toReversed(),
      activity: [
        { text: 'Commented', by: { name: 'Codex' } },
        { text: 'Commented', by: { claim: 2 } },
        { text: 'Took the task over' },
        { text: 'Commented', by: OWNER },
        { text: 'Commented', by: { claim: 1 } },
        {},
        {},
      ],
    });
    const { comments, activity } = (await read(id)) as {
      comments: { number: number }[];
      activity: { comment: number | null }[];
    };
    const [one, two, three, four] = comments.map(({ number }) => number);
    expect(activity.map((entry) => entry.comment)).toEqual([
      four,
      three,
      null,
      two,
      one,
      null,
      null,
    ]);
    expect(docket.log).toMatch(/"claim":2,"action":"comment","id":"HARB-1","result":"ok"/);
    expect(docket.log).toMatch(/"actor":"owner","action":"comment","id":"HARB-1","result":"ok"/);
    expect(docket.log).not.toContain('With a claim');
  });

  it('is possible in each category, and changes neither the task nor its hand-over', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    await submit(claude, claim);
    await approve(codex, id);
    await finish(claude, claim);
    for (const category of ['done', 'completed']) {
      expect((await codex.use('comment', { task: id, text: 'Later' })).data).toMatchObject({
        category,
      });
      await comment(id, 'Later too');
      expect(await read(id)).toMatchObject({
        category,
        version: 1,
        handover: { summary: 'It works.' },
      });
      await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
    }
    const other = await owner.task('HARB', 'Cancelled');
    await owner.post(`/api/tasks/${other}/cancel`);
    expect(code(await codex.use('comment', { task: other, text: 'Why?' }))).toBe('ok');
    expect(await read(other)).toMatchObject({ category: 'cancelled' });
  });

  it('needs a text of at most 30,000 characters', async () => {
    const id = await owner.task('HARB', 'A task');
    for (const text of ['', ' \n ', 'x'.repeat(30_001)]) {
      expect(code(await claude.use('comment', { task: id, text }))).toBe('invalid_input');
      expect((await owner.post(`/api/tasks/${id}/comments`, { text })).status).toBe(400);
    }
    expect(code(await claude.use('comment', { task: 'HARB-9', text: 'x' }))).toBe('not_found');
    expect((await owner.post('/api/tasks/HARB-9/comments', { text: 'x' })).status).toBe(404);
    expect(await read(id)).toMatchObject({ comments: [] });
  });

  it('AC-016 in part: is saved once with a request_id', async () => {
    const id = await owner.task('HARB', 'A task');
    const input = { task: id, text: 'Once', request_id: 'r' };
    const first = await claude.use('comment', input);
    expect((await claude.use('comment', input)).data).toEqual(first.data);
    expect(code(await claude.use('comment', { ...input, text: 'Other' }))).toBe(
      'request_id_reused',
    );
    expect(await read(id)).toMatchObject({ comments: [{ text: 'Once' }] });
  });

  it('AC-020 and AC-021 in part: keeps the claim of its own task alive only', async () => {
    const one = await owner.task('HARB', 'One');
    const two = await owner.task('HARB', 'Two');
    const { claim_id: claim } = (await claude.use('start_task', { task: one })).data;
    await codex.use('start_task', { task: two });
    docket.advance(100);
    const wrong = await claude.use('comment', { task: two, text: 'x', claim_id: claim });
    expect(code(wrong)).toBe('claim_ended');
    docket.advance(20);
    for (const id of [one, two]) {
      expect(await read(id)).toMatchObject({ stale: true, comments: [] });
    }
    const input = { task: one, text: 'x', claim_id: claim, request_id: 'r' };
    expect(code(await claude.use('comment', input))).toBe('ok');
    docket.advance(100);
    expect(await read(one)).toMatchObject({ stale: false });
    // Neither a repeated call nor one without the claim is activity.
    await claude.use('comment', input);
    await claude.use('comment', { task: one, text: 'y' });
    docket.advance(20);
    expect(await read(one)).toMatchObject({ stale: true });
  });

  it('AC-042 in part: tells the open pages', async () => {
    const id = await owner.task('HARB', 'A task');
    const live = await owner.live();
    const count = (): number => live.text().split('changed').length;
    const before = count();
    await claude.use('comment', { task: id, text: 'x' });
    await expect.poll(count, { timeout: 2_000 }).toBeGreaterThan(before);
    live.close();
  });
});

describe('AC-015 in part: many and long comments', () => {
  it('stay under the limit, and the cursors return each text once', async () => {
    const id = await owner.task('HARB', 'A task');
    for (let number = 1; number <= 500; number++) {
      await comment(id, `Comment ${number}`);
    }
    // Each quote needs two characters, and an emoji is not cut in the middle.
    const long = `${'"'.repeat(14_000)}${'\u{1F600}'.repeat(8_000)}`;
    await comment(id, long);
    await comment(id, 'The last one');
    let answer = await codex.use('get_task', { task: id });
    expect(answer.data.comments_left_out).toBeGreaterThan(400);
    const texts = new Map<number, string>();
    const order: number[] = [];
    let left = Infinity;
    for (let count = 0; ; count++) {
      expect(count).toBeLessThan(30);
      expect(JSON.stringify(answer.data).length).toBeLessThanOrEqual(20_000);
      expect(answer.data.comments_left_out).toBeLessThanOrEqual(left);
      left = answer.data.comments_left_out;
      for (const { number, text, from = 0 } of answer.data.comments) {
        expect(from).toBe((texts.get(number) ?? '').length);
        expect(text.isWellFormed()).toBe(true);
        if (!order.includes(number)) {
          order.push(number);
        }
        texts.set(number, (texts.get(number) ?? '') + text);
      }
      const { cursor } = answer.data;
      if (cursor === null) {
        break;
      }
      answer = await codex.use('get_task', { task: id, cursor });
      expect(code(answer)).toBe('ok');
    }
    expect(left).toBe(0);
    expect(order).toEqual(order.toSorted((a, b) => b - a));
    expect([...texts.values()]).toEqual([
      'The last one',
      long,
      ...Array.from({ length: 500 }, (_, index) => `Comment ${500 - index}`),
    ]);
  }, 60_000);

  it('do not hide the claim_id of the first answer', async () => {
    const id = await owner.task('HARB', 'A task', '"'.repeat(5_000));
    await comment(id, '"'.repeat(30_000));
    const { data } = await claude.use('next_task');
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(20_000);
    expect(data.claim_id).toEqual(expect.any(String));
    expect(data.cursor).toEqual(expect.any(String));
  });
});

describe('AC-006 in part: the deletion of a comment', () => {
  it('removes its text, and leaves who deleted what and when', async () => {
    const marker = 'zzmarkerzz';
    const id = await owner.task('HARB', 'A task');
    const { comment: number } = (
      await claude.use('comment', { task: id, text: marker, request_id: 'r' })
    ).data;
    await comment(id, 'Stays');
    docket.advance(1);
    expect((await owner.send('DELETE', `/api/comments/${number}`)).status).toBe(200);
    expect(docket.storedBytes()).not.toContain(marker);
    expect(docket.log).not.toContain(marker);
    expect((await owner.send('DELETE', `/api/comments/${number}`)).status).toBe(404);
    expect(docket.log).toMatch(/"actor":"owner","action":"delete_comment","id":"HARB-1"/);
    const again = await claude.use('comment', { task: id, text: marker, request_id: 'r' });
    expect(again.data).toMatchObject({ comment: number });
    expect(await read(id)).toMatchObject({
      comments: [{ text: 'Stays' }],
      activity: [
        { by: OWNER, at: '2027-01-04T09:01:00.000Z', text: 'Deleted a comment' },
        { by: OWNER, text: 'Commented' },
        { text: 'Created in Ready' },
      ],
    });
    // The project lists deleted tasks only.
    expect((await owner.get('/api/projects/HARB')).json()).toMatchObject({ deleted: [] });
  });

  it('comes with the deletion of the task', async () => {
    const marker = 'zzmarkerzz';
    const id = await owner.task('HARB', 'A task');
    const number = await comment(id, 'First');
    await comment(id, marker);
    await owner.send('DELETE', `/api/comments/${number}`);
    expect((await owner.send('DELETE', `/api/tasks/${id}`)).status).toBe(200);
    expect(docket.storedBytes()).not.toContain(marker);
  });
});
