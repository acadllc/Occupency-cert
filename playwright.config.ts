import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// a preinstalled Chromium in cloud containers (stable link first; CI downloads its own)
const localChromium = ['/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => existsSync(p));

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: 'http://localhost:4173/Occupency-cert/',
    acceptDownloads: true,
    trace: 'retain-on-failure',
    // a UTF-8 locale: without one Chromium on Linux saves Arabic download names as "download"
    launchOptions: {
      ...(localChromium ? { executablePath: localChromium } : {}),
      env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    },
  },
  webServer: {
    command: 'npm run e2e:serve',
    url: 'http://localhost:4173/Occupency-cert/',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
