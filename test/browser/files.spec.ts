// Slice 6: the owner sees images and comments, and adds and deletes them.
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { picture } from '../support/pictures.ts';
import { approve, submit } from '../support/steps.ts';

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
}

async function upload(
  docket: Docket,
  agent: Agent,
  task: string,
  name: string,
  bytes: Buffer,
): Promise<void> {
  const prepared = await agent.use('prepare_upload', { task, name, size: bytes.length });
  expect((await docket.bytes('PUT', prepared.data.address, bytes)).status).toBe(201);
}

/** Hands a task over with one image. */
async function handOver(
  docket: Docket,
  owner: Owner,
  agent: Agent,
  title: string,
): Promise<string> {
  const id = await owner.task('HARB', title, 'Text');
  const { claim_id: claim } = (await agent.use('start_task', { task: id })).data;
  await upload(docket, agent, id, 'depth.png', await picture(1_600, 1_000));
  await submit(agent, claim);
  await approve(agent, id);
  const finished = await agent.use('finish_task', {
    claim_id: claim,
    summary: 'It works.',
    how_to_check: 'Open it.',
    ui_change: true,
  });
  expect(finished.ok).toBe(true);
  return id;
}

/** Whether the browser could draw the image. */
async function isDrawn(page: Page, name: string): Promise<boolean> {
  return page
    .getByRole('img', { name, exact: true })
    .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0);
}

/** The entries of the history that have a comment with its text, newest first. */
function commentsOf(page: Page): Locator {
  return page
    .getByRole('list', { name: 'Activity' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: /^Delete comment/ }) });
}

test('AC-040 in part: the owner sees the images of a Done task and what agents changed', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await handOver(docket, owner, agent, 'Show the depth');
  await login(page, docket);
  await page.goto(`${docket.origin}/inbox`);
  const decision = page.getByRole('region', { name: id });
  await expect(decision.getByRole('img', { name: 'depth.png' })).toBeVisible();
  await expect.poll(async () => isDrawn(page, 'depth.png')).toBe(true);
  await expect(decision.getByText('after the hand-over')).toHaveCount(0);
  await agent.use('update_task', { task: id, version: 1, changes: { description: 'Other' } });
  await expect(decision.getByText('after the hand-over')).toBeVisible();
  await decision.getByRole('button', { name: 'Complete' }).click();
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(page.getByText('after the hand-over')).toBeVisible();

  await agent.use('move_task', { task: id, to: 'ready', reason: 'The unit is wrong' });
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('The unit is wrong');
  await page.goto(`${docket.origin}/inbox`);
  const reopened = page.getByRole('list', { name: 'Reopened by agents' });
  await reopened.getByRole('link', { name: /Show the depth/ }).click();
  await expect(page.getByRole('region', { name: id })).toContainText('The unit is wrong');
  await expect(page.getByRole('region', { name: id })).toContainText('Claude');
});

