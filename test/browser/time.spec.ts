// Slice 8: the owner runs a timer, corrects it and reads the totals.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { approve, finish, submit } from '../support/steps.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  agent: Agent;
}

const test = base.extend<Fixtures>({
  // Docket shows its own time zone and not the one of the browser.
  timezoneId: 'America/New_York',
  // eslint-disable-next-line no-empty-pattern -- Playwright reads this pattern
  docket: async ({}, use) => {
    const docket = await Docket.start();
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

async function checkPage(page: Page): Promise<void> {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(width).toBeLessThanOrEqual(0);
}

test('AC-032: a timer that goes on without the browser, and its correction', async ({
  page,
  docket,
  owner,
}) => {
  const first = await owner.task('HARB', 'First');
  const second = await owner.task('HARB', 'Second');
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${first}`);
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  await page.goto('about:blank');
  docket.advance(30);
  await docket.restart();
  await page.goto(docket.origin);
  const timer = page.getByRole('group', { name: 'Timer' });
  await expect(timer).toContainText(first);
  await expect(timer).toContainText('30 min');
  await page.goto(`${docket.origin}/tasks/${second}`);
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  await page.goto(`${docket.origin}/tasks/${first}`);
  await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible();
  const totals = page.getByRole('list', { name: 'Time' });
  await expect(totals.getByRole('listitem', { name: 'Your timer' })).toContainText('30 min');

  const entries = page.getByRole('list', { name: 'Time entries' });
  await expect(entries).toContainText('10:00');
  await entries.getByRole('button', { name: /^Correct/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('From')).toHaveValue('2027-01-04T10:00');
  await checkPage(page);
  await dialog.getByLabel('To').fill('2027-01-04T09:00');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByLabel('To')).toHaveAccessibleDescription('Must be after the start.');
  await expect(dialog.getByLabel('To')).toBeFocused();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByLabel('To').fill('2027-01-04T10:12');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(totals.getByRole('listitem', { name: 'Your timer' })).toContainText('12 min');
  await entries.getByRole('button', { name: /^Delete/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(entries).toHaveCount(0);
  await expect(totals).toHaveCount(0);
});

test('AC-033, AC-084: the totals of a week, on the desktop and on the phone', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A long title that needs its space on a small phone');
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  await owner.post(`/api/tasks/${id}/start-timer`);
  docket.advance(95);
  await submit(agent, claim);
  await owner.post(`/api/tasks/${id}/stop-timer`);
  docket.advance(20);
  await approve(agent, id);
  await finish(agent, claim);
  docket.advance(7);
  await login(page, docket);
  await owner.post(`/api/tasks/${id}/state`, { to: 'done' });
  await page.getByRole('link', { name: 'Time', exact: true }).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Agents worked 1 h 35, you 1 h 35');
  const period = page.locator('.here');
  await expect(period).toHaveText('4 – 10 Jan 2027');
  const cells = ['1 h 35', '20 min', '1 h 35'];
  await expect(page.locator('.totals dd')).toHaveText([...cells, '7 min']);
  await expect(page.locator('.totals dt')).toHaveText([
    'Worked',
    'Reviewed',
    'You',
    'Typical wait for you',
  ]);
  const bars = page.getByRole('list', { name: 'Time by date' }).getByRole('listitem');
  await expect(bars).toHaveCount(7);
  await expect(bars.first()).toContainText(
    '4 Jan 2027: Agents worked 1 h 35, Agents reviewed 20 min, You worked 1 h 35',
  );
  await expect(bars.first()).toContainText('3 h 30');
  await expect(bars.nth(1)).toContainText('5 Jan 2027: No time');
  for (const name of ['Harbor', new RegExp(id)]) {
    const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) });
    await expect(row.getByRole('cell')).toHaveText(cells);
  }
  await expect(page.getByRole('columnheader')).toHaveText([
    'Project',
    'Worked',
    'Reviewed',
    'You',
    'Agent',
    'Worked',
    'Reviewed',
  ]);
  const agents = page.getByRole('row').filter({ has: page.locator('.actor') });
  await expect(agents.getByRole('cell')).toHaveText(['1 h 35', '20 min']);
  await checkPage(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await checkPage(page);
  await page.getByRole('link', { name: 'Previous' }).click();
  await expect(period).toHaveText('28 Dec 2026 – 3 Jan 2027');
  await expect(heading).toHaveText('No work');
  // The way back is under the finger, and the keyboard stays there too.
  await expect(page.getByRole('link', { name: 'Previous' })).toBeFocused();
  await page.getByRole('link', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Dates' }).click();
  await expect(page.getByLabel('To')).toHaveValue('2027-01-10');
  await page.getByLabel('From').fill('2027-01-05');
  await checkPage(page);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(heading).toHaveText('No work');
  await expect(page.getByRole('button', { name: 'Dates' })).toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(/from=2027-01-05&to=2027-01-10/);
});

test('a short time beside a long one has each of its parts in the chart', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const long = await owner.task('HARB', 'A long one');
  const short = await owner.task('HARB', 'A short one');
  const { claim_id: claim } = (await agent.use('start_task', { task: short })).data;
  docket.advance(5);
  await agent.use('comment', { task: short, text: 'Ready', claim_id: claim });
  await agent.use('release_task', { claim_id: claim, note: 'For another day' });
  await owner.post(`/api/tasks/${long}/start-timer`);
  docket.advance(5);
  await owner.post(`/api/tasks/${long}/stop-timer`);
  docket.advance(24 * 60);
  await owner.post(`/api/tasks/${long}/start-timer`);
  docket.advance(24 * 60);
  await owner.post(`/api/tasks/${long}/stop-timer`);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, docket);
  await page.goto(`${docket.origin}/time?from=2027-01-04&to=2027-01-10`);
  await expect(page.locator('.chart [data-kind="working"]')).toHaveCount(1);
  const heights = await page
    .locator('.chart .stack > span')
    .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThanOrEqual(3);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(3);
  // The parts of a bar are on each other, without a space.
  const spaces = await page
    .locator('.chart .stack')
    .evaluateAll((bars) =>
      bars.map((bar) =>
        [...bar.children].reduce(
          (rest, part) => rest - part.getBoundingClientRect().height,
          bar.getBoundingClientRect().height,
        ),
      ),
    );
  expect(Math.max(...spaces.map(Math.abs))).toBeLessThan(0.5);
});

test('a project shows its tasks when it is alone, or when the owner opens it', async ({
  page,
  docket,
  owner,
}) => {
  await owner.project('Anchor', 'ANCH');
  for (const [project, title] of [
    ['HARB', 'Show tide times'],
    ['ANCH', 'Forge the ring'],
  ] as const) {
    const id = await owner.task(project, title);
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(5);
    await owner.post(`/api/tasks/${id}/stop-timer`);
  }
  const alone = await owner.task('HARB', 'Paint the pier');
  docket.advance(7 * 24 * 60);
  await owner.post(`/api/tasks/${alone}/start-timer`);
  docket.advance(5);
  await owner.post(`/api/tasks/${alone}/stop-timer`);
  await login(page, docket);
  await page.goto(`${docket.origin}/time?from=2027-01-04&to=2027-01-10`);
  const harbor = page.getByRole('button', { name: 'Harbor' });
  await expect(harbor).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('link', { name: 'Show tide times' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Next' }).click();
  await expect(page.getByRole('link', { name: 'Paint the pier' })).toBeVisible();
  await page.getByRole('link', { name: 'Previous' }).click();
  await expect(harbor).toHaveAttribute('aria-expanded', 'false');
  await harbor.click();
  await expect(page.getByRole('link', { name: 'Show tide times' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Forge the ring' })).toHaveCount(0);
  // The choice counts for one period.
  await page.getByRole('link', { name: 'Next' }).click();
  await expect(page.getByRole('link', { name: 'Paint the pier' })).toBeVisible();
  await page.getByRole('link', { name: 'Previous' }).click();
  await expect(harbor).toHaveAttribute('aria-expanded', 'false');
  await harbor.click();
  await expect(page.getByRole('link', { name: 'Open project' })).toHaveAttribute(
    'href',
    '/projects/HARB',
  );
  await harbor.click();
  await expect(page.getByRole('link', { name: 'Show tide times' })).toHaveCount(0);
});

test('tracked time of more than a day keeps its minutes', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'A long one');
  await owner.post(`/api/tasks/${id}/start-timer`);
  docket.advance(26 * 60 + 35);
  await owner.post(`/api/tasks/${id}/stop-timer`);
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  const totals = page.getByRole('list', { name: 'Time', exact: true });
  await expect(totals.getByRole('listitem', { name: 'Your timer' })).toContainText('26 h 35 min');
});

test('an entry of another day says its day one time', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'A task');
  await owner.post(`/api/tasks/${id}/start-timer`);
  docket.advance(12);
  await owner.post(`/api/tasks/${id}/stop-timer`);
  await page.clock.setFixedTime('2027-01-09T12:00:00Z');
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.getByRole('list', { name: 'Time entries' })).toContainText(
    /4 Jan 2027, 10:00 – 10:12/,
  );
});

test('the time of one project stays with it in the other periods', async ({
  page,
  docket,
  owner,
}) => {
  await owner.task('HARB', 'A task');
  await login(page, docket);
  await page.goto(`${docket.origin}/time?from=2027-01-04&to=2027-01-10&project=HARB`);
  await page.getByRole('link', { name: 'Previous' }).click();
  await expect(page).toHaveURL(/from=2026-12-28&to=2027-01-03&project=HARB$/);
  await page.getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(/from=2027-01-04&to=2027-01-10&project=HARB$/);
  await page.getByRole('link', { name: 'Month', exact: true }).click();
  await expect(page).toHaveURL(/from=2027-01-01&to=2027-01-31&project=HARB$/);
  await expect(page.locator('.here')).toHaveText('January 2027');
  await page.getByRole('link', { name: 'Previous' }).click();
  await expect(page).toHaveURL(/from=2026-12-01&to=2026-12-31&project=HARB$/);
  await page.getByRole('link', { name: 'Next' }).click();
  await page.getByRole('link', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(/from=2027-01-04&to=2027-01-10&project=HARB$/);
  await page.getByRole('button', { name: 'Dates' }).click();
  await page.getByLabel('From').fill('2027-01-05');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/from=2027-01-05&to=2027-01-10&project=HARB$/);
});

test('a period that Docket refuses says it, and the keyboard goes to the title', async ({
  page,
  docket,
}) => {
  await login(page, docket);
  await page.goto(`${docket.origin}/time?from=2000-01-01&to=2000-01-07`);
  await page.getByRole('link', { name: 'Previous' }).press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Time', level: 1 })).toBeFocused();
  await page.getByRole('link', { name: 'This week' }).click();
  await expect(page.getByRole('heading', { name: 'No work', level: 1 })).toBeVisible();
});

test('the longest name of an agent fits on a phone', async ({ page, docket, owner }) => {
  const agent = await Agent.connect(docket, (await owner.key('Longname'.repeat(5))).key);
  const task = await owner.task('HARB', 'A task');
  const { data } = await agent.use('start_task', { task });
  docket.advance(95);
  await agent.use('release_task', { claim_id: data.claim_id, note: 'Stop' });
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, docket);
  await page.goto(`${docket.origin}/time`);
  await expect(page.locator('.times .actor')).toBeVisible();
  const outside = await page
    .getByRole('main')
    .evaluate((main) => main.scrollWidth - main.clientWidth);
  expect(outside).toBe(0);
});

for (const width of [360, 820, 1440]) {
  test(`the names and the values of the bars do not touch at ${width} px`, async ({
    page,
    docket,
    owner,
  }) => {
    const id = await owner.task('HARB', 'A long one');
    await owner.post(`/api/tasks/${id}/start-timer`);
    docket.advance(400 * 24 * 60 + 35);
    await owner.post(`/api/tasks/${id}/stop-timer`).catch(() => undefined);
    await page.setViewportSize({ width, height: 800 });
    await login(page, docket);
    for (const [from, to, count] of [
      ['2027-01-04', '2027-01-10', 7],
      ['2027-01-04', '2027-01-15', 12],
      ['2027-03-01', '2027-03-31', 31],
      ['2027-01-13', '2027-02-28', 7],
      ['2027-01-04', '2027-03-28', 12],
      // Sept is the longest name of a month.
      ['2027-09-13', '2027-10-31', 7],
      ['2027-09-06', '2027-11-28', 12],
      ['2027-01-01', '2027-12-31', 12],
      ['2020-01-01', '2028-12-31', 9],
      // The name of a small first bar is wider than the bar.
      ['2026-09-13', '2027-03-31', 30],
      ['2000-01-01', '2099-12-31', 25],
      // The last bar has a name too.
      ['2027-04-05', '2027-09-26', 25],
    ] as const) {
      await page.goto(`${docket.origin}/time?from=${from}&to=${to}`);
      await expect(
        page.getByRole('list', { name: 'Time by date' }).getByRole('listitem'),
      ).toHaveCount(count);
      const outside = await page.locator('.chart').evaluate((chart) => {
        const area = chart.getBoundingClientRect();
        const range = document.createRange();
        return [...chart.querySelectorAll('.name')].flatMap((element) => {
          range.selectNodeContents(element);
          const { width: size, left, right } = range.getBoundingClientRect();
          return size > 0 && (left < area.left || right > area.right) ? [element.textContent] : [];
        });
      });
      expect(outside, `${from} ${to}`).toEqual([]);
      const widths = await page
        .locator('.chart .stack')
        .evaluateAll((stacks) => stacks.map((stack) => stack.getBoundingClientRect().width));
      expect(Math.min(...widths), `${from} ${to}`).toBeGreaterThan(3);
      const gaps = await page.locator('.chart').evaluate((chart) =>
        ['.name', '.value'].flatMap((part) => {
          const range = document.createRange();
          const boxes = [...chart.querySelectorAll(part)]
            .map((element) => {
              range.selectNodeContents(element);
              return range.getBoundingClientRect();
            })
            .filter((box) => box.width > 0);
          return boxes.slice(1).map((box, index) => box.left - (boxes[index]?.right ?? 0));
        }),
      );
      expect(gaps.length).toBeGreaterThan(3);
      expect(Math.min(...gaps), `${from} ${to}`).toBeGreaterThan(0);
    }
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`the chart of a long period fits in ${colorScheme} at ${width} px`, async ({
      page,
      docket,
      owner,
    }) => {
      const id = await owner.task('HARB', 'A long one');
      await owner.post(`/api/tasks/${id}/start-timer`);
      docket.advance(40 * 24 * 60);
      await owner.post(`/api/tasks/${id}/stop-timer`);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 800 });
      await login(page, docket);
      const bars = page.getByRole('list', { name: 'Time by date' }).getByRole('listitem');
      for (const [from, to, count, text] of [
        ['2027-01-01', '2027-01-31', 31, '14 Jan 2027: You worked 24 h'],
        ['2027-01-04', '2027-02-28', 8, '4 – 10 Jan 2027: You worked 158 h'],
        ['2027-01-01', '2027-12-31', 12, '1 – 31 Jan 2027: You worked 662 h'],
      ] as const) {
        await page.goto(`${docket.origin}/time?from=${from}&to=${to}`);
        await expect(bars).toHaveCount(count);
        await expect(bars.filter({ hasText: text })).toHaveCount(1);
        await checkPage(page);
      }
      if (width === 360) {
        for (const link of await page.locator('.times').getByRole('link').all()) {
          expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        }
      }
    });
  }
}
