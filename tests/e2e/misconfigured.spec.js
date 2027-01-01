import { expect, test } from '@playwright/test';

const SENSITIVE = /sb_secret|example-ref|NEXT_PUBLIC_SUPABASE/;

test('health endpoint returns 503 without leaking configuration', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(503);
  const text = await response.text();
  expect(JSON.parse(text).status).toBe('misconfigured');
  expect(text).not.toMatch(SENSITIVE);
});

test('workspace reports the problem without leaking configuration', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Configuration needs attention')).toBeVisible();
  await expect(page.locator('[data-check="configuration"]')).toContainText('Invalid');
  expect(await page.content()).not.toMatch(SENSITIVE);
});
