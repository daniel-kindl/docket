// Slice 20: the Inbox shows what the owner must know to decide, and who is at work.
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { expectInPage } from '../support/frame.ts';
import { approve, finish, submit } from '../support/steps.ts';

interface Fixtures {
  docket: Docket;
  owner: Owner;
  agent: Agent;
}

const test = base.extend<Fixtures>({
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
  await page.goto(`${docket.origin}/inbox`);
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
}

async function claim(owner: Owner, agent: Agent, title: string): Promise<[string, string]> {
  const id = await owner.task('HARB', title, 'Read the `sensor` first.');
  return [id, (await agent.use('start_task', { task: id })).data.claim_id];
}

async function ask(
  owner: Owner,
  agent: Agent,
  question: string,
  options: string[] = [],
): Promise<string> {
  const [id, claimId] = await claim(owner, agent, 'Read the sensor');
  await agent.use('ask_owner', { claim_id: claimId, question, options });
  return id;
}

async function handOver(owner: Owner, agent: Agent, title: string): Promise<string> {
  const [id, claimId] = await claim(owner, agent, title);
  await submit(agent, claimId);
  await approve(agent, id);
  expect((await finish(agent, claimId)).ok).toBe(true);
  return id;
}

test('the question is the headline, and a suggested answer waits until it is sent', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await ask(owner, agent, 'Read it *every 8* minutes?', ['Every 8 minutes', 'Twice']);
  await login(page, docket);
  const entry = page.getByRole('list', { name: 'Waiting for you' }).getByRole('link');
  await expect(entry).toContainText('Read it every 8 minutes?');
  await expect(entry).toContainText('Question');
  await expect(entry).toHaveAttribute('aria-current', 'true');
  const sheet = page.getByRole('region', { name: id });
  await expect(
    sheet.getByRole('heading', { name: 'Read it every 8 minutes?', exact: true }),
  ).toBeVisible();
  await expect(sheet).toContainText('Claude asked 0 min ago');
  await expect(sheet).toContainText('Read the sensor first.');

  // A suggested answer is only selected, and its key selects it too.
  const field = sheet.getByRole('textbox');
  await sheet.getByRole('radio', { name: 'Twice' }).check();
  await expect(field).toHaveAccessibleName('Add a note');
  await page.keyboard.press('1');
  await expect(sheet.getByRole('radio', { name: 'Every 8 minutes' })).toBeChecked();
  expect((await agent.use('get_task', { task: id })).data.owner_reply).toBeNull();
  // The same key takes it back, also on a keyboard where a digit needs Shift.
  await page.evaluate(() => {
    const event = { key: '+', code: 'Digit1', bubbles: true };
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', event));
  });
  await expect(sheet.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(field).toHaveAccessibleName('Your own answer');
  // Without an answer, nothing is sent, and the field has the focus.
  await sheet.getByRole('button', { name: 'Send answer' }).click();
  await expect(field).toBeFocused();
  await page.keyboard.type('Ask the harbor');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('at 1');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Nothing waits for you' })).toBeVisible();
  expect((await agent.use('next_task')).data).toMatchObject({
    task: { id },
    owner_reply: { text: 'Ask the harbor\nat 1', note: null },
  });
});

test('AC-080: 1 to 5 select an answer in the Inbox, and nowhere else', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await ask(owner, agent, 'Which map?', ['Vector', 'Satellite']);
  await login(page, docket);
  const radio = (name: string): Locator => page.getByRole('radio', { name });
  const none = page.getByRole('radio', { checked: true });
  await expect(radio('Satellite')).toHaveAttribute('aria-keyshortcuts', '2');
  await page.keyboard.press('2');
  await expect(radio('Satellite')).toBeChecked();
  // In the field, a digit is only text.
  const field = page.getByRole('textbox', { name: 'Add a note' });
  await field.click();
  await page.keyboard.type('1');
  await expect(field).toHaveValue('1');
  await expect(radio('Satellite')).toBeChecked();
  await field.fill('');
  // With a dialog open, a digit changes nothing behind it.
  await page.getByRole('heading', { name: 'Which map?' }).click();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search).toBeVisible();
  await search.evaluate((dialog) => {
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
  });
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();
  await expect(radio('Satellite')).toBeChecked();
  await radio('Satellite').click();
  await expect(none).toHaveCount(0);

  // The page of the task has the same answers, without the keys.
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(radio('Vector')).toBeVisible();
  await expect(page.locator('[aria-keyshortcuts="Control+K /"]').first()).toBeVisible();
  await expect(radio('Vector')).not.toHaveAttribute('aria-keyshortcuts');
  await page.keyboard.press('1');
  await expect(none).toHaveCount(0);

  await page.goto(`${docket.origin}/inbox`);
  await expect(radio('Vector')).toHaveAttribute('aria-keyshortcuts', '1');
  await owner.send('PATCH', '/api/settings', { single_keys: false });
  await expect(radio('Vector')).not.toHaveAttribute('aria-keyshortcuts');
  await page.keyboard.press('1');
  await expect(none).toHaveCount(0);
});

