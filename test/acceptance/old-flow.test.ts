// What an update from 0.3 makes of the old work (SPEC.md, R-090). 0.3.1 wrote the fixture of version
// 27. test/acceptance/order.test.ts has the places and the file that the update keeps.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor, ProjectTasks, TaskState } from '../../src/shared/schemas.ts';
import { Agent, Docket, type Owner } from '../support/docket.ts';
import { FakeGitHub } from '../support/github.ts';
import { buildRelease } from '../support/release.ts';

const PULL = 'https://github.com/octo/harbor/pull';
const GONE = [
  'submissions',
  'submission_pulls',
  'reviews',
  'handovers',
  'questions',
  'statuses',
  'views',
];
const AT = (minute: number): string => `2027-01-04T09:${minute}:00.000Z`;

interface Shown {
  state: TaskState;
  cancelled: boolean;
  since: string;
  waits_for_merge: boolean;
  holder: Actor | null;
  completion: { by: Actor; at: string } | null;
  notes: { by: Actor; at: string; text: string }[];
}

let docket: Docket;
let owner: Owner;
let claude: Agent;

async function update(statements = ''): Promise<void> {
  docket = await Docket.start({ database: 'version-27.sql', statements });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Ada')).key);
}

afterEach(async () => {
  await docket.stop();
});

const show = async (id: string): Promise<Shown> =>
  (await owner.get(`/api/tasks/${id}`)).json() as Shown;
/** The notes as an agent reads them, the oldest first. */
const notesOf = async (id: string): Promise<Shown['notes']> =>
  ((await claude.use('get_task', { task: id })).data as unknown as Shown).notes.toReversed();

describe('AC-090: the states of a database that 0.3.1 wrote', () => {
  it('completes only what was handed over and merged, and keeps the rest in work', async () => {
    await update();
    const states = await Promise.all(
      [12, 14, 15, 16, 17, 18, 19].map(async (number) => {
        const { state, waits_for_merge } = await show(`HARB-${number}`);
        return [number, state, waits_for_merge];
      }),
    );
    expect(states).toEqual([
      // In review.
      [12, 'doing', false],
      // Done without a pull request, with an open one, a closed one, and a merged one.
      [14, 'doing', false],
      [15, 'doing', true],
      [16, 'doing', false],
      [17, 'done', false],
      // Its links were removed, and replaced.
      [18, 'doing', false],
      [19, 'doing', false],
    ]);
    // The time of the end is the one of the hand-over, so old work does not look new.
    expect(await show('HARB-17')).toMatchObject({
      since: AT(19),
      completion: { by: { kind: 'system' }, at: AT(19) },
    });
  });

  it('needs each of several pull requests', async () => {
    const link = (task: string, pull: number): string => `
      INSERT INTO task_pulls VALUES ('${task}', ${pull}, 1);
      INSERT INTO submission_pulls VALUES ('${task}', 1, ${pull}, 1, '${'1'.repeat(40)}');`;
    await update(`
      ${link('HARB-17', 1)}
      ${link('HARB-16', 3)}
      UPDATE pulls SET state = 'merged' WHERE number = 6;
      UPDATE submission_pulls SET pull = 6 WHERE task = 'HARB-19';
      INSERT INTO task_pulls VALUES ('HARB-18', 4, 0), ('HARB-18', 5, 1);`);
    const state = async (id: string): Promise<unknown[]> => {
      const { state: now, waits_for_merge } = await show(id);
      return [now, waits_for_merge];
    };
    // Merged and open, closed and merged, the same merged one again, and one more than handed over.
    expect(await state('HARB-17')).toEqual(['doing', true]);
    expect(await state('HARB-16')).toEqual(['doing', false]);
    expect(await state('HARB-19')).toEqual(['done', false]);
    expect(await state('HARB-18')).toEqual(['doing', false]);
  });

  it('moves a task with an open question to Later, in the order of 0.3', async () => {
    await update(`UPDATE tasks SET priority = 'high' WHERE id = 'HARB-10'`);
    const { later, next, doing } = (
      await owner.get('/api/projects/HARB/tasks')
    ).json() as ProjectTasks;
    const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id);
    // Urgent, High, Normal, Normal and younger, Low.
    expect(ids(later)).toEqual(['HARB-2', 'HARB-10', 'HARB-3', 'HARB-13', 'HARB-1']);
    expect(ids(next)).not.toContain('HARB-10');
    expect(ids(doing)).toEqual([
      'HARB-11',
      'HARB-12',
      'HARB-14',
      'HARB-15',
      'HARB-16',
      'HARB-18',
      'HARB-19',
    ]);
  });

  it.each([
    ['of one moment', ''],
    [
      'with its own minute each',
      "UPDATE moves SET at = printf('2027-01-04T08:%02d:00.000Z', row) WHERE task = 'HARB-12'",
    ],
  ])(
    'keeps the claim of a task in review, and the moves %s with their old names',
    async (_, set) => {
      await update(set);
      expect((await show('HARB-12')).holder).toMatchObject({ kind: 'agent', name: 'Codex' });
      const { activity } = (await owner.get('/api/tasks/HARB-12')).json() as {
        activity: { by: Actor; change: { field: string; old: string; new: string } | null }[];
      };
      const moves = activity
        .filter(({ change }) => change?.field === 'state')
        .map(({ by, change }) => [by.kind, change?.old, change?.new]);
      expect(moves).toEqual([
        ['system', 'review', 'active'],
        ['agent', 'active', 'review'],
        ['system', 'review', 'active'],
        ['agent', 'active', 'review'],
        ['agent', 'ready', 'active'],
        ['agent', 'backlog', 'ready'],
      ]);
    },
  );
});