test('the owner adds and deletes an image', async ({ page, docket, owner }) => {
  const id = await owner.task('HARB', 'A task');
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  const file = page.getByLabel('Add image');
  await file.setInputFiles({
    name: 'basin.png',
    mimeType: 'image/png',
    buffer: await picture(40, 30),
  });
  await expect(page.getByRole('img', { name: 'basin.png' })).toBeVisible();
  await expect.poll(async () => isDrawn(page, 'basin.png')).toBe(true);
  await file.setInputFiles({
    name: 'fake.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg/>'),
  });
  await expect(page.getByRole('alert')).toContainText('PNG');
  await expect(page.getByRole('list', { name: 'Images' }).getByRole('listitem')).toHaveCount(1);

  await page.getByRole('button', { name: 'Delete image basin.png' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('img', { name: 'basin.png' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete image basin.png' }).click();
  await dialog.getByRole('button', { name: 'Delete image' }).click();
  await expect(page.getByRole('img', { name: 'basin.png' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('Deleted an image');
});

test('both sides comment, and each sees the other', async ({ page, docket, owner, agent }) => {
  const id = await owner.task('HARB', 'A task');
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await page.getByLabel('Comment', { exact: true }).fill('Which **unit**?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const comments = commentsOf(page);
  await expect(comments).toHaveCount(1);
  await expect(comments.locator('strong')).toHaveText('unit');
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('');
  expect((await agent.use('get_task', { task: id })).data.comments).toMatchObject([
    { by: { kind: 'owner' }, text: 'Which **unit**?' },
  ]);

  // The answer of the agent does not take away what the owner writes.
  await page.getByLabel('Comment', { exact: true }).fill('Half a sentence');
  await agent.use('comment', { task: id, text: 'Metres' });
  await expect(comments).toHaveCount(2);
  await expect(comments.first()).toContainText('Metres');
  await expect(comments.first()).toContainText('Claude');
  await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Half a sentence');

  await comments
    .last()
    .getByRole('button', { name: /Delete comment/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete comment' }).click();
  await expect(comments).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Activity' })).not.toContainText('Which');
});

test('AC-057 in part: attack texts and files run nothing and load nothing', async ({
  page,
  docket,
  owner,
  agent,
}) => {
  const id = await owner.task('HARB', 'A task');
  const name = '"><img src=x onerror=alert(1)>.png';
  const png = await picture(20, 20);
  await upload(docket, agent, id, name, png);
  // What follows the end of the image must not become a page.
  const mixed = Buffer.concat([png, Buffer.from('<script>alert(1)</script>')]);
  await upload(docket, agent, id, 'page.html', mixed);
  const texts = [
    '<script>alert(1)</script><img src="https://evil.example/a.png" onerror="alert(1)">',
    '![picture](https://evil.example/b.png) [link](javascript:alert(1))',
    '<iframe src="https://evil.example/"></iframe>',
  ];
  for (const text of texts) {
    await agent.use('comment', { task: id, text });
  }
  const foreign: string[] = [];
  let dialogs = 0;
  page.on('request', (request) => {
    if (!/^(?:data|blob):/.test(request.url()) && !request.url().startsWith(docket.origin)) {
      foreign.push(request.url());
    }
  });
  page.on('dialog', (dialog) => {
    dialogs++;
    void dialog.dismiss();
  });
  await login(page, docket);
  await page.goto(`${docket.origin}/tasks/${id}`);
  await expect(commentsOf(page)).toHaveCount(3);
  await expect(page.getByRole('img', { name })).toBeVisible();
  await expect.poll(async () => isDrawn(page, name)).toBe(true);
  await expect(page.locator('main iframe, main script, main [onerror]')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript"]')).toHaveCount(0);

  const { images } = (await agent.use('get_task', { task: id })).data;
  const page2 = images.find(({ untrusted }) => untrusted.name === 'page.html');
  const response = await page.goto(`${docket.origin}/api/files/${page2?.file ?? 0}`);
  expect(response?.headers()['content-type']).toBe('image/png');
  expect(foreign).toEqual([]);
  expect(dialogs).toBe(0);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    test(`AC-044 in part: files and comments are accessible at ${width} px in ${scheme}`, async ({
      page,
      docket,
      owner,
      agent,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      const id = await handOver(docket, owner, agent, 'Show the depth');
      await upload(docket, agent, id, `${'long-name-'.repeat(12)}.png`, await picture(30, 900));
      await owner.post(`/api/tasks/${id}/comments`, { text: 'word'.repeat(100) });
      await agent.use('comment', { task: id, text: 'An answer' });
      await agent.use('update_task', { task: id, version: 1, changes: { title: 'Changed' } });
      const back = await handOver(docket, owner, agent, 'Came back');
      await agent.use('move_task', { task: back, to: 'ready', reason: 'It fails' });
      await login(page, docket);
      await page.goto(`${docket.origin}/inbox`);
      const check = async (): Promise<void> => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(violations.map((v) => `${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(sideways).toBe(false);
      };
      await expect(page.getByRole('list', { name: 'Reopened by agents' })).toBeVisible();
      await check();
      for (const task of [id, back]) {
        await page.goto(`${docket.origin}/waiting/${task}`);
        await expect(page.getByRole('region', { name: task })).toBeVisible();
        await check();
      }
      await page.goto(`${docket.origin}/tasks/${id}`);
      await expect(commentsOf(page)).toHaveCount(2);
      await check();
      await page
        .getByRole('button', { name: /Delete image/ })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check();
    });
  }
}
