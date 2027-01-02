import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../support/database.mjs';
import { signWebhook, startFakeResend, startServer, WEBHOOK_SECRET } from '../support/servers.mjs';
import { closeDatabase, serverSql, withOwner } from '../../src/server/db.js';
import * as crm from '../../src/server/crm.js';
import * as demos from '../../src/server/demos.js';
import * as learning from '../../src/server/learning.js';
import * as outreach from '../../src/server/outreach.js';
import { verifyWebhook } from '../../src/server/email.js';
import { enqueue, runJob, runSchedule } from '../../src/server/jobs.js';
import { addLead } from '../../src/server/leads.js';
import { checkProvider, generate } from '../../src/server/ai/gateway.js';
import { PROMPTS } from '../../src/server/ai/prompts.js';
import { SUITES } from '../../src/server/ai/suites.js';
import { PermanentError, UserError } from '../../src/server/errors.js';

const A = '00000000-0000-4000-8000-00000000000a';
const KEY = 'k'.repeat(32);
const now = () => new Date().toISOString();
let resend;
let research;
let ai;
let researchAnswer;
let aiAnswer;
let aiCalls;
let count = 0;

const problem = (category, claim) => ({ kind: 'problem', category, claim, excerpt: 'Seen on the page', source_url: 'https://salon.example/', severity: 3, confidence: 0.9, retrieved_at: now() });
const goodResearch = () => ({
  status: 'complete', final_url: 'https://salon.example/', http_status: 200, retrieved_at: now(),
  pages: [{ url: 'https://salon.example/', status: 200 }],
  evidence: [
    problem('booking', 'The website mentions bookings, but no online booking was found'),
    problem('mobile', 'The homepage is not set up to fit phone screens'),
    { ...problem('services', 'The website lists its services'), kind: 'fact', severity: 0 },
  ],
  contacts: [{ channel: 'email', address: 'hello@salon.example', source_url: 'https://salon.example/contact' }],
});
const chat = (value, tokens = 50) => ({ body: { choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }], usage: { total_tokens: tokens } } });
const own = (work) => withOwner(A, work);
const one = async (query) => (await own(query))[0];

beforeAll(async () => {
  const { serverUrl } = await createDatabase('test_workflow');
  resend = await startFakeResend();
  research = await startServer(({ path, headers }) => {
    if (path === '/health') return { body: { status: 'ok' } };
    if (headers.authorization !== `Bearer ${KEY}`) return { status: 401, body: {} };
    return researchAnswer();
  });
  ai = await startServer((request) => {
    if (request.method === 'GET') return { body: { data: [] } };
    aiCalls.push(request.json);
    return aiAnswer(request.json);
  });
  process.env.DATABASE_URL = serverUrl;
  await serverSql()`select app.claim_owner(${A}, 'owner@example.com')`;
  await own((sql) => crm.saveSettings(sql, { business_name: 'Example Studio', sender_name: 'Sam', sender_address: '1 Example Street, Accra', daily_send_limit: 50, target_countries: ['GH'] }));
});
afterAll(async () => {
  await closeDatabase();
  await Promise.all([resend, research, ai].map((server) => server?.close()));
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('OWNER_EMAIL', 'owner@example.com');
  vi.stubEnv('APP_URL', 'https://app.example');
  vi.stubEnv('RESEARCH_SERVICE_URL', research.url);
  vi.stubEnv('RESEARCH_API_KEY', KEY);
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'hello@mail.example');
  vi.stubEnv('RESEND_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('RESEND_INBOUND_DOMAIN', 'reply.example');
  vi.stubEnv('RESEND_API_URL', resend.url);
  vi.stubEnv('OLLAMA_BASE_URL', ai.url);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  researchAnswer = () => ({ body: goodResearch() });
  aiAnswer = () => ({ status: 500 });
  aiCalls = [];
});

