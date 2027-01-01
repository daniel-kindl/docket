// Slice 5: edits with a version, the checklist, the history, long answers and the deletion.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Item, type Owner } from '../support/docket.ts';
import { approve, code, finish, submit } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

const CLAUDE = { kind: 'agent', name: 'Claude' };
const CODEX = { kind: 'agent', name: 'Codex' };
const OWNER = { kind: 'owner' };

async function open(options: { database?: string; statements?: string } = {}): Promise<void> {
  docket = await Docket.start(options);
  owner = await docket.login();
}

beforeEach(async () => {
  await open();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function read(path: string): Promise<unknown> {
  return (await owner.get(path)).json();
}

async function edit(id: string, changes: unknown, version?: number): Promise<Answer> {
  return owner.send('PATCH', `/api/tasks/${id}`, { changes, version });
}

async function checklist(id: string): Promise<Item[]> {
  return (await codex.use('get_task', { task: id })).data.checklist;
}

describe('update_task', () => {
  it('replaces the items when the same checklist comes again without IDs', async () => {
    const id = await owner.task('HARB', 'A task');
    const changes = { checklist: [{ text: 'Read' }] };
    await claude.use('update_task', { task: id, version: 1, changes });
    await edit(id, { checklist: [{ id: 1, text: 'Read', done: true }] }, 2);
    const mixed = { checklist: [{ text: 'Read' }, { text: 'Verify' }] };
    const again = await claude.use('update_task', { task: id, version: 3, changes: mixed });
    expect(again.data).toMatchObject({ version: 4 });
    expect(await checklist(id)).toEqual([
      { id: 2, text: 'Read', done: false },
      { id: 3, text: 'Verify', done: false },
    ]);
    await claude.use('update_task', { task: id, version: 4, changes: mixed });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      version: 5,
      checklist: [{ id: 4 }, { id: 5 }],
      activity: [
        {
          change: {
            field: 'checklist',
            old: '2. [ ] Read\n3. [ ] Verify',
            new: '4. [ ] Read\n5. [ ] Verify',
          },
        },
        { change: { old: '[x] Read', new: '[ ] Read\n[ ] Verify' } },
        {},
        {},
        {},
      ],
    });
  });

  it('gives rewritten items new IDs, also when the list looks the same', async () => {
    const checklist = [{ text: 'A' }, { text: 'B' }];
    await claude.use('create_tasks', { tasks: [{ project: 'HARB', title: 'T', checklist }] });
    const id = 'HARB-1';
    const swapped = [
      { id: 2, text: 'A' },
      { id: 1, text: 'B' },
    ];
    const edited = { task: id, version: 1, changes: { checklist: swapped } };
    expect((await claude.use('update_task', edited)).data).toMatchObject({ version: 2 });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      checklist: [
        { id: 3, text: 'A' },
        { id: 4, text: 'B' },
      ],
      activity: [{ change: { field: 'checklist' } }, {}],
    });
    await owner.post(`/api/tasks/${id}/state`, { to: 'next' });
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    const tick = { claim_id: claim, tick: [1] };
    expect(code(await claude.use('log_progress', tick))).toBe('invalid_input');
  });

  it('counts the done items, and keeps an equal link once', async () => {
    const id = await owner.task('HARB', 'A task');
    const link = { url: 'https://example.com', label: 'Chart' };
    const items = [{ text: 'A', done: true }, { text: 'B' }];
    await edit(id, { links: [link, link, { ...link, label: 'Other' }], checklist: items }, 1);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      links: [link, { ...link, label: 'Other' }],
      checked: { done: 1, total: 2 },
    });
  });

  it('accepts each stored label again', async () => {
    const id = await owner.task('HARB', 'A task');
    const add = async (labels: string[]): Promise<string> =>
      code(await claude.use('update_task', { task: id, changes: { labels } }));
    // The last letter has two characters in the stored form, and one before.
    expect(await add([`${'\u0915'.repeat(39)}\u0958`])).toBe('invalid_input');
    expect(await add([`${'\u0915'.repeat(38)}\u0958`])).toBe('ok');
    // The last letter has one character in the stored form, and two before.
    expect(await add([`${'c'.repeat(39)}c\u030c`])).toBe('ok');
    const { labels } = (await claude.use('get_task', { task: id })).data;
    expect(labels).toEqual([`${'c'.repeat(39)}\u010d`]);
    expect(await add([...labels, 'more'])).toBe('ok');
  });

  it('refuses an address with a space, and keeps links with another name apart', async () => {
    const id = await owner.task('HARB', 'A task');
    const url = 'https://example.com/b';
    const changes = { links: [{ url: `https://example.com/a: ${url}` }] };
    expect(code(await claude.use('update_task', { task: id, changes }))).toBe('invalid_input');
    const links = [{ url }, { url, label: 'https://example.com/a' }];
    await claude.use('update_task', { task: id, changes: { links } });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      links,
      activity: [{ change: { old: '', new: `${url}\nhttps://example.com/a: ${url}` } }, {}],
    });
  });

  it('shows both categories of each move', async () => {
    const id = await owner.task('HARB', 'A task');
    const changesNow = async (): Promise<unknown[]> => {
      const { activity } = (await read(`/api/tasks/${id}`)) as {
        activity: { text: string; change: { old: string; new: string } | null }[];
      };
      return activity.flatMap(({ text, change }) =>
        change === null ? [] : [`${text}: ${change.old} ${change.new}`],
      );
    };
    const start = async (): Promise<unknown> => {
      docket.advance(1);
      const { data } = await claude.use('start_task', { task: id });
      docket.advance(1);
      return data.claim_id;
    };
    await claude.use('release_task', { claim_id: await start(), note: 'Stop' });
    await claude.use('ask_owner', { claim_id: await start(), question: 'Which?' });
    await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'This' });
    const claim = await start();
    for (const submission of [1, 2]) {
      await claude.use('submit_for_review', { claim_id: claim, revision: `r${submission}` });
      docket.advance(1);
    }
    const review = { task: id, submission: 2, reviewer: 'Codex', outcome: 'approve' };
    await codex.use('record_review', review);
    const texts = { summary: 'S', how_to_check: 'H', ui_change: false };
    expect(code(await claude.use('finish_task', { claim_id: claim, ...texts }))).toBe('ok');
    expect(await changesNow()).toEqual([
      'Handed the task over: review done',
      'Submission 1: active review',
      'Started the work: ready active',
      'Asked you: active ready',
      'Started the work: ready active',
      'Gave the task back: active ready',
      'Started the work: ready active',
    ]);
  });

  it('shows one move for two submissions at the same time', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    await submit(claude, claim);
    await submit(claude, claim);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      activity: [
        { text: 'Submission 2', change: null },
        { text: 'Submission 1', change: { old: 'active', new: 'review' } },
        {},
        {},
      ],
    });
  });

  it('keeps one spelling of a label with any letters', async () => {
    const labels = [['\u010cas'], ['\u010das', 'C\u030cAS'], ['c\u030cas']];
    const tasks = labels.map((names) => ({ project: 'HARB', title: 'T', labels: names }));
    await claude.use('create_tasks', { tasks });
    for (const id of ['HARB-1', 'HARB-2', 'HARB-3']) {
      expect(await read(`/api/tasks/${id}`)).toMatchObject({ labels: ['\u010cas'] });
    }
  });

  it('refuses a label with a comma, because the form of the owner separates labels with it', async () => {
    const id = await owner.task('HARB', 'A task');
    const labels = ['red, blue'];
    const refused = await claude.use('update_task', { task: id, changes: { labels } });
    expect(code(refused)).toBe('invalid_input');
    expect(refused.data.error.message).toContain('comma');
    const tasks = [{ project: 'HARB', title: 'T', labels }];
    expect(code(await claude.use('create_tasks', { tasks }))).toBe('invalid_input');
  });

  it('sets, keeps and clears fields', async () => {
    const id = await owner.task('HARB', 'Old', 'Old text', { priority: 'high', due: '2027-01-31' });
    const updated = await claude.use('update_task', {
      task: id,
      version: 1,
      changes: { title: 'New', labels: ['map'], links: [{ url: 'https://example.com' }] },
    });
    expect(updated.data).toMatchObject({ task: id, version: 2, category: 'ready' });
    expect((await claude.use('get_task', { task: id })).data).toMatchObject({
      task: { title: 'New', description: 'Old text', priority: 'high', due: '2027-01-31' },
      labels: ['map'],
    });
    const cleared = await claude.use('update_task', {
      task: id,
      version: 2,
      changes: { description: null, priority: null, due: null, labels: null, links: null },
    });
    expect(cleared.data.version).toBe(3);
    expect((await claude.use('get_task', { task: id })).data).toMatchObject({
      task: { title: 'New', description: '', priority: 'normal', due: null },
      labels: [],
      links: [],
    });
  });

  it('refuses what is not complete or not allowed', async () => {
    const id = await owner.task('HARB', 'A task');
    const other = await owner.task('HARB', 'Other');
    const { claim_id: claim } = (await claude.use('start_task', { task: other })).data;
    const tries: [Record<string, unknown>, string][] = [
      [{ changes: {} }, 'invalid_input'],
      [{ changes: { title: null }, version: 1 }, 'invalid_input'],
      [{ changes: { title: 'No version' } }, 'invalid_input'],
      [{ changes: { description: 'No version' } }, 'invalid_input'],
      [{ changes: { checklist: [] } }, 'invalid_input'],
      [{ changes: { project: 'DOCK' } }, 'invalid_input'],
      [{ changes: { category: 'done' } }, 'invalid_input'],
      [{ changes: { priority: 'low' }, claim_id: claim }, 'claim_ended'],
      [{ changes: { blocked_by: ['HARB-9'] } }, 'not_found'],
    ];
    for (const [input, expected] of tries) {
      expect(code(await claude.use('update_task', { task: id, ...input }))).toBe(expected);
    }
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ version: 1, activity: [{}] });
  });

  it('AC-021 in part: keeps the claim alive with the claim_id only', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('next_task')).data;
    docket.advance(100);
    const change = { task: id, changes: { priority: 'low' } };
    expect(code(await claude.use('update_task', { ...change, claim_id: claim }))).toBe('ok');
    docket.advance(100);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ stale: false });
    await claude.use('update_task', { task: id, changes: { priority: 'high' } });
    docket.advance(20);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ stale: true });
  });

  it('R-064: is possible for an agent in a finished task', async () => {
    const id = await owner.task('HARB', 'A task');
    await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
    const change = { task: id, changes: { priority: 'low' } };
    expect(code(await claude.use('update_task', change))).toBe('ok');
    expect((await edit(id, { priority: 'high' })).status).toBe(200);
  });
});

