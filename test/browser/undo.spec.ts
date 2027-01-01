// Slice 35: the offer to take the last change back (SPEC.md, R-078).
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, Owner } from '../support/docket.ts';
import { approve, finish, submit } from '../support/steps.ts';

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

async function handOver(docket: Docket, owner: Owner, title = 'Read the sensor'): Promise<string> {
  const agent = await Agent.connect(docket, (await owner.key(`Claude ${title}`)).key);
  const id = await owner.task('HARB', title);
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  await submit(agent, claim);
  await approve(agent, id);
  expect((await finish(agent, claim)).ok).toBe(true);
  return id;
}

const offer = (page: Page): Locator => page.locator('[role=status] .undo');

test('AC-078: Complete has Undo for 8 seconds', async ({ page, docket, owner }) => {
  await handOver(docket, owner);
  await page.clock.install();
  await page.goto(`${docket.origin}/inbox`);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(offer(page)).toContainText('HARB-1 completed');
  await page.clock.runFor(7_000);
  await expect(offer(page)).toBeVisible();
  await page.clock.runFor(2_000);
  await expect(offer(page)).toHaveCount(0);
});

test('AC-078: Undo brings the task back to the Inbox', async ({ page, docket, owner }) => {
  const id = await handOver(docket, owner);
  await page.goto(`${docket.origin}/inbox`);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Read the sensor' })).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).include('.undo').analyze();
  expect(violations).toEqual([]);
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: 'Read the sensor' })).toBeVisible();
  await expect(offer(page)).toHaveCount(0);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.getByText('Took the change back')).toBeVisible();
});

test('AC-078: a refused Undo says why', async ({ page, docket, owner }) => {
  const id = await handOver(docket, owner);
  await page.goto(`${docket.origin}/inbox`);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(offer(page)).toBeVisible();
  await owner.post(`/api/tasks/${id}/column`, { column: 'backlog' });
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('This cannot be taken back. HARB-1 changed again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('AC-078: the offer is above the bar of the phone', async ({ page, docket, owner }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await handOver(docket, owner);
  await page.goto(`${docket.origin}/waiting/HARB-1`);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  const button = await offer(page).getByRole('button', { name: 'Undo' }).boundingBox();
  const bar = await page.getByRole('link', { name: 'Plan', exact: true }).boundingBox();
  expect(button?.height).toBeGreaterThanOrEqual(44);
  expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThan(bar?.y ?? 0);
});

test('AC-078: a send-back has no Undo, and ends the offer from before', async ({
  page,
  docket,
  owner,
}) => {
  await handOver(docket, owner);
  await handOver(docket, owner, 'Show tide times');
  await page.goto(`${docket.origin}/waiting/HARB-1`);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(offer(page)).toContainText('HARB-1 completed');
  await expect(page.getByRole('heading', { name: 'Show tide times' })).toBeVisible();
  await page.getByRole('button', { name: 'Send back' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Again');
  await page.getByRole('dialog').getByRole('button', { name: 'Send back' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('AC-078: a drag on the board has Undo', async ({ page, docket, owner }) => {
  await owner.task('HARB', 'Show tide times');
  await page.goto(`${docket.origin}/board`);
  const column = (name: string): Locator => page.getByRole('region', { name, exact: true });
  const card = page.getByRole('link', { name: 'Show tide times' });
  await column('Ready').locator(card).dragTo(column('Review'));
  await expect(offer(page)).toContainText('HARB-1 moved to Review');
  await expect(column('Review').locator(card)).toBeVisible();
  await offer(page).getByRole('button', { name: 'Undo' }).click();
  await expect(column('Ready').locator(card)).toBeVisible();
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