/** A researched lead with one enabled service, and what is needed to draft. */
async function readyLead() {
  count += 1;
  const website = `https://salon${count}.example/`;
  const { lead } = await own(async (sql) => {
    await sql`insert into app.services ${sql({ name: 'Online booking setup', description: 'Adds a booking page.', addresses: ['booking'], enabled: true })} on conflict do nothing`;
    return addLead(sql, { name: `Salon ${count}`, website, country: 'GH' }, { kind: 'manual' });
  });
  const answer = goodResearch();
  answer.contacts[0].address = `hello@salon${count}.example`;
  researchAnswer = () => ({ body: answer });
  await runJob(await own((sql) => enqueue(sql, 'research', { leadId: lead.id })));
  const service = await one((sql) => sql`select * from app.services where name = 'Online booking setup'`);
  const contact = await one((sql) => sql`select * from app.contacts where company_id = ${lead.company_id}`);
  return { lead, service, contact };
}
async function draftFor({ lead, service, contact }) {
  const job = await own((sql) => enqueue(sql, 'draft', { leadId: lead.id, payload: { contact_id: contact.id, service_id: service.id } }));
  await runJob(job);
  return one((sql) => sql`select * from app.drafts where lead_id = ${lead.id} order by created_at desc limit 1`);
}
const approve = (draft) => outreach.decideDraft(A, draft.id, { decision: 'approved', hash: draft.content_hash, note: '' });
async function sentLead() {
  const ready = await readyLead();
  const draft = await draftFor(ready);
  await approve(draft);
  await outreach.sendDraft(A, draft.id);
  return { ...ready, draft, delivery: await one((sql) => sql`select * from app.deliveries where draft_id = ${draft.id}`) };
}
const status = async (lead) => (await one((sql) => sql`select status from app.leads where id = ${lead.id}`)).status;
const receive = (signed) => outreach.handleEmailEvent(verifyWebhook(signed.payload, new Headers(signed.headers), WEBHOOK_SECRET));
async function inbound(delivery, text, emailId = `in-${count}`) {
  resend.state.received.set(emailId, { from: 'x@example.com', subject: 'Re: hello', text });
  return receive(signWebhook({ type: 'email.received', data: { email_id: emailId, to: [`reply+${delivery.reply_key}@reply.example`] } }));
}

describe('the full workflow', () => {
  it('goes from a lead to a recorded outcome with evidence and approval at each step', async () => {
    const { lead, draft, delivery } = await sentLead();
    const score = await one((sql) => sql`select * from app.qualification_scores where lead_id = ${lead.id}`);
    expect(score.score).toBeGreaterThan(50);
    expect(draft.generator).toBe('template');
    expect(draft.evidence_ids).toHaveLength(1);
    expect(delivery).toMatchObject({ status: 'sent', content_hash: draft.content_hash });
    expect(delivery.approval_id).toBeTruthy();
    const email = resend.state.sent.at(-1);
    expect(email).toMatchObject({ from: '"Sam" <hello@mail.example>', to: [delivery.recipient], reply_to: `reply+${delivery.reply_key}@reply.example` });
    expect(email.text).toContain('1 Example Street, Accra');
    expect(email.text).toContain(`https://app.example/unsubscribe/${delivery.unsubscribe_key}`);
    expect(email.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(await status(lead)).toBe('contacted');

    expect(await inbound(delivery, 'Yes please, tell me more')).toMatchObject({ handled: true });
    expect(await status(lead)).toBe('replied');
    const message = await one((sql) => sql`select * from app.messages where lead_id = ${lead.id} and direction = 'inbound'`);
    expect(message).toMatchObject({ label: 'interested', label_source: 'rules', owner_label: null });
    await outreach.confirmLabel(A, message.id, 'interested');
    expect(await status(lead)).toBe('interested');

    await own((sql) => crm.recordOutcome(sql, { lead_id: lead.id, result: 'won', reason: 'Liked it', value_amount: 1200, currency: 'GHS' }));
    const outcome = await one((sql) => sql`select * from app.outcomes where lead_id = ${lead.id}`);
    expect(outcome.factors).toMatchObject({ need: expect.any(Number), reach: 1 });
    expect(outcome.predicted_score).toBe(score.score);
    const actions = (await own((sql) => sql`select action from app.audit_events where entity_id in (${lead.id}, ${draft.id}, ${delivery.id}, ${message.id})`)).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['lead.created', 'draft.created', 'draft.approved', 'message.sent', 'message.received', 'outcome.recorded']));
  });
});