describe('AC-017: two edits of the same version', () => {
  it('R-083: names who wrote the checklist, and not who ticked it', async () => {
    const id = await owner.task('HARB', 'A task');
    await edit(id, { checklist: [{ text: 'One' }, { text: 'Two' }] }, 1);
    const claim = (await claude.use('start_task', { task: id })).data.claim_id;
    await claude.use('log_progress', { claim_id: claim, tick: [2] });
    expect((await edit(id, { title: 'Late' }, 1)).json()).toMatchObject({
      error: { current: { version: 3, changed_by: { checklist: { kind: 'owner' } } } },
    });
  });

  it('end with one saved and one refused, which gets the current text', async () => {
    const id = await owner.task('HARB', 'A task', 'First');
    expect((await edit(id, { description: 'By the owner' }, 1)).status).toBe(200);
    const late = await claude.use('update_task', {
      task: id,
      version: 1,
      changes: { description: 'By the agent', priority: 'low' },
    });
    expect(late.data.error).toMatchObject({
      code: 'version_conflict',
      current: {
        version: 2,
        title: 'A task',
        description: 'By the owner',
        checklist: [],
        changed_by: { title: { kind: 'owner' }, description: { kind: 'owner' } },
      },
    });
    expect(await read(`/api/tasks/${id}`)).toMatchObject({
      description: 'By the owner',
      priority: 'normal',
    });

    const change = { task: id, version: 2, changes: { description: 'By the agent' } };
    expect(code(await claude.use('update_task', change))).toBe('ok');
    const refused = await edit(id, { title: 'Late' }, 2);
    expect(refused.status).toBe(409);
    expect(refused.json()).toMatchObject({
      error: {
        code: 'version_conflict',
        current: {
          version: 3,
          description: 'By the agent',
          changed_by: { title: { kind: 'owner' }, description: { kind: 'agent', name: 'Claude' } },
        },
      },
    });
    // A field without a version is not affected.
    expect((await edit(id, { due: '2027-02-01' })).status).toBe(200);
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ version: 3 });
  });

  it('do not mix up the items of a checklist', async () => {
    const id = await owner.task('HARB', 'A task');
    await edit(id, { checklist: [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }] }, 1);
    const { claim_id: claim } = (await claude.use('next_task')).data;
    expect(await checklist(id)).toMatchObject([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect((await claude.use('log_progress', { claim_id: claim, tick: [2] })).data.version).toBe(3);

    // The owner did not see the tick, so the edit is refused and the tick stays.
    const items = [
      { id: 3, text: 'Three' },
      { id: 2, text: 'Two, but better' },
      { id: 1, text: 'One' },
    ];
    expect((await edit(id, { checklist: items }, 2)).status).toBe(409);
    expect((await edit(id, { checklist: items }, 3)).status).toBe(200);
    expect(await checklist(id)).toEqual([
      { id: 3, text: 'Three', done: false },
      { id: 4, text: 'Two, but better', done: false },
      { id: 1, text: 'One', done: false },
    ]);

    const tick = async (tick: number[]): Promise<string> =>
      code(await claude.use('log_progress', { claim_id: claim, note: 'N', tick }));
    expect(await tick([2])).toBe('invalid_input');
    expect(await tick([1, 2])).toBe('invalid_input');
    expect(await tick([1])).toBe('ok');
    expect(await checklist(id)).toMatchObject([
      { id: 3, done: false },
      { id: 4, done: false },
      { id: 1, done: true },
    ]);
    // A refused tick saves no note.
    expect(await read(`/api/tasks/${id}`)).toMatchObject({ notes: [{ text: 'N' }] });
    expect((await read(`/api/tasks/${id}`)) as { notes: unknown[] }).toHaveProperty(
      'notes.length',
      1,
    );
  });

  it('keep the tick of an item, and refuse a wrong or a repeated ID', async () => {
    const id = await owner.task('HARB', 'A task');
    await edit(id, { checklist: [{ text: 'One', done: true }] }, 1);
    await edit(id, { checklist: [{ id: 1, text: 'One' }, { text: 'Two' }] }, 2);
    const items = [
      { id: 1, text: 'One', done: true },
      { id: 2, text: 'Two', done: false },
    ];
    expect(await checklist(id)).toEqual(items);
    expect((await edit(id, { checklist: [{ id: 7, text: 'One' }] }, 3)).status).toBe(400);
    expect((await edit(id, { checklist: [items[0], items[0]] }, 3)).status).toBe(400);
    expect((await edit(id, { checklist: [{ id: 1, text: 'One', done: false }] }, 3)).status).toBe(
      200,
    );
    // The ID of a removed item is never used again.
    await edit(id, { checklist: [{ id: 1, text: 'One' }, { text: 'Three' }] }, 4);
    expect(await checklist(id)).toMatchObject([{ id: 1, done: false }, { id: 3 }]);
  });
});

