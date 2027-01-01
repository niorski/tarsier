import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const systemChromePath = '/usr/bin/google-chrome';
/** Set PW_PORT to run several checkouts side by side without testing each other's build. */
const port = Number(process.env.PW_PORT ?? 4173);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45_000,
  expect: {
    timeout: 12_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      ...(existsSync(systemChromePath) ? { executablePath: systemChromePath } : {}),
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: {
    command: `npm run preview -- --port ${port} --strictPort --host 127.0.0.1 --bypass-lock`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
