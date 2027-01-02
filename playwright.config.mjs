import { defineConfig, devices } from '@playwright/test';
import { FULL_CONFIG, NO_CONFIG, PORTS, at } from './tests/e2e/settings.mjs';

const serve = (name, env) => ({
  command: `npx next start --hostname 127.0.0.1 --port ${PORTS[name]}`,
  // A page, not /api/health: a 503 is the expected answer from a misconfigured server.
  url: `${at(name)}/login`,
  reuseExistingServer: false,
  env,
});

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Each file runs in order. Later projects only read what the workflow made.
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  // No traces: recording one injects a script into every frame. The demo preview's
  // sandbox blocks it, and the tests then report a blocked script.
  use: { ...devices['Desktop Chrome'], baseURL: at('app'), actionTimeout: 15_000, trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    { name: 'setup', testMatch: 'setup.spec.js', use: { ...devices['Pixel 7'] } },
    { name: 'workflow', testMatch: 'workflow.spec.js' },
    { name: 'access', testMatch: 'access.spec.js', dependencies: ['workflow'] },
    { name: 'phone', testMatch: 'layout.spec.js', use: { ...devices['Pixel 7'] }, dependencies: ['workflow'] },
    { name: 'dark desktop', testMatch: 'layout.spec.js', use: { colorScheme: 'dark' }, dependencies: ['workflow'] },
  ],
  webServer: [
    { command: 'node tests/e2e/stack.mjs', url: `${at('research')}/health`, reuseExistingServer: false, timeout: 60_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
    serve('app', FULL_CONFIG),
    serve('unconfigured', NO_CONFIG),
    serve('misconfigured', { ...NO_CONFIG, NEXT_PUBLIC_SUPABASE_URL: 'https://example-ref.supabase.co', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example' }),
  ],
});
