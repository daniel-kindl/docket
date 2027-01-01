// The ways through the frame of the UI.
import { expect, type Locator, type Page } from '@playwright/test';

const HAS_PLACES = /^\/(?:board|projects\/[^/]+\/board|views\/\d+)$/;

/** Opens the menu of the projects and the saved views on the board. */
export async function openPlaces(page: Page): Promise<Locator> {
  const button = page.getByRole('main').locator('.project-menu > button');
  // A board that still loads has no menu yet.
  if (!HAS_PLACES.test(new URL(page.url()).pathname)) {
    await page.getByRole('navigation').getByRole('link', { name: 'Board', exact: true }).click();
  }
  await expect(button).toBeVisible();
  if ((await button.getAttribute('aria-expanded')) === 'false') {
    await button.click();
  }
  const places = page.locator('.project-menu > .popup');
  await expect(places).toBeVisible();
  return places;
}

/** A menu that passes an edge of the page is cut off there. */
export async function expectInPage(page: Page, menu: Locator): Promise<void> {
  const main = page.getByRole('main');
  const outer = (await main.boundingBox()) ?? { x: 0, width: 0 };
  const inner = (await menu.boundingBox()) ?? { x: -1, width: 0 };
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(await main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
}

export async function openProjects(page: Page): Promise<void> {
  await (await openPlaces(page)).getByRole('link', { name: 'Projects', exact: true }).click();
  await expect(page.getByRole('heading', { name: /projects?$/i, level: 1 })).toBeVisible();
}

/** A finger that stays on this for a while. `touchscreen` has only taps. */
export async function holdOn(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  const point = { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await expect(page.getByRole('dialog')).toBeVisible();
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}

/** What the settings say about a connection, beside its name. */
export const connectionState = (page: Page, name: string): Locator =>
  page
    .getByRole('list', { name: 'Connections' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
    .locator('summary > [role="status"]');

/** The state that the page of a task has selected. */
export const taskState = (page: Page): Locator =>
  page.getByRole('group', { name: 'State' }).locator('[aria-current]');
