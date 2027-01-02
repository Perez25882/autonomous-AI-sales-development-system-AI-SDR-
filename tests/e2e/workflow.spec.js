import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { signWebhook } from '../support/servers.mjs';
import { signedIn, watch } from './helpers.mjs';
import { CRON_SECRET, at } from './settings.mjs';
import { COMPANY, PROSPECT } from './world.mjs';

test.describe.configure({ mode: 'serial' });

/** @type {import('@playwright/test').Page} */
let page;
let problems;
let leadUrl;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  problems = watch(page);
  await signedIn(page);
});
test.afterAll(() => page.close());
// Checked after every step, so a blocked script cannot hide behind a passing one.
test.afterEach(() => expect(problems).toEqual([]));

const section = (name) => page.locator('section', { has: page.getByRole('heading', { name, exact: true }) });
const sent = async () => (await fetch(`${at('resend')}/_sent`)).json();
const schedule = (request) => request.post('/api/cron', { headers: { authorization: `Bearer ${CRON_SECRET}` } });
async function deliver(request, event, id) {
  const { payload, headers } = signWebhook(event, { id });
  return request.post('/api/webhooks/resend', { data: payload, headers: { ...headers, 'content-type': 'application/json' } });
}

test('the owner describes the business and its services', async () => {
  await page.goto('/settings');
  await page.getByLabel('Business name').fill('Test Studio');
  await page.getByLabel('Sender name').fill('Sam Tester');
  await page.getByLabel('Postal address').fill('1 Example Street, Accra');
  await page.getByLabel('Target countries').fill('GH, GB');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await page.goto('/services');
  const form = section('Add a service');
  await form.getByLabel('Name').fill('Website refresh');
  await form.getByLabel('What it does').fill('I rebuild small business websites so they work well on phones.');
  await form.getByLabel(/phone/i).last().check();
  await form.getByRole('button', { name: 'Add service' }).click();
  await expect(section('Your services').getByText('Website refresh')).toBeVisible();
});

test('a map search finds companies, once each', async () => {
  for (const result of ['Found 2, added 2', 'Found 2, added 0']) {
    await page.goto('/leads/discover');
    await page.getByLabel('Type of business').selectOption('beauty');
    await page.getByLabel('City').fill('Accra');
    await page.getByLabel('Country code').fill('GH');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByText(result)).toBeVisible();
  }
  await page.goto('/leads');
  await page.getByRole('link', { name: COMPANY }).click();
  await expect(page.getByRole('heading', { level: 1, name: COMPANY })).toBeVisible();
  leadUrl = page.url();
});

test('research records evidence with its source, and treats the site as data', async () => {
  const research = section('Research');
  if (await research.getByText('has not been read yet').isVisible()) await research.getByRole('button', { name: 'Read the website' }).click();
  await expect(research.getByRole('heading', { name: 'Problems seen' })).toBeVisible({ timeout: 40_000 });
  await expect(research.getByText(/not set up for phones|phone|mobile/i).first()).toBeVisible();
  await expect(research.getByRole('link', { name: /127\.0\.0\.1:3105/ }).first()).toBeVisible();
  await expect(section('Contacts').getByText(PROSPECT)).toBeVisible();
  expect(await page.evaluate(() => window.hacked)).toBeUndefined();
});

test('the lead is scored with reasons and matched to a service', async () => {
  const qualification = section('Qualification');
  await expect(qualification.getByText(/\d+ out of 100/)).toBeVisible();
  await expect(qualification.getByRole('row')).toHaveCount(6);
  await expect(qualification.getByText('Website refresh')).toBeVisible();
  await expect(qualification.getByText(/Based on:/)).toBeVisible();
});

test('a draft cites evidence, and nothing is sent before approval', async () => {
  await section('Messages').getByRole('button', { name: 'Write a draft' }).click();
  await expect(section('Messages').getByRole('link', { name: 'Review' })).toBeVisible();
  await section('Messages').getByRole('link', { name: 'Review' }).click();
  const card = page.getByRole('article', { name: `Message to ${COMPANY}` });
  await expect(card.getByText(`Email to ${PROSPECT}`)).toBeVisible();
  await expect(card.getByText('Written from a template')).toBeVisible();
  await expect(card.getByText('1 Example Street, Accra')).toBeVisible();
  await expect(card.getByText(/Evidence for this message/)).toBeVisible();
  await expect(card.getByRole('button', { name: /^Send/ })).toHaveCount(0);

  const body = card.getByRole('textbox', { name: 'Message' });
  const original = await body.inputValue();
  await body.fill(`${original}\n\n[add a price]`);
  await card.getByRole('button', { name: 'Approve this message' }).click();
  await expect(card.getByText('Fill in the placeholder before approving')).toBeVisible();
  expect(await sent()).toHaveLength(0);

  // Approving takes what is on the screen, including text that was never saved.
  await body.fill(`${original}\n\nA sentence the owner added.`);
  await card.getByRole('button', { name: 'Approve this message' }).click();
  await expect(page.getByText('Nothing to review')).toBeVisible();
  expect(await sent()).toHaveLength(0);
});

