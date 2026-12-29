import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { Docket } from '../support/docket.ts';

test('AC-072: with the login off, the pages open at once and offer no logout', async ({ page }) => {
  const docket = await Docket.start({ password: false, env: { DOCKET_LOGIN: 'off' } });
  try {
    await page.goto(`${docket.origin}/login`);
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
    await expect(page.getByText('Create your first project')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Access' })).toContainText(
      'LoginOff, open to the whole network',
    );
    await expect(page.getByRole('button', { name: 'Log out' })).toHaveCount(0);
  } finally {
    await docket.stop();
  }
});
