import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, type Owner, PASSWORD } from '../support/docket.ts';
import { approve, finish } from '../support/steps.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let problems: string[];

test.beforeEach(async ({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    const expected = message.text().startsWith('Failed to load resource');
    if (['warning', 'error'].includes(message.type()) && !expected) {
      problems.push(message.text());
    }
  });
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
});

test.afterEach(async () => {
  await docket.stop();
  expect(problems).toEqual([]);
});

async function done(project: string, title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task(project, title);
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  await claude.use('submit_for_review', { claim_id: claim, revision: 'r1' });
  await approve(claude, id);
  await finish(claude, claim);
  return { id, claim };
}

async function press(page: Page, button: string, confirm = button): Promise<void> {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: confirm, exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('AC-001: the owner arranges workspaces and projects', async ({ page }) => {
  await page.goto(`${docket.origin}/projects`);
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Port');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Port' })).toBeVisible();

  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Workspace').selectOption({ label: 'Port' });
  await dialog.getByLabel('Name').fill('Harbor');
  await dialog.getByLabel('Key').fill('HARB');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Harbor' })).toBeVisible();

  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
  const edit = page.getByRole('form', { name: 'Project' });
  await edit.getByLabel('Name').fill('Harbour');
  await edit.getByLabel('Repository').fill('https://github.com/octo/harbor');
  await edit.getByLabel('Description').fill('**Tides** first.');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'github.com/octo/harbor' })).toBeVisible();
  await expect(edit.getByRole('status')).toHaveText('Saved');
  await expect(edit.getByLabel('Description')).toHaveValue('**Tides** first.');

  const allows = page.getByRole('switch', { name: 'Agents complete tasks' });
  await allows.click();
  await expect(allows).toBeChecked();
  await page.reload();
  await expect(allows).toBeChecked();

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Projects' }).click();
  const archived = page.getByRole('list', { name: 'Archived' });
  await expect(archived.getByRole('link', { name: /Harbour/ })).toBeVisible();
  await archived.getByRole('link', { name: /Harbour/ }).click();
  await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();

  await press(page, 'Delete', 'Delete project');
  await expect(page).toHaveURL(`${docket.origin}/projects`);
  const deleted = page.getByRole('list', { name: 'Deleted' });
  await expect(deleted.getByRole('listitem')).toContainText('Project');

  const act = async (name: string, entry: string): Promise<void> => {
    await page.getByRole('button', { name: `Actions of ${name}` }).click();
    await page.getByRole('button', { name: entry, exact: true }).click();
  };
  await act('Port', 'Edit');
  await page.getByRole('dialog').getByLabel('Name').fill('Ports');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await act('Ports', 'Archive');
  await expect(archived.getByRole('listitem')).toContainText('Ports');
  await page.getByRole('button', { name: 'Restore Ports' }).click();
  await expect(page.getByRole('heading', { name: 'Ports' })).toBeVisible();
  await act('Ports', 'Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Ports' })).toHaveCount(0);
  await expect(deleted.getByRole('listitem')).toHaveCount(2);
});

test('AC-040 in part: the next task stays open when the answer about the last one is late', async ({
  page,
}) => {
  await owner.project('Anchor', 'ANCH');
  const first = await owner.task('ANCH', 'Pick a color');
  const second = await owner.task('ANCH', 'Order rope');
  await claude.use('cancel_task', { task: first, reason: 'No color' });
  await claude.use('cancel_task', { task: second, reason: 'Enough rope' });
  const list = page.getByRole('list', { name: 'Cancelled by agents' });
  await list.getByRole('button', { name: 'Pick a color' }).click();

  // The home page has its new content before the sidebar has.
  const late = Promise.withResolvers<undefined>();
  let answered = 0;
  await page.route('**/api/projects', async (route) => {
    await late.promise;
    await route.continue().catch(() => undefined);
    answered++;
  });
  await page.getByRole('region', { name: first }).getByRole('button', { name: 'Reopen' }).click();
  await expect(list).not.toContainText('Pick a color');
  await list.getByRole('button', { name: 'Order rope' }).click();
  await expect(page).toHaveURL(new RegExp(`/waiting/${second}$`));
  late.resolve(undefined);
  await expect.poll(() => answered).toBeGreaterThan(0);
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(new RegExp(`/waiting/${second}$`));
  await expect(page.getByRole('region', { name: second })).toBeVisible();
});