describe('research', () => {
  it('records an unreadable site as a failed report, not as a retry', async () => {
    const { lead } = await own((sql) => addLead(sql, { name: 'Down Ltd', website: 'down.example' }, { kind: 'manual' }));
    researchAnswer = () => ({ status: 422, body: { failure: 'robots.txt does not allow it' } });
    await runJob(await own((sql) => enqueue(sql, 'research', { leadId: lead.id })));
    expect(await one((sql) => sql`select status, failure from app.research_reports where lead_id = ${lead.id}`)).toEqual({ status: 'failed', failure: 'robots.txt does not allow it' });
    expect(await status(lead)).toBe('new');
  });

  it('retries an outage a bounded number of times, then reports it', async () => {
    const { lead } = await own((sql) => addLead(sql, { name: 'Flaky Ltd', website: 'flaky.example' }, { kind: 'manual' }));
    researchAnswer = () => ({ status: 503 });
    const id = await own((sql) => enqueue(sql, 'research', { leadId: lead.id }));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(await runJob(id)).toBe(true);
      await own((sql) => sql`update app.jobs set run_after = now() where id = ${id}`);
    }
    expect(await runJob(id)).toBe(false);
    expect(await one((sql) => sql`select status, attempts, error from app.jobs where id = ${id}`)).toEqual({ status: 'failed', attempts: 3, error: 'The research service failed (HTTP 503)' });
  });

  it.each([
    ['a claim without a source', (answer) => { delete answer.evidence[0].source_url; }],
    ['an unknown shape', (answer) => { answer.evidence = 'none'; }],
  ])('refuses %s', async (_name, damage) => {
    const { lead } = await own((sql) => addLead(sql, { name: `Odd ${_name}` }, { kind: 'manual' }));
    await own((sql) => sql`update app.companies set website = 'https://odd.example' where id = ${lead.company_id}`);
    const answer = goodResearch();
    damage(answer);
    researchAnswer = () => ({ body: answer });
    const id = await own((sql) => enqueue(sql, 'research', { leadId: lead.id }));
    await runJob(id);
    expect((await one((sql) => sql`select error from app.jobs where id = ${id}`)).error).toMatch(/unexpected answer/);
    expect(await own((sql) => sql`select id from app.evidence where lead_id = ${lead.id}`)).toHaveLength(0);
  });

  it('imports discovered businesses once, with attribution', async () => {
    const result = { name: 'Map Salon', website: 'https://www.facebook.com/mapsalon', industry: 'beauty', city: 'Accra', country: 'GH', external_id: 'node/1', source_url: 'https://www.openstreetmap.org/node/1', attribution: '© OpenStreetMap contributors' };
    researchAnswer = () => ({ body: { results: [result] } });
    const payload = { category: 'beauty', city: 'Accra', country: 'GH', limit: 5 };
    for (const added of [1, 0]) {
      const id = await own((sql) => enqueue(sql, 'discover', { payload }));
      await runJob(id);
      expect((await one((sql) => sql`select result from app.jobs where id = ${id}`)).result).toEqual({ found: 1, added });
    }
    const source = await one((sql) => sql`select s.*, c.website from app.sources s join app.companies c on c.id = s.company_id where s.external_id = 'node/1'`);
    // A shared social host is not this business's own website.
    expect(source).toMatchObject({ attribution: '© OpenStreetMap contributors', website: null });
  });

  it('queues a repeated click once', async () => {
    const { lead } = await own((sql) => addLead(sql, { name: 'Twice Ltd', website: 'twice.example' }, { kind: 'manual' }));
    const first = await own((sql) => enqueue(sql, 'research', { leadId: lead.id }));
    expect(await own((sql) => enqueue(sql, 'research', { leadId: lead.id }))).toBe(first);
  });
});

