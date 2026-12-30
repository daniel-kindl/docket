// Slice 42: an item of the Dump with its project (R-045, R-050).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type Answer, type Owner } from '../support/docket.ts';

interface Related {
  key: string;
  name: string;
  by: { kind: string };
}

let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
});

afterEach(async () => {
  await docket.stop();
});

async function ok<Data>(answer: Promise<Answer>): Promise<Data> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as Data;
}

const add = async (body: object): Promise<number> =>
  (await ok<{ number: number }>(owner.post('/api/ideas', body))).number;
/** A new item that starts with a file. */
const sendFile = async (project: string, request = ''): Promise<Answer> =>
  docket.bytes(
    'POST',
    `${docket.origin}/api/ideas/files?name=tides.txt&project=${project}${request}`,
    Buffer.from('high at noon'),
    { cookie: owner.cookie, origin: docket.origin },
  );
const page = async (
  number: number,
): Promise<{ state: string; projects: Related[]; place: { at: number; of: number } }> =>
  ok(owner.get(`/api/ideas/${number}`));
const list = async (
  state: string,
): Promise<{ ideas: { number: number; projects: string[] }[]; total: number }> =>
  ok(owner.get(`/api/ideas?state=${state}`));
const keys = async (number: number): Promise<string[]> =>
  (await page(number)).projects.map(({ key }) => key);

describe('AC-045: an item with a project', () => {
  it('shows it, and get_idea has the relation with the owner as its author', async () => {
    const number = await add({ content: 'A tide clock', project: 'HARB' });
    expect(await page(number)).toMatchObject({
      state: 'new',
      projects: [{ key: 'HARB', name: 'Harbor', by: { kind: 'owner' } }],
    });
    expect((await list('new')).ideas).toMatchObject([{ number, projects: ['Harbor'] }]);
    const claude = await Agent.connect(docket, (await owner.key('Claude')).key);
    const { data } = await claude.use('get_idea', { idea: number });
    expect(data).toMatchObject({ projects: [{ key: 'HARB', by: { kind: 'owner' } }] });
  });

  it('can start with a file, and has a project later', async () => {
    const { number } = await ok<{ number: number }>(sendFile('HARB'));
    expect(await keys(number)).toEqual(['HARB']);
    await ok(owner.post(`/api/ideas/${number}/projects`, { project: 'ANCH' }));
    // Again changes nothing.
    await ok(owner.post(`/api/ideas/${number}/projects`, { project: 'ANCH' }));
    expect(await keys(number)).toEqual(['ANCH', 'HARB']);
  });

  it('is made once when the answer was lost, with its project', async () => {
    const request = crypto.randomUUID();
    const input = { content: 'A tide clock', project: 'HARB', request };
    expect(await add(input)).toBe(await add(input));
    expect((await list('new')).total).toBe(1);
    expect(await keys(1)).toEqual(['HARB']);
  });

  it('stays as it is when the request comes again with another project', async () => {
    const [text, file] = [crypto.randomUUID(), crypto.randomUUID()];
    const first = await add({ content: 'A tide clock', project: 'HARB', request: text });
    const second = await ok<{ number: number }>(sendFile('HARB', `&request=${file}`));
    // Neither another project nor one that takes nothing changes the first answer.
    await ok(owner.send('PATCH', '/api/projects/HARB', { archived: true }));
    for (const project of ['ANCH', 'HARB']) {
      expect(await add({ content: 'A tide clock', project, request: text })).toBe(first);
      expect(await ok(sendFile(project, `&request=${file}`))).toMatchObject(second);
    }
    expect([await keys(first), await keys(second.number)]).toEqual([['HARB'], ['HARB']]);
    expect((await list('new')).total).toBe(2);
  });

  it.each(['GONE', 'ANCH'])('is not made with the project %s that takes nothing', async (key) => {
    await ok(owner.send('PATCH', '/api/projects/ANCH', { archived: true }));
    const text = await owner.post('/api/ideas', { content: 'A tide clock', project: key });
    const file = await sendFile(key);
    for (const { status } of [text, file]) {
      expect(status).toBe(key === 'GONE' ? 404 : 409);
    }
    expect((await list('new')).total).toBe(0);
  });
});

it('an item knows its place in the list of its state', async () => {
  for (const content of ['First', 'Second', 'Third']) {
    await add({ content });
  }
  expect((await page(3)).place).toEqual({ at: 1, of: 3 });
  expect((await page(1)).place).toEqual({ at: 3, of: 3 });
  await ok(owner.post('/api/ideas/2/archive'));
  expect((await page(1)).place).toEqual({ at: 2, of: 2 });
  expect((await page(2)).place).toEqual({ at: 1, of: 1 });
});
