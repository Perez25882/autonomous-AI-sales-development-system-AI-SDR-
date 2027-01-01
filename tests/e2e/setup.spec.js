import { expect, test } from '@playwright/test';
import { watch } from './helpers.mjs';
import { at } from './settings.mjs';

const SENSITIVE = /sb_secret|example-ref/;

test('without configuration, the app says what to set up', async ({ page, request }) => {
  const problems = watch(page);
  await page.goto(at('unconfigured'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Revenue Operations');
  await expect(page.getByRole('heading', { name: 'Setup is not finished' })).toBeVisible();
  expect(problems).toEqual([]);

  const health = await request.get(`${at('unconfigured')}/api/health`);
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ status: 'setup_required', checks: { database: 'not_configured' } });
  for (const [path, method] of [['/api/mcp', 'post'], ['/api/cron', 'post'], ['/api/webhooks/resend', 'post']]) {
    expect((await request[method](at('unconfigured') + path)).status(), path).toBe(503);
  }
});

test('with invalid configuration, it reports the problem without leaking values', async ({ page, request }) => {
  const health = await request.get(`${at('misconfigured')}/api/health`);
  expect(health.status()).toBe(503);
  expect(await health.text()).not.toMatch(SENSITIVE);
  await page.goto(at('misconfigured'));
  await expect(page.getByText(/configuration/i).first()).toBeVisible();
  expect(await page.content()).not.toMatch(SENSITIVE);
});