describe('approval and sending', () => {
  it('refuses to send without approval, after an edit, or from a stale page', async () => {
    const draft = await draftFor(await readyLead());
    const before = resend.state.sent.length;
    await expect(outreach.sendDraft(A, draft.id)).rejects.toThrow('Draft is not approved');
    await approve(draft);
    await outreach.editDraft(A, draft.id, { subject: draft.subject, body: `${draft.body} More.` });
    await expect(outreach.sendDraft(A, draft.id)).rejects.toThrow('Draft is not approved');
    await expect(approve(draft)).rejects.toThrow('changed after you opened it');
    expect(resend.state.sent).toHaveLength(before);
  });

  it('sends once when the answer is lost, and once when clicked twice', async () => {
    const draft = await draftFor(await readyLead());
    await approve(draft);
    const before = resend.state.sent.length;
    resend.state.next = { after: { status: 500 } };
    expect(await outreach.sendDraft(A, draft.id)).toMatchObject({ state: 'unknown' });
    expect(await outreach.sendDraft(A, draft.id)).toMatchObject({ state: 'sent' });
    await expect(outreach.sendDraft(A, draft.id)).rejects.toThrow();
    expect(resend.state.sent).toHaveLength(before + 1);

    const second = await draftFor(await readyLead());
    await approve(second);
    const results = await Promise.allSettled([1, 2, 3].map(() => outreach.sendDraft(A, second.id)));
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(resend.state.sent).toHaveLength(before + 2);
  });

  it.each([[401, /API key/], [403, /domain/], [422, /rejected/], [429, /limiting/]])('reports HTTP %i clearly and allows another try', async (code, message) => {
    const draft = await draftFor(await readyLead());
    await approve(draft);
    resend.state.next = { before: { status: code } };
    const failed = await outreach.sendDraft(A, draft.id);
    expect(failed.state).toBe('failed');
    expect(failed.error).toMatch(message);
    expect(await outreach.sendDraft(A, draft.id)).toMatchObject({ state: 'sent' });
  });

  it('says so when email is not configured, and records a manual send instead', async () => {
    const ready = await readyLead();
    await own((sql) => crm.addContact(sql, { lead_id: ready.lead.id, name: '', channel: 'phone', address: '+233200000000', basis: 'consent', source_url: '' }));
    const phone = await one((sql) => sql`select * from app.contacts where company_id = ${ready.lead.company_id} and channel = 'phone'`);
    const draft = await draftFor({ ...ready, contact: phone });
    await expect(outreach.recordManualSend(A, draft.id)).rejects.toThrow('not approved');
    await approve(draft);
    await expect(outreach.sendDraft(A, draft.id)).rejects.toThrow('Only email can be sent automatically');
    await outreach.recordManualSend(A, draft.id);
    expect(await one((sql) => sql`select method, status from app.deliveries where draft_id = ${draft.id}`)).toEqual({ method: 'manual', status: 'sent' });
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM_EMAIL', '');
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
    vi.stubEnv('RESEND_INBOUND_DOMAIN', '');
    await expect(outreach.sendDraft(A, draft.id)).rejects.toThrow('not configured');
  });
});

