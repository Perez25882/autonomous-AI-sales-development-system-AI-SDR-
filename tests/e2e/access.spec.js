import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { signWebhook } from '../support/servers.mjs';
import { signedIn, signIn } from './helpers.mjs';
import { GOTRUE, JWT_SECRET, OWNER, STRANGER, at } from './settings.mjs';
import { COMPANY } from './world.mjs';

const NOBODY = '00000000-0000-4000-8000-000000000000';
const PRIVATE = ['/', '/leads', '/leads/new', '/leads/import', '/leads/discover', `/leads/${NOBODY}`, '/approvals', '/conversations', '/demos', `/demos/${NOBODY}`, '/services', '/analytics', '/learning', '/activity', '/settings'];

test('visitors see nothing private', async ({ page, request }) => {
  for (const path of PRIVATE) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toBe('/login');
    expect(await response.text(), path).not.toContain(COMPANY);
  }
  for (const path of ['/api/export/leads', `/api/datasets/${NOBODY}`, `/api/demos/${NOBODY}/preview`]) {
    expect((await request.get(path)).status(), path).toBe(401);
  }
  await page.goto('/leads');
  await expect(page).toHaveURL(/\/login$/);
});

test('a wrong password and a different account are refused alike', async ({ page }) => {
  for (const user of [{ ...OWNER, password: 'wrong' }, STRANGER]) {
    await signIn(page, user);
    await expect(page.getByText('That email and password do not match.')).toBeVisible();
  }
  await page.goto('/leads');
  await expect(page).toHaveURL(/\/login$/);
});

test('a genuine session for another account opens nothing', async ({ request }) => {
  const response = await fetch(`${GOTRUE}/token?grant_type=password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(STRANGER) });
  const session = await response.json();
  expect(session.access_token).toBeTruthy();
  const cookie = `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
  expect((await request.get('/leads', { maxRedirects: 0, headers: { cookie } })).headers().location).toBe('/login');
  expect((await request.get('/api/export/leads', { headers: { cookie } })).status()).toBe(401);
});

test('an emailed link signs the owner in once, and signing out ends only that session', async ({ page, browser }) => {
  const elsewhere = await (await browser.newContext()).newPage();
  await signedIn(elsewhere);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role: 'service_role', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 300 })}`;
  const admin = `${unsigned}.${createHmac('sha256', JWT_SECRET).update(unsigned).digest('base64url')}`;
  const made = await fetch(`${GOTRUE}/admin/generate_link`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', email: OWNER.email }) });
  const { hashed_token: hash } = await made.json();
  expect(hash).toBeTruthy();
  await page.goto(`/auth/confirm?token_hash=${hash}&next=https://evil.example`);
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  const cookies = await page.context().cookies();
  expect(cookies.filter(({ name }) => name.startsWith('sb-')).every(({ httpOnly, sameSite }) => httpOnly && sameSite === 'Lax')).toBe(true);

  const other = await (await browser.newContext()).newPage();
  await other.goto(`/auth/confirm?token_hash=${hash}`);
  await expect(other.getByText('That link is invalid or has expired')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.context().addCookies(cookies);
  await page.goto('/leads');
  await expect(page).toHaveURL(/\/login$/);
  await elsewhere.goto('/leads');
  await expect(elsewhere).toHaveURL(/\/leads$/);
});

test('pages carry a strict script policy', async ({ request }) => {
  const headers = (await request.get('/login')).headers();
  expect(headers['content-security-policy']).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-powered-by']).toBeUndefined();
  const api = (await request.get('/api/health')).headers();
  expect(api['content-security-policy']).toContain("default-src 'none'");
  expect(api['cache-control']).toBe('no-store');
});

