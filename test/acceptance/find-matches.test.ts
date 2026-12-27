// Slice 24: where the search of the owner found a word in a title (SPEC.md, R-043).
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket, type Owner } from '../support/docket.ts';

interface Marked {
  matches: [number, number][];
}

interface Found {
  tasks: (Marked & { title: string; color: number })[];
  milestones: (Marked & { name: string })[];
  ideas: (Marked & { line: string })[];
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

it('marks milestones and ideas too, and gives a task the color of its project', async () => {
  await owner.project('Tides', 'TIDE');
  await owner.task('HARB', 'needle');
  await owner.task('TIDE', 'needle');
  const goal = { name: 'A needle', horizon: 'now' };
  expect((await owner.post('/api/projects/HARB/milestones', goal)).status).toBe(201);
  expect((await owner.post('/api/ideas', { content: 'My needle' })).status).toBe(201);
  const { tasks, milestones, ideas } = await find('needle');
  expect(milestones).toMatchObject([{ name: 'A needle', matches: [[2, 8]] }]);
  expect(ideas).toMatchObject([{ line: 'My needle', matches: [[3, 9]] }]);
  const { projects } = (await owner.get('/api/projects')).json() as {
    projects: { key: string; color: number }[];
  };
  const colorOf = (key: string): number | undefined =>
    projects.find((project) => project.key === key)?.color;
  expect(tasks.map(({ color }) => color)).toEqual([colorOf('HARB'), colorOf('TIDE')]);
  expect(colorOf('HARB')).not.toBe(colorOf('TIDE'));
});

it('keeps the answer of the tool as it was', async () => {
  await owner.task('HARB', 'needle');
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const text = JSON.stringify((await agent.use('find', { query: 'needle' })).data);
  expect(text).toContain('needle');
  expect(text).not.toMatch(/"(?:matches|color)"/);
});
