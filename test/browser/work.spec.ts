// Slices 37 and 39: the empty Inbox with the week, and the page At work.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;
let codex: Agent;

test.beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  codex = await Agent.connect(docket, (await owner.key('Codex')).key);
  await owner.project('Harbor', 'HARB');
});

test.afterEach(async () => {
  await docket.stop();
});

async function login(page: Page): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(`${docket.origin}/inbox`);
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
}

async function start(agent: Agent, title: string): Promise<{ id: string; claim: string }> {
  const id = await owner.task('HARB', title);
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  return { id, claim };
}

/** The width of the circle of a finished task. */
async function circle(link: Locator): Promise<number> {
  return (await link.locator('span').boundingBox())?.width ?? 0;
}

async function check(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((one) => `${one.id} ${one.nodes[0]?.html ?? ''}`)).toEqual([]);
  const main = page.getByRole('main');
  expect(await main.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
}

for (const width of [1440, 390]) {
  test(`AC-040 in part: the empty Inbox shows the week and who works at ${width} px`, async ({
    page,
  }) => {
    const long = await start(claude, 'A long night');
    docket.advance(100);
    await claude.use('log_progress', { claim_id: long.claim, note: 'Done' });
    await owner.post(`/api/tasks/${long.id}/state`, { to: 'done' });
    const own = await owner.task('HARB', 'By hand');
    await owner.post(`/api/tasks/${own}/start-timer`);
    docket.advance(36);
    await owner.post(`/api/tasks/${own}/stop-timer`);
    await owner.post(`/api/tasks/${own}/state`, { to: 'done' });
    await start(codex, 'Still at work');
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    await expect(page.getByRole('heading', { name: 'Nothing waits for you' })).toBeVisible();
    const week = page.getByRole('list', { name: 'Completed this week' });
    await expect(week).toContainText('Mon');
    const byAgent = week.getByRole('link', { name: 'A long night, Claude 1 h 40 min' });
    const byHand = week.getByRole('link', { name: 'By hand, You 36 min' });
    const [large, small] = [await circle(byAgent), await circle(byHand)];
    // The area is the time: 100 minutes to 36.
    expect(large / small).toBeCloseTo(10 / 6, 1);
    await expect(byHand.locator('span')).toHaveCSS('background-color', 'rgb(255, 210, 63)');
    const working = page.getByRole('list', { name: 'At work', exact: true });
    await expect(working).toContainText('Still at work');
    await expect(working.getByRole('img', { name: 'Agent Codex' })).toBeVisible();
    await check(page);
    await byAgent.click();
    await expect(page).toHaveURL(`${docket.origin}/tasks/${long.id}`);
  });
}

test('a short task has a small circle in a large target on a phone', async ({ page }) => {
  for (const [title, minutes] of [
    ['One minute', 1],
    ['Four minutes', 4],
  ] as const) {
    const id = await owner.task('HARB', title);
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(minutes);
    await owner.post(`/api/tasks/${id}/stop-timer`);
    await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await login(page);
  const week = page.getByRole('list', { name: 'Completed this week' });
  const one = week.getByRole('link', { name: 'One minute' });
  const four = week.getByRole('link', { name: 'Four minutes' });
  expect((await circle(four)) / (await circle(one))).toBeCloseTo(2, 1);
  const target = await one.boundingBox();
  expect(target?.width).toBeGreaterThanOrEqual(24);
  expect(target?.height).toBeGreaterThanOrEqual(44);
  await check(page);
});

test('AC-079: the owner frees a silent claim, and the rest follows without a reload', async ({
  page,
}) => {
  const silent = await start(codex, 'Silent');
  docket.advance(125);
  const id = await owner.task('HARB', 'Fresh');
  await owner.send('PATCH', `/api/tasks/${id}`, {
    changes: { checklist: [{ text: 'One' }, { text: 'Two' }] },
    version: 1,
  });
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  const next = await owner.task('HARB', 'Comes next', '', { priority: 'high' });
  await login(page);
  const menu = page.getByRole('navigation').getByRole('link', { name: 'At work' });
  await expect(menu).toContainText('1 stale');
  await menu.click();
  await expect(page.getByRole('heading', { name: 'Codex is silent for 2 h 5 min' })).toBeVisible();
  const claims = page.getByRole('list', { name: 'At work', exact: true });
  const rows = claims.locator(':scope > li');
  await expect(rows.nth(0)).toContainText('Stale. Silent for 2 h 5 min');
  await expect(rows.nth(1)).toContainText('0 of 2');
  const { checklist } = (await owner.get(`/api/tasks/${id}`)).json() as {
    checklist: { id: number }[];
  };
  const tick = [checklist[0]?.id];
  await claude.use('log_progress', { claim_id: claim, note: 'The first part works', tick });
  await expect(rows.nth(1)).toContainText('The first part works');
  await expect(rows.nth(1)).toContainText('1 of 2');
  await check(page);

  const ready = page.getByRole('list', { name: 'Next in Ready' }).getByRole('link');
  await expect(ready).toHaveCount(1);
  await expect(ready).toHaveAttribute('href', `/tasks/${next}`);
  await rows.nth(0).getByRole('button', { name: 'Move to Ready' }).click();
  await expect(page.getByRole('heading', { name: '1 at work' })).toBeFocused();
  await expect(ready).toHaveCount(2);
  await expect(menu).not.toContainText('stale');
  expect((await claude.use('start_task', { task: silent.id })).ok).toBe(true);
});

for (const width of [1920, 1440, 390]) {
  test(`AC-079 in part: a claim has its last steps at ${width} px`, async ({ page }) => {
    const { claim } = await start(claude, 'Fresh');
    await claude.use('log_progress', { claim_id: claim, note: 'The first part works' });
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    await page.goto(`${docket.origin}/work`);
    const steps = page.getByRole('list', { name: 'Last steps' });
    await expect(steps.getByText('The first part works')).toBeVisible();
    if (width === 390) {
      const title = page.getByRole('main').getByRole('link', { name: 'Fresh' });
      expect((await title.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await check(page);
  });
}

test('AC-084 in part: the headline says who is silent, how many, or that nobody works', async ({
  page,
}) => {
  await login(page);
  await page.goto(`${docket.origin}/work`);
  const headline = page.getByRole('main').getByRole('heading', { level: 1 });
  await expect(headline).toHaveText('No agent works now');
  await start(claude, 'First');
  await start(codex, 'Second');
  await expect(headline).toHaveText('2 at work');
  docket.advance(125);
  const third = await owner.task('HARB', 'Third');
  await claude.use('start_task', { task: third });
  await page.reload();
  await expect(headline).toHaveText('2 agents are silent');
});
