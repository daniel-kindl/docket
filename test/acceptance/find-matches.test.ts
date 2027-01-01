// Slice 24: where the search of the owner found a word in a title (SPEC.md, R-043).
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';

interface Marked {
  matches: [number, number][];
}

interface Found {
  tasks: (Marked & {
    title: string;
    project_name: string;
    excerpt: (Marked & { text: string }) | null;
  })[];
  milestones: (Marked & { name: string; project_name: string })[];
  ideas: (Marked & { line: string })[];
  comments: (Marked & { task: string; text: string; by: { name: string } })[];
  comments_total: number;
}

let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  await owner.project('Harbor', 'HARB');
});

afterEach(async () => {
  await docket.stop();
});

async function find(query: string): Promise<Found> {
  const { status, text, json } = await owner.get(`/api/find?query=${encodeURIComponent(query)}`);
  expect(status, text).toBe(200);
  return json() as Found;
}

/** The marked parts of the title of the only task that is found. */
async function partsOf(query: string): Promise<string[]> {
  const { tasks } = await find(query);
  expect(tasks).toHaveLength(1);
  return tasks.flatMap(({ title, matches }) => matches.map(([from, to]) => title.slice(from, to)));
}

it.each([
  ['the start of a word', 'Show the tides of a week', 'tide', ['tide']],
  ['each place', 'The case for the printer', 'the', ['The', 'the']],
  ['several words', 'Pier map for night boats', 'map nig', ['map', 'nig']],
  ['the longest of two words', 'Lighthouse', 'light lighth', ['Lighth']],
  ['a word without its accents', 'Přístavní světlo', 'pristav', ['Přístav']],
  ['a word with accents', 'Pristavni svetlo', 'přístav', ['Pristav']],
  ['accents that are characters of their own', 'Pr\u030ci\u0301stav', 'pri', ['Pr\u030ci\u0301']],
  ['a word after a picture sign', '\u{1F6A2} ferry \u{1F6A2} ferry', 'fer', ['fer', 'fer']],
  ['words that a sign joins', 'Read tide-tables', 'tide-tab', ['tide', 'tab']],
  ['only the parts that follow each other', "Don't touch the tides", "don't", ['Don', 't']],
  ['whole letters of Hangul', '한강 하늘', '하', ['하']],
  ['a sigma at the end of a word', 'Οδοσήμανση ΟΔΟΣ', 'οδος', ['Οδοσ', 'ΟΔΟΣ']],
  ['a sigma that is no longer at the end', 'Κόσμος', 'κός', ['Κόσ']],
  ['no accent that the index keeps', 'Κόσμος κοσμος', 'κοσ', ['κοσ']],
  ['no other start of a part', 'HARB-2 blocks Harbor 2027', 'harb-2 har', ['HARB', '2', 'Har']],
])('marks %s', async (_, title, query, parts) => {
  await owner.task('HARB', title);
  expect(await partsOf(query)).toEqual(parts);
});

it('marks nothing in the title when the word is elsewhere', async () => {
  await owner.task('HARB', 'Plain', 'The needle is in the description.');
  await owner.task('HARB', 'Another plain one');
  expect(await partsOf('needle')).toEqual([]);
  expect(await partsOf('HARB-2')).toEqual([]);
});

it('marks milestones and ideas too, and names their projects', async () => {
  await owner.project('Tides', 'TIDE');
  await owner.task('HARB', 'needle');
  await owner.task('TIDE', 'needle');
  const goal = { name: 'A needle', horizon: 'now' };
  expect((await owner.post('/api/projects/HARB/milestones', goal)).status).toBe(201);
  expect((await owner.post('/api/ideas', { content: 'My needle' })).status).toBe(201);
  const { tasks, milestones, ideas } = await find('needle');
  expect(milestones).toMatchObject([
    { name: 'A needle', project_name: 'Harbor', matches: [[2, 8]] },
  ]);
  expect(ideas).toMatchObject([{ line: 'My needle', matches: [[3, 9]] }]);
  expect(tasks.map(({ project_name }) => project_name)).toEqual(['Harbor', 'Tides']);
});

it.each([
  ['a short text', 'The needle  is\nhere.', 'The needle is here.'],
  [
    'the words around the match',
    `${'before '.repeat(40)}needle ${'after '.repeat(40)}`,
    `… ${'before '.repeat(5)}needle ${'after '.repeat(19)}…`,
  ],
  ['a match at the end of a long address', `https://${'a/'.repeat(200)}needle`, /^… [a/]+needle$/],
  ['a word with accents', 'Tady je nèedle.', 'Tady je nèedle.'],
])('shows %s of a description', async (_, description, text) => {
  await owner.task('HARB', 'Plain', description);
  const [task] = (await find('needle')).tasks;
  const excerpt = task?.excerpt;
  expect(excerpt?.text).toEqual(
    typeof text === 'string' ? text : (expect.stringMatching(text) as string),
  );
  expect(excerpt?.matches.map(([from, to]) => excerpt.text.slice(from, to))).toEqual([
    expect.stringMatching(/^n[eè]edle$/),
  ]);
});

