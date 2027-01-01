// Slice 25: the settings of Docket, the login, and the pages without data or without an answer.
import { renameSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, SECURE_ORIGIN, type Owner } from '../support/docket.ts';
import { FakeNtfy } from '../support/ntfy.ts';
import { connectionState, openPlaces, openProjects } from '../support/frame.ts';

let ntfy: FakeNtfy;
let docket: Docket;
let owner: Owner;

test.beforeEach(async () => {
  ntfy = await FakeNtfy.start();
  docket = await Docket.start({ backup: true, env: ntfy.env });
  owner = await docket.login();
});

test.afterEach(async () => {
  await docket.stop();
  await ntfy.stop();
});

async function login(page: Page): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

async function checkPage(page: Page, name: string): Promise<void> {
  expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide, name).toBeLessThanOrEqual(0);
}

test('the first pages lead to a project, a task and a key', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Create your first project' })).toBeVisible();
  await (await openPlaces(page)).getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill('Harbor');
  await dialog.getByLabel('Key').fill('HARB');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Harbor' })).toBeVisible();
  const places = await openPlaces(page);
  await expect(places.getByRole('link', { name: 'Harbor' })).toBeVisible();
  await expect(places.getByRole('button', { name: 'New project' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'What should the agents do first?' }),
  ).toBeVisible();
  await main.getByLabel('Title').fill('Show tide times');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '1 next' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'HARB-1 created', includeHidden: true })).toHaveCount(
    1,
  );

  await page.getByRole('link', { name: 'Inbox' }).click();
  await page.getByRole('link', { name: 'Connect an agent' }).click();
  await expect(page).toHaveURL(`${docket.origin}/settings`);
  await owner.key('Claude');
  await page.getByRole('link', { name: 'Inbox' }).click();
  await expect(page.getByRole('link', { name: 'Connect an agent' })).toHaveCount(0);
});

test('the Plan before the first task creates a project and has a text for an agent', async ({
  page,
}) => {
  await login(page);
  const main = page.getByRole('main');
  await checkPage(page, 'without a project');
  await main.getByLabel('Name').fill('Harbor');
  await main.getByLabel('Key').fill('HARB');
  await main.getByRole('button', { name: 'Create project' }).click();
  await expect(main.getByLabel('Project', { exact: true })).toHaveValue('HARB');
  await owner.project('Anchor', 'ANCH');
  await main.getByLabel('Project', { exact: true }).selectOption('ANCH');
  await expect(main.getByLabel('Text for an agent', { exact: true })).toHaveValue(
    'Use docket-plan: plan the next milestone of Anchor.',
  );
  const connections = main.getByRole('list', { name: 'Connections' });
  await expect(connections.getByRole('listitem').filter({ hasText: 'Projects' })).toContainText(
    '2',
  );
  await owner.key('Claude');
  await expect(connections).toContainText('1 key');
  await checkPage(page, 'with two projects');
});

