// The ways through the frame of the UI.
import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the menu of the projects and the saved views on the board. */
export async function openPlaces(page: Page): Promise<Locator> {
  const button = page.getByRole('main').locator('.project-menu > button');
  if (!(await button.isVisible())) {
    await page.getByRole('navigation').getByRole('link', { name: 'Board', exact: true }).click();
    await expect(button).toBeVisible();
  }
  if ((await button.getAttribute('aria-expanded')) === 'false') {
    await button.click();
  }
  const places = page.locator('.project-menu > .popup');
  await expect(places).toBeVisible();
  return places;
}

export async function openProjects(page: Page): Promise<void> {
  await (await openPlaces(page)).getByRole('link', { name: 'Projects', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
}
