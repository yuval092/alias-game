import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test/e2e',
  // E2E runs against shared Firebase emulator state (rooms + reset between
  // tests), so tests must execute serially — never in parallel — across the
  // mobile projects.
  fullyParallel: false,
  workers: 1,
  // A single turn here plays out the full flow (join + score + ~10s timer +
  // timeout-steal award + continue + pawn move), and each phase does a few RTDB
  // round-trips against the local emulator. The Playwright default (30s) is too
  // tight for that on slower runners/CI, so give each test a comfortable window.
  testTimeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'Pixel 7', use: { ...devices['Pixel 7'] } },
    { name: 'iPhone 13', use: { ...devices['iPhone 13'] } },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