test('no part of a question is lost', async ({ page, docket, owner, agent }) => {
  const long = 'word '.repeat(80).trim();
  const cases = [
    { question: '1. or 2. of these?', headline: '1. or 2. of these?', rest: [] },
    { question: '[Question]: Proceed?', headline: '[Question]: Proceed?', rest: [] },
    { question: '## Which map?\nThe old one is slow.', headline: 'Which map?', rest: ['slow'] },
    {
      question: '[Question]: Proceed?\nIt blocks the release.',
      headline: '[Question]: Proceed? It blocks the release.',
      rest: [],
    },
    {
      question: '[A]: Vector\n\n[B]: Satellite\n\nUse [A] or [B]?',
      headline: '[A]: Vector',
      rest: ['[B]: Satellite', 'Use [A] or [B]?'],
    },
    { question: 'Proceed?\n\n[Note]: urgent', headline: 'Proceed?', rest: ['[Note]: urgent'] },
    {
      question: '# of piers?\nWe count both.',
      headline: '# of piers? We count both.',
      rest: [],
    },
    { question: '# of piers?', headline: '# of piers?', rest: [] },
    { question: 'Which map?\n- Vector\n- Satellite', headline: 'Which map?', rest: ['Satellite'] },
    { question: 'Which map?\n\nThe old one is slow.', headline: 'Which map?', rest: ['slow'] },
    { question: long, headline: long, rest: [] },
    {
      question: 'Ship ![blue](https://example.org/a) or ![red](https://example.org/b)?',
      headline: 'Ship blue or red?',
      rest: [],
    },
    {
      question: 'Ship [this build][build]?\n\n[build]: https://example.org/release',
      headline: 'Ship this build?',
      rest: [],
      link: 'https://example.org/release',
    },
    {
      question: '[build]: https://example.org/release\n\nShip [this build][build]?',
      headline: 'Ship this build?',
      rest: [],
      link: 'https://example.org/release',
    },
    {
      question: 'Ship [this build][build]?\n\n[build]: /tasks/HARB-1',
      headline: 'Ship this build?',
      rest: [],
      link: '/tasks/HARB-1',
    },
    {
      question: 'Ship [this build][build]?\n\n[build]: https://example.org/a "after the audit"',
      headline: 'Ship this build (after the audit)?',
      rest: [],
      link: 'https://example.org/a',
    },
    {
      question:
        'Ship [this build][build]?\n\n```\n[build]: https://example.org/wrong\n```\n\n[build]: https://example.org/release',
      headline: 'Ship this build?',
      rest: ['https://example.org/wrong'],
      link: 'https://example.org/release',
    },
    {
      question: '```\nmap.load()\n```\nKeep it?',
      headline: 'Read the sensor',
      rest: ['map.load()', 'Keep it?'],
    },
  ];
  await login(page, docket);
  for (const { question, headline, rest, link } of cases) {
    const id = await ask(owner, agent, question);
    await page.goto(`${docket.origin}/waiting/${id}`);
    const sheet = page.getByRole('region', { name: id });
    await expect(sheet.getByRole('heading', { name: headline, exact: true })).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Waiting for you' }).locator('[aria-current=true]'),
    ).toHaveAttribute('href', `/waiting/${id}`);
    if (link !== undefined) {
      await expect(sheet.getByRole('link', { name: 'this build' })).toHaveAttribute('href', link);
    }
    if (question === '[Question]: Proceed?') {
      await expect(sheet).toContainText(question);
    }
    for (const part of rest) {
      await expect(sheet.locator('.stack').first()).toContainText(part);
    }
  }

  // The phone has the list first, with all of them, and then the entry.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${docket.origin}/inbox`);
  const queue = page.getByRole('list', { name: 'Waiting for you' });
  await expect(queue.getByRole('listitem')).toHaveCount(cases.length);
  await expect(queue.locator('[aria-current=true]')).toHaveCount(0);
  await queue.locator('[href="/waiting/HARB-2"]').click();
  const second = page.getByRole('region', { name: 'HARB-2', exact: true });
  await expect(second.getByRole('heading', { name: '[Question]: Proceed?' })).toBeFocused();
  await expect(queue).toHaveCount(0);
});