describe('opt-out and delivery events', () => {
  it('stops everything when the recipient unsubscribes, and is safe to repeat', async () => {
    const { lead, contact, service, delivery } = await sentLead();
    await own((sql) => crm.scheduleFollowUp(sql, { lead_id: lead.id, contact_id: contact.id, due_on: '2099-01-01', note: '' }));
    expect(await outreach.unsubscribe(delivery.unsubscribe_key)).toBe(true);
    expect(await outreach.unsubscribe(delivery.unsubscribe_key)).toBe(true);
    expect(await outreach.unsubscribe(A)).toBe(false);
    expect((await one((sql) => sql`select status from app.follow_ups where lead_id = ${lead.id}`)).status).toBe('cancelled');
    const next = await draftFor({ lead, contact, service });
    await approve(next);
    await expect(outreach.sendDraft(A, next.id)).rejects.toThrow('opted out');
  });

  it('obeys “stop” in a reply at once, without AI', async () => {
    const { delivery } = await sentLead();
    await inbound(delivery, 'Please stop emailing us.');
    expect(await one((sql) => sql`select reason from app.suppressions where address = ${delivery.recipient}`)).toEqual({ reason: 'replied_stop' });
    expect(aiCalls).toHaveLength(0);
  });

  it('suppresses bounces and complaints, and ignores late or repeated events', async () => {
    const { delivery } = await sentLead();
    const event = (type) => receive(signWebhook({ type, data: { email_id: delivery.provider_message_id } }));
    expect(await event('email.complained')).toEqual({ handled: true });
    expect(await event('email.complained')).toEqual({ handled: false });
    expect(await event('email.delivered')).toEqual({ handled: false });
    expect((await one((sql) => sql`select status from app.deliveries where id = ${delivery.id}`)).status).toBe('complained');
    expect(await one((sql) => sql`select reason from app.suppressions where address = ${delivery.recipient}`)).toEqual({ reason: 'complained' });
    expect(await receive(signWebhook({ type: 'email.bounced', data: { email_id: 'unknown' } }))).toEqual({ handled: false });
  });

  it('stores a repeated inbound event once and ignores unknown reply addresses', async () => {
    const { lead, delivery } = await sentLead();
    await inbound(delivery, 'How much is it?', 'dup');
    await inbound(delivery, 'How much is it?', 'dup');
    expect(await own((sql) => sql`select id from app.messages where lead_id = ${lead.id} and direction = 'inbound'`)).toHaveLength(1);
    expect(await inbound({ reply_key: A }, 'hi')).toEqual({ handled: false });
  });
});

describe('follow-ups', () => {
  it('turns a due follow-up into a draft that still needs approval', async () => {
    const { lead, contact } = await sentLead();
    const { today } = await one((sql) => sql`select current_date::text as today`);
    await expect(own((sql) => crm.scheduleFollowUp(sql, { lead_id: lead.id, contact_id: contact.id, due_on: '2020-01-01', note: '' }))).rejects.toThrow(UserError);
    await own((sql) => crm.scheduleFollowUp(sql, { lead_id: lead.id, contact_id: contact.id, due_on: today, note: '' }));
    const before = resend.state.sent.length;
    expect((await runSchedule()).follow_ups).toBe(1);
    const draft = await one((sql) => sql`select * from app.drafts where lead_id = ${lead.id} and is_follow_up`);
    expect(draft).toMatchObject({ status: 'draft' });
    expect(draft.body).toMatch(/I wrote to you on \d/);
    const { problems } = await own((sql) => outreach.reviewDraft(sql, draft));
    expect(problems).toEqual([]);
    expect((await runSchedule()).follow_ups).toBe(0);
    expect(resend.state.sent).toHaveLength(before);
  });
});

