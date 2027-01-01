// Slice 7: the owner sees and links pull requests, and moves a task.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { address, commit, FakeGitHub, TOKEN } from '../support/github.ts';
import { approve, finish } from '../support/steps.ts';
import { connectionState } from '../support/frame.ts';

interface Fixtures {
  github: FakeGitHub;
  docket: Docket;
  owner: Owner;
  agent: Agent;
}

const FIRST = 'octo/harbor#1';
const SECOND = 'octo/harbor#2';

const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  github: async ({}, use) => {
    const github = await FakeGitHub.start();
    github.set(FIRST, {
      title: '<img src=x onerror=alert(1)> Depth lines',
      changedFiles: 3,
      additions: 12,
      deletions: 4,
    });
    github.set(SECOND, { title: 'Second part' });
    await use(github);
    await github.stop();
  },
  docket: async ({ github }, use) => {
    const docket = await Docket.start({ env: github.env });
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    const owner = await docket.login();
    await owner.project('Harbor', 'HARB');
    await use(owner);
  },
  agent: async ({ docket, owner }, use) => {
    await use(await Agent.connect(docket, (await owner.key('Claude')).key));
  },
});

async function login(page: Page, docket: Docket): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

async function handOver(owner: Owner, agent: Agent, name: string): Promise<string> {
  const id = await owner.task('HARB', 'Draw the depth lines');
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  await agent.use('submit_for_review', { claim_id: claim, pull_requests: [address(name)] });
  await approve(agent, id);
  expect((await finish(agent, claim)).ok).toBe(true);
  return id;
}

async function checkPage(page: Page): Promise<void> {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(width).toBeLessThanOrEqual(0);
}

test('AC-029: each change shows its warning on the home page', async ({
  page,
  github,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, FIRST);
  await login(page, docket);
  await page.goto(`${docket.origin}/inbox`);
  const pulls = page.getByRole('region', { name: id }).getByRole('list', { name: 'Pull requests' });
  const link = pulls.getByRole('link', { name: FIRST });
  await expect(link).toHaveAttribute('href', address(FIRST));
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  // AC-057 in part: a title from GitHub is only text.
  await expect(pulls).toContainText('<img src=x onerror=alert(1)> Depth lines');
  await expect(pulls).toContainText('Open');
  await expect(pulls).toContainText('Checks passed');
  await expect(pulls).toContainText('3 files');
  await expect(pulls).toContainText('+12 −4');
  const warnings = {
    'New commit after the hand-over': { head: commit(2) },
    'A check failed': { checks: 'FAILURE' },
    'Closed without a merge': { state: 'CLOSED' },
  } as const;
  for (const [text, change] of Object.entries(warnings)) {
    github.set(FIRST, { head: commit(1), checks: 'SUCCESS', state: 'OPEN', ...change });
    await github.round(docket);
    await expect(pulls.getByText(text)).toBeVisible();
    for (const other of Object.keys(warnings).filter((warning) => warning !== text)) {
      await expect(pulls.getByText(other)).toHaveCount(0);
    }
  }
  await checkPage(page);
  await page.setViewportSize({ width: 390, height: 800 });
  // The phone has the list first, and then the entry.
  await page.getByRole('main').getByRole('link').first().click();
  await expect(pulls).toBeVisible();
  await checkPage(page);
});

test('UC-2: a merge on GitHub completes the task on the open page', async ({
  page,
  github,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, SECOND);
  await login(page, docket);
  await page.goto(`${docket.origin}/inbox`);
  await expect(page.getByRole('region', { name: id })).toBeVisible();
  github.set(SECOND, { state: 'MERGED' });
  await github.round(docket);
  await expect(page.getByRole('heading', { name: 'Nothing waits for you' })).toBeVisible();
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.locator('.task-status')).toHaveText('Completed');
  await expect(
    page.getByRole('list', { name: 'Activity' }).getByRole('listitem').first(),
  ).toContainText('Docket');
  await expect(page.getByRole('list', { name: 'Pull requests' })).toContainText('Merged');
});

test('AC-030: the page names each problem of the token', async ({
  page,
  github,
  docket,
  owner,
  agent,
}) => {
  await handOver(owner, agent, SECOND);
  await login(page, docket);
  await page.goto(`${docket.origin}/settings`);
  const problem = connectionState(page, 'GitHub');
  await expect(problem).toHaveText('Connected');
  const row = page.getByRole('list', { name: 'Connections' }).locator('details[open]');
  await problem.click();
  await expect(row).toContainText('Last read4 Jan 2027, 10:00');
  await expect(row).toContainText('Open pull requests1');
  github.writeToken();
  docket.advance(1);
  await expect(problem).toHaveText('No GitHub token');
  const warning = page.getByRole('navigation').getByText('1 problem');
  await expect(warning).toHaveCount(0);
  github.writeToken('wrong');
  docket.advance(1);
  await expect(problem).toHaveText('The GitHub token is not valid');
  await expect(warning).toBeAttached();
  await checkPage(page);
  github.writeToken(TOKEN);
  github.budget = 0;
  github.quotaReturns = new Date(docket.now.getTime() + 10 * 60_000);
  docket.advance(1);
  await expect(problem).toHaveText('The GitHub quota is used up');
  github.quotaReturns = undefined;
  github.failure = 'error';
  docket.advance(10);
  await expect(problem).toHaveText('GitHub does not answer');
  github.failure = undefined;
  // The owner does not have to wait.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('GitHub needs you');
  const check = page.getByRole('button', { name: 'Check now' });
  await check.click();
  await expect(problem).toHaveText('Connected');
  await expect(warning).toHaveCount(0);
  // The answer stays in view, and the button keeps the focus.
  await expect(page.getByText('Checked', { exact: true })).toBeVisible();
  await expect(check).toBeFocused();
});

test('AC-002 in part: the owner links pull requests in the form', async ({
  page,
  docket,
  owner,
}) => {
  const id = await owner.task('HARB', 'A task');
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await page.getByRole('button', { name: 'Edit' }).click();
  const field = page.getByRole('textbox', { name: 'Pull requests' });
  await field.fill(address('octo/harbor#404'));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText(address('octo/harbor#404'));
  await field.fill(`${address(FIRST)}, ${address(SECOND)}`);
  await page.getByRole('button', { name: 'Save' }).click();
  const pulls = page.getByRole('list', { name: 'Pull requests' });
  await expect(pulls.getByRole('listitem')).toHaveCount(2);
  await checkPage(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(field).toHaveValue(`${address(FIRST)}, ${address(SECOND)}`);
  await field.fill('');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(pulls).toHaveCount(0);
});

test('Table 2: the owner moves a task from Review to Active', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task');
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  await agent.use('submit_for_review', { claim_id: claim, revision: 'r1' });
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button')).toHaveText([
    'Backlog',
    'Ready',
    'Active',
    'Completed',
    'Cancelled',
    'Cancel',
  ]);
  await checkPage(page);
  await dialog.getByRole('button', { name: 'Active' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.task-status')).toHaveText('Active');
  // AC-023: the page keeps each review and submission.
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Submission 1');
});