describe('AC-090: the texts of the old flow are notes', () => {
  it('has each field of a submission, a review and a hand-over, with its actor and time', async () => {
    await update(`
      UPDATE submissions SET note = 'marker-note', revision = 'marker-revision',
        at = '${AT(30)}' WHERE task = 'HARB-15';
      UPDATE reviews SET reviewer = 'marker-reviewer', findings = '["marker-one","marker-two"]',
        at = '${AT(31)}' WHERE task = 'HARB-15';
      UPDATE handovers SET summary = 'marker-summary', how_to_check = 'marker-steps',
        not_tested = 'marker-untested', at = '${AT(32)}' WHERE task = 'HARB-15';`);
    const notes = await notesOf('HARB-15');
    expect(notes.map(({ by, at }) => ({ by, at }))).toEqual([
      { by: { kind: 'agent', name: 'Claude', claim: 1 }, at: AT(30) },
      { by: { kind: 'agent', name: 'Codex' }, at: AT(31) },
      { by: { kind: 'agent', name: 'Claude', claim: 1 }, at: AT(32) },
    ]);
    const [submission = '', review = '', handover = ''] = notes.map(({ text }) => text);
    expect(submission).toContain('marker-note');
    expect(submission).toContain('marker-revision');
    expect(submission).toContain(`${PULL}/1`);
    expect(submission).toContain('1'.repeat(40));
    expect(review).toContain('marker-reviewer');
    expect(review).toMatch(/approved/i);
    expect(review).toContain('marker-one');
    expect(review).toContain('marker-two');
    expect(handover).toContain('marker-summary');
    expect(handover).toContain('marker-steps');
    expect(handover).toContain('marker-untested');
  });

  it('has a submission that nobody reviewed, and the order of several', async () => {
    await update();
    const texts = (await notesOf('HARB-12')).map(({ text }) => text);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toContain('first-revision');
    expect(texts[1]).toContain('Finding 1');
    expect(texts[1]).toMatch(/requested changes/i);
    expect(texts[2]).toContain('second-revision');
  });

  it('has a question with each answer and its result, and what the owner said', async () => {
    await update();
    const [question, answer] = await notesOf('HARB-9');
    expect(question).toMatchObject({ by: { kind: 'agent', name: 'Claude', claim: 1 }, at: AT(11) });
    for (const part of ['Which color?', 'Red', 'It is easy to see.', 'Green', 'It is calm.']) {
      expect(question?.text).toContain(part);
    }
    expect(answer).toMatchObject({ by: { kind: 'owner' }, at: AT(11) });
    expect(answer?.text).toContain('Red');
    expect(answer?.text).toContain('A dark one');
    // An open question, and one that Docket asked.
    expect(await notesOf('HARB-10')).toMatchObject([{ by: { kind: 'agent', name: 'Claude' } }]);
    expect((await notesOf('HARB-13')).at(-1)).toMatchObject({
      by: { kind: 'system' },
      text: expect.stringContaining('Three reviews in a row') as string,
    });
  });

  it('keeps the notes of agents between them, in the order of the time', async () => {
    await update(`
      INSERT INTO notes (task, kind, text, key, claim, at) VALUES
        ('HARB-15', 'progress', 'Before', 1, 1, '${AT(10)}'),
        ('HARB-15', 'progress', 'After', 1, 1, '${AT(40)}');`);
    const texts = (await notesOf('HARB-15')).map(({ text }) => text);
    expect(texts).toHaveLength(5);
    expect([texts[0], texts[4]]).toEqual(['Before', 'After']);
  });

  it('keeps the order of a release and the next note of the same moment', async () => {
    const note = (kind: string, text: string, claim: number): string =>
      `('HARB-11', '${kind}', '${text}', 1, ${claim}, '${AT(40)}')`;
    await update(`INSERT INTO notes (task, kind, text, key, claim, at) VALUES
      ${note('release', 'Released', 1)}, ${note('progress', 'Taken again', 2)};`);
    const texts = (await notesOf('HARB-11')).map(({ text }) => text);
    expect(texts).toEqual(['Half of it', 'Released', 'Taken again']);
  });

  it('puts a release after the submission and the review of the same moment', async () => {
    await update(`INSERT INTO notes (task, kind, text, key, claim, at)
      SELECT task, 'release', 'Released', key, claim, at FROM submissions
      WHERE task = 'HARB-12' AND number = 2;
      INSERT INTO notes (task, kind, text, key, claim, at)
      SELECT task, 'progress', 'Taken again', key, claim + 1, at FROM submissions
      WHERE task = 'HARB-12' AND number = 2;`);
    const texts = (await notesOf('HARB-12')).map(({ text }) => text.split(/[:\n]/)[0]);
    expect(texts.slice(-5)).toEqual([
      'Submission 1 for a review.',
      'Review of submission 1 by R',
      'Submission 2 for a review.',
      'Released',
      'Taken again',
    ]);
  });

  it('has the comment of the owner who sent the task back, and not one that was taken back', async () => {
    const move = (category: string, actor: string, at: string, note: string, undone = 0): string =>
      `('HARB-14', '${category}', '${actor}', '${at}', '${note}', ${undone})`;
    await update(`
      UPDATE handovers SET at = '${AT(40)}' WHERE task = 'HARB-14';
      UPDATE moves SET actor = 'owner', key = NULL, at = '${AT(40)}'
        WHERE task = 'HARB-14' AND category = 'ready';
      INSERT INTO moves (task, category, actor, at, note, undone) VALUES
        ${move('ready', 'owner', AT(40), 'Taken back', 1)},
        ${move('done', 'owner', AT(40), '', 2)},
        ${move('ready', 'owner', AT(40), 'Too slow on a phone')};
      UPDATE tasks SET category = 'ready', status = 9 WHERE id = 'HARB-14';`);
    const notes = await notesOf('HARB-14');
    expect(notes.at(-2)?.text).toContain('How to check: ');
    expect(notes.at(-1)).toEqual({
      by: { kind: 'owner' },
      at: AT(40),
      text: 'Sent back: Too slow on a phone',
    });
    expect(JSON.stringify(notes)).not.toContain('Taken back');
    // The activity has it once.
    const { activity } = (await owner.get('/api/tasks/HARB-14')).json() as {
      activity: { text: string; details: string[] }[];
    };
    const told = activity.filter(({ details }) => details.join().includes('Too slow on a phone'));
    expect(told).toMatchObject([
      { text: 'Sent the task back', change: { field: 'state', old: 'done', new: 'ready' } },
    ]);
  });

  it('puts such a comment before the next hand-over of the same moment', async () => {
    await update(`
      INSERT INTO submissions (task, number, revision, note, key, claim, at)
        SELECT task, 2, 'second', '', key, 2, at FROM submissions
        WHERE task = 'HARB-14';
      INSERT INTO handovers (task, submission, summary, how_to_check, key, claim, at, last_change)
        SELECT task, 2, 'Faster now.', 'Open it.', key, 2, at, last_change FROM handovers
        WHERE task = 'HARB-14';
      INSERT INTO moves (task, category, actor, key, claim, at, note) VALUES
        ('HARB-14', 'ready', 'owner', NULL, NULL, '${AT(16)}', 'Too slow'),
        ('HARB-14', 'active', 'agent', 1, 2, '${AT(16)}', ''),
        ('HARB-14', 'review', 'agent', 1, 2, '${AT(16)}', ''),
        ('HARB-14', 'done', 'agent', 1, 2, '${AT(16)}', '');`);
    const texts = (await notesOf('HARB-14')).map(({ text }) => text.split('\n')[0]);
    expect(texts.slice(-4)).toEqual([
      'It works.',
      'Sent back: Too slow',
      'Submission 2 for a review.',
      'Faster now.',
    ]);
  });

  it('gives the longest hand-over to an agent in full', async () => {
    const long = (mark: string): string => `${mark}${'x'.repeat(3_900)}${mark}`;
    await update(`UPDATE handovers SET summary = '${long('A')}', how_to_check = '${long('B')}',
      not_tested = '${long('C')}' WHERE task = 'HARB-14';`);
    const [handover] = (await notesOf('HARB-14')).slice(-1);
    for (const mark of ['A', 'B', 'C']) {
      expect(handover?.text).toContain(long(mark));
    }
  });
});