describe('AI gateway', () => {
  const call = (options) => generate(A, { task: 'reply_classification', input: { reply: 'Hello' }, model: { provider: 'ollama', model: 'test' }, ...options });
  const usage = () => one((sql) => sql`select status, tokens from app.ai_usage order by created_at desc limit 1`);

  it('returns validated data and records real usage', async () => {
    aiAnswer = () => chat('<think>hm</think>```json\n{"label":"question"}\n```', 42);
    expect(await call()).toMatchObject({ ok: true, data: { label: 'question' }, promptVersion: PROMPTS.reply_classification.version });
    expect(await usage()).toEqual({ status: 'ok', tokens: 42 });
    expect(aiCalls[0].messages[1].content).toContain('<data>');
  });

  it('asks once more after bad output, then gives up', async () => {
    aiAnswer = () => chat({ label: 'delighted' });
    expect(await call()).toEqual({ ok: false, reason: 'invalid_output' });
    expect(aiCalls).toHaveLength(2);
  });

  it.each([[400, 1, 'error'], [500, 2, 'error'], [429, 2, 'rate_limited']])('handles HTTP %i with %i attempts', async (code, attempts, reason) => {
    aiAnswer = () => ({ status: code });
    expect(await call()).toEqual({ ok: false, reason });
    expect(aiCalls).toHaveLength(attempts);
  });

  it('stops at the daily limit, also under concurrency, and when AI is off', async () => {
    const { used } = await one((sql) => sql`select sum(tokens)::int as used from app.ai_usage`);
    aiAnswer = () => chat({ label: 'other' }, 200);
    await own((sql) => sql`update app.owners set ai_daily_token_limit = ${used + 500}`);
    const results = await Promise.all(Array.from({ length: 6 }, () => call()));
    expect(results.filter((item) => item.ok).length).toBeLessThan(3);
    expect(results.some((item) => item.reason === 'budget')).toBe(true);
    await own((sql) => sql`update app.owners set ai_daily_token_limit = 10000000, ai_enabled = false`);
    expect(await call()).toEqual({ ok: false, reason: 'budget' });
    await own((sql) => sql`update app.owners set ai_enabled = true`);
  });

  it('reports provider health honestly', async () => {
    expect(await checkProvider('ollama')).toEqual({ ok: true, detail: 'Connected' });
    expect(await checkProvider('groq')).toEqual({ ok: false, detail: 'Not configured' });
  });
});

