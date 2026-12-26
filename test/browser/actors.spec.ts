// Slice 18: the pages name who made each thing (R-067, AC-067).
import { expect, test, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD } from '../support/docket.ts';
import { KEYS, makeThings, NAMES } from '../support/makers.ts';
import { takeOver } from '../support/steps.ts';

/** How many things of each maker a page shows with an actor. */
const PAGES: Record<string, number> = {
  // Workspaces.
  '/projects': 1,
  // Statuses, milestones.
  '/projects/HARB': 2,
  // Comments, images.
  '/tasks/HARB-1': 2,
  '/dump': 1,
  // Items of the Dump.
  '/search?q=by': 1,
};

/** Each actor of the page that is next to a text such as "Task by Claude", as `maker: name`. */
async function readActors(page: Page): Promise<string[]> {
  return page.getByRole('main').evaluate((main) =>
    [...main.querySelectorAll('.actor')].flatMap((label) => {
      const thing = label.closest('li, figure, summary, .heading, .top');
      const maker = /by (Owner|Claude|Codex)/.exec(thing?.textContent ?? '')?.[1];
      const icon = label.querySelector('[role="img"]')?.getAttribute('aria-label') ?? '';
      return maker === undefined ? [] : [`${maker}: ${icon}, ${label.textContent}`];
    }),
  );
}

test('AC-067: each page names the maker, also after a key got another name', async ({ page }) => {
  const docket = await Docket.start();
  try {
    const owner = await docket.login();
    const claude = await Agent.connect(docket, (await owner.key('Claude')).key);
    const codex = await Agent.connect(docket, (await owner.key('Codex')).key);
    await owner.project('Harbor', 'HARB');
    const views = await makeThings(docket, owner, [
      ['Claude', claude],
      ['Codex', codex],
    ]);
    const created = { created_by: [{ kind: 'agent', name: 'Codex' }] };
    const view = { name: 'Of one key', scope: 'all', layout: 'list', filter: created };
    const { data: saved } = await claude.use('save_view', view);
    const ofKey = (saved as unknown as { view: number }).view;
    const id = await owner.task('HARB', 'Two claims');
    const { claim_id: first } = (await claude.use('start_task', { task: id })).data;
    await claude.use('comment', { task: id, text: 'In the first', claim_id: first });
    docket.advance(121);
    const { claim_id: second } = (await takeOver(claude, id)).data;
    await claude.use('comment', { task: id, text: 'In the second', claim_id: second });
    await claude.use('comment', { task: id, text: 'In none' });
    await claude.close();
    await codex.close();
    await page.goto(`${docket.origin}/login`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for you' })).toBeVisible();

    await page.goto(`${docket.origin}/tasks/${id}`);
    const comments = page.getByRole('list', { name: 'Comments' }).getByRole('listitem');
    await expect(comments).toHaveText([/In the first/, /In the second/, /In none/]);
    await expect(comments.locator('.actor .cut')).toHaveText(['Claude #1', 'Claude #2', 'Claude']);
    const history = page.getByRole('list', { name: 'Activity' }).getByRole('listitem');
    const commented = history.filter({ hasText: 'Commented' }).locator('.actor .cut');
    await expect(commented).toHaveText(['Claude', 'Claude #2', 'Claude #1']);

    const check = async (names: Record<string, string>): Promise<void> => {
      const see = async (path: string, counts: Record<string, number>): Promise<void> => {
        await page.goto(docket.origin + path);
        const expected = Object.entries(counts).flatMap(([maker, times]) =>
          Array.from({ length: times }, () => `${maker}: ${names[maker] ?? ''}`),
        );
        await expect
          .poll(async () => (await readActors(page)).sort(), path)
          .toEqual(expected.sort());
      };
      for (const [path, times] of Object.entries(PAGES)) {
        await see(path, { Owner: times, Claude: times, Codex: times });
      }
      // Files, tags, notes, tasks, projects and other items. The owner made one of the tasks.
      await see('/dump/1', { Owner: 1, Claude: 6, Codex: 6 });
      for (const [index, view] of views.entries()) {
        await see(`/views/${view}`, { [NAMES[index] ?? '']: 1 });
      }
      const ofItem = page.getByText('Created by').locator('.actor').first();
      await page.goto(`${docket.origin}/dump/1`);
      await expect(ofItem).toHaveText('You');
      // The view of one key.
      await page.goto(`${docket.origin}/views/${ofKey}`);
      await expect(page.getByRole('main').getByText('Task by Codex')).toBeVisible();
      await expect(
        page.getByRole('main').getByText(/Task by (Owner|Claude)|another key/),
      ).toHaveCount(0);
      // The three tasks and the three projects of makeThings.
      for (const [index, maker] of NAMES.entries()) {
        for (const path of [`/tasks/HARB-${index + 1}`, `/projects/${KEYS[maker]}`]) {
          await page.goto(docket.origin + path);
          await expect(page.getByRole('heading', { level: 1 })).toContainText(`by ${maker}`);
          const label = page.getByText('Created by').locator('.actor').first();
          await expect(label, path).toHaveText((names[maker] ?? '').split(', ')[1] ?? '');
        }
      }
    };
    const names = { Owner: 'You, You', Claude: 'Agent Claude, CLClaude' };
    await check({ ...names, Codex: 'Agent Codex, COCodex' });
    await owner.send('PATCH', '/api/keys/2', { name: 'Harbor robot' });
    await owner.post('/api/keys/2/revoke');
    const other = await Agent.connect(docket, (await owner.key('Codex')).key);
    const task = { project: 'HARB', title: 'Task of another key' };
    expect((await other.use('create_tasks', { tasks: [task] })).ok).toBe(true);
    await other.close();
    await check({ ...names, Codex: 'Agent Harbor robot, HAHarbor robot' });
    await page.goto('about:blank');
  } finally {
    await docket.stop();
  }
});
