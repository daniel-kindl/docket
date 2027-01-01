// Slice 36: the path above a headline, and the way back (SPEC.md, R-085).
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, Owner } from '../support/docket.ts';

const test = base.extend<{ docket: Docket; owner: Owner; id: string }>({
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
  id: async ({ owner }, use) => {
    await use(await owner.task('HARB', 'Paint the pier'));
  },
});

const main = (page: Page): Locator => page.getByRole('main');
const back = (page: Page): Locator => main(page).getByRole('button', { name: /^Back to / });
const path = (page: Page): Locator => main(page).getByRole('list', { name: 'Path' });
const headline = (page: Page, name: string): Locator =>
  main(page).getByRole('heading', { name, level: 1, exact: true });

test('AC-085: Back on a task goes to the page before and names it', async ({
  page,
  docket,
  id,
}) => {
  const menu = page.getByRole('navigation', { name: 'Main' });
  await page.goto(`${docket.origin}/search?q=pier`);
  await main(page).getByRole('link', { name: 'Paint the pier' }).click();
  await expect(back(page)).toHaveText('Search');
  await back(page).click();
  await expect(page).toHaveURL(`${docket.origin}/search?q=pier`);

  await menu.getByRole('link', { name: 'Board' }).click();
  await main(page).getByRole('link', { name: 'Paint the pier' }).click();
  await expect(back(page)).toHaveText('Board');
  // The browser keeps the way with the page.
  await page.reload();
  await expect(back(page)).toHaveText('Board');
  await path(page).getByRole('link', { name: 'General' }).click();
  await expect(back(page)).toHaveText(id);
  await back(page).click();
  await expect(headline(page, 'Paint the pier')).toBeVisible();
  await expect(back(page)).toHaveText('Board');
  await back(page).click();
  await expect(headline(page, 'Nothing needs you')).toBeVisible();
});

test('AC-085: Back on a workspace goes to the workspace before', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/workspaces', { name: 'Coast' });
  const menu = page.getByRole('navigation', { name: 'Main' });
  await page.goto(`${docket.origin}/board`);
  await menu.getByRole('link', { name: 'General' }).click();
  await expect(back(page)).toHaveText('Board');
  await menu.getByRole('link', { name: 'Coast' }).click();
  await expect(back(page)).toHaveText('General');
  await back(page).click();
  await expect(headline(page, 'General')).toBeVisible();
  await expect(back(page)).toHaveText('Board');
});

test('AC-085: Back shows its name only when it leads to another page than the one above', async ({
  page,
  docket,
  id,
}) => {
  const harbor = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Harbor' });
  await page.goto(`${docket.origin}/projects`);
  await harbor.click();
  await expect(back(page).getByText('Projects')).toBeVisible();
  await path(page).getByRole('link', { name: 'General' }).click();
  await expect(headline(page, 'General')).toBeVisible();
  await harbor.click();
  await expect(back(page)).toHaveAccessibleName('Back to General');
  await expect(back(page).getByText('General')).toBeHidden();
  await main(page).getByRole('link', { name: 'Paint the pier' }).click();
  await expect(page).toHaveURL(`${docket.origin}/tasks/${id}`);
  await expect(back(page).getByText('Harbor')).toBeHidden();
});

test('AC-085: Back on a task from the Inbox', async ({ page, docket, owner, id }) => {
  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  await agent.use('ask_owner', { claim_id: claim, question: 'Which color?' });
  await agent.close();
  await page.goto(`${docket.origin}/inbox`);
  await main(page).getByRole('link', { name: 'Open task' }).click();
  await expect(back(page)).toHaveText('Inbox');
  await back(page).click();
  await expect(main(page).getByRole('link', { name: 'Open task' })).toBeVisible();
});

test('AC-085: without a page before, Back goes to the page above', async ({ page, docket, id }) => {
  await page.goto(`${docket.origin}/tasks/${id}`);
  // Only the arrow shows, and its label has the name.
  await expect(back(page)).toHaveAccessibleName('Back to Harbor');
  await expect(back(page).getByText('Harbor')).toBeHidden();
  await back(page).click();
  await expect(page).toHaveURL(`${docket.origin}/projects/HARB`);
  await expect(headline(page, 'Harbor')).toBeVisible();
});

test('Back passes over the filters of the page itself', async ({ page, docket, owner, id }) => {
  for (const name of ['Spring', 'Summer']) {
    await owner.post('/api/projects/HARB/milestones', { name, horizon: 'now' });
  }
  await page.goto(`${docket.origin}/tasks/${id}`);
  await path(page).getByRole('link', { name: 'Harbor' }).click();
  await expect(back(page)).toHaveText(id);
  for (const name of ['Spring', 'Summer']) {
    await main(page).getByRole('button', { name }).click();
    await expect(main(page).getByRole('button', { pressed: true })).toContainText(name);
  }
  await expect(page).toHaveURL(/milestone=/);
  await expect(back(page)).toHaveText(id);
  await back(page).click();
  await expect(headline(page, 'Paint the pier')).toBeVisible();
});

test('AC-085: each step of a path opens its page', async ({ page, docket, owner, id }) => {
  await owner.post('/api/ideas', { content: 'A map of the harbor' });
  for (const [from, steps, link, to] of [
    [`/tasks/${id}`, ['General', 'Harbor', id], 'Harbor', '/projects/HARB'],
    [`/tasks/${id}`, ['General', 'Harbor', id], 'General', '/projects?workspace=1'],
    ['/projects/HARB/settings', ['General', 'Harbor', 'Settings'], 'Harbor', '/projects/HARB'],
    ['/projects/HARB', ['General', 'Harbor'], 'General', '/projects?workspace=1'],
    ['/projects?workspace=1', ['Projects', 'General'], 'Projects', '/projects'],
    ['/dump/1', ['Dump', 'Idea 1'], 'Dump', '/dump'],
  ] as const) {
    await page.goto(docket.origin + from);
    await expect(path(page).getByRole('listitem'), from).toHaveText([...steps]);
    await path(page).getByRole('link', { name: link }).click();
    await expect(page).toHaveURL(new RegExp(`${to.replace('?', '\\?')}(?:\\?state=new)?$`));
  }
});

test('AC-085: the path of an archived project has its workspace, unless that is archived too', async ({
  page,
  docket,
  owner,
}) => {
  await owner.post('/api/workspaces', { name: 'Coast' });
  await owner.send('PATCH', '/api/projects/HARB', { archived: true });
  await page.goto(`${docket.origin}/projects/HARB/board`);
  await expect(path(page).getByRole('listitem')).toHaveText(['General', 'Harbor']);
  await expect(back(page)).toHaveAccessibleName('Back to General');
  await owner.send('PATCH', '/api/workspaces/1', { archived: true });
  await expect(path(page).getByRole('listitem')).toHaveText(['Projects', 'Harbor']);
  await back(page).click();
  await expect(page).toHaveURL(`${docket.origin}/projects`);
});

test('AC-085: on the phone, Back is an arrow with a label', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', `Paint ${'the long pier '.repeat(8)}`);
  await owner.send('PATCH', '/api/projects/HARB', { name: `Harbor ${'of the north '.repeat(6)}` });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${docket.origin}/search?q=paint`);
  await main(page).getByRole('link', { name: 'Paint' }).first().click();
  await expect(back(page)).toHaveAccessibleName('Back to Search');
  await expect(back(page).getByText('Search')).toBeHidden();
  const box = await back(page).boundingBox();
  expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await expect(path(page).getByText(id)).toBeInViewport({ ratio: 1 });
  const over = await main(page).evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(over).toBe(0);
});
