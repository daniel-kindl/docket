import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { openProjects, taskState } from '../support/frame.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
}

const test = base.extend<Fixtures>({
  // Each warning, error and exception in the browser fails the test.
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      const expected = message.text().startsWith('Failed to load resource');
      if (['warning', 'error'].includes(message.type()) && !expected) {
        problems.push(message.text());
      }
    });
    await use(page);
    expect(problems).toEqual([]);
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start();
    await use(docket);
    await docket.stop();
  },
  owner: async ({ docket }, use) => {
    await use(await docket.login());
  },
});

async function login(page: Page, docket: Docket): Promise<void> {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

/** An agent does a task and writes what it did. */
async function finished(
  docket: Docket,
  owner: Owner,
  title: string,
  text: { description?: string; note?: string } = {},
): Promise<string> {
  const id = await owner.task('HARB', title, text.description ?? '');
  const worker = await Agent.connect(docket, (await owner.key('Claude')).key);
  const { claim_id } = (await worker.use('next_task')).data;
  const note = text.note ?? 'The map shows the tides.';
  expect((await worker.use('finish_task', { task: id, claim_id, note })).ok).toBe(true);
  return id;
}

test('UC-1: the owner writes a task, an agent does it, and the owner completes it', async ({
  page,
  docket,
}) => {
  await login(page, docket);
  await expect(page.getByText('Create your first project')).toBeVisible();

  await page.getByRole('link', { name: 'Connect an agent' }).click();
  await page.getByRole('button', { name: 'Connect an agent' }).click();
  await page.getByRole('radio', { name: 'Other' }).check();
  await page.getByRole('dialog').getByLabel('Name').fill('Claude');
  await page.getByRole('button', { name: 'Create key' }).click();
  const key = await page
    .getByRole('region', { name: 'New key' })
    .getByRole('textbox', { name: 'Key' })
    .inputValue();
  expect(key).toMatch(/^dkt_/);
  await page.reload();
  await expect(page.getByRole('list', { name: 'Keys' })).toContainText('Claude');
  await expect(page.getByRole('region', { name: 'New key' })).toHaveCount(0);

  await openProjects(page);
  await page.getByRole('main').getByRole('button', { name: 'New project' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Harbor');
  await page.getByRole('dialog').getByLabel('Key').fill('HARB');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Harbor' })).toBeVisible();

  await page.getByRole('navigation').getByRole('button', { name: 'New' }).click();
  await page.getByLabel('Title').fill('Show tide times');
  await page.getByLabel('Description').fill('For the selected harbor');
  await page.getByLabel('Starts in').selectOption('Next');
  await page.getByRole('button', { name: 'Create task' }).click();
  await page
    .locator('main')
    .getByRole('link', { name: /Show tide times/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Show tide times', level: 1 })).toBeVisible();
  await expect(taskState(page)).toHaveText('Next');

  const agent = await Agent.connect(docket, key);
  const next = await agent.use('next_task');
  expect(next.data.task?.description).toBe('For the selected harbor');
  const claim = next.data.claim_id;
  await agent.use('finish_task', {
    task: 'HARB-1',
    claim_id: claim,
    note: 'The map shows the next tides. Open it and select a harbor.',
  });

  // The open page follows the agent.
  await expect(taskState(page)).toHaveText('Done');
  await expect(page.getByRole('region', { name: 'Notes' })).toContainText(
    'The map shows the next tides. Open it and select a harbor.',
  );

  await docket.restart();
  await page.goto(`${docket.origin}/tasks/HARB-1`);
  await expect(taskState(page)).toHaveText('Done');
});

test('the owner sets a priority and a due date, and sees them and a stale task', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'HARB');
  await login(page, docket);
  await page.goto(`${docket.origin}/projects/HARB`);
  await page.getByRole('navigation').getByRole('button', { name: 'New' }).click();
  await page.getByLabel('Title').fill('Before the storm');
  await page.getByLabel('Priority').selectOption('Urgent');
  await page.getByLabel('Due date').fill('2027-01-06');
  await page.getByLabel('Starts in').selectOption('Next');
  await page.getByRole('button', { name: 'Create task' }).click();
  const row = page.locator('main [data-task]').filter({ hasText: 'Before the storm' });
  await expect(row).toContainText('Urgent');
  await expect(row).toContainText('6 Jan 2027');

  const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
  await agent.use('next_task');
  docket.advance(120);
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${docket.origin}/projects/HARB`);
    await expect(page.getByRole('main')).toContainText('Stale');
    await page.goto(`${docket.origin}/tasks/HARB-1`);
    await expect(page.getByRole('main').getByText(/^Stale/)).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(sideways).toBe(false);
    await expect(page.getByRole('heading', { name: 'Before the storm' })).toBeVisible();
  }
});

test('AC-067 in part: owner, agent and Docket differ without color', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'HARB');
  const id = await finished(docket, owner, 'Who did it');
  await owner.post(`/api/tasks/${id}/state`, { to: 'next' });
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  const activity = page.getByRole('list', { name: 'Activity' });
  await expect(activity).toContainText('Finished the work');
  const shape = async (name: string, place = activity): Promise<object> => {
    const icon = place.getByRole('img', { name }).first();
    await expect(icon).toBeVisible();
    return icon.evaluate((node) => ({
      round: getComputedStyle(node).borderRadius === '50%',
      text: node.textContent,
      logo: /(\w+)-[^/]*"\)$/.exec(getComputedStyle(node).backgroundImage)?.[1],
      gear: node.querySelector('svg') !== null,
    }));
  };
  expect(await shape('You')).toMatchObject({ round: true });
  expect(await shape('Agent Claude')).toEqual({
    round: false,
    text: '',
    logo: 'claude',
    gear: false,
  });
  // Docket itself made the first workspace.
  await page.goto(`${docket.origin}/projects`);
  const made = page.getByRole('main');
  const gear = { round: false, text: '', logo: undefined, gear: true };
  expect(await shape('Docket', made)).toEqual(gear);
});

test('an agent has the logo of its product, or letters without one', async ({
  page,
  docket,
  owner,
}) => {
  const products = {
    Claude: 'claude',
    'Codex 2': 'codex',
    Antigravity: 'antigravity',
    agy_2: 'antigravity',
  };
  for (const name of [...Object.keys(products), 'Magyar']) {
    await owner.key(name);
  }
  await login(page, docket);
  await page.goto(`${docket.origin}/settings`);
  const badge = (name: string): Locator => page.getByRole('img', { name: `Agent ${name}` });
  for (const [name, product] of Object.entries(products)) {
    const address = await badge(name).evaluate(
      (node) => /url\("(.*)"\)/.exec(getComputedStyle(node).backgroundImage)?.[1] ?? '',
    );
    expect(address).toContain(`/${product}-`);
    const width = await page.evaluate(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      return image.naturalWidth;
    }, address);
    expect(width).toBeGreaterThan(0);
  }
  await expect(badge('Magyar')).toHaveText('MA');
  await expect(badge('Magyar')).toHaveCSS('background-image', 'none');
});

test('AC-057 in part: text of an agent runs no script and loads nothing from elsewhere', async ({
  page,
  docket,
  owner,
}) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(docket.origin)) {
      outside.push(request.url());
    }
  });
  const attack = [
    '<script>window.hit = 1</script>',
    '<img src="https://evil.example/a.png" onerror="window.hit = 1">',
    '![picture](https://evil.example/b.png)',
    '[click](javascript:window.hit=1)',
    '<a href="javascript:window.hit=1">raw</a>',
  ].join('\n\n');
  await owner.project('Harbor', 'HARB');
  const id = await finished(docket, owner, '<img src=x onerror="window.hit = 1">', {
    description: attack,
    note: attack,
  });
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('<img src=x');
  await expect(page.getByRole('link', { name: 'picture' }).first()).toHaveAttribute(
    'href',
    'https://evil.example/b.png',
  );
  expect(await page.locator('a[href^="javascript:"]').count()).toBe(0);
  expect(await page.evaluate(() => 'hit' in window)).toBe(false);
  expect(outside).toEqual([]);
});

test('a wrong password and a lost session are clear', async ({ page, docket }) => {
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill('wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toContainText('wrong');
  // An open connection for live updates finds the lost session before the click does.
  await page.route('**/api/events', () => undefined);
  await login(page, docket);
  await page.context().clearCookies();
  // A part of the page that still loads can also find it before the click.
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Dump' })
    .click({ timeout: 2_000 })
    .catch(() => undefined);
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('AC-086 in part: the login says why it lets nobody in', async ({ page, docket }) => {
  await page.clock.install();
  await page.goto(docket.origin);
  const field = page.getByLabel('Password');
  const send = page.getByRole('button', { name: 'Log in' });
  const held = Promise.withResolvers<undefined>();
  await page.route('**/api/login', async (route) => {
    await held.promise;
    await route.continue();
  });
  await field.fill('wrong password');
  await send.click();
  // A change now would hide the answer and let a second try start.
  await expect(field).not.toBeEditable();
  held.resolve(undefined);
  await expect(field).toHaveAccessibleDescription('The password is wrong.');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('wrong password');
  await page.unroute('**/api/login');
  await field.fill('wrong again');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(field).toHaveAttribute('aria-invalid', 'false');

  await page.route('**/api/login', async (route) => route.abort());
  await send.click();
  await expect(page.getByRole('alert')).toHaveText('Docket does not answer.');
  await expect(field).toHaveValue('wrong again');
  await page.unroute('**/api/login');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toHaveText('The password is wrong.');

  for (let count = 0; count < 3; count++) {
    await field.fill(`wrong ${count}`);
    await send.click();
    await expect(page.getByRole('alert')).toBeVisible();
  }
  await expect(page.getByRole('alert')).toHaveText('Too many wrong passwords. Wait 15 minutes.');
  // The focus stays where it is.
  await expect(field).toBeFocused();
  await expect(field).not.toBeEditable();
  await expect(send).toHaveAttribute('aria-disabled', 'true');
  // Docket stops, and the page does not keep the old minutes.
  await page.route('**/api/login', async (route) => route.abort());
  await page.clock.runFor(60_000);
  await expect(page.getByRole('alert')).toHaveText('Docket does not answer.');
  await expect(field).toHaveValue('wrong 2');
  await page.unroute('**/api/login');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toHaveText('Too many wrong passwords. Wait 15 minutes.');
  // The open page opens the form again.
  docket.advance(15);
  await page.clock.runFor(60_000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(field).toBeEditable();
  await page.route('**/api/login', async (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'Something went wrong.' } },
        })
      : route.continue(),
  );
  await field.fill(PASSWORD);
  await send.click();
  await expect(page.getByRole('alert')).toHaveText('Something went wrong.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await page.unroute('**/api/login');
  await page.reload();
  await login(page, docket);
});

test('AC-086 in part: a login page without an answer tries again', async ({ page, docket }) => {
  await page.route('**/api/login', async (route) => route.abort());
  await page.goto(docket.origin);
  await expect(page.getByRole('alert')).toHaveText('Docket does not answer.');
  await page.unroute('**/api/login');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('without a password, the login names the command', async ({ page }) => {
  const docket = await Docket.start({ password: false });
  try {
    await page.goto(docket.origin);
    await expect(page.getByText('set-password')).toBeVisible();
  } finally {
    await docket.stop();
  }
});

test('the owner releases a task of an agent, and renames and revokes a key', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Harbor', 'HARB');
  const { key } = await owner.key('Claude');
  const agent = await Agent.connect(docket, key);
  await agent.use('create_tasks', { tasks: [{ project: 'HARB', title: 'An idea' }] });
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/HARB-1`);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(taskState(page)).toHaveText('Next');

  await page.goto(`${docket.origin}/settings`);
  await page.getByRole('button', { name: 'Edit Claude' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Claude desktop');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Edit Claude desktop' }).click();
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await page.getByRole('button', { name: 'Revoke key' }).click();
  await expect(page.getByRole('heading', { name: 'Agents' })).toBeFocused();
  await page.getByText('Revoked 1').click();
  await expect(page.getByRole('list', { name: 'Revoked keys' })).toContainText('Claude desktop');
  await page.goto(`${docket.origin}/tasks/HARB-1`);
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Claude desktop');
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      await owner.project('Harbor', 'HARB');
      const id = await finished(docket, owner, 'A task with a title that is quite long to read');
      const check = async (path: string): Promise<void> => {
        await page.goto(docket.origin + path);
        await expect(page.getByRole('heading').first()).toBeVisible();
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${path} ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(sideways, path).toBe(false);
      };
      await check('/login');
      await login(page, docket);
      for (const path of [
        '/',
        '/projects',
        '/projects/HARB',
        '/projects/HARB/settings',
        `/tasks/${id}`,
        '/settings',
      ]) {
        await check(path);
      }
    });
  }
}

