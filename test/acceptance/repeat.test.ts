// Slice 15: a phone can lose the answer after a save. The repeated request makes nothing twice.
import { afterEach, describe, expect, it } from 'vitest';
import { Docket, type Answer, type Owner } from '../support/docket.ts';
import { picture } from '../support/pictures.ts';

const [FIRST, SECOND] = [
  '6f1c1a52-6d0a-4f0e-9a51-0c6d5a1f1b01',
  '6f1c1a52-6d0a-4f0e-9a51-0c6d5a1f1b02',
];

describe('a repeated request of the browser', () => {
  let docket: Docket;
  let owner: Owner;
  const start = async (options: Parameters<typeof Docket.start>[0] = {}): Promise<void> => {
    docket = await Docket.start(options);
    owner = await docket.login();
  };
  afterEach(async () => docket.stop());

  const add = async (path: string, bytes: Buffer): Promise<Answer> =>
    docket.bytes('POST', docket.origin + path, bytes, {
      cookie: owner.cookie,
      origin: docket.origin,
    });
  const logged = (action: string): number => docket.log.split(`"${action}"`).length - 1;

  it('makes an item with a text once, also at the same moment', async () => {
    await start();
    const input = { content: 'Tide clocks', request: FIRST };
    const answers = await Promise.all([1, 2, 3].map(async () => owner.post('/api/ideas', input)));
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(answers.map((answer) => answer.json())).toEqual(Array(3).fill({ number: 1 }));
    expect((await owner.post('/api/ideas', { ...input, request: SECOND })).json()).toEqual({
      number: 2,
    });
    expect((await owner.post('/api/ideas', { content: 'Tide clocks' })).json()).toEqual({
      number: 3,
    });
    expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 3 });
    expect(logged('create_idea')).toBe(3);
  });

  it('stores a file once, for a new item and for one that exists', async () => {
    await start();
    const bytes = await picture(20, 20);
    const first = `/api/ideas/files?name=a.png&request=${FIRST}`;
    expect((await add(first, bytes)).json()).toEqual({ number: 1, file: 1 });
    expect((await add(first, bytes)).json()).toEqual({ number: 1, file: 1 });
    const second = `/api/ideas/1/files?name=b.png&request=${SECOND}`;
    expect((await add(second, bytes)).json()).toEqual({ file: 2 });
    expect((await add(second, bytes)).json()).toEqual({ file: 2 });
    expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 1 });
    expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
      files: [{ name: 'a.png' }, { name: 'b.png' }],
    });
    expect([logged('create_idea'), logged('upload')]).toEqual([1, 2]);
  });

  it('returns no item that the owner deleted', async () => {
    await start();
    const input = { content: 'Tide clocks', request: FIRST };
    await owner.post('/api/ideas', input);
    await owner.send('DELETE', '/api/ideas/1');
    expect((await owner.post('/api/ideas', input)).json()).toEqual({ number: 2 });
  });

  it('refuses a request that is no ID', async () => {
    await start();
    const answer = await owner.post('/api/ideas', { content: 'Text', request: 'again' });
    expect(answer.status).toBe(400);
    expect((await add('/api/ideas/files?name=a.png&request=again', Buffer.from('a'))).status).toBe(
      400,
    );
    expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 0 });
  });

  it('keeps the items and the files of a database of version 20', async () => {
    await start({ database: 'version-20.sql', time: new Date('2027-01-06T09:00:00Z') });
    expect((await owner.get('/api/ideas/1')).json()).toMatchObject({
      text: 'Tide clocks',
      links: [{ url: 'https://example.com/clock' }],
    });
    expect((await owner.get('/api/ideas/2')).json()).toMatchObject({
      files: [{ name: 'clock.png' }],
    });
    // The rows from before have no request, and a request finds none of them.
    const input = { content: 'New', request: FIRST };
    expect((await owner.post('/api/ideas', input)).json()).toEqual({ number: 3 });
    expect((await owner.get('/api/find?query=tide')).json()).toMatchObject({ ideas_total: 1 });
  });
});