describe('models, datasets, and learning', () => {
  const register = async (name, task = 'reply_classification') => {
    await own((sql) => crm.registerModel(sql, { task, provider: 'ollama', model: name }));
    return one((sql) => sql`select * from app.models where model = ${name}`);
  };
  const evaluate = async (model) => {
    const id = await own((sql) => enqueue(sql, 'evaluate', { payload: { model_id: model.id } }));
    await runJob(id);
    return one((sql) => sql`select * from app.evaluations where model_id = ${model.id} order by created_at desc limit 1`);
  };
  const oracle = (json) => {
    const { reply } = JSON.parse(json.messages[1].content.match(/<data>\n([\s\S]*)\n<\/data>/)[1]);
    return SUITES.reply_classification.find((item) => item.input.reply === reply)?.expected ?? 'question';
  };

  it('uses a model only after it beats the rules, and stops if the prompt changes', async () => {
    const weak = await register('weak');
    aiAnswer = () => chat({ label: 'other' });
    expect((await evaluate(weak)).passed).toBe(false);
    await expect(learning.activateModel(A, weak.id)).rejects.toThrow('must pass');

    const strong = await register('strong');
    aiAnswer = (json) => chat({ label: oracle(json) });
    const evaluation = await evaluate(strong);
    expect(evaluation).toMatchObject({ passed: true, metrics: { accuracy: 1, opt_out_recall: 1 } });
    await learning.activateModel(A, strong.id);

    const { lead, delivery } = await sentLead();
    const { jobId } = await inbound(delivery, 'Could be handy, what would it involve?', 'ai-1');
    await runJob(jobId);
    expect(await one((sql) => sql`select label, label_source, label_model from app.messages where lead_id = ${lead.id} and direction = 'inbound'`)).toEqual({ label: 'question', label_source: 'ai', label_model: 'ollama/strong' });

    await own((sql) => sql`insert into app.evaluations ${sql({ task: 'reply_classification', model_id: strong.id, prompt_version: 'older', suite_hash: 'x', examples: 1, metrics: {}, baseline_metrics: {}, passed: true })}`);
    expect(await generate(A, { task: 'reply_classification', input: { reply: 'x' } })).toEqual({ ok: false, reason: 'no_model' });
    await expect(learning.activateModel(A, strong.id)).rejects.toThrow('prompt has changed');
  });

  it('records no evaluation when the provider does not answer', async () => {
    const model = await register('unreachable');
    aiAnswer = () => ({ status: 404, body: { error: 'model not found' } });
    expect(await evaluate(model)).toBeUndefined();
    const job = await one((sql) => sql`select status, error from app.jobs where payload ->> 'model_id' = ${model.id}`);
    expect(job).toMatchObject({ status: 'failed', error: expect.stringContaining('could not be reached') });
  });

  it('drafts with a promoted model, cites evidence, and falls back when it misbehaves', async () => {
    const model = await register('writer', 'outreach_draft');
    const write = (json, extra = '') => {
      const { company, observations } = JSON.parse(json.messages[1].content.match(/<data>\n([\s\S]*)\n<\/data>/)[1]);
      return chat({ subject: `A note for ${company}`, body: `Hello ${company}, ${observations[0].claim.toLowerCase()}.${extra} Would an outline help?`, evidence: ['E1'] });
    };
    aiAnswer = (json) => write(json);
    expect((await evaluate(model)).passed).toBe(true);
    await learning.activateModel(A, model.id);
    const ready = await readyLead();
    const draft = await draftFor(ready);
    expect(draft).toMatchObject({ generator: 'ai', model: 'ollama/writer', prompt_version: PROMPTS.outreach_draft.version });
    expect(draft.evidence_ids).toHaveLength(1);
    aiAnswer = (json) => write(json, ' We guarantee 300% growth.');
    expect((await draftFor(ready)).generator).toBe('template');
  });

  it('freezes verified replies only, reuses unchanged versions, and exports them', async () => {
    const { lead, delivery } = await sentLead();
    await inbound(delivery, 'What does it cost?', 'ds-1');
    const message = await one((sql) => sql`select id from app.messages where lead_id = ${lead.id} and direction = 'inbound'`);
    await outreach.confirmLabel(A, message.id, 'question');
    const dataset = await learning.createDataset(A, 'reply_classification');
    expect(dataset.created).toBe(true);
    expect(await learning.createDataset(A, 'reply_classification')).toMatchObject({ id: dataset.id, created: false });
    const rows = await own((sql) => sql`select source_id from app.dataset_examples where dataset_id = ${dataset.id}`);
    const verified = await own((sql) => sql`select id from app.messages where owner_label is not null`);
    expect(rows).toHaveLength(verified.length);
    const file = await learning.exportTrainingData(A, dataset.id);
    const [header, ...lines] = file.body.trim().split('\n').map((line) => JSON.parse(line));
    expect(header.content_hash).toBe(dataset.content_hash);
    expect(lines[0].messages.map((item) => item.role)).toEqual(['system', 'user', 'assistant']);

    // Deleting the prospect removes their words from the dataset too.
    await own((sql) => crm.deleteLead(sql, lead.id));
    expect(await own((sql) => sql`select id from app.dataset_examples where source_id = ${message.id}`)).toHaveLength(0);
  });

  it('registers a fine-tuned model only against the dataset it was trained on', async () => {
    const dataset = await learning.createDataset(A, 'reply_classification');
    const manifest = { dataset_id: dataset.id, dataset_hash: dataset.content_hash, base_model: 'test/base', method: 'lora', artifact_sha256: 'a'.repeat(64), metrics: { loss: 1 } };
    await expect(own((sql) => crm.registerFineTuned(sql, { manifest: { ...manifest, dataset_hash: 'b'.repeat(64) }, provider: 'ollama', model: 'tuned' }))).rejects.toThrow('does not match');
    await own((sql) => crm.registerFineTuned(sql, { manifest, provider: 'ollama', model: 'tuned' }));
    expect(await one((sql) => sql`select kind, status from app.models where model = 'tuned'`)).toEqual({ kind: 'fine_tuned', status: 'candidate' });
  });

  it('refuses to learn scoring from too few outcomes', async () => {
    await expect(learning.learnScoring(A)).rejects.toThrow(/Learning needs 40 recorded outcomes/);
  });
});

