// The logo comes from a file of its own, so a wrong address would leave an empty place.
import { expect, type Page, test } from '@playwright/test';
import { Docket, PASSWORD } from '../support/docket.ts';

const drawnWidth = async (page: Page): Promise<number> =>
  page
    .getByRole('img', { name: 'Docket', exact: true })
    .evaluate((logo: SVGSVGElement) => logo.getBBox().width);

for (const [device, width] of [
  ['desktop', 1280],
  ['phone', 390],
] as const) {
  test(`the logo is visible on the ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const docket = await Docket.start();
    try {
      await docket.login();
      await page.goto(docket.origin);
      await expect(page.getByRole('heading', { name: 'Docket', level: 1 })).toBeVisible();
      await expect.poll(async () => drawnWidth(page)).toBeGreaterThan(0);
      await page.getByLabel('Password').fill(PASSWORD);
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
      // The phone has the room for the page.
      if (device === 'desktop') {
        await expect.poll(async () => drawnWidth(page)).toBeGreaterThan(0);
      }
    } finally {
      await docket.stop();
    }
  });
}