test('the menu has what the owner needs less often, and works with the keyboard', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, 'Draw the map');
  await login(page, docket);
  const sheet = page.getByRole('region', { name: id });
  const more = sheet.getByRole('button', { name: 'More actions' });
  const cancel = sheet.getByRole('button', { name: 'Cancel task' });
  await expect(sheet.getByRole('link', { name: 'Open task' })).toHaveAttribute(
    'href',
    `/tasks/${id}`,
  );
  await expect(cancel).toHaveCount(0);
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(cancel).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await sheet.getByRole('heading', { name: 'Draw the map' }).click();
  await expect(cancel).toHaveCount(0);

  await more.click();
  await cancel.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(more).toBeFocused();
  await more.click();
  await cancel.click();
  await dialog.getByLabel('Reason').fill('Not this year');
  await dialog.getByRole('button', { name: 'Cancel task' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing waits for you' })).toBeVisible();
});

test('the owner reopens a task from the list of what agents did', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'Order rope');
  await agent.use('cancel_task', { task: id, reason: 'Enough rope' });
  await login(page, docket);
  const list = page.getByRole('list', { name: 'Cancelled by agents' });
  await expect(page.getByRole('heading', { name: 'Cancelled this week' })).toBeVisible();
  await expect(list).toContainText('Order rope');
  await expect(list).toContainText('Enough rope');
  await expect(list.getByRole('img', { name: 'Agent Claude' })).toBeVisible();
  await list.getByRole('link', { name: 'Order rope' }).click();
  await expect(page).toHaveURL(`${docket.origin}/waiting/${id}`);
  await page.getByRole('region', { name: id }).getByRole('button', { name: 'Reopen' }).click();
  await expect(list).toHaveCount(0);
  await expect(page).toHaveURL(`${docket.origin}/inbox`);

  await agent.use('cancel_task', { task: id, reason: 'Still enough rope' });
  await expect(list).toContainText('Still enough rope');
});

