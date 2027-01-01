import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signedIn, watch } from './helpers.mjs';

const PAGES = ['/', '/leads', '/leads/new', '/leads/import', '/leads/discover', '/approvals', '/approvals?status=sent', '/conversations?show=all', '/demos', '/services', '/analytics', '/learning', '/activity', '/activity?show=audit', '/activity?show=jobs', '/settings'];

test('every page is accessible, fits the screen, and has no script errors', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watch(page);
  await page.goto('/login');
  await check(page, '/login');
  await signedIn(page);
  await page.goto('/leads');
  const lead = await page.locator('main a[href^="/leads/"]', { hasText: 'Example Braids' }).first().getAttribute('href');
  await page.goto('/demos');
  const demo = await page.locator('main a[href^="/demos/"]').first().getAttribute('href');
  for (const path of [...PAGES, lead, demo]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // The navigation exists only when signed in, so the login page cannot pass as this one.
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(path);
    // Opens the hidden parts too, because they can also overflow or lack labels.
    await page.evaluate(() => document.querySelectorAll('details').forEach((item) => { item.open = true; }));
    await check(page, path);
  }
  expect(problems).toEqual([]);
});

async function check(page, path) {
  const folder = process.env.SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${test.info().project.name}-${path.replace(/[^a-z]+/gi, '-').slice(0, 24)}.png`, fullPage: true });
  const widths = page.viewportSize().width < 600 ? [320, page.viewportSize().width] : [page.viewportSize().width];
  for (const width of widths) {
    await page.setViewportSize({ width, height: page.viewportSize().height });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
  }
  const { violations } = await new AxeBuilder({ page }).exclude('iframe').analyze();
  expect(violations.map(({ id, nodes }) => `${path} ${id}: ${nodes[0].html.slice(0, 160)} ${nodes[0].failureSummary?.slice(0, 200)}`)).toEqual([]);
}
