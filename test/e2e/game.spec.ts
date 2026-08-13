import { test, expect } from '@playwright/test';
import { createRoom, joinRoom, resetDatabase, pawnCell } from './helpers';

test.beforeEach(async () => {
  // Each test starts from an empty emulator RTDB.
  await resetDatabase();
});

test.describe('Alias multiplayer room flow', () => {
  test('create, join, start and explain — word card on active team, board for spectator', async ({
    browser,
  }) => {
    // Each browser context is an isolated anonymous Firebase user (a "phone"),
    // so two contexts simulate two separate teams.
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();

    try {
      const code = await createRoom(host, 'Alpha');
      await joinRoom(guest, code, 'Beta');

      // Host sees the full roster and is able to start.
      await expect(host.getByText('Alpha', { exact: true })).toBeVisible();
      await expect(host.getByText('Beta', { exact: true })).toBeVisible();
      const start = host.getByRole('button', { name: 'Start game' });
      await expect(start).toBeEnabled();

      // Guest is not the host and must wait for the host to start.
      await expect(guest.getByRole('button', { name: 'Start game' })).toHaveCount(0);
      await expect(guest.getByText('Waiting for the host to start…')).toBeVisible();

      await start.click();

      // The host's room created the room first, so its team (Alpha) is active
      // and explains: a word card + Correct/Skip buttons.
      await expect(host.getByText('You are explaining')).toBeVisible();
      await expect(host.getByRole('button', { name: 'Correct' })).toBeVisible();
      // The host's toolbar no longer has a "Skip stuck turn" button (removed),
      // but the exact match still guards against the host bar's "End game" label.
      await expect(host.getByRole('button', { name: 'Skip', exact: true })).toBeVisible();

      // The guest is a spectator: shared board + countdown, but NO word card
      // or scoring buttons.
      await expect(guest.getByText('Alpha is explaining')).toBeVisible();
      await expect(guest.getByRole('button', { name: 'Correct' })).toHaveCount(0);
      await expect(guest.getByText('You are explaining')).toHaveCount(0);
    } finally {
      await hostCtx.close();
      await guestCtx.close();
    }
  });

  test('score a word, timer expires, award the turn, and the pawn advances', async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const host = await hostCtx.newPage();
    const guest = await guestCtx.newPage();

    try {
      const code = await createRoom(host, 'Alpha');

      // Set a short turn timer via the host's lobby Settings so the turn
      // reliably expires mid-test. 5s gives the "Correct" click plenty of room
      // to land before the deadline even on a slow CI runner (a 3s window is
      // flaky), while still expiring well inside the 20s wait below. The timer
      // number input is the first of the two number inputs in the Settings panel.
      await host.locator('input[type="number"]').first().fill('5');
      await host.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(host.getByText('Saved')).toBeVisible();

      await joinRoom(guest, code, 'Beta');
      await host.getByRole('button', { name: 'Start game' }).click();

      // Score one word.
      await expect(host.getByRole('button', { name: 'Correct' })).toBeVisible();
      await host.getByRole('button', { name: 'Correct' }).click();

      // Let the 3s timer expire -> timeoutSteal. The explainer (host) awards
      // the open word; everyone else waits.
      await expect(host.getByRole('button', { name: 'No one' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(guest.getByText('Waiting for the team to award…')).toBeVisible();

      // Award to no one -> the turn resolves and Alpha moves +1.
      await host.getByRole('button', { name: 'No one' }).click();
      await expect(host.getByText('Turn result')).toBeVisible();
      await expect(host.getByText('+1', { exact: true })).toBeVisible();

      // Continue is gated to the NEXT team (Beta = guest), not the host: the
      // host just finished explaining, so only the guest sees the Continue
      // button. Clicking it starts Beta's turn; the host is now a spectator with
      // the shared board, where Alpha's pawn has advanced to position 1. Assert
      // the cell IS position 1 (text "1" + pawn, i.e. NOT a two-digit cell 10–19).
      await guest.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(pawnCell(host, 'Alpha')).toHaveText(/^1\D/);
    } finally {
      await hostCtx.close();
      await guestCtx.close();
    }
  });
});