for (const width of [1280, 390]) {
  test(`the focus stays on the page after a decision at ${width} px`, async ({
    page,
    docket,
    owner,
    agent,
  }) => {
    const rope = await owner.task('HARB', 'Order rope');
    await agent.use('cancel_task', { task: rope, reason: 'Enough rope' });
    await handOver(owner, agent, 'Draw the map');
    await handOver(owner, agent, 'Paint the buoy');
    await page.setViewportSize({ width, height: 800 });
    await login(page, docket);
    const heading = (name: string): Locator =>
      page.getByRole('main').getByRole('heading', { name, exact: true });
    const complete = page.getByRole('main').getByRole('button', { name: 'Complete', exact: true });

    // Beside the list, the next entry is there. On the phone, the list is.
    const open = async (name: string): Promise<void> => {
      await page.getByRole('main').getByRole('link', { name }).focus();
      await page.keyboard.press('Enter');
      if (width === 390) {
        await expect(heading(name)).toBeFocused();
      }
    };
    await open('Draw the map');
    await complete.focus();
    await page.keyboard.press('Enter');
    await expect(heading(width === 390 ? 'Inbox' : 'Paint the buoy')).toBeFocused();

    await open('Order rope');
    await expect(heading('Order rope')).toBeInViewport();
    await page.getByRole('main').getByRole('button', { name: 'Reopen' }).focus();
    await page.keyboard.press('Enter');
    await expect(heading(width === 390 ? 'Inbox' : 'Paint the buoy')).toBeFocused();

    await open('Paint the buoy');
    await complete.focus();
    await page.keyboard.press('Enter');
    await expect(heading('Nothing waits for you')).toBeVisible();
    await expect(heading(width === 390 ? 'Inbox' : 'Nothing waits for you')).toBeFocused();
  });
}

