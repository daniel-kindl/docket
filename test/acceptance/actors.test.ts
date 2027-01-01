// Slice 18: each place names who did something: the owner, an agent or Docket itself (R-067,
// AC-067). Each thing has the name of its maker in its text, so that the two can be compared.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { KEYS, makeThings, NAMES, type Name } from '../support/makers.ts';
import { approve, finish, requestChanges, submit, takeOver } from '../support/steps.ts';

interface Who {
  kind: string;
  name?: string;
  claim?: number;
}

const who = (name: Name): Who => (name === 'Owner' ? { kind: 'owner' } : { kind: 'agent', name });

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;
const agents = (): ['Claude' | 'Codex', Agent][] => [
  ['Claude', claude],
  ['Codex', codex],
];

beforeAll(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

afterAll(async () => {
  await claude.close();
  await codex.close();
  await docket.stop();
});

async function web(method: string, path: string, body: unknown = {}): Promise<unknown> {
  const answer = await owner.send(method, path, body);
  expect(answer.status, `${method} ${path} ${answer.text}`).toBeLessThan(300);
  return answer.text === '' ? undefined : answer.json();
}

async function call(agent: Agent, tool: string, input: Record<string, unknown>): Promise<unknown> {
  const { ok, data } = await agent.use(tool, input);
  expect(ok, `${tool} ${JSON.stringify(data)}`).toBe(true);
  return data;
}

const read = async (path: string): Promise<unknown> => (await owner.get(path)).json();

/** Who is named for each thing with a text such as "Task by Claude", as `<place> <maker>`. */
function makers(answer: unknown, place = ''): [string, Who][] {
  if (typeof answer !== 'object' || answer === null) {
    return [];
  }
  if (Array.isArray(answer)) {
    return answer.flatMap((item) => makers(item, place));
  }
  const fields = answer as Record<string, unknown>;
  const named = (fields['by'] ?? fields['created_by']) as Who | undefined;
  // Text that Docket does not trust is in an object of its own.
  const texts = Object.values({ ...fields, ...(fields['untrusted'] as object | undefined) });
  const maker = NAMES.find((name) =>
    texts.some((text) => typeof text === 'string' && text.includes(`by ${name}`)),
  );
  return [
    ...(maker === undefined || named === undefined
      ? []
      : [[`${place} ${maker}`, named] satisfies [string, Who]]),
    ...Object.entries(fields).flatMap(([field, value]) =>
      makers(value, place === '' ? field : `${place}.${field}`),
    ),
  ];
}

/** There is at least one such thing, and each names this actor. */
function expectEach(found: [string, Who][], key: string, actor: Who): void {
  const own = found.filter(([other]) => other === key).map(([, named]) => named);
  expect(own.length, key).toBeGreaterThan(0);
  expect(own, key).toEqual(own.map(() => actor));
}

/** Each place has a thing of each maker, and names this maker for it. */
function expectMakers(answer: unknown, places: string[]): void {
  const found = makers(answer);
  for (const place of places) {
    for (const name of NAMES) {
      expectEach(found, `${place} ${name}`, who(name));
    }
  }
}

let views: number[] = [];

describe('AC-067: what each kind of actor makes', () => {
  beforeAll(async () => {
    views = await makeThings(docket, owner, agents());
  });

  it('is right in the web API', async () => {
    expectMakers(await read('/api/projects'), ['workspaces']);
    expectMakers(await read('/api/projects/HARB'), ['statuses', 'milestones', 'tasks']);
    const projects = await Promise.all(
      Object.values(KEYS).map(async (key) => read(`/api/projects/${key}`)),
    );
    expectMakers({ projects }, ['projects']);
    const saved = await Promise.all(views.map(async (view) => read(`/api/views/${view}`)));
    expectMakers({ saved }, ['saved']);
    expectMakers(await read('/api/find?query=by'), ['tasks', 'milestones', 'ideas']);
    expectMakers(await read('/api/tasks/HARB-1'), ['comments', 'images']);
    expectMakers(await read('/api/ideas'), ['ideas']);
  });

  it('is right in the answers to agents', async () => {
    const list = await call(claude, 'list_projects', {});
    expectMakers(list, ['workspaces', 'projects', 'statuses', 'milestones', 'views']);
    const found = await call(claude, 'find', { query: 'by', kinds: ['task', 'milestone', 'idea'] });
    expectMakers(found, ['tasks', 'milestones', 'ideas']);
    expectMakers(await call(claude, 'get_task', { task: 'HARB-1' }), ['comments', 'images']);
  });

  it('is right for all that agents and the owner add to an item', async () => {
    for (const answer of [await read('/api/ideas/1'), await call(codex, 'get_idea', { idea: 1 })]) {
      const found = makers(answer);
      for (const name of ['Claude', 'Codex'] as const) {
        for (const place of ['files', 'tags', 'notes', 'tasks', 'projects', 'ideas']) {
          expectEach(found, `${place} ${name}`, who(name));
        }
      }
      expectEach(found, 'tasks Owner', who('Owner'));
    }
  });

  it('names Docket for what each new Docket and project has', async () => {
    const { workspaces } = (await read('/api/projects')) as {
      workspaces: { created_by: Who }[];
    };
    expect(workspaces[0]?.created_by).toEqual({ kind: 'system' });
    const { statuses } = (await read('/api/projects/OWN')) as { statuses: { created_by: Who }[] };
    expect(statuses.length).toBeGreaterThan(0);
    for (const { created_by: by } of statuses) {
      expect(by).toEqual({ kind: 'system' });
    }
  });
});

interface Work {
  submissions: { by: Who }[];
  reviews: { by: Who }[];
  notes: { by: Who }[];
  comments: { text: string; by: Who }[];
  activity: { by: Who; text?: string }[];
  time_entries: { kind: string; by: Who }[];
  steps: { by: Who | null }[];
  holder: Who | null;
  handover: { by: Who } | null;
  completion: { by: Who } | null;
  cancellation: { by: Who } | null;
  reopening: { by: Who } | null;
}
const work = async (id: string): Promise<Work> => (await read(`/api/tasks/${id}`)) as Work;

async function claimOf(agent: Agent, task: string): Promise<string> {
  return ((await call(agent, 'start_task', { task })) as { claim_id: string }).claim_id;
}

describe('AC-067: the work on a task', () => {
  it.each(['Claude', 'Codex'] as const)(
    'names %s from the claim to the hand-over',
    async (name) => {
      const [agent, other] = name === 'Claude' ? [claude, codex] : [codex, claude];
      const reviewer = who(name === 'Claude' ? 'Codex' : 'Claude');
      const mine = { ...who(name), claim: 1 };
      const id = await owner.task('HARB', `Work of ${name}`);
      const claim = await claimOf(agent, id);
      expect((await work(id)).holder).toEqual(mine);
      const { task } = (await call(other, 'get_task', { task: id })) as { task: { holder: Who } };
      expect(task.holder).toEqual(mine);
      await call(agent, 'log_progress', { claim_id: claim, note: 'Half of it' });
      docket.advance(5);
      await submit(agent, claim);
      await requestChanges(other, id, 1);
      await submit(agent, claim);
      await approve(other, id, 2);
      expect((await finish(agent, claim)).ok).toBe(true);
      const done = await work(id);
      expect(done.submissions.map(({ by }) => by)).toEqual([mine, mine]);
      expect(done.reviews.map(({ by }) => by)).toEqual([reviewer, reviewer]);
      expect(done.notes.map(({ by }) => by)).toEqual([mine]);
      expect(done.handover?.by).toEqual(mine);
      // Docket itself records how long a task waits for the owner.
      expect(done.time_entries.map(({ kind, by }) => [kind, by])).toEqual([
        ['waiting', { kind: 'system' }],
        ['working', mine],
      ]);
      const answer = (await call(other, 'get_task', { task: id })) as {
        submission: { by: Who };
        review: { by: Who };
        notes: { by: Who }[];
      };
      expect(answer.submission.by).toEqual(mine);
      expect(answer.review.by).toEqual(reviewer);
      expect(answer.notes[0]?.by).toEqual(mine);
    },
  );

  it('names who asked, answered, cancelled, reopened and completed', async () => {
    const id = await owner.task('HARB', 'Many hands');
    await call(claude, 'ask_owner', { claim_id: await claimOf(claude, id), question: 'Blue?' });
    const { questions } = (await read('/api/home')) as {
      questions: { id: string; question: { by: Who } }[];
    };
    expect(questions.find((task) => task.id === id)?.question.by).toEqual({
      ...who('Claude'),
      claim: 1,
    });
    await web('POST', `/api/tasks/${id}/answer`, { question: 1, text: 'Yes' });
    expect((await work(id)).activity[0]?.by).toEqual(who('Owner'));

    const reopen = { task: id, to: 'ready', reason: 'Again' };
    const seen = async (name: Name, field: 'cancellation' | 'reopening'): Promise<void> => {
      expect((await work(id))[field]?.by, `${field} ${name}`).toEqual(who(name));
      const answer = (await call(codex, 'get_task', { task: id })) as Work;
      expect(answer[field]?.by, `${field} ${name} over MCP`).toEqual(who(name));
    };
    for (const [name, agent] of agents()) {
      await call(agent, 'cancel_task', { task: id, reason: 'No' });
      await seen(name, 'cancellation');
      await call(agent, 'move_task', { ...reopen, request_id: name });
      await seen(name, 'reopening');
    }
    await web('POST', `/api/tasks/${id}/cancel`, { reason: 'No' });
    await seen('Owner', 'cancellation');
    await web('POST', `/api/tasks/${id}/state`, { to: 'next' });
    expect((await work(id)).activity[0]?.by).toEqual(who('Owner'));

    await web('PATCH', '/api/projects/HARB', { agents_complete: true });
    for (const name of NAMES) {
      const claim = await claimOf(claude, id);
      const { submissions } = await work(id);
      await submit(claude, claim);
      await approve(codex, id, submissions.length + 1);
      expect((await finish(claude, claim)).ok).toBe(true);
      const agent = agents().find(([other]) => other === name)?.[1];
      if (agent === undefined) {
        await web('POST', `/api/tasks/${id}/state`, { to: 'done' });
      } else {
        await call(agent, 'move_task', { task: id, to: 'completed' });
      }
      expect((await work(id)).completion?.by, name).toEqual(who(name));
      await call(codex, 'move_task', { ...reopen, request_id: `Completed by ${name}` });
    }
  });
});

it('AC-067: a comment has the number of the claim that it was made in, or none', async () => {
  const id = await owner.task('HARB', 'Two claims');
  const first = await claimOf(claude, id);
  await call(claude, 'comment', { task: id, text: 'In the first', claim_id: first });
  docket.advance(121);
  const { ok, data } = await takeOver(claude, id);
  expect(ok).toBe(true);
  await call(claude, 'comment', { task: id, text: 'In the second', claim_id: data.claim_id });
  await call(claude, 'comment', { task: id, text: 'In none' });
  const expected = [
    ['In the first', { ...who('Claude'), claim: 1 }],
    ['In the second', { ...who('Claude'), claim: 2 }],
    ['In none', who('Claude')],
  ];
  const { comments, activity } = await work(id);
  expect(comments.map(({ text, by }) => [text, by])).toEqual(expected);
  const answer = (await call(codex, 'get_task', { task: id })) as {
    comments: { untrusted?: { text: string }; text?: string; by: Who }[];
  };
  expect(answer.comments.map(({ by }) => by).toReversed()).toEqual(expected.map(([, by]) => by));
  const inHistory = activity.filter(({ text }) => text === 'Commented');
  expect(inHistory.map(({ by }) => by).toReversed()).toEqual(expected.map(([, by]) => by));
  const logged = docket.log
    .split('\n')
    .filter((line) => line.includes('"action":"comment"') && line.includes(`"${id}"`))
    .map((line) => JSON.parse(line) as Who & { actor: string });
  expect(logged.map(({ actor, name, claim }) => [actor, name, claim])).toEqual([
    ['agent', 'Claude', 1],
    ['agent', 'Claude', 2],
    ['agent', 'Claude', undefined],
  ]);
});

it('AC-067: old actions keep their actor and show the new name of a renamed, revoked key', async () => {
  const created = { created_by: [{ kind: 'agent', name: 'Codex' }] };
  const input = { name: 'Of one key', scope: 'all', layout: 'list', filter: created };
  const { view } = (await call(claude, 'save_view', input)) as { view: number };
  const { filter } = (await read(`/api/views/${view}`)) as { filter: Record<string, unknown> };
  const selected = async (): Promise<string[][]> => {
    const answers = [await read(`/api/views/${view}`), await call(claude, 'find', { filter })];
    return answers.map((answer) =>
      (answer as { tasks: { id: string }[] }).tasks.map(({ id }) => id),
    );
  };
  const before = await selected();
  expect(before[0]?.length).toBeGreaterThan(0);
  expect(before[1]).toEqual(before[0]);
  await web('PATCH', '/api/keys/2', { name: 'Harbor robot' });
  await web('POST', '/api/keys/2/revoke');
  // Another key gets the first name, and makes a task too.
  const other = await Agent.connect(docket, (await owner.key('Codex')).key);
  await call(other, 'create_tasks', { tasks: [{ project: 'HARB', title: 'Of another key' }] });
  await other.close();
  expect(await selected()).toEqual(before);
  const now = { kind: 'agent', name: 'Harbor robot' };
  const answers = [
    [await read('/api/projects'), ['workspaces']],
    [await read('/api/projects/HARB'), ['statuses', 'milestones', 'tasks']],
    [await read('/api/projects/COD'), ['']],
    [await read('/api/tasks/HARB-1'), ['comments', 'images']],
    [await read('/api/ideas/1'), ['files', 'tags', 'notes', 'tasks', 'projects', 'ideas']],
    [
      await call(claude, 'list_projects', {}),
      ['workspaces', 'projects', 'statuses', 'milestones', 'views'],
    ],
    [await call(claude, 'get_task', { task: 'HARB-1' }), ['comments', 'images']],
    [
      await call(claude, 'get_idea', { idea: 1 }),
      ['files', 'tags', 'notes', 'tasks', 'projects', 'ideas'],
    ],
  ] as const;
  for (const [answer, places] of answers) {
    const found = makers(answer);
    for (const place of places) {
      expectEach(found, `${place} Codex`, now);
      if (place !== '') {
        expectEach(found, `${place} Claude`, who('Claude'));
      }
    }
  }
});
