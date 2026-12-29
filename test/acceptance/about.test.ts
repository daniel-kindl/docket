// The page About and its report (R-081).
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { About } from '../../src/shared/schemas.ts';
import { Docket, type Owner } from '../support/docket.ts';
import { FakeGitHub } from '../support/github.ts';
import { FakeNtfy, TOPIC } from '../support/ntfy.ts';

const MARK = 'lantern';

let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
});

afterEach(async () => {
  await docket.stop();
});

const about = async (of = owner): Promise<About> => (await of.get('/api/about')).json() as About;

it('AC-081: has each fact of this Docket', async () => {
  const empty = await about();
  expect(empty).toMatchObject({ projects: 0, tasks: 0, ideas: 0, files: 0 });
  expect(empty.since).toBe('2027-01-04T09:00:00.000Z');
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
  for (const title of ['One', 'Two', 'Three']) {
    await owner.task('HARB', title);
  }
  const { number: idea } = (await owner.post('/api/ideas', { content: 'An idea' })).json() as {
    number: number;
  };
  const file = await docket.bytes(
    'POST',
    `${docket.origin}/api/ideas/${idea}/files?name=notes.txt`,
    Buffer.from('x'.repeat(1234)),
    { cookie: owner.cookie, origin: docket.origin },
  );
  expect(file.status, file.text).toBe(201);
  const full = await about();
  expect(full).toMatchObject({ projects: 2, tasks: 3, ideas: 1, files: 1234 });
  expect(full.database).toBeGreaterThan(100_000);
});

it('AC-081: the report has no text, name or address of the owner', async () => {
  const github = await FakeGitHub.start();
  const ntfy = await FakeNtfy.start();
  const full = await Docket.start({ env: { ...github.env, ...ntfy.env } });
  try {
    const own = await full.login();
    await own.project(`Project ${MARK}`, 'HARB');
    await own.task('HARB', `Title ${MARK}`, `Text ${MARK}`);
    await own.key(`Key ${MARK}`);
    await own.post('/api/ideas', { content: `Idea ${MARK} https://${MARK}.example/` });
    const { report, version, zone, database, online } = await about(own);
    expect(online).toEqual({ github: true, versions: false, ntfy: true });
    expect(report.split('\n')).toEqual([
      `Docket ${version}`,
      'Running since: 2027-01-04T09:00:00.000Z',
      `Time zone: ${zone}`,
      'Projects: 1',
      'Tasks: 1',
      'Ideas: 1',
      `Database: ${database} bytes`,
      'Files: 0 bytes',
      'GitHub: on',
      'New versions: off',
      'ntfy: on',
    ]);
    for (const part of [MARK, TOPIC, new URL(full.origin).host, 'docket.example']) {
      expect(report).not.toContain(part);
    }
  } finally {
    await full.stop();
    await ntfy.stop();
    await github.stop();
  }
});

it('has the licenses of the packages in the UI', async () => {
  const { text } = await owner.get('/licenses.txt');
  for (const name of ['react', 'wouter', '@tanstack/react-query']) {
    expect(text).toContain(name);
  }
  expect(text).toContain('MIT');
});