it('AC-060 in part: updates a database of version 2 and keeps its data', async () => {
  docket = await Docket.start({ database: 'version-2.sql' });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('New agent')).key);
  const told = async (id: string): Promise<unknown[]> => [
    (await show(id)).state,
    ...(await notesOf(id)).map(({ text }) => text.replaceAll(/\s+/g, ' ')),
  ];
  const submission = (number: number): string =>
    `Submission ${number} for a review. Revision: r${number}`;
  const review = (number: number, result: string): string =>
    `Review of submission ${number} by A reviewer: ${result}`;
  const changes = (number: number): string[] => [
    submission(number),
    review(number, `requested changes. - Finding ${number}`),
  ];
  expect(await told('HARB-1')).toEqual([
    'doing',
    ...changes(1),
    submission(2),
    review(2, 'approved.'),
    'Handed over works. How to check: Open it.',
  ]);
  expect(await told('HARB-2')).toEqual([
    'done',
    submission(1),
    review(1, 'approved.'),
    'Completed works. How to check: Open it.',
  ]);
  expect(await told('HARB-3')).toEqual(['doing', ...changes(1), ...changes(2)]);
  expect(await told('HARB-4')).toEqual([
    'doing',
    ...changes(1),
    ...changes(2),
    submission(3),
    review(3, 'approved.'),
    ...changes(4),
  ]);
  // Another agent can take over a task from before and finish it.
  docket.advance(200);
  const { data } = await claude.use('start_task', { task: 'HARB-3', take_over: true });
  const finished = await claude.use('finish_task', { task: 'HARB-3', claim_id: data.claim_id });
  expect(finished.data.state).toBe('done');
});

