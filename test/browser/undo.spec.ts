// Slice 35: the offer to take the last change back (SPEC.md, R-078).
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, Owner } from '../support/docket.ts';
import { taskState } from '../support/frame.ts';

const test = base.extend<{ docket: Docket; owner: Owner }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start({ password: false, env: { DOCKET_LOGIN: 'off' } });
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    const owner = new Owner(docket, docket.origin);
    await owner.project('Harbor', 'HARB');
    await use(owner);
  },
});

/** Opens a new task, and completes it there. */
async function complete(page: Page, docket: Docket, owner: Owner): Promise<string> {
  const id = await owner.task('HARB', 'Read the sensor');
  await page.goto(`${docket.origin}/tasks/${id}`);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(offer(page)).toContainText(`${id} done`);
  return id;
}

const offer = (page: Page): Locator => page.locator('[role=status] .undo');

test('AC-078: Complete has Undo for 8 seconds', async ({ page, docket, owner }) => {
  await page.clock.install();
  await complete(page, docket, owner);
  await page.clock.runFor(7_000);
  await expect(offer(page)).toBeVisible();
  await page.clock.runFor(2_000);
  await expect(offer(page)).toHaveCount(0);
});

test('AC-078: Undo brings the task back', async ({ page, docket, owner }) => {
  await complete(page, docket, owner);
  await expect(taskState(page)).toHaveText('Done');
  const { violations } = await new AxeBuilder({ page }).include('.undo').analyze();
  expect(violations).toEqual([]);
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(taskState(page)).toHaveText('Next');
  await expect(offer(page)).toHaveCount(0);
  await expect(page.getByText('Took the change back')).toBeVisible();
});

test('AC-078: a refused Undo says why', async ({ page, docket, owner }) => {
  const id = await complete(page, docket, owner);
  await owner.post(`/api/tasks/${id}/state`, { to: 'later' });
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('This cannot be taken back. HARB-1 changed again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('AC-078: a change of the order of tasks and of projects has Undo', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Anchor', 'ANCH');
  for (const title of ['Read the sensor', 'Paint the pier']) {
    await owner.task('HARB', title);
  }
  await owner.task('ANCH', 'Oil the chain');
  await page.goto(docket.origin);
  const tasks = page.getByRole('list', { name: 'Next in Harbor' }).getByRole('listitem');
  const move = async (name: string): Promise<void> => {
    await page.getByRole('button', { name: `Move ${name}` }).click();
    await page.getByRole('button', { name: 'Move up' }).click();
  };
  await move('HARB-2');
  await expect(tasks).toContainText(['Paint the pier', 'Read the sensor']);
  await expect(offer(page)).toContainText('HARB-2 moved');
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(tasks).toContainText(['Read the sensor', 'Paint the pier']);

  const projects = page.getByRole('main').getByRole('heading', { level: 2 });
  await expect(projects).toHaveText(['Harbor', 'Anchor']);
  await move('Anchor');
  await expect(projects).toHaveText(['Anchor', 'Harbor']);
  await expect(offer(page)).toContainText('Anchor moved');
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(projects).toHaveText(['Harbor', 'Anchor']);
});

test('AC-078: the offer is above the bar of the phone', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await complete(page, docket, owner);
  const button = await offer(page).getByRole('button', { name: 'Undo' }).boundingBox();
  const bar = await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Plan', exact: true })
    .boundingBox();
  expect(button?.height).toBeGreaterThanOrEqual(44);
  expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThan(bar?.y ?? 0);
});

test('AC-078: a move that ends a claim has no Undo, and ends the offer from before', async ({
  page,
  docket,
  owner,
}) => {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const claimed = await owner.task('HARB', 'Show tide times');
  await agent.use('start_task', { task: claimed });
  await agent.close();
  await complete(page, docket, owner);
  await page.getByRole('navigation').getByRole('link', { name: 'Plan' }).click();
  await page.getByRole('link', { name: 'Show tide times' }).click();
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(taskState(page)).toHaveText('Later');
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0, { timeout: 2_000 });
});

test('AC-078: a long name keeps Undo on the phone', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const name = 'W'.repeat(100);
  await agent.use('save_milestone', { project: 'HARB', name, target: '2027-01-07' });
  await page.goto(`${docket.origin}/projects/HARB/settings`);
  const milestones = page.getByRole('region', { name: 'Milestones' });
  await milestones.getByRole('button', { name: 'Actions of' }).click();
  await milestones.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Target date').fill('2027-01-08');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  const undo = offer(page).getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  const button = await undo.boundingBox();
  expect((button?.x ?? 0) + (button?.width ?? 0)).toBeLessThanOrEqual(360);
});

test('the place of the offer moves nothing on the phone', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await owner.task('HARB', 'Show tide times');
  await page.goto(`${docket.origin}/more`);
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
  expect((await page.getByRole('main').boundingBox())?.y).toBe(0);
});
