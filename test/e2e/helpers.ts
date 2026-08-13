import type { Locator, Page } from '@playwright/test';

/**
 * Shared helpers for the Alias E2E suite.
 *
 * `playwright.config.ts` starts the Vite dev server; the `test:e2e` npm script
 * wraps `playwright test` in `firebase emulators:exec` so both the RTDB and
 * Auth emulators are up before any browser loads the app.
 */

/**
 * Namespace comes from `src/net/config.ts` (`EMULATOR_DATABASE_URL`):
 * `http://localhost:9000/?ns=demo-alias-default-rtdb`.
 */
const RESET_DB_URL = 'http://localhost:9000/.json?ns=demo-alias-default-rtdb';

/** Wipe the emulator RTDB so each test starts from a clean slate. */
export async function resetDatabase(): Promise<void> {
  const res = await fetch(RESET_DB_URL, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(`Failed to reset emulator DB: ${res.status} ${res.statusText}`);
  }
}

/** Create a room from the Home screen; returns the 4–6 char room code. */
export async function createRoom(page: Page, teamName: string): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create Room' }).click();
  await page.getByPlaceholder('Team name').fill(teamName);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/room\/[A-Z0-9]{4,6}$/);
  const code = page.url().match(/\/room\/([A-Z0-9]{4,6})/)?.[1];
  if (!code) throw new Error('Could not parse room code from URL');
  return code;
}

/** Join a room from the Home screen using its room code + a team name. */
export async function joinRoom(page: Page, code: string, teamName: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Join with a code' }).click();
  await page.getByPlaceholder('ABCDE').fill(code);
  await page.getByPlaceholder('Team name').fill(teamName);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await page.waitForURL(/\/room\/[A-Z0-9]{4,6}$/);
}

/**
 * The board cell (track position) a given team's pawn currently sits on.
 * Board pawns carry `title={team.name}`; the cell wraps that pawn.
 */
export function pawnCell(page: Page, teamName: string): Locator {
  return page
    .locator(`[title="${teamName}"]`)
    .locator('xpath=ancestor::div[contains(@class, "cell")]');
}