it('AC-025 in part: an open item keeps a task from Done, and the error lists all reasons', async () => {
  const id = await owner.task('HARB', 'A task');
  await edit(id, { checklist: [{ text: 'Test on the phone' }] }, 1);
  const { claim_id: claim } = (await claude.use('next_task')).data;
  await submit(claude, claim);
  const all = await claude.use('finish_task', {
    claim_id: claim,
    summary: 'S',
    how_to_check: 'H',
    ui_change: true,
  });
  expect(all.data.error).toMatchObject({ code: 'not_ready_to_finish' });
  expect(all.data.error.message).toMatch(/approval/);
  expect(all.data.error.message).toMatch(/checklist/);
  expect(all.data.error.message).toMatch(/image/);
  await approve(codex, id);
  const open = await finish(claude, claim);
  expect(code(open)).toBe('not_ready_to_finish');
  expect(open.data.error.message).toContain('checklist');
  expect(open.data.error.next).toContain('log_progress');
  await claude.use('log_progress', { claim_id: claim, tick: [1] });
  expect(code(await finish(claude, claim))).toBe('ok');
});

it('AC-007: the history has each change with its actor and both values', async () => {
  const id = await owner.task('HARB', 'Tides', 'Old text');
  const blocker = await owner.task('HARB', 'Blocker');
  docket.advance(1);
  const change = { task: id, version: 1, changes: { description: 'New text' } };
  await claude.use('update_task', change);
  docket.advance(1);
  await codex.use('update_task', { task: id, changes: { due: '2027-02-01' } });
  docket.advance(1);
  await edit(id, { due: '2027-03-01', priority: 'urgent', labels: ['map', 'night'] });
  docket.advance(1);
  await edit(id, { checklist: [{ text: 'One' }, { text: 'Two' }] }, 2);
  docket.advance(1);
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  docket.advance(1);
  await claude.use('log_progress', { claim_id: claim, tick: [2] });
  await claude.use('update_task', { task: id, claim_id: claim, changes: { due: '2027-03-01' } });
  docket.advance(1);
  await claude.use('update_task', {
    task: id,
    claim_id: claim,
    changes: { blocked_by: [blocker] },
  });
  docket.advance(1);
  await claude.use('cancel_task', { task: id, claim_id: claim, reason: 'No use' });
  const entry = (by: object, field: string, old: string, value: string): unknown =>
    expect.objectContaining({ by, change: { field, old, new: value } });
  const { activity } = (await read(`/api/tasks/${id}`)) as { activity: { text: string }[] };
  expect(activity.toReversed()).toEqual([
    expect.objectContaining({ by: OWNER, text: 'Created in Ready' }),
    entry(CLAUDE, 'description', 'Old text', 'New text'),
    entry(CODEX, 'due', '', '2027-02-01'),
    entry(OWNER, 'priority', 'normal', 'urgent'),
    entry(OWNER, 'due', '2027-02-01', '2027-03-01'),
    entry(OWNER, 'labels', '', 'map, night'),
    entry(OWNER, 'checklist', '', '[ ] One\n[ ] Two'),
    entry({ ...CLAUDE, claim: 1 }, 'category', 'ready', 'active'),
    entry({ ...CLAUDE, claim: 1 }, 'checklist', '[ ] One\n[ ] Two', '[ ] One\n[x] Two'),
    entry({ ...CLAUDE, claim: 1 }, 'blocked_by', '', blocker),
    entry({ ...CLAUDE, claim: 1 }, 'category', 'active', 'cancelled'),
  ]);
  expect(activity[0]).toMatchObject({ text: 'Cancelled the task', details: ['No use'] });
  expect(activity.map((line) => line.text)).toContain('Changed the description');
});

