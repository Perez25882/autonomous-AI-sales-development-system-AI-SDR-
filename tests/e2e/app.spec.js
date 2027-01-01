import { expect, test } from '@playwright/test';

test('workspace shows truthful setup states', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible();
  await expect(page.locator('[data-check="configuration"]')).toContainText('Valid');
  await expect(page.locator('[data-check="supabase"]')).toContainText('Not configured');
  await expect(page.locator('[data-check="ai"]')).toContainText('Not configured');
  await expect(page.getByText('Configuration needs attention')).toHaveCount(0);
  expect(problems).toEqual([]);
});

for (const width of [320, null]) {
  test(`does not scroll sideways at ${width ?? 'device'} width`, async ({ page }) => {
    if (width) await page.setViewportSize({ width, height: 640 });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('health endpoint is public, uncached, and read-only', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(await response.json()).toMatchObject({
    status: 'ok',
    checks: { configuration: 'valid', supabase: 'not_configured', ai: 'not_configured' },
  });
  expect((await request.post('/api/health')).status()).toBe(405);
});

test('security headers are set', async ({ request }) => {
  const headers = (await request.get('/')).headers();
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-robots-tag']).toContain('noindex');
  expect(headers['x-powered-by']).toBeUndefined();
});

test('unknown pages return a 404 with a way back', async ({ page }) => {
  const response = await page.goto('/does-not-exist');
  expect(response.status()).toBe(404);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible();
});
