// Slice 9: the owner sees that the daily copy works.
import { renameSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { Docket, PASSWORD } from '../support/docket.ts';

test('AC-061: the time of the last copy, and a failure', async ({ page }) => {
  const docket = await Docket.start({ backup: true });
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Connections' }).click();
  const backup = page.getByRole('status', { name: 'Backup' });
  await expect(backup).toHaveText('4 Jan 2027, 10:00');
  renameSync(docket.backup, `${docket.backup}-away`);
  docket.advance(24 * 60);
  // Without a reload
  await expect(backup).toHaveText('Failed. Last 4 Jan 2027, 10:00', { timeout: 10_000 });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(backup).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over).toBeLessThanOrEqual(0);
  }
  await docket.stop();
});