describe('AC-015 in part: a long answer', () => {
  it('stays under the limit, and its cursors return the rest once', async () => {
    const quotes = (count: number): string => '"'.repeat(count);
    const items = Array.from({ length: 50 }, (_, index) => ({
      text: `${index} `.padEnd(50, '"'),
    }));
    const links = Array.from({ length: 20 }, (_, index) => ({
      url: `https://example.com/${index}/`.padEnd(1_000, 'a'),
      label: quotes(100),
    }));
    const labels = Array.from({ length: 20 }, (_, index) => `${index} `.padEnd(40, '"'));
    const created = await claude.use('create_tasks', {
      tasks: [
        ...Array.from({ length: 20 }, (_, index) => ({
          ref: `b${index}`,
          project: 'HARB',
          title: quotes(200),
        })),
        {
          ref: 'long',
          project: 'HARB',
          title: quotes(200),
          description: quotes(5_000),
          checklist: items,
          links,
          labels,
          blocked_by: Array.from({ length: 20 }, (_, index) => `ref:b${index}`),
        },
      ],
    });
    expect(JSON.stringify(created.data).length).toBeLessThanOrEqual(20_000);
    const task = 'HARB-21';
    const late = { task, version: 9, changes: { title: 'Late' } };
    const conflict = await claude.use('update_task', late);
    expect(code(conflict)).toBe('version_conflict');
    expect(JSON.stringify(conflict.data).length).toBeLessThanOrEqual(20_000);

    await edit(task, { blocked_by: null });
    await claude.use('move_task', { task, to: 'ready' });
    const first = await claude.use('next_task');
    const { claim_id: claim } = first.data;
    for (let number = 1; number <= 30; number++) {
      await claude.use('log_progress', { claim_id: claim, note: `${number} `.padEnd(1_000, '"') });
    }
    const seen = { checklist: [], links: [], labels: [], notes: [] } as Record<string, unknown[]>;
    const { activity } = (await read(`/api/tasks/${task}`)) as { activity: unknown[] };
    let answer = await codex.use('get_task', { task });
    expect(answer.data.task?.description).toBe(quotes(5_000));
    let count = 0;
    for (;;) {
      expect(JSON.stringify(answer.data).length).toBeLessThanOrEqual(20_000);
      for (const [name, entries] of Object.entries(seen)) {
        entries.push(...((answer.data as unknown as Record<string, unknown[]>)[name] ?? []));
      }
      const { cursor } = answer.data;
      if (cursor === null || ++count > 20) {
        break;
      }
      answer = await codex.use('get_task', { task, cursor });
      expect(answer.data.task).toMatchObject({ id: task });
    }
    expect(count).toBeGreaterThan(1);
    expect(seen['checklist']).toMatchObject(items);
    expect(seen['links']).toEqual(links);
    expect(seen['labels']).toEqual(labels);
    const numbers = (seen['notes'] as { text: string }[]).map((note) => parseInt(note.text, 10));
    expect(numbers).toEqual(Array.from({ length: 30 }, (_, index) => 30 - index));
    // Reading changes nothing.
    expect(await read(`/api/tasks/${task}`)).toMatchObject({ activity });
  });

  it('refuses a cursor after an edit that changed only the description', async () => {
    const id = await owner.task('HARB', 'Long', 'x'.repeat(9_000));
    const items = Array.from({ length: 16 }, () => ({ text: 'y'.repeat(300) }));
    const links = Array.from({ length: 10 }, (_, n) => ({
      url: `https://example.com/${n}${'z'.repeat(900)}`,
    }));
    await edit(id, { checklist: items, links }, 1);
    const { cursor } = (await codex.use('get_task', { task: id })).data;
    expect(cursor).toEqual(expect.any(String));
    await edit(id, { description: 'Other' }, 2);
    expect(code(await codex.use('get_task', { task: id, cursor }))).toBe('invalid_input');
  });

  it('refuses a cursor of an earlier state and a wrong one', async () => {
    const id = await owner.task('HARB', 'A task');
    const { claim_id: claim } = (await claude.use('next_task')).data;
    for (let number = 1; number <= 30; number++) {
      await claude.use('log_progress', { claim_id: claim, note: '"'.repeat(1_000) });
    }
    const { cursor } = (await codex.use('get_task', { task: id })).data;
    expect(cursor).toEqual(expect.any(String));
    expect(code(await codex.use('get_task', { task: id, cursor }))).toBe('ok');
    await claude.use('log_progress', { claim_id: claim, note: 'New' });
    const old = await codex.use('get_task', { task: id, cursor });
    expect(old.data.error).toMatchObject({ code: 'invalid_input' });
    expect(old.data.error.message).toContain('cursor');
    expect(code(await codex.use('get_task', { task: id, cursor: 'x' }))).toBe('invalid_input');
  });
});