describe('demos', () => {
  const requirements = 'Online booking\nPrice list\nContact form';
  async function interestedLead() {
    const ready = await readyLead();
    await own((sql) => crm.updateLead(sql, { id: ready.lead.id, status: 'interested', notes: '' }));
    return ready;
  }
  const load = (id) => one((sql) => sql`select * from app.demos where id = ${id}`);

  it('needs interest first, then checks, approval, and a private expiring link', async () => {
    const early = await readyLead();
    await expect(own((sql) => demos.requestDemo(sql, { leadId: early.lead.id, serviceId: null, requirements }))).rejects.toThrow('interested first');
    const { lead, service } = await interestedLead();
    const { demoId, jobId } = await own((sql) => demos.requestDemo(sql, { leadId: lead.id, serviceId: service.id, requirements }));
    await runJob(jobId);
    let demo = await load(demoId);
    expect(demo).toMatchObject({ status: 'ready', generator: 'template' });
    expect(demo.checks.every((check) => check.passed)).toBe(true);
    await expect(demos.shareDemo(A, demoId, 7)).rejects.toThrow('Approve the demo');
    await demos.decideDemo(A, demoId, { decision: 'approved', hash: demo.content_hash });
    const link = await demos.shareDemo(A, demoId, 7);
    const token = link.split('/').at(-1);
    demo = await load(demoId);
    expect(demo.share_token_hash).not.toContain(token);
    expect(await demos.findSharedDemo(token)).toContain('Independent concept by Example Studio');
    expect(await demos.findSharedDemo('x'.repeat(32))).toBeNull();
    await own((sql) => sql`update app.demos set share_expires_at = now() - interval '1 second' where id = ${demoId}`);
    expect(await demos.findSharedDemo(token)).toBeNull();
    await demos.revokeDemo(A, demoId);
    await expect(demos.shareDemo(A, demoId, 7)).rejects.toThrow();
  });

  it('fails an agent-built page that breaks the rules and accepts one that does not', async () => {
    const { lead } = await interestedLead();
    const { demoId, jobId } = await own((sql) => demos.requestDemo(sql, { leadId: lead.id, serviceId: null, requirements }));
    await runJob(jobId);
    const { html } = await load(demoId);
    const bad = await own((sql) => demos.submitDemoHtml(sql, demoId, html.replace('</body>', '<script src="//x"></script></body>'), 'mcp'));
    expect(bad.passed).toBe(false);
    const failed = await load(demoId);
    await expect(demos.decideDemo(A, demoId, { decision: 'approved', hash: failed.content_hash })).rejects.toThrow('not waiting');
    expect((await own((sql) => demos.submitDemoHtml(sql, demoId, html, 'mcp'))).passed).toBe(true);
  });
});

describe('import and export', () => {
  it('imports good rows, counts duplicates, and explains bad ones', async () => {
    const csv = 'Name,Website,Country\n"Csv, One",csv-one.example,gh\nCsv Two,csv-two.example,\n"Csv, One",https://www.csv-one.example/about,GH\n,x.example,GH\nBad,not a site,GH';
    const result = await crm.importCsv(A, csv);
    expect(result).toMatchObject({ added: 2, duplicates: 1 });
    expect(result.errors).toEqual(['Row 5: Company name is required', 'Row 6: “not a site” is not a usable website address']);
    await expect(async () => crm.importCsv(A, 'company\nx')).rejects.toThrow('include “name”');
  });

  it('exports every dataset the owner can download', async () => {
    for (const name of crm.EXPORT_NAMES) expect(Array.isArray(await crm.exportRows(A, name))).toBe(true);
  });
});

describe('error types', () => {
  it('reports a missing integration as permanent', async () => {
    vi.stubEnv('RESEARCH_API_KEY', '');
    vi.stubEnv('RESEARCH_SERVICE_URL', '');
    const { lead } = await own((sql) => addLead(sql, { name: 'Unset Ltd', website: 'unset.example' }, { kind: 'manual' }));
    const id = await own((sql) => enqueue(sql, 'research', { leadId: lead.id }));
    await runJob(id);
    expect(await one((sql) => sql`select status, attempts, error from app.jobs where id = ${id}`)).toEqual({ status: 'failed', attempts: 1, error: 'The research service is not configured' });
    expect(new PermanentError('x')).toBeInstanceOf(Error);
  });
});
