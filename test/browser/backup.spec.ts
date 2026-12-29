// Slice 9: the owner sees that the daily copy works.
import { renameSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { Docket, PASSWORD } from '../support/docket.ts';
import { connectionState } from '../support/frame.ts';

test('AC-061: the time of the last copy, and a failure', async ({ page }) => {
  const docket = await Docket.start({ backup: true });
  await page.goto(docket.origin);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  const backup = connectionState(page, 'Backup');
  await expect(backup).toHaveText('4 Jan 2027, 10:00');
  const facts = page.getByRole('list', { name: 'Connections' }).locator('details[open]');
  await page.getByRole('heading', { name: 'Backup', exact: true }).click();
  await expect(facts).toContainText('Last copy4 Jan 2027, 10:00');
  await expect(facts).toContainText(/Size[\d.]+.[kM]B/);
  await expect(facts).toContainText(/Next copy5 Jan 2027, 03:00/);
  await expect(facts).toContainText(`Folder${docket.backup}`);
  renameSync(docket.backup, `${docket.backup}-away`);
  docket.advance(24 * 60);
  // Without a reload
  await expect(backup).toHaveText('Failed', { timeout: 10_000 });
  // What is wrong is open already.
  const row = page.getByRole('list', { name: 'Connections' }).getByRole('listitem').first();
  await expect(row).toContainText('Last copy4 Jan 2027, 10:00');
  await expect(row).toContainText('ReasonThe folder is not there');
  await expect(row).toContainText('Next try5 Jan 2027, 11:00');
  await expect(row).toContainText(`Folder${docket.backup}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Backup needs you');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(backup).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over).toBeLessThanOrEqual(0);
  }
  await docket.stop();
});