describe('AC-006 in part: the deletion of a task', () => {
  it('removes its text everywhere, and unblocks what it blocked', async () => {
    const marker = 'zebramarker';
    const id = await owner.task('HARB', marker, marker);
    const waiting = await owner.task('HARB', 'Waiting');
    await edit(waiting, { blocked_by: [id] });
    await edit(
      id,
      {
        description: 'Other',
        checklist: [{ text: marker }],
        labels: [marker],
        links: [{ url: `https://example.com/${marker}` }],
      },
      1,
    );
    const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
    const note = { claim_id: claim, note: marker, request_id: marker };
    await claude.use('log_progress', note);
    await claude.use('submit_for_review', { claim_id: claim, revision: marker, note: marker });
    const review = { task: id, submission: 1, reviewer: marker, outcome: 'request_changes' };
    await codex.use('record_review', { ...review, findings: [marker] });
    await claude.use('ask_owner', { claim_id: claim, question: marker, options: [marker] });
    await owner.post(`/api/tasks/${id}/answer`, {
      question: 1,
      text: marker,
      note: marker,
    });
    const { claim_id: second } = (await claude.use('next_task')).data;
    await claude.use('cancel_task', { task: id, claim_id: second, reason: marker });
    expect(code(await codex.use('next_task'))).toBe('ok');

    expect(docket.storedBytes()).toContain(marker);
    expect((await owner.send('DELETE', `/api/tasks/${id}`)).status).toBe(200);
    expect(docket.storedBytes()).not.toContain(marker);
    expect((await owner.get(`/api/tasks/${id}`)).status).toBe(404);
    expect((await owner.send('DELETE', `/api/tasks/${id}`)).status).toBe(404);
    expect(code(await codex.use('get_task', { task: id }))).toBe('not_found');
    expect(code(await claude.use('log_progress', { claim_id: second }))).toBe('claim_ended');
    expect(await read('/api/home')).toMatchObject({ cancelled: [] });
    const project = await owner.get('/api/projects/HARB');
    expect(project.json()).toMatchObject({
      tasks: [{ id: waiting, blocked: false }],
      deleted: [{ kind: 'task', by: OWNER, at: '2027-01-04T09:00:00.000Z' }],
    });
    expect(project.text).not.toContain(marker);
    expect(docket.log).not.toContain(marker);
    expect(docket.log).toMatch(/"action":"delete_task","id":"HARB-1","result":"ok"/);

    // The number is not used again.
    expect(await owner.task('HARB', 'Next')).toBe('HARB-3');
  });

  it('makes a task startable that only this one blocked', async () => {
    const blocker = await owner.task('HARB', 'Blocker', '', { priority: 'low' });
    const waiting = await owner.task('HARB', 'Waiting');
    await edit(waiting, { blocked_by: [blocker] });
    expect(code(await claude.use('start_task', { task: waiting }))).toBe('not_startable');
    docket.advance(1);
    await owner.send('DELETE', `/api/tasks/${blocker}`);
    expect(await read(`/api/tasks/${waiting}`)).toMatchObject({
      blocked_by: [],
      activity: [{ by: OWNER, change: { field: 'blocked_by', old: blocker, new: '' } }, {}, {}],
    });
    expect((await claude.use('next_task')).data.task?.id).toBe(waiting);
  });

  it('removes the name that an agent gave it in create_tasks', async () => {
    const tasks = ['kept-name', 'gone-name'].map((ref) => ({ project: 'HARB', title: 'T', ref }));
    await claude.use('create_tasks', { tasks, request_id: 'r' });
    expect(docket.storedBytes()).toContain('gone-name');
    await owner.send('DELETE', '/api/tasks/HARB-2');
    expect(docket.storedBytes()).not.toContain('gone-name');
    const again = await claude.use('create_tasks', { tasks, request_id: 'r' });
    expect(again.data.tasks).toEqual([
      { id: 'HARB-1', ref: 'kept-name', category: 'backlog' },
      { id: 'HARB-2', category: 'backlog' },
    ]);
  });

  it('is confirmed only when no other program keeps the old text', async () => {
    const marker = 'zzmarkerzz';
    const id = await owner.task('HARB', marker);
    const release = docket.holdDatabase();
    const answer = await owner.send('DELETE', `/api/tasks/${id}`);
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('another program');
    expect((await owner.get(`/api/tasks/${id}`)).status).toBe(404);
    expect(docket.log).toMatch(/"action":"delete_task","id":"HARB-1","result":"ok"/);
    expect(docket.storedBytes()).toContain(marker);
    release();
    await expect.poll(() => docket.storedBytes(), { timeout: 5_000 }).not.toContain(marker);
  }, 20_000);

  it('answers a late edit without the old text', async () => {
    const id = await owner.task('HARB', 'Gone', 'Secret text');
    const late = { task: id, version: 7, changes: { title: 'New' }, request_id: 'r' };
    expect(code(await claude.use('update_task', late))).toBe('version_conflict');
    await owner.send('DELETE', `/api/tasks/${id}`);
    const again = await claude.use('update_task', late);
    expect(code(again)).toBe('not_found');
    expect(JSON.stringify(again.data)).not.toContain('Secret');
  });
});