test('AC-053 in part: the owner connects an agent with a command that has its key', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page);
  await page.goto(`${docket.origin}/keys`);
  await expect(page).toHaveURL(`${docket.origin}/settings`);
  await page.getByRole('button', { name: 'Connect an agent' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect an agent' });
  await expect(dialog.getByLabel('Name')).toHaveValue('Claude laptop');
  await dialog.getByRole('radio', { name: 'Codex' }).check();
  await expect(dialog.getByLabel('Name')).toHaveValue('Codex laptop');
  await dialog.getByLabel('Name').fill('Workshop');
  await dialog.getByRole('radio', { name: 'Claude Code' }).check();
  await expect(dialog.getByLabel('Name')).toHaveValue('Workshop');
  await dialog.getByLabel('Address').selectOption(`${docket.origin}/mcp`);
  await page.getByRole('button', { name: 'Create key' }).click();

  const created = page.getByRole('region', { name: 'New key' });
  await created.getByRole('button', { name: 'Copy run once' }).click();
  await expect(created.getByRole('status').filter({ hasText: 'Copied run once' })).toBeAttached();
  const command = await page.evaluate(async () => navigator.clipboard.readText());
  const [, address = '', key = ''] =
    /docket (\S+) --header "Authorization: Bearer (\S+)"/.exec(command) ?? [];
  expect(address).toBe(`${docket.origin}/mcp`);

  const row = page.getByRole('list', { name: 'Keys', exact: true }).getByRole('listitem');
  await expect(row).toContainText('Never used');
  await expect(created).toContainText('Waits for the first call');
  await (await Agent.connect(docket, key)).close();
  await expect(created).toContainText('Connected');
  docket.advance(5);

  const dialogOf = (name: string): Locator => page.getByRole('dialog', { name });
  // The next key has the same steps, and nothing of it is copied yet.
  await page.getByRole('button', { name: 'Connect an agent' }).click();
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(created).toContainText('Claude laptop');
  await expect(created.getByRole('button', { name: 'Copy run once' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Claude laptop' }).click();
  await dialogOf('Claude laptop').getByLabel('Name').fill('Cellar');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(created.getByRole('heading', { name: 'Cellar' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Cellar' }).click();
  await dialogOf('Cellar').getByLabel('Name').fill('Workshop');
  await page.getByRole('button', { name: 'Save' }).click();
  const used = 'A key named "Workshop" exists already.';
  await expect(dialogOf('Cellar').getByLabel('Name')).toHaveAccessibleDescription(used);
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(page.getByText(used)).toHaveCount(0);
  await page.getByRole('button', { name: 'Revoke key' }).click();
  await expect(page.getByText('Revoked 1')).toBeVisible();
  await expect(created).toHaveCount(0);

  await page.getByRole('button', { name: 'Connect an agent' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Attic');
  await page.getByRole('button', { name: 'Create key' }).click();
  await created.getByRole('button', { name: 'Done' }).click();
  await expect(created).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeFocused();
  await page.reload();
  await expect(row.first()).toContainText('5 min ago');
});

test('AC-053: each client has its setup, to select where the browser cannot copy', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'isSecureContext', { value: false });
  });
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  const created = page.getByRole('region', { name: 'New key' });
  for (const [client, names] of [
    ['Claude Code', ['Run once', 'Skills']],
    ['Codex', ['Set before each start', 'Run once', 'Skills']],
    ['Antigravity', ['~/.gemini/config/mcp_config.json', 'Skills']],
    ['Other', ['Address', 'Key', 'Skills']],
  ] as const) {
    await page.getByRole('button', { name: 'Connect an agent' }).click();
    await page.getByRole('dialog').getByRole('radio', { name: client }).check();
    await page.getByRole('button', { name: 'Create key' }).click();
    await expect(created.getByRole('heading', { level: 4 })).toHaveText([...names]);
    const fields = await created.getByRole('textbox').all();
    const text = (await Promise.all(fields.map(async (field) => field.inputValue()))).join(' ');
    expect(text).toContain(`${docket.origin}/mcp`);
    const key = /dkt_[\w-]+/.exec(text)?.[0] ?? '';
    await (await Agent.connect(docket, key)).close();
    await expect(created).toContainText('Connected');
    await expect(created.getByRole('button')).toHaveText(['Done']);
    await fields[0]?.focus();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      await fields[0]?.inputValue(),
    );
  }
});

test('the connections show their state, and a test message goes to ntfy', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  const state = connectionState(page, 'Notifications');
  await expect(state).toHaveText('On');
  const button = page.getByRole('button', { name: 'Send a test' });
  await expect(button).toBeHidden();
  await page.getByRole('heading', { name: 'Notifications' }).click();
  await button.click();
  await expect(page.getByText('Sent', { exact: true })).toBeVisible();
  expect(ntfy.messages).toHaveLength(1);

  ntfy.answers = [500];
  await button.click();
  await expect(page.getByRole('alert')).toHaveText('ntfy did not take the message.');
  await expect(state).toHaveText('ntfy did not take the last message');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Notifications need you');
  // The sidebar says it on each page, and leads there.
  await page.goto(docket.origin);
  await page.getByRole('link', { name: 'Settings 1 problem' }).click();
  await expect(page).toHaveURL(`${docket.origin}/settings#connections`);
  await expect(page.getByRole('region', { name: 'Connections' })).toBeFocused();
  const desk = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole('link', { name: 'More 1 problem' }).click();
  await page.getByRole('link', { name: 'Settings 1 problem' }).click();
  await expect(page).toHaveURL(`${docket.origin}/settings#connections`);
  await expect(state).toBeInViewport();
  await page.setViewportSize(desk ?? { width: 1280, height: 800 });
  await button.click();
  await expect(state).toHaveText('On');
  await expect(page.getByText('1 problem')).toHaveCount(0);
});

test('AC-082, AC-084: two problems come first, and count in the menu', async ({ page }) => {
  await owner.key('Claude');
  await owner.key('Codex');
  await owner.key('Old laptop');
  await owner.post('/api/keys/3/revoke');
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  const headline = page.getByRole('heading', { level: 1 });
  await expect(headline).toHaveText('2 agents connected');
  const sections = page.locator('.sections .part > h2');
  await expect(sections).toHaveText(['Agents', 'Connections', 'Version', 'Access', 'Keyboard']);
  const access = page.getByRole('list', { name: 'Access' });
  await expect(access.getByRole('listitem').first()).toContainText('LoginOn');
  for (const address of [docket.origin, SECURE_ORIGIN]) {
    await expect(access.getByRole('textbox', { name: `Address ${address}` })).toHaveValue(address);
  }

  ntfy.answers = [500];
  await owner.post('/api/notifications/test');
  renameSync(docket.backup, `${docket.backup}-away`);
  docket.advance(24 * 60);
  await expect(headline).toHaveText('Notifications and Backup need you', { timeout: 10_000 });
  await expect(page.getByRole('link', { name: 'Settings 2 problems' })).toBeVisible();
  await expect(sections.first()).toHaveText('Connections');
  const rows = page.getByRole('list', { name: 'Connections' }).getByRole('listitem');
  await expect(rows.locator('h3')).toHaveText(['Notifications', 'Backup', 'GitHub']);
  await expect(rows.locator('details[open]')).toHaveCount(2);
  // Without a token, the page says how to set it.
  await rows.last().getByRole('heading').click();
  await expect(rows.last().getByRole('textbox')).toHaveValue(/^DOCKET_GITHUB_TOKEN_FILE=/);
  await checkPage(page, 'two problems');

  // What works again gives its place to what does not, also with its answer open.
  await rows.first().getByRole('button', { name: 'Send a test' }).click();
  await expect(rows.locator('h3')).toHaveText(['Backup', 'Notifications', 'GitHub']);
  await expect(page.getByText('Sent', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send a test' })).toBeFocused();
});

test('AC-082: the phone counts the problems beside More', async ({ page }) => {
  ntfy.answers = [500];
  await owner.post('/api/notifications/test');
  renameSync(docket.backup, `${docket.backup}-away`);
  docket.advance(24 * 60);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page);
  await expect(page.getByRole('link', { name: 'More 2 problems' })).toBeVisible({
    timeout: 10_000,
  });
  await page.goto(`${docket.origin}/settings`);
  await expect(connectionState(page, 'Backup')).toHaveText('Failed');
  await checkPage(page, 'two problems');
});

test('AC-082: a test that works ends the problem, and its answer stays', async ({ page }) => {
  ntfy.answers = [500];
  await owner.post('/api/notifications/test');
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  // Two columns
  await page.setViewportSize({ width: 1440, height: 900 });
  const summary = connectionState(page, 'Notifications').locator('..');
  await expect(summary).toHaveText('Notificationsntfy did not take the last message');
  await expect(page.locator('summary [aria-label]')).toHaveCount(0);
  const connections = await page.getByRole('region', { name: 'Connections' }).boundingBox();
  const access = await page.getByRole('region', { name: 'Access' }).boundingBox();
  expect(access?.x).toBeGreaterThan((connections?.x ?? 0) + (connections?.width ?? Infinity));
  await checkPage(page, 'a problem');
  const button = page.getByRole('button', { name: 'Send a test' });
  await button.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('No agent connected');
  await expect(page.getByText('Sent', { exact: true })).toBeVisible();
  await expect(button).toBeFocused();
  // The owner can close it.
  await summary.click();
  await expect(button).toBeHidden();
});

test('the owner logs out', async ({ page }) => {
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(`${docket.origin}/login`);
  await page.getByLabel('Password').fill('wrong');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
});

test('without an answer, each page says so and of when it is, until Docket is back', async ({
  page,
}) => {
  await owner.project('Harbor', 'HARB');
  await owner.task('HARB', 'Show tide times');
  await login(page);
  await page.goto(`${docket.origin}/projects/HARB/board?layout=list`);
  await expect(page.locator('main [data-task]')).toBeVisible();
  const banner = page.getByText(/^Docket does not answer\. This is the state of \d\d:\d\d\.$/);
  await expect(banner).toHaveCount(0);
  await docket.crash();
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('main [data-task]')).toBeVisible();
  await checkPage(page, 'without an answer');
  await docket.resume();
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
  await owner.task('HARB', 'Draw the map');
  await expect(page.locator('main [data-task]')).toHaveCount(2);
});

for (const [name, answer] of [
  ['a page', { contentType: 'text/html', body: '<h1>Bad gateway</h1>' }],
  ['a text', { json: { error: 'Bad gateway' } }],
  ['a message', { json: { error: { message: 'Bad gateway' } } }],
  ['a code', { json: { error: { code: 'bad_gateway', message: 'Bad gateway' } } }],
  ['a timeout', { status: 504, json: { error: { code: 'timeout', message: 'Too late' } } }],
] as const) {
  test(`the error of a proxy with ${name} is no answer of Docket`, async ({ page }) => {
    await login(page);
    // Without its first answer, the page shows the same words a second time, in its content.
    await expect(page.getByRole('heading', { name: 'Create your first project' })).toBeVisible();
    const banner = page.getByText(/^Docket does not answer\./);
    await page.route('**/api/home', async (route) => route.fulfill({ status: 502, ...answer }));
    await owner.project('Harbor', 'HARB');
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await page.unroute('**/api/home');
    await expect(banner).toHaveCount(0, { timeout: 15_000 });
  });
}

test('a part of a page without an answer is said until this part is back', async ({ page }) => {
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible();
  const banner = page.getByText(/^Docket does not answer\. This is the state of \d\d:\d\d\.$/);
  await page.route('**/api/keys', async (route) => route.abort());
  await owner.key('Lantern');
  await expect(banner).toBeVisible({ timeout: 15_000 });
  // The other parts load again and again in this time.
  const seen: boolean[] = [];
  for (let count = 0; count < 45; count++) {
    seen.push(await banner.isVisible());
    await page.waitForTimeout(200);
  }
  expect(seen).not.toContain(false);
  await page.unroute('**/api/keys');
  await expect(page.getByRole('list', { name: 'Keys', exact: true })).toContainText('Lantern');
  await expect(banner).toHaveCount(0);
});

test('another page does not say that this one failed', async ({ page }) => {
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible();
  const banner = page.getByText(/^Docket does not answer\./);
  await page.route('**/api/keys', async (route) => route.abort());
  await owner.key('Lantern');
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await page.getByRole('link', { name: 'Dump', exact: true }).click();
  await expect(banner).toHaveCount(0);
});

test('a page that opens first without a network comes when it is back', async ({
  page,
  context,
}) => {
  await login(page);
  await context.setOffline(true);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator('.sections')).toHaveCSS('padding-left', '44px');
});

test('a code file that is lost once is loaded again', async ({ page }) => {
  await login(page);
  let losses = 0;
  await page.route('**/assets/settings-*', async (route) => {
    losses++;
    await (losses === 1 ? route.abort() : route.continue());
  });
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible();
  expect(losses).toBe(2);
});

test('a server that hangs does not answer', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible();
  await page.getByRole('link', { name: 'Inbox' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  docket.hang();
  // The browser has the code of this page. Only its data hangs.
  await page.getByRole('link', { name: 'Settings' }).click();
  const banner = page.locator('.lost').getByText(/^Docket does not answer\./);
  await expect(banner).toBeVisible({ timeout: 20_000 });
  docket.wake();
  await expect(banner).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible();
});

test('a login that hangs says so', async ({ page }) => {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  docket.hang();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Docket does not answer.', { timeout: 20_000 });
  docket.wake();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing planned' })).toBeVisible();
});

test('the code of a page that hangs does not answer', async ({ page }) => {
  await login(page);
  docket.hang();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Docket does not answer.', {
    timeout: 20_000,
  });
  docket.wake();
  await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(/^Docket does not answer\./)).toHaveCount(0);
});