it('shows a match that is longer than the part of the description', async () => {
  const word = 'n'.repeat(170);
  await owner.task('HARB', 'Plain', `Before ${word} after`);
  const [task] = (await find(word)).tasks;
  expect(task?.excerpt).toEqual({ text: `Before ${word} …`, matches: [[7, 177]] });
});

it('shows a long word with parts as a whole', async () => {
  const word = `${'a'.repeat(90)}-${'b'.repeat(90)}`;
  await owner.task('HARB', 'Plain', `Before ${word} after`);
  const [task] = (await find(word)).tasks;
  const text = `Before ${word} …`;
  expect(task?.excerpt).toEqual({
    text,
    matches: [
      [7, 97],
      [98, 188],
    ],
  });
});

it('shows only a part of a description that has the word again and again', async () => {
  await owner.task('HARB', 'Plain', 'needle '.repeat(100));
  const [task] = (await find('needle')).tasks;
  expect(task?.excerpt?.text).toBe(`${'needle '.repeat(22)}…`);
});

it('cuts no emoji in a long text without spaces', async () => {
  await owner.task('HARB', 'Plain', `a😀${'/'.repeat(39)}needle`);
  const [task] = (await find('needle')).tasks;
  expect(task?.excerpt?.text).toBe(`… ${'/'.repeat(39)}needle`);
});

it('shows the description for a word that the title does not have', async () => {
  await owner.task('HARB', 'Timer', 'The timer is late. Fix the delay.');
  const [task] = (await find('timer delay')).tasks;
  expect(task).toMatchObject({
    matches: [[0, 5]],
    excerpt: { text: 'The timer is late. Fix the delay.', matches: [[27, 32]] },
  });
});

it('shows no part of the description when the title has the word', async () => {
  await owner.task('HARB', 'A needle', 'The needle is here.');
  expect((await find('needle')).tasks).toMatchObject([{ excerpt: null }]);
});

it('finds comments, the newest first, but none of an archived project', async () => {
  await owner.project('Tides', 'TIDE');
  const [first, other] = [await owner.task('HARB', 'Plain'), await owner.task('TIDE', 'Plain')];
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await agent.use('comment', { task: first, text: 'One needle' });
  await owner.post(`/api/tasks/${other}/comments`, { text: 'Two needles' });
  await owner.post(`/api/tasks/${first}/comments`, { text: 'Nothing' });
  const found = await find('needle');
  expect(found.comments_total).toBe(2);
  expect(found.comments).toMatchObject([
    { task: other, text: 'Two needles', matches: [[4, 10]] },
    { task: first, text: 'One needle', by: { name: 'Claude' } },
  ]);
  const limited = (await owner.get('/api/find?query=needle&limit=1')).json() as Found;
  expect(limited.comments).toHaveLength(1);
  expect(limited.comments_total).toBe(2);
  const filter = encodeURIComponent(JSON.stringify({ projects: ['HARB'] }));
  const filtered = await owner.get(`/api/find?query=needle&filter=${filter}`);
  expect(filtered.json()).toMatchObject({ comments: [{ task: first }], comments_total: 1 });
  expect((await owner.send('PATCH', '/api/projects/TIDE', { archived: true })).status).toBe(200);
  expect((await find('needle')).comments).toMatchObject([{ task: first }]);
});

it('keeps the answer of the tool as it was', async () => {
  await owner.task('HARB', 'needle');
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const text = JSON.stringify((await agent.use('find', { query: 'needle' })).data);
  expect(text).toContain('needle');
  expect(text).not.toMatch(/"(?:matches|project_name|excerpt|comments)"/);
});

it('R-043: names what the tasks can be limited to, without the archive', async () => {
  await owner.project('Beacon', 'BEAC');
  await owner.project('Anchor', 'ANCH');
  for (const [key, name] of [
    ['HARB', 'First crossing'],
    ['BEAC', 'First light'],
    ['ANCH', 'Old goal'],
  ]) {
    const goal = { name, horizon: 'now' };
    expect((await owner.post(`/api/projects/${key}/milestones`, goal)).status).toBe(201);
  }
  await owner.task('HARB', 'One', '', { labels: ['Map', 'night'] });
  await owner.task('HARB', 'Two', '', { labels: ['night'] });
  await owner.task('BEAC', 'Three', '', { labels: ['map', 'lamp'] });
  await owner.task('ANCH', 'Four', '', { labels: ['chain'] });
  await owner.send('PATCH', '/api/projects/ANCH', { archived: true });
  const { labels, projects } = (await owner.get('/api/find/choices')).json() as {
    labels: string[];
    projects: unknown[];
  };
  // One label in two spellings is one choice.
  expect(labels.map((label) => label.toLowerCase())).toEqual(['lamp', 'map', 'night']);
  expect(projects).toEqual([
    {
      key: 'HARB',
      name: 'Harbor',
      labels: ['Map', 'night'],
      milestones: [{ milestone: 1, name: 'First crossing' }],
    },
    {
      key: 'BEAC',
      name: 'Beacon',
      labels: ['lamp', 'map'],
      milestones: [{ milestone: 2, name: 'First light' }],
    },
  ]);
});
