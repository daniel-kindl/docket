// The ways through the frame of the UI.
import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the page of the projects from the sidebar, without a new document. */
export async function openProjects(page: Page): Promise<void> {
  await page.getByRole('navigation').getByRole('link', { name: 'Projects', exact: true }).click();
  await expect(page.getByRole('heading', { name: /projects?$/, level: 1 })).toBeVisible();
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