test('a page of an older version says so', async ({ page }) => {
  await login(page);
  await page.route('**/assets/settings-*', async (route) => route.fulfill({ status: 404 }));
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Docket has another version now. Load the page again.',
  );
  await expect(page.getByText(/^Docket does not answer/)).toHaveCount(0);
});

test('a slow answer is an answer', async ({ page }) => {
  await login(page);
  // Without its first data, the page itself says that Docket does not answer.
  await expect(page.getByRole('heading', { name: 'Create your first project' })).toBeVisible();
  const banner = page.getByText(/^Docket does not answer\./);
  await page.route('**/api/home', async (route) => route.abort());
  await owner.project('Harbor', 'HARB');
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await page.unroute('**/api/home');
  await page.route(/\/api\/(?!events)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 7_000));
    await route.continue().catch(() => undefined);
  });
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a browser without a network says so, until it is back', async ({ page, context }) => {
  await login(page);
  // The heading of the page comes before its data, and without data there is no time to show.
  await expect(page.getByRole('heading', { name: 'Create your first project' })).toBeVisible();
  const banner = page.getByText(/^Docket does not answer\. This is the state of \d\d:\d\d\.$/);
  await context.setOffline(true);
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
});

test('hidden pages leave the connections to the page that the owner sees', async ({
  page,
  context,
}) => {
  await login(page);
  const show = async (of: Page, isHidden: boolean): Promise<void> =>
    of.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    }, isHidden);
  const pages = [page];
  while (pages.length < 8) {
    await show(pages.at(-1) ?? page, true);
    const next = await context.newPage();
    await next.goto(`${docket.origin}/projects`);
    await expect(next.getByRole('heading', { level: 1 })).toHaveText('No projects');
    pages.push(next);
  }
  await openProjects(page);
  await owner.project('Harbor', 'HARB');
  await show(page, false);
  await expect(page.getByRole('main').getByText('Harbor')).toBeVisible();
});

