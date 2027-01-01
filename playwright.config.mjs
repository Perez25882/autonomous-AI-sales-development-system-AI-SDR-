import { defineConfig, devices } from '@playwright/test';

const HEALTHY = 'http://127.0.0.1:3100';
const MISCONFIGURED = 'http://127.0.0.1:3101';

/** Explicit values, so a developer's .env.local cannot change the results. */
function server(baseURL, supabaseUrl, supabaseKey) {
  return {
    command: `npx next start --hostname 127.0.0.1 --port ${new URL(baseURL).port}`,
    // Not /api/health: a 503 is the expected answer from the misconfigured server.
    url: `${baseURL}/`,
    reuseExistingServer: false,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabaseKey,
    },
  };
}

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'phone',
      testMatch: 'app.spec.js',
      use: { ...devices['Pixel 7'], baseURL: HEALTHY },
    },
    {
      name: 'desktop',
      testMatch: 'app.spec.js',
      use: { ...devices['Desktop Chrome'], baseURL: HEALTHY },
    },
    {
      name: 'misconfigured',
      testMatch: 'misconfigured.spec.js',
      use: { ...devices['Pixel 7'], baseURL: MISCONFIGURED },
    },
  ],
  webServer: [
    server(HEALTHY, '', ''),
    server(MISCONFIGURED, 'https://example-ref.supabase.co', 'sb_secret_example'),
  ],
});