test('AC-040: the owner decides about each task on the home page', async ({ page }) => {
  await owner.project('Anchor', 'ANCH');
  await owner.project('Buoy', 'BUOY');
  await owner.project('Harbor', 'HARB');
  await owner.send('PATCH', '/api/projects/HARB', { agents_complete: true });
  const asked = await owner.task('ANCH', 'Pick a color');
  const { claim_id: claim } = (await claude.use('start_task', { task: asked })).data;
  await claude.use('ask_owner', { claim_id: claim, question: 'Which color?' });
  const accepted = await done('ANCH', 'Show tide times');
  const changed = await done('BUOY', 'Count the berths');
  await claude.use('update_task', {
    task: changed.id,
    changes: { description: 'Another goal.' },
    version: 1,
  });
  const cancelled = await owner.task('BUOY', 'Order rope');
  await claude.use('cancel_task', { task: cancelled, reason: 'Enough rope' });
  const reopened = await done('HARB', 'Draw the map');
  await claude.use('move_task', { task: reopened.id, to: 'ready', reason: 'One pier is missing' });
  const byAgent = await done('HARB', 'List the boats');
  await claude.use('move_task', { task: byAgent.id, to: 'completed' });

  const section = (id: string): Locator => page.getByRole('region', { name: id });
  const open = async (list: string, title: string): Promise<void> => {
    await page
      .getByRole('list', { name: list, exact: true })
      .getByRole('button', { name: title })
      .click();
  };
  await open('Questions', 'Pick a color');
  await section(asked).getByRole('button', { name: 'Write an answer' }).click();
  await page.getByRole('dialog').getByLabel('Answer').fill('Blue');
  await page.getByRole('dialog').getByRole('button', { name: 'Answer' }).click();
  await expect(page.getByRole('list', { name: 'Questions' })).toHaveCount(0);

  await open('Done', 'Show tide times');
  await expect(section(accepted.id)).not.toContainText('An agent changed the title');
  await section(accepted.id).getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByRole('list', { name: 'Done' })).not.toContainText('Show tide times');

  await open('Done', 'Count the berths');
  await expect(section(changed.id)).toContainText(
    'An agent changed the title or the description after the hand-over',
  );
  await section(changed.id).getByRole('button', { name: 'Send back' }).click();
  await page.getByRole('dialog').getByLabel('Comment').fill('Count again');
  await page.getByRole('dialog').getByRole('button', { name: 'Send back' }).click();
  await expect(page.getByRole('list', { name: 'Done' })).toHaveCount(0);

  await open('Cancelled by agents', 'Order rope');
  await section(cancelled).getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('list', { name: 'Cancelled by agents' })).toHaveCount(0);

  await expect(page.getByRole('list', { name: 'Reopened by agents' })).toContainText(reopened.id);
  await open('Completed by agents', 'List the boats');
  await expect(section(byAgent.id)).toContainText(/Completed by.*Claude/);
  await expect(page).toHaveURL(new RegExp(`/waiting/${byAgent.id}$`));

  // A Completed task shows the change on its page, and an unchanged one does not.
  await claude.use('update_task', {
    task: byAgent.id,
    changes: { description: 'A goal after the end.' },
    version: 1,
  });
  await page.goto(`${docket.origin}/tasks/${byAgent.id}`);
  const note = page.getByText('An agent changed the title or the description');
  await expect(note).toBeVisible();
  await page.goto(`${docket.origin}/tasks/${accepted.id}`);
  await expect(page.getByRole('heading', { name: 'Show tide times' })).toBeVisible();
  await expect(note).toHaveCount(0);

  docket.advance(7 * 24 * 60 + 1);
  await page.goto(docket.origin);
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Completed by agents' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Reopened by agents' })).toHaveCount(0);
});

test('AC-044 in part: the pages fit on a phone, in both themes', async ({ page }) => {
  await owner.project('Harbor', 'HARB');
  await owner.project('Anchor', 'ANCH');
  const workspace = 'A workspace with a rather long name that must wrap';
  await owner.post('/api/workspaces', { name: workspace });
  await owner.send('PATCH', '/api/projects/ANCH', { archived: true });
  await owner.send('PATCH', '/api/projects/HARB', {
    repository: `https://github.com/octo/${'harbor'.repeat(12)}`,
    description: `Rules\n\n\`${'x'.repeat(120)}\``,
    agents_complete: true,
  });
  const { id } = await done('HARB', 'List the boats');
  await claude.use('move_task', { task: id, to: 'completed' });
  await page.setViewportSize({ width: 360, height: 740 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of [
      '/projects',
      '/projects/HARB',
      '/projects/HARB/milestones',
      '/projects/HARB/settings',
      `/waiting/${id}`,
    ]) {
      await page.goto(docket.origin + path);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(
        page.getByText(path === '/projects' ? workspace : 'Harbor').first(),
      ).toBeVisible();
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll('html, main')].map(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      );
      expect(overflow, path).toEqual([0, 0]);
      expect((await new AxeBuilder({ page }).analyze()).violations, path).toEqual([]);
    }
    await page.goto(`${docket.origin}/projects/HARB/settings`);
    const address = page.getByRole('link', { name: /^github\.com/ });
    expect((await address.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await page.goto(`${docket.origin}/projects`);
    for (const name of ['New workspace', 'Edit', 'Delete']) {
      if (name !== 'New workspace') {
        const menu = page.getByRole('button', { name: `Actions of ${workspace}` });
        expect((await menu.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await menu.click();
      }
      const button = page.getByRole('button', { name, exact: true });
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await button.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  }
});