test('a long status and a failed reopen fit on a phone', async ({ page, docket, owner, agent }) => {
  const name = 'W'.repeat(50);
  const added = await owner.post('/api/projects/HARB/statuses', { category: 'active', name });
  const { status } = added.json() as { status: number };
  const [id] = await claim(owner, agent, 'Show the tides');
  const moved = await agent.use('update_task', { task: id, changes: { status } });
  expect(moved.ok, JSON.stringify(moved.data)).toBe(true);
  const rope = await owner.task('HARB', 'Order rope');
  await agent.use('cancel_task', { task: rope, reason: 'Enough rope' });
  await page.setViewportSize({ width: 360, height: 780 });
  await login(page, docket);
  await expect(page.getByRole('list', { name: 'At work', exact: true })).toContainText(name);
  await page.route('**/reopen', async (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x'.repeat(90) } } }),
  );
  await page.getByRole('main').getByRole('link', { name: 'Order rope' }).click();
  const entry = page.getByRole('region', { name: rope });
  await entry.getByRole('button', { name: 'Reopen' }).click();
  await expect(entry.getByRole('alert')).toBeVisible();
  // The alarm color of DESIGN.md
  await expect(entry.getByRole('alert')).toHaveCSS('color', 'rgb(179, 38, 30)');
  const main = page.getByRole('main');
  expect(await main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('the menu is inside the page of a phone, and is not there without an action', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, 'Draw the map');
  await page.setViewportSize({ width: 360, height: 780 });
  await login(page, docket);
  await page.getByRole('main').getByRole('link', { name: 'Draw the map' }).click();
  const sheet = page.getByRole('region', { name: id });
  await sheet.getByRole('button', { name: 'More actions' }).click();
  await expectInPage(page, sheet.locator('.popup'));
  await page.keyboard.press('Escape');

  const rope = await owner.task('HARB', 'Order rope');
  await agent.use('cancel_task', { task: rope, reason: 'Enough rope' });
  await page.goto(`${docket.origin}/waiting/${rope}`);
  const ended = page.getByRole('region', { name: rope });
  await expect(ended.getByRole('link', { name: 'Open task' })).toBeVisible();
  await expect(ended.getByRole('button', { name: 'More actions' })).toHaveCount(0);
});

for (const width of [1440, 1110, 840, 390]) {
  test(`who is at work and with what is on the page at ${width} px`, async ({
    page,
    docket,
    owner,
    agent,
  }) => {
    const [id] = await claim(owner, agent, 'Show the tides');
    await handOver(owner, agent, 'Draw the map');
    await page.setViewportSize({ width, height: 800 });
    await login(page, docket);
    const working = page.getByRole('list', { name: 'At work', exact: true });
    await working.scrollIntoViewIfNeeded();
    for (const text of ['Show the tides', 'Active']) {
      await expect(working).toContainText(text);
    }
    await expect(working.getByRole('img', { name: 'Agent Claude' })).toBeVisible();
    await expect(working.getByRole('link')).toHaveAttribute('href', `/tasks/${id}`);
    await expect(working.getByRole('link')).toBeInViewport();
    const over = await page.evaluate(() =>
      [...document.querySelectorAll('html, main')].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    );
    expect(over).toEqual([0, 0]);
    expect((await working.boundingBox())?.width).toBeGreaterThan(180);
  });
}

test('R-044: the running timer is large enough for a finger', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'Measure the depth');
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${docket.origin}/inbox`);
  const box = await page.getByRole('group', { name: 'Timer' }).getByRole('link').boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
});

const queue = (page: Page): Locator =>
  page.getByRole('list', { name: 'Waiting for you' }).getByRole('listitem');

test('AC-040: priority, then due date, then the wait make the order', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const add = async (title: string, more: object, isAsked = false): Promise<void> => {
    const id = await owner.task('HARB', title, '', more);
    const claimId = (await agent.use('start_task', { task: id })).data.claim_id;
    if (isAsked) {
      await agent.use('ask_owner', { claim_id: claimId, question: title });
    } else {
      await submit(agent, claimId);
      await approve(agent, id);
      expect((await finish(agent, claimId)).ok).toBe(true);
    }
    docket.advance(30);
  };
  // The one that was created first waits last of all.
  const late = await owner.task('HARB', 'Normal, asked last');
  await add('Normal, waits for long', {});
  await add('High without a date', { priority: 'high' });
  await add('High, 9 January', { priority: 'high', due: '2027-01-09' }, true);
  await add('High, the last day', { priority: 'high', due: '9999-12-31' });
  await add('High, 7 January', { priority: 'high', due: '2027-01-07' });
  await add('Low', { priority: 'low', due: '2027-01-05' });
  await add('Urgent since now', { priority: 'urgent' }, true);
  const claimId = (await agent.use('start_task', { task: late })).data.claim_id;
  await agent.use('ask_owner', { claim_id: claimId, question: 'Normal, asked last' });
  await login(page, docket);
  await expect(queue(page).locator('.strong')).toHaveText([
    'Urgent since now',
    'High, 7 January',
    'High, 9 January',
    'High, the last day',
    'High without a date',
    'Normal, waits for long',
    'Normal, asked last',
    'Low',
  ]);
  const second = queue(page).nth(1);
  for (const text of ['Done', 'Harbor', 'High', 'Due 7 Jan 2027', '1 h 30 min']) {
    await expect(second).toContainText(text);
  }
  await expect(second.getByRole('img', { name: 'Agent Claude' })).toBeVisible();
  await expect(queue(page).nth(0)).toContainText('Question');
  const normal = queue(page).filter({ hasText: 'Normal, waits for long' });
  await expect(normal.locator('.priority')).toHaveText('Normal');
  await normal.click();
  await expect(page.locator('.entry-open .way .priority')).toHaveText('Normal');
});

test('AC-040: the ticks of the steps count, and never prevent Complete', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const [id, claimId] = await claim(owner, agent, 'Draw the map');
  await submit(agent, claimId);
  await approve(agent, id);
  const steps = [
    'On the server:',
    '',
    '1. Open the [map](https://example.org/map)',
    '   and wait.',
    '2. Run this:',
    '',
    '   ```sh',
    '   npm start',
    '   ```',
    '3. Look at **both** piers',
    '   - north',
    '   - south',
    '',
    'Then close it.',
  ].join('\n');
  const finished = await agent.use('finish_task', {
    claim_id: claimId,
    summary: 'The map is there.',
    how_to_check: steps,
    ui_change: false,
  });
  expect(finished.ok).toBe(true);
  await login(page, docket);
  const sheet = page.getByRole('region', { name: id });
  await expect(sheet.getByRole('checkbox')).toHaveCount(3);
  await expect(sheet.getByText('0 of 3 checked')).toBeVisible();
  for (const text of ['On the server:', 'npm start', 'south', 'Then close it.']) {
    await expect(sheet.getByText(text, { exact: true })).toBeVisible();
  }
  await sheet.getByText('Run this:').click();
  await expect(sheet.getByRole('checkbox', { name: 'Run this:' })).toBeChecked();
  await expect(sheet.getByText('1 of 3 checked')).toBeVisible();
  await page.reload();
  await expect(sheet.getByText('0 of 3 checked')).toBeVisible();
  await sheet.getByRole('checkbox').first().click();

  // The page learns of all this at once, and the steps are the same.
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await page.route('**/api/home*', async (route) => {
    await promise;
    await route.continue();
  });
  expect((await owner.post(`/api/tasks/${id}/send-back`, { comment: 'Again' })).status).toBe(200);
  const again = (await agent.use('next_task')).data.claim_id;
  await submit(agent, again);
  await approve(agent, id, 2);
  await agent.use('finish_task', {
    claim_id: again,
    summary: 'The map is there.',
    how_to_check: steps,
    ui_change: false,
  });
  resolve(undefined);
  await expect(sheet.getByText('0 of 3 checked')).toBeVisible();
  await sheet.getByRole('checkbox').first().click();
  await expect(sheet.getByText('1 of 3 checked')).toBeVisible();
  // After a tick, the single keys work too.
  await page.keyboard.press('c');
  await expect(page.getByRole('heading', { name: 'Nothing waits for you' })).toBeVisible();
});