test('the approved message is sent once, exactly as approved', async () => {
  await page.goto('/approvals?status=approved');
  await page.getByRole('button', { name: `Send to ${PROSPECT}` }).click();
  await expect(page.getByText('Nothing is approved and waiting')).toBeVisible();
  const [email, ...others] = await sent();
  expect(others).toEqual([]);
  expect(email.to).toEqual([PROSPECT]);
  expect(email.text).toContain('A sentence the owner added.');
  expect(email.text).toContain('1 Example Street, Accra');
  await page.goto('/approvals?status=sent');
  await page.getByRole('button', { name: 'Good' }).click();
  await expect(page.getByRole('button', { name: 'Good ✓' })).toBeVisible();
});

test('a due follow-up becomes a draft, never a sent message', async ({ request }) => {
  await page.goto(leadUrl);
  await page.getByText('Schedule a follow-up').click();
  await page.getByLabel('Date').fill(new Date().toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'Schedule' }).click();
  await expect(page.getByText(/Follow-up due/)).toBeVisible();
  const answer = await schedule(request);
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toMatchObject({ follow_ups: 1, jobs: 1 });
  expect(await (await schedule(request)).json()).toMatchObject({ follow_ups: 0, jobs: 0 });
  await page.goto('/approvals');
  await expect(page.getByText('Follow-up', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByText('Nothing to review')).toBeVisible();
  expect(await sent()).toHaveLength(1);
});

test('delivery and the reply are recorded from signed events', async ({ request }) => {
  const [email] = await sent();
  expect((await deliver(request, { type: 'email.delivered', data: { email_id: email.id } }, 'd1')).status()).toBe(200);
  await fetch(`${at('resend')}/_received`, { method: 'POST', body: JSON.stringify({ id: 'in-1', from: PROSPECT, subject: 'Re: hello', text: 'Yes please, tell me more. <b onclick="x()">Thanks</b>' }) });
  const reply = { type: 'email.received', data: { email_id: 'in-1', to: [email.reply_to] } };
  for (const id of ['r1', 'r2']) expect((await deliver(request, reply, id)).status()).toBe(200);

  await page.goto('/conversations');
  const card = page.getByRole('article', { name: `Reply from ${COMPANY}` });
  await expect(card).toHaveCount(1);
  await expect(card.getByText('<b onclick="x()">')).toBeVisible();
  await expect(card.getByLabel('Suggested by rules')).toHaveValue('interested');
  await card.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('No replies to confirm')).toBeVisible();
});

