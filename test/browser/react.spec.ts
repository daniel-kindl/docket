// The product contains the production build of React, which reports no mistakes. This test
// runs the pages with the development build, where React warns, for example about equal keys.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { Agent, Docket, PASSWORD } from '../support/docket.ts';

const UI = join(import.meta.dirname, '../../dist/ui-dev');
/** The names that the page of the development build loads at the start. */
const START = [...readFileSync(join(UI, 'index.html'), 'utf8').matchAll(/\/assets\/[^"]+/g)].map(
  ([path]) => path,
);

test('React has no warning on any page', async ({ page }) => {
  // Each page of the server loads the start of the development build, which loads its own parts.
  await page.route('**/*', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().resourceType() === 'document') {
      const response = await route.fetch();
      const body = (await response.text()).replace(/\/assets\/[^"]+\.(?:js|css)/g, (path) => {
        const kind = path.slice(path.lastIndexOf('.'));
        return START.find((name) => name.endsWith(kind)) ?? path;
      });
      await route.fulfill({ response, body });
    } else if (pathname.startsWith('/assets/')) {
      await route.fulfill({ path: join(UI, pathname) });
    } else {
      await route.fallback();
    }
  });
  const messages: string[] = [];
  page.on('pageerror', (error) => messages.push(error.message));
  page.on('console', (message) => messages.push(`${message.type()}: ${message.text()}`));

  const docket = await Docket.start();
  try {
    const owner = await docket.login();
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    await owner.project('Harbor', 'HARB');
    for (const title of ['Done', 'In work', 'Ready']) {
      await owner.task('HARB', title, 'Text');
    }
    // All of this happens at one moment of the test clock, with repeated text.
    const { claim_id: claim } = (await agent.use('next_task')).data;
    for (const [submission, outcome] of [
      'request_changes',
      'request_changes',
      'approve',
    ].entries()) {
      await agent.use('submit_for_review', { claim_id: claim, revision: 'same', note: 'same' });
      await agent.use('record_review', {
        task: 'HARB-1',
        submission: submission + 1,
        reviewer: 'R',
        outcome,
        ...(outcome === 'approve' ? {} : { findings: ['same', 'same'] }),
      });
    }
    await agent.use('finish_task', {
      claim_id: claim,
      summary: 's',
      how_to_check: 'c',
      ui_change: false,
    });
    await agent.use('next_task');

    // Not the start: route.fetch follows its redirect to the login without a change of the address.
    await page.goto(`${docket.origin}/login`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('region', { name: 'Harbor' })).toBeVisible();
    await page.getByRole('button', { name: 'Move HARB-1' }).click();
    await page.getByRole('button', { name: 'Move down' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'HARB-1 is after HARB-2' }),
    ).toHaveCount(1);
    await page.goto(`${docket.origin}/inbox`);
    await expect(page.getByRole('region', { name: 'HARB-1' })).toBeVisible();
    for (const path of [
      '/projects',
      '/projects/HARB',
      '/projects/HARB/settings',
      '/tasks/HARB-1',
      '/settings',
      '/search?q=same',
    ]) {
      await page.goto(docket.origin + path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      for (const name of ['New project', 'New task', 'Connect an agent']) {
        const button = page.getByRole('main').getByRole('button', { name });
        if ((await button.count()) > 0) {
          await button.click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
          await expect(page.getByRole('dialog')).toHaveCount(0);
        }
      }
    }
    // The selection of the list and each of its dialogs.
    await owner.post('/api/views', { name: 'list', scope: 'all', layout: 'list' });
    await page.goto(`${docket.origin}/views/1`);
    await page.getByRole('checkbox', { name: 'Select all' }).check();
    for (const name of ['Status', 'Priority', 'Due']) {
      await page.getByRole('button', { name, exact: true }).first().click();
      await expect(page.getByRole('dialog').getByRole('button').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    for (const path of ['/board', '/projects/HARB/board']) {
      await page.goto(docket.origin + path);
      await page.getByRole('button', { name: 'Unfold Completed' }).click();
      await page.getByRole('button', { name: 'Move HARB-2' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    // A grouped board, where one task is in two columns, also after a move from one of them.
    await owner.send('PATCH', '/api/tasks/HARB-2', { changes: { labels: ['one', 'two'] } });
    await owner.send('PATCH', '/api/tasks/HARB-3', { changes: { labels: ['three'] } });
    for (const group of ['priority', 'project', 'label']) {
      await owner.post('/api/views', { name: group, scope: 'all', layout: 'board', group });
    }
    for (const view of [2, 3, 4]) {
      await page.goto(`${docket.origin}/views/${view}`);
      await expect(page.getByRole('listitem').filter({ hasText: 'In work' }).first()).toBeVisible();
    }
    await page
      .getByRole('region', { name: 'two', exact: true })
      .getByRole('button', { name: 'Move HARB-2' })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Backlog' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'moved to Backlog' })).toBeVisible();
    // The roadmap and the dialog of a move.
    await agent.use('save_milestone', { project: 'HARB', name: 'same', target: '2027-02-15' });
    await page.goto(`${docket.origin}/plan`);
    await page.getByRole('button', { name: 'Move same' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The calendar, both layouts and the dialog of a move.
    await page.goto(`${docket.origin}/plan/calendar?date=2027-02-15`);
    await page.getByRole('button', { name: 'Move same' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('link', { name: 'Week', exact: true }).click();
    await expect(page.getByRole('link', { name: 'same', exact: true })).toBeVisible();
    // The Dump with an item, its dialogs, and the task that was made from it.
    await owner.post('/api/ideas', { content: 'same\nhttps://example.com/a' });
    await owner.send('PATCH', '/api/ideas/1', { version: 1, text: 'changed' });
    await owner.post('/api/ideas/1/task', { title: 'From it', project: 'HARB' });
    await page.goto(`${docket.origin}/dump?state=used`);
    await expect(page.locator('[data-idea]')).toHaveCount(1);
    await page.goto(`${docket.origin}/dump/1`);
    for (const name of ['Make a task', 'Edit', 'Earlier versions', 'Delete']) {
      if (name !== 'Make a task') {
        await page.getByRole('button', { name: 'More actions' }).click();
      }
      await page.getByRole('main').getByRole('button', { name, exact: true }).click();
      await expect(page.getByRole('dialog').getByRole('button').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await page.keyboard.press('Alt+i');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: /HARB-4/ }).click();
    await expect(page.getByRole('link', { name: 'Idea 1' })).toBeVisible();
    // A page that is open when the server stops loses its live updates, which the browser logs.
    await page.goto('about:blank');
  } finally {
    await docket.stop();
  }
  // This message proves that the development build ran.
  expect(messages.filter((text) => text.includes('React DevTools'))).not.toEqual([]);
  expect(messages.filter((text) => !text.includes('React DevTools'))).toEqual([]);
});