test('AC-022 and AC-025 in part: an answer has its result, and a hand-over its gaps', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const [id, claimId] = await claim(owner, agent, 'Draw the map');
  const options = [{ answer: 'Vector', result: 'It stays sharp' }, { answer: 'Satellite' }];
  await agent.use('ask_owner', { claim_id: claimId, question: 'Which map?', options });
  await login(page, docket);
  for (const path of ['/inbox', `/tasks/${id}`]) {
    await page.goto(docket.origin + path);
    const answers = page.getByRole('radiogroup', { name: 'Suggested answers' }).locator('label');
    await expect(answers).toHaveCount(2);
    await expect(answers.first()).toContainText('It stays sharp');
    await expect(answers.last().locator('.result')).toHaveCount(0);
  }
  await page.getByRole('radio', { name: 'Vector' }).check();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  const next = (await agent.use('next_task')).data;
  expect(next.owner_reply).toMatchObject({ text: 'Vector' });

  await submit(agent, next.claim_id);
  await approve(agent, id);
  await agent.use('finish_task', {
    claim_id: next.claim_id,
    summary: 'The map is there.',
    how_to_check: 'Open it.',
    not_tested: 'The *old* piers',
    ui_change: false,
  });
  const other = await handOver(owner, agent, 'Without gaps');
  for (const path of ['/waiting', '/tasks']) {
    await page.goto(`${docket.origin}${path}/${id}`);
    const title = page.getByRole('heading', { name: 'Not tested' });
    await expect(title).toBeVisible();
    await expect(page.getByRole('main').getByText('The old piers')).toBeVisible();
    await page.goto(`${docket.origin}${path}/${other}`);
    await expect(page.getByRole('heading', { name: 'How to check' })).toBeVisible();
    await expect(title).toHaveCount(0);
  }
});