test('a concept demo is built, checked, approved, shared, and withdrawn', async ({ browser }) => {
  await page.goto(leadUrl);
  await section('Demo').getByLabel('What they asked for').fill('Online booking\nPrice list\nContact form');
  await section('Demo').getByRole('button', { name: 'Create a concept demo' }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Concept for ${COMPANY}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Preview' })).toBeVisible();
  const preview = page.frameLocator('iframe');
  await expect(preview.getByText(/independent/i).first()).toBeVisible();
  await expect(section('Checks').getByText('Failed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /private link/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Approve this demo' }).click();
  await page.getByRole('button', { name: 'Create a private link' }).click();
  const link = await page.getByLabel('Copy this value').inputValue();
  expect(link).toMatch(/\/demo\/[\w-]{32}$/);

  const visitor = await browser.newContext();
  const shared = await visitor.newPage();
  const response = await shared.goto(link);
  expect(response.headers()['content-security-policy']).toContain("default-src 'none'");
  expect(response.headers()['x-robots-tag']).toContain('noindex');
  await expect(shared.getByText(/not affiliated|unaffiliated/i).first()).toBeVisible();

  await page.getByRole('button', { name: 'Withdraw this demo' }).click();
  await expect(page.getByRole('heading', { name: 'Share' })).toHaveCount(0);
  expect((await shared.goto(link)).status()).toBe(404);
  await visitor.close();
});

test('the outcome reaches analytics, the audit trail, and the export', async () => {
  await page.goto(leadUrl);
  await page.getByText('Record the outcome').click();
  const outcome = section('Status and outcome');
  await outcome.getByLabel('Result').selectOption('won');
  await outcome.getByLabel('Value (optional)').fill('1500');
  await outcome.getByRole('button', { name: 'Save outcome' }).click();
  await expect(outcome.getByText('Add a currency').first()).toBeVisible();
  await expect(outcome.getByLabel('Value (optional)')).toHaveValue('1500');
  await outcome.getByLabel('Currency').fill('GHS');
  await outcome.getByRole('button', { name: 'Save outcome' }).click();
  await expect(outcome.getByText('Outcome recorded')).toBeVisible();

  await page.goto('/analytics');
  await expect(page.getByRole('row', { name: /^Won 1/ }).first()).toBeVisible();
  await expect(page.getByText('1,500 GHS')).toBeVisible();

  await page.goto('/activity?show=audit');
  for (const entry of ['draft: approved', 'message: sent', 'demo: shared', 'outcome: recorded']) await expect(page.getByText(entry).first()).toBeVisible();

  await page.goto('/settings');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), section('Export your data').getByRole('link', { name: 'Leads' }).click()]);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain(COMPANY);
});

test('the unsubscribe link needs a press, then blocks every later message', async ({ browser }) => {
  const [email] = await sent();
  const link = email.text.match(/http\S+\/unsubscribe\/\S+/)[0];
  const visitor = await browser.newContext();
  const recipient = await visitor.newPage();
  await recipient.goto(link);
  await page.goto('/settings');
  await expect(page.getByText('No one has opted out')).toBeVisible();
  await recipient.getByRole('button', { name: 'Stop emails' }).click();
  await expect(recipient.getByText('You will not be emailed again')).toBeVisible();
  await visitor.close();
  await page.reload();
  await expect(page.getByText('Used the unsubscribe link')).toBeVisible();
  await page.goto(leadUrl);
  await expect(section('Contacts').getByText('Do not contact')).toBeVisible();
  await expect(section('Messages').getByRole('button', { name: 'Write a draft' })).toHaveCount(0);
});

test('a model is registered, tested, and refused when it does worse', async () => {
  await page.goto('/learning');
  await page.getByText('Register a model', { exact: true }).click();
  await page.getByLabel('Model name').first().fill('test-model');
  await page.getByRole('button', { name: 'Register' }).first().click();
  const card = page.getByRole('article', { name: 'Labelling replies with test-model' });
  await card.getByRole('button', { name: 'Test' }).click();
  await expect(card.getByText('Did not pass')).toBeVisible();
  await expect(card.getByText('Not fine-tuned', { exact: false })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Use this model' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Learn from outcomes' }).click();
  await expect(page.getByText(/40/).first()).toBeVisible();
});

test('companies can be added, imported, and deleted', async () => {
  await page.goto('/leads/new');
  await page.getByLabel('Company name').fill('No Website Ltd');
  await page.getByRole('button', { name: /Add/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'No Website Ltd' })).toBeVisible();
  await page.getByText('Delete permanently').click();
  await page.getByRole('button', { name: 'Delete this company' }).click();
  await expect(page.getByText('Tick the box to confirm')).toBeVisible();
  await page.getByLabel('I understand this cannot be undone').check();
  await page.getByRole('button', { name: 'Delete this company' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible();
  await expect(page.getByText('No Website Ltd')).toHaveCount(0);

  await page.goto('/leads/import');
  await page.locator('input[type=file]').setInputFiles({ name: 'leads.csv', mimeType: 'text/csv', buffer: Buffer.from(`name,website,city,country\nImported Co,https://imported.example,Kumasi,GH\n${COMPANY},http://127.0.0.1:3105,Accra,GH\n,x,,\n`) });
  await page.getByRole('button', { name: /Import/ }).click();
  await expect(page.getByText('Added 1. Already known: 1. Not added: 1.')).toBeVisible();
});

test('integration checks report the real state', async () => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Test connections' }).click();
  await expect(page.getByText('Research service: Connected')).toBeVisible();
  await expect(section('Connections').getByRole('listitem').filter({ hasText: 'OpenRouter' }).getByText('Not configured')).toBeVisible();
});