describe('AC-090: after the update', () => {
  it('has no table of the old flow, and a second start changes nothing', async () => {
    await update();
    const dump = (): unknown[] => {
      const db = new Database(join(docket.data, 'docket.db'), { readonly: true });
      const rows = ['tasks', 'notes', 'moves', 'claims', 'pulls', 'projects', 'changes'].map(
        (table) => db.prepare(`SELECT * FROM ${table}`).all(),
      );
      const names = db
        .prepare(`SELECT name FROM sqlite_schema WHERE type = 'table'`)
        .pluck()
        .all() as string[];
      expect(db.pragma('foreign_key_check')).toEqual([]);
      db.close();
      for (const gone of GONE) {
        expect(names).not.toContain(gone);
      }
      return rows;
    };
    const first = dump();
    await docket.restart();
    expect(dump()).toEqual(first);
  });

  it('has the state of each old category, and the reason of a cancelled task', async () => {
    await update();
    const { later, next, doing, done } = (
      await owner.get('/api/projects/HARB/tasks?done=all')
    ).json() as ProjectTasks;
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec(readFileSync(join(import.meta.dirname, '../fixtures/version-27.sql'), 'utf8'));
    const old = (categories: string): string[] =>
      db
        .prepare<[], string>(
          `SELECT id FROM tasks WHERE project = 'HARB' AND category IN (${categories}) ORDER BY id`,
        )
        .pluck()
        .all();
    const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id).toSorted();
    // HARB-10 and HARB-13 were in Ready with an open question. HARB-17 was in Done, and merged.
    expect(ids(later)).toEqual([...old("'backlog'"), 'HARB-10', 'HARB-13'].toSorted());
    expect(ids(next)).toEqual(old("'ready'").filter((id) => !['HARB-10', 'HARB-13'].includes(id)));
    const open = old("'active', 'review', 'done'").filter((id) => id !== 'HARB-17');
    expect(ids(doing)).toEqual(open);
    expect(ids(done)).toEqual([...old("'completed', 'cancelled'"), 'HARB-17'].toSorted());
    const [cancelled = ''] = old("'cancelled'");
    const reason = db
      .prepare<[string], string>(
        `SELECT note FROM moves WHERE task = ? AND category = 'cancelled' ORDER BY row DESC`,
      )
      .pluck()
      .get(cancelled);
    db.close();
    expect(reason).toMatch(/\w/);
    expect(await show(cancelled)).toMatchObject({
      state: 'done',
      cancelled: true,
      cancellation: { reason },
      completion: null,
    });
    expect(done.filter((task) => task.cancelled).map(({ id }) => id)).toEqual([cancelled]);
  });

  it('has no name of a status, no saved view and no measured wait', async () => {
    await update(`
      UPDATE statuses SET name = 'zzmstatus' WHERE name = 'Soon';
      UPDATE views SET name = 'zzmview', filter = '{"text":"zzmfilter"}';
      INSERT INTO changes (task, field, old, new, actor, at)
        VALUES ('HARB-6', 'status', 'Ready', 'zzmstatus', 'owner', '${AT(40)}');`);
    expect(docket.storedBytes()).toContain('zzmstatus');
    // The file of 0.3 is beside the data and keeps them. The new database does not.
    for (const name of readdirSync(docket.data).filter((file) => file.startsWith('docket.db'))) {
      expect(readFileSync(join(docket.data, name), 'latin1')).not.toMatch(/zzm[a-z]+/);
    }
  });

  it('continues a claim with its claim_id', async () => {
    const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');
    const key = `dkt_${'k'.repeat(43)}`;
    const claim = `clm_${'c'.repeat(43)}`;
    docket = await Docket.start({
      database: 'version-27.sql',
      statements: `UPDATE claims SET secret_hash = '${hashOf(claim)}' WHERE task = 'HARB-11';
        UPDATE keys SET key_hash = '${hashOf(key)}' WHERE name = 'Claude';`,
    });
    owner = await docket.login();
    const old = await Agent.connect(docket, key);
    const logged = await old.use('log_progress', { claim_id: claim, note: 'Still mine' });
    expect(logged.data).toMatchObject({ task: 'HARB-11', state: 'doing' });
    expect((await old.use('finish_task', { task: 'HARB-11', claim_id: claim })).ok).toBe(true);
    expect(await show('HARB-11')).toMatchObject({
      state: 'done',
      completion: { by: { kind: 'agent', name: 'Claude', claim: 1 } },
    });
  });

  it('calls no move of Docket a reopening', async () => {
    await update();
    const { activity } = (await owner.get('/api/tasks/HARB-14')).json() as {
      activity: { by: Actor; text: string }[];
    };
    const own = activity.filter(({ by }) => by.kind === 'system').map(({ text }) => text);
    expect(own).toContain('Moved to Doing');
    expect(own).not.toContain('Reopened the task');
  });

  it('does not open in 0.3.1', async () => {
    await update();
    await docket.crash();
    await expect(
      Docket.start({
        main: buildRelease('v0.3.1'),
        restoreFile: join(docket.data, 'docket.db'),
        password: false,
      }),
    ).rejects.toThrow();
  });
});