test('AC-080: J and K go through the Inbox, C completes and S sends back', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const ids: string[] = [];
  for (const title of ['First', 'Second', 'Third']) {
    ids.push(await handOver(owner, agent, title));
    docket.advance(1);
  }
  await login(page, docket);
  const title = page.locator('.entry-open .title');
  await expect(title).toHaveText('First');
  await expect(page.getByRole('main').getByText('1 of 3', { exact: true })).toBeVisible();
  await page.keyboard.press('k');
  await page.keyboard.press('j');
  await expect(title).toHaveText('Second');
  await expect(title).toBeFocused();
  await page.keyboard.press('j');
  await expect(title).toHaveText('Third');
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await expect(title).toHaveText('Second');

  await page.keyboard.press('s');
  const dialog = page.getByRole('dialog', { name: `Send back: ${ids[1] ?? ''}` });
  await expect(dialog.getByLabel('Comment')).toBeFocused();
  // In the field, a letter is only text.
  await page.keyboard.type('jc');
  await expect(dialog.getByLabel('Comment')).toHaveValue('jc');
  await dialog.getByRole('button', { name: 'Send back' }).click();
  await expect(queue(page)).toHaveCount(2);
  await expect(title).toHaveText('First');
  await page.keyboard.press('c');
  await expect(queue(page)).toHaveCount(1);
  await expect(title).toHaveText('Third');

  // On another page, the letters do nothing.
  await page.goto(`${docket.origin}/tasks/${ids[2] ?? ''}`);
  await expect(page.getByRole('button', { name: 'Complete' })).toBeVisible();
  await page.keyboard.press('c');
  await page.keyboard.press('s');
  await page.keyboard.press('/');
  await expect(page).toHaveURL(`${docket.origin}/search`);
  await page.goto(`${docket.origin}/inbox`);
  await expect(queue(page)).toHaveCount(1);

  // Without the single keys, C does nothing, and its cap is gone.
  await expect(page.locator('.actions kbd')).toHaveText(['C', 'S']);
  const complete = page.getByRole('button', { name: 'Complete' });
  await expect(complete).toHaveAttribute('aria-keyshortcuts', 'C');
  await owner.send('PATCH', '/api/settings', { single_keys: false });
  await expect(page.locator('.actions kbd')).toHaveCount(0);
  await expect(page.locator('.actions [aria-keyshortcuts]')).toHaveCount(0);
  await page.keyboard.press('c');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible();
  await expect(queue(page)).toHaveCount(1);
});

test('AC-040: on the phone, the Inbox opens with the list', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(owner, agent, 'Draw the map');
  await handOver(owner, agent, 'Paint the buoy');
  await page.setViewportSize({ width: 360, height: 640 });
  await login(page, docket);
  await expect(queue(page)).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Complete' })).toHaveCount(0);
  await page.keyboard.press('c');
  await queue(page).getByRole('link', { name: 'Draw the map' }).click();
  await expect(queue(page)).toHaveCount(0);
  const sheet = page.getByRole('region', { name: id });
  await expect(sheet.getByRole('button', { name: 'Complete' })).toBeInViewport();
  await sheet.getByRole('button', { name: 'Back to Inbox' }).click();
  await expect(queue(page)).toHaveCount(2);
});

test('AC-078: an answer from before a login offers no Undo after it', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  await handOver(owner, agent, 'Read the sensor');
  await login(page, docket);
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const path = '**/api/tasks/HARB-1/complete';
  await page.route(path, async (route) => {
    const response = await route.fetch();
    await promise;
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect
    .poll(async () => (await owner.get('/api/tasks/HARB-1')).json())
    .toMatchObject({ category: 'completed' });
  // The page asks again after a change, and that leads to the login.
  await page.context().clearCookies();
  await owner.task('HARB', 'Show tide times');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const late = page.waitForResponse(path);
  resolve(undefined);
  await (await late).finished();
  await page.evaluate(
    async () =>
      new Promise((done) => {
        setTimeout(done, 100);
      }),
  );
  await expect(page.locator('.undo')).toHaveCount(0);
});
