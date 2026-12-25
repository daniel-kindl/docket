// The product contains the production build of React, which reports no mistakes. This test
// runs the pages with the development build, where React warns, for example about equal keys.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { Agent, Docket, PASSWORD } from '../support/docket.ts';

const ASSETS = join(import.meta.dirname, '../../dist/ui-dev/assets');

test('React has no warning on any page', async ({ page }) => {
  const script = readdirSync(ASSETS).find((name) => name.endsWith('.js')) ?? '';
  await page.route('**/assets/*.js', async (route) => {
    await route.fulfill({ path: join(ASSETS, script) });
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

    await page.goto(docket.origin);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('region', { name: 'HARB-1' })).toBeVisible();
    for (const path of ['/projects', '/projects/HARB', '/tasks/HARB-1', '/keys']) {
      await page.goto(docket.origin + path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      for (const name of ['New project', 'New task', 'Rename Claude']) {
        const button = page.getByRole('button', { name });
        if ((await button.count()) > 0) {
          await button.click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await page.getByRole('button', { name: 'Cancel' }).click();
          await expect(page.getByRole('dialog')).toHaveCount(0);
        }
      }
    }
    for (const path of ['/board', '/projects/HARB/board']) {
      await page.goto(docket.origin + path);
      await page.getByRole('button', { name: 'Unfold Completed' }).click();
      await page.getByRole('button', { name: 'Move HARB-2' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    // A page that is open when the server stops loses its live updates, which the browser logs.
    await page.goto('about:blank');
  } finally {
    await docket.stop();
  }
  // This message proves that the development build ran.
  expect(messages.filter((text) => text.includes('React DevTools'))).not.toEqual([]);
  expect(messages.filter((text) => !text.includes('React DevTools'))).toEqual([]);
});