describe('the update of the version before the four states', () => {
  it('keeps the work, the places, the notes and what was taken back', async () => {
    const github = await FakeGitHub.start();
    github.set('octo/harbor#20');
    docket = await Docket.start({ database: 'version-30.sql', env: github.env });
    owner = await docket.login();
    claude = await Agent.connect(docket, (await owner.key('Ada')).key);
    const { later, next, doing, done } = (
      await owner.get('/api/projects/HARB/tasks')
    ).json() as ProjectTasks;
    const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id);
    expect(ids(later)).toEqual(['HARB-1', 'HARB-8']);
    expect(ids(next)).toEqual(['HARB-3', 'HARB-9', 'HARB-10', 'HARB-2', 'HARB-11']);
    expect(ids(doing)).toEqual(['HARB-4', 'HARB-5']);
    expect(done).toMatchObject([
      { id: 'HARB-7', cancelled: true },
      { id: 'HARB-6', cancelled: false },
    ]);
    expect((await notesOf('HARB-8')).map(({ text }) => text)).toEqual(['Which color?']);
    expect(await show('HARB-7')).toMatchObject({ cancellation: { reason: 'No use' } });
    expect(await show('HARB-9')).toMatchObject({ reopening: { reason: 'It broke again' } });
    const { activity } = (await owner.get('/api/tasks/HARB-10')).json() as {
      activity: { text: string; change: object | null }[];
    };
    expect(activity.slice(0, 2)).toMatchObject([
      { text: 'Took the change back', change: { old: 'completed', new: 'ready' } },
      { text: 'Completed the task', change: { old: 'ready', new: 'completed' } },
    ]);
    // A move of now has the names of now.
    docket.advance(60);
    await owner.post('/api/tasks/HARB-10/state', { to: 'later' });
    expect((await show('HARB-10')) as unknown).toMatchObject({
      activity: [{ text: 'Moved to Later', change: { old: 'ready', new: 'later' } }, {}, {}, {}],
    });
    expect(await show('HARB-5')).toMatchObject({ waits_for_merge: true, holder: null });
    github.set('octo/harbor#20', { state: 'MERGED' });
    await github.round(docket);
    await expect.poll(async () => (await show('HARB-5')).state).toBe('done');
    await github.stop();
  });
});