test('the owner completes a task on a phone with the keyboard only', async ({
  page,
  docket,
  owner,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await owner.project('Harbor', 'HARB');
  const id = await owner.task('HARB', 'On the phone');
  await login(page, docket);
  await page.goto(`${docket.origin}/projects/HARB`);
  await page.getByRole('main').getByRole('link', { name: 'On the phone' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${docket.origin}/tasks/${id}`);
  await page.getByRole('button', { name: 'Done', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(taskState(page)).toHaveText('Done');
});

const position = async (page: Page): Promise<number> =>
  page.getByRole('main').evaluate(({ scrollTop }) => scrollTop);

for (const [name, width] of [
  ['desktop', 1280],
  ['phone', 390],
] as const) {
  test.describe(`a page opens at its top, and Back finds the old place, on the ${name}`, () => {
    test.use({ viewport: { width, height: 740 } });

    test.beforeEach(async ({ page, docket, owner }) => {
      for (let number = 1; number <= 20; number += 1) {
        await owner.post('/api/ideas', {
          content: `Idea with a title ${number}\n${'A line of a long text\n\n'.repeat(40)}`,
        });
      }
      await page.clock.install();
      await page.goto(`${docket.origin}/login`);
      await page.getByLabel('Password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    });

    test('from the Dump', async ({ page, docket }) => {
      const nav = page.getByRole('navigation', { name: 'Main' });
      const goTo = async (link: string): Promise<void> => {
        await nav.getByRole('link', { name: link, exact: true }).click();
        await expect(page).toHaveURL(`${docket.origin}/${link === 'Plan' ? '' : 'dump'}`);
      };
      const first = page.getByRole('link', { name: 'Idea with a title 20', exact: true });
      const last = page.getByRole('link', { name: 'Idea with a title 1', exact: true });
      await goTo('Dump');
      await last.scrollIntoViewIfNeeded();
      const before = await position(page);
      expect(before).toBeGreaterThan(400);
      await goTo('Plan');
      await expect.poll(async () => position(page)).toBe(0);
      await page.goBack();
      await expect(last).toBeInViewport();
      expect(await position(page)).toBe(before);

      // After five minutes, the page does not have the list any more and loads it again.
      await goTo('Plan');
      await page.clock.fastForward(400_000);
      await page.goBack();
      await expect(last).toBeInViewport();
      expect(await position(page)).toBe(before);

      // A page that is as long opens at its top, and the list is at its top the next time.
      await last.click();
      await expect(page.getByRole('heading', { name: 'Idea with a title 1' })).toBeVisible();
      expect(await position(page)).toBe(0);
      await goTo('Plan');
      await goTo('Dump');
      await expect(first).toBeInViewport();
      await first.click();
      await expect(page.getByRole('heading', { name: 'Idea with a title 20' })).toBeVisible();
      await page.goBack();
      await expect(first).toBeInViewport();
      expect(await position(page)).toBe(0);
    });

    test('from the search, where the field takes the focus', async ({ page, docket }) => {
      await page.goto(`${docket.origin}/search?q=title`);
      const last = page.getByRole('main').getByRole('link', { name: /a title 1 / });
      await last.scrollIntoViewIfNeeded();
      const before = await position(page);
      expect(before).toBeGreaterThan(200);
      await last.click();
      await expect(page).toHaveURL(`${docket.origin}/dump/1`);
      expect(await position(page)).toBe(0);
      await page.goBack();
      await expect(page.locator('#search')).toBeFocused();
      await expect(last).toBeInViewport();
      expect(await position(page)).toBe(before);
    });
  });
}