it('AC-060 in part: updates a database of version 3 and keeps its data', async () => {
  await docket.stop();
  await open({ database: 'version-3.sql' });
  codex = await Agent.connect(docket, (await owner.key('New agent')).key);
  const { activity } = (await read('/api/tasks/HARB-1')) as {
    activity: { text: string; change: { old: string; new: string } | null }[];
  };
  const moved = activity.filter(({ text }) => text.startsWith('Submission'));
  expect(moved.length).toBeGreaterThan(0);
  expect(moved.map(({ change }) => change?.new)).toEqual(moved.map(() => 'review'));
  expect(await read('/api/tasks/HARB-1')).toMatchObject({
    category: 'done',
    priority: 'high',
    due: '2027-01-31',
    version: 1,
    checklist: [],
    labels: [],
    links: [],
    blocked_by: [],
    handover: { not_tested: null, review: { submission: 2 } },
    owner_reply: { text: 'Once more' },
  });
  expect(await read('/api/home')).toMatchObject({
    questions: [
      {
        id: 'HARB-2',
        question: {
          options: [
            { answer: 'A', result: null },
            { answer: 'B', result: null },
          ],
        },
      },
    ],
    cancelled: [{ id: 'HARB-4', cancellation: { reason: 'No use' } }],
  });
  const change = { task: 'HARB-3', version: 1, changes: { checklist: [{ text: 'One' }] } };
  expect(code(await codex.use('update_task', change))).toBe('ok');
  for (const id of ['HARB-1', 'HARB-2']) {
    expect((await owner.send('DELETE', `/api/tasks/${id}`)).status).toBe(200);
  }
  expect((await codex.use('next_task')).data.checklist).toMatchObject([{ id: 1, text: 'One' }]);
});