test('a project of an archived workspace comes back with it', async ({ page }) => {
  await owner.post('/api/workspaces', { name: 'Ports' });
  await owner.post('/api/projects', { name: 'Harbor', key: 'HARB', workspace: '2' });
  await owner.send('PATCH', '/api/workspaces/2', { archived: true });
  await login(page);
  await page.goto(`${docket.origin}/settings`);
  const entries = page.getByRole('list', { name: 'Archived' }).getByRole('listitem');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(1)).toContainText('HarborProject in PortsHARB0 open');
  await expect(entries.nth(1).getByRole('button')).toHaveCount(0);
  await entries.nth(0).getByRole('button', { name: 'Restore' }).click();
  await expect(entries).toHaveCount(0);
  await owner.send('PATCH', '/api/projects/HARB', { archived: true });
  await entries.getByRole('button', { name: 'Restore' }).click();
  await expect(entries).toHaveCount(0);
});

test('a page that waits for its data shows its shape', async ({ page }) => {
  await login(page);
  const late = Promise.withResolvers<undefined>();
  await page.route('**/api/time*', async (route) => {
    await late.promise;
    await route.continue();
  });
  await page.getByRole('link', { name: 'Time' }).click();
  await expect(page.locator('main .skeleton')).toBeVisible();
  await expect(page.getByRole('main').getByRole('status')).toHaveText('Loading');
  late.resolve(undefined);
  await expect(page.locator('main .skeleton')).toHaveCount(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`the settings have no axe finding in ${colorScheme} at ${width} px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 800 });
      await login(page);
      await checkPage(page, 'first page');
      await owner.project('Harbor', 'HARB');
      await owner.send('PATCH', '/api/projects/HARB', { archived: true });
      await owner.post('/api/workspaces', { name: 'A workspace with a rather long name' });
      await owner.send('PATCH', '/api/workspaces/2', { archived: true });
      await owner.key('x'.repeat(40));
      await owner.key('Old laptop');
      await owner.post('/api/keys/2/revoke');
      ntfy.answers = [500];
      await owner.post('/api/notifications/test');
      await page.goto(`${docket.origin}/settings`);
      for (const text of ['Revoked', 'Backup', 'Harbor']) {
        await expect(page.getByRole('main')).toContainText(text);
      }
      await checkPage(page, 'settings');
      if (width === 360) {
        for (const control of await page
          .getByRole('main')
          .locator('a, button, input, summary')
          .filter({ visible: true })
          .all()) {
          expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
      }
      await page.getByRole('button', { name: 'Connect an agent' }).click();
      await checkPage(page, 'connect');
      await page.getByRole('dialog').getByLabel('Name').fill('Codex');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('region', { name: 'New key' })).toBeVisible();
      await checkPage(page, 'new key');
      await page.getByRole('button', { name: 'Log out' }).click();
      await expect(page.getByLabel('Password')).toBeVisible();
      await checkPage(page, 'login');
    });
  }
}

test('the login page leads on when the browser is logged in', async ({ page }) => {
  await page.goto(`${docket.origin}/settings`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(`${docket.origin}/login`);
  await expect(page).toHaveURL(`${docket.origin}/`);
  await expect(page.getByRole('heading', { name: 'Nothing planned' })).toBeVisible();
  // What the address says about a share goes on.
  await page.goto(`${docket.origin}/login?not-shared`);
  await expect(page).toHaveURL(`${docket.origin}/dump`);
  await expect(page.getByRole('alert')).toContainText('The shared content did not arrive.');
});

test('an answer that begins and never ends shows as no answer after a minute', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) =>
      input !== '/api/login' || init?.method !== 'GET'
        ? real(input, init)
        : new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{'));
                init.signal?.addEventListener('abort', () => {
                  controller.error(new Error('aborted'));
                });
              },
            }),
          );
  });
  await page.goto(`${docket.origin}/login`);
  const main = page.getByRole('main');
  await expect(main.getByRole('status')).toBeVisible();
  // A read without a beginning ends after 15 seconds, and this one has begun.
  await page.clock.runFor(59_000);
  await expect(main.getByRole('alert')).toHaveCount(0);
  await page.clock.runFor(2_000);
  await expect(main.getByRole('alert')).toHaveText('Docket does not answer.');
});

test('a touched control does not keep the look of a pointer', async ({ page }) => {
  await page.goto(`${docket.origin}/login`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // The pages load their styles when they open.
  for (const path of [
    '/board',
    '/plan',
    '/plan/calendar',
    '/dump',
    '/projects',
    '/time',
    '/settings',
  ]) {
    await page.goto(docket.origin + path);
    await expect(page.locator('main h1').first()).toBeVisible();
    const outside = await page.evaluate(() => {
      const found: string[] = [];
      let hovers = 0;
      const read = (rules: CSSRuleList, isInside: boolean): void => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover')) {
            hovers += 1;
            if (!isInside) {
              found.push(rule.selectorText);
            }
          }
          if (rule instanceof CSSGroupingRule) {
            const isHover =
              rule instanceof CSSMediaRule && rule.conditionText.includes('hover: hover');
            read(rule.cssRules, isInside || isHover);
          }
        }
      };
      for (const sheet of document.styleSheets) {
        read(sheet.cssRules, false);
      }
      return { found, hasSome: hovers > 0 };
    });
    expect(outside, path).toEqual({ found: [], hasSome: true });
  }
});