test('machine endpoints refuse unproven callers', async ({ request }) => {
  expect((await request.post('/api/cron')).status()).toBe(401);
  expect((await request.post('/api/upkeep')).status()).toBe(404);
  expect((await request.post('/api/cron', { headers: { authorization: `Bearer ${'x'.repeat(40)}` } })).status()).toBe(401);
  const { payload, headers } = signWebhook({ type: 'email.bounced', data: { email_id: 'email-1' } }, { secret: `whsec_${Buffer.from('wrong').toString('base64')}` });
  expect((await request.post('/api/webhooks/resend', { data: payload, headers })).status()).toBe(401);
  const old = signWebhook({ type: 'email.bounced', data: { email_id: 'email-1' } }, { at: Math.floor(Date.now() / 1000) - 3600 });
  expect((await request.post('/api/webhooks/resend', { data: old.payload, headers: old.headers })).status()).toBe(401);
  expect((await request.post(`/api/unsubscribe/${NOBODY}`)).status()).toBe(404);
  expect((await request.get(`/demo/${'a'.repeat(32)}`)).status()).toBe(404);
});

test('unknown pages and records return a 404 with a way back', async ({ page }) => {
  expect((await page.goto('/does-not-exist')).status()).toBe(404);
  await page.getByRole('link', { name: /back/i }).click();
  await expect(page.getByRole('form', { name: 'Sign in with a password' })).toBeVisible();
  await signedIn(page);
  for (const path of [`/leads/${NOBODY}`, '/leads/not-an-id', `/demos/${NOBODY}`]) {
    await page.goto(path);
    await expect(page.getByText(/not found|does not exist|could not be found/i).first()).toBeVisible();
  }
});

async function connect(token) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${at('app')}/api/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const answer = (result) => JSON.parse(result.content[0].text);

test('agents get scoped, revocable, audited access', async ({ page, request }) => {
  await signedIn(page);
  const makeToken = async (name, write) => {
    await page.goto('/settings');
    const form = page.getByRole('form', { name: 'Create a token' });
    await form.getByLabel('Name').fill(name);
    if (write) await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'Create a token' }).click();
    return form.getByLabel('Copy this value').inputValue();
  };
  const readToken = await makeToken('reader', false);
  const writeToken = await makeToken('writer', true);

  expect((await request.post('/api/mcp', { data: {} })).status()).toBe(401);
  expect((await request.post('/api/mcp', { data: {}, headers: { authorization: `Bearer ${readToken}`, origin: 'https://evil.example' } })).status()).toBe(403);

  const reader = await connect(readToken);
  const { tools } = await reader.listTools();
  expect(tools.map(({ name }) => name).sort()).toEqual(['get_demo_brief', 'get_evidence', 'get_lead', 'get_project_status', 'get_research_report', 'list_leads']);
  expect(tools.every(({ annotations }) => annotations.readOnlyHint)).toBe(true);
  const lead = answer(await reader.callTool({ name: 'list_leads', arguments: {} })).find(({ name }) => name === COMPANY);
  expect(answer(await reader.callTool({ name: 'get_evidence', arguments: { lead_id: lead.id } })).length).toBeGreaterThan(3);
  expect(answer(await reader.callTool({ name: 'get_research_report', arguments: { lead_id: lead.id } })).report.status).toBe('complete');
  const detail = await reader.callTool({ name: 'get_lead', arguments: { lead_id: lead.id } });
  expect(detail.content[0].text).not.toContain('@');
  expect((await reader.callTool({ name: 'get_lead', arguments: { lead_id: NOBODY } })).isError).toBe(true);
  expect((await reader.callTool({ name: 'submit_demo', arguments: {} }).catch(() => ({ isError: true }))).isError).toBe(true);

  const writer = await connect(writeToken);
  const names = (await writer.listTools()).tools.map(({ name }) => name);
  expect(names).toEqual(expect.arrayContaining(['create_outreach_draft', 'submit_demo']));
  expect(names.filter((name) => /send|approve|share|sql|exec|shell/.test(name))).toEqual([]);

  const row = page.getByRole('listitem').filter({ hasText: 'reader' });
  await page.goto('/settings');
  await row.getByRole('button', { name: 'Revoke' }).click();
  await expect(row.getByText('Revoked').first()).toBeVisible();
  await expect(reader.callTool({ name: 'list_leads', arguments: {} })).rejects.toThrow();
  await page.goto('/activity?show=audit');
  await expect(page.getByText('tool: get evidence').first()).toBeVisible();
});