it('an update keeps each move of submissions and a review at the same time', async () => {
  await docket.stop();
  // HARB-3 is Ready. One claim submits, gets a review and submits again in one millisecond.
  const at = `'2027-01-04T09:07:00.000Z'`;
  const moves = [
    ['active', `'agent', 1, 1`, 'NULL'],
    ['review', `'agent', 1, 1`, 'NULL'],
    ['active', `'system', NULL, NULL`, '1'],
    ['review', `'agent', 1, 1`, 'NULL'],
  ].map(
    ([category = '', actor = '', submission = '']) =>
      `INSERT INTO moves (task, category, actor, key, claim, at, note, submission)
       VALUES ('HARB-3', '${category}', ${actor}, ${at}, '', ${submission});`,
  );
  const statements = `
    INSERT INTO submissions (task, number, revision, note, key, claim, at)
      VALUES ('HARB-3', 1, 'r1', '', 1, 1, ${at}), ('HARB-3', 2, 'r2', '', 1, 1, ${at});
    INSERT INTO reviews (task, submission, reviewer, outcome, findings, key, at)
      VALUES ('HARB-3', 1, 'R', 'request_changes', '["One"]', 2, ${at});
    ${moves.join('')}`;
  await open({ database: 'version-3.sql', statements });
  const { activity } = (await read('/api/tasks/HARB-3')) as {
    activity: { text: string; change: { old: string; new: string } | null }[];
  };
  const submissions = activity.filter(({ text }) => text.startsWith('Submission'));
  expect(submissions).toMatchObject([
    { text: 'Submission 2', change: { old: 'active', new: 'review' } },
    { text: 'Submission 1', change: { old: 'active', new: 'review' } },
  ]);
});
