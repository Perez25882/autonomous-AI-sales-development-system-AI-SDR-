'use server';

import { after } from 'next/server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { log } from '../lib/log.js';
import * as schemas from '../server/schemas.js';
import { ownerAction } from '../server/action.js';
import { authClient, requireOwner } from '../server/auth.js';
import * as crm from '../server/crm.js';
import * as demos from '../server/demos.js';
import { serverSql, withOwner } from '../server/db.js';
import { UserError } from '../server/errors.js';
import { enqueue, runJob } from '../server/jobs.js';
import { activateModel, activateScoring, createDataset, learnScoring } from '../server/learning.js';
import { addLead, qualify, requalifyAll } from '../server/leads.js';
import * as outreach from '../server/outreach.js';
import { PROVIDER_NAMES, checkProvider, configuredProviders } from '../server/ai/gateway.js';
import { checkResearchService } from '../server/research-client.js';
import { getConfig } from '../server/config.js';

/** Runs a job after the response is sent, so the page does not wait for it. */
function start(jobId) {
  if (!jobId) return;
  after(async () => {
    try {
      await runJob(jobId);
    } catch (error) {
      // The job keeps its lock and is picked up again when that expires.
      log('error', 'job_runner_failed', { job: jobId, type: error.constructor.name });
    }
  });
}
const byId = z.object({ id: schemas.id });
const nothing = z.object({});

/* Lead discovery and records */

export const createLead = ownerAction(schemas.company, async (input, { transaction }) => {
  const { lead, created, jobId } = await transaction(async (sql) => {
    const added = await addLead(sql, input, { kind: 'manual' });
    const research = added.created && input.website && getConfig().research;
    return { ...added, jobId: research ? await enqueue(sql, 'research', { leadId: added.lead.id }) : null };
  });
  start(jobId);
  return { redirect: `/leads/${lead.id}${created ? '' : '?existing=1'}` };
});

export const importLeads = ownerAction(z.object({ file: z.instanceof(File, { error: 'Choose a CSV file' }) }), async ({ file }, { owner }) => {
  if (!file.size) throw new UserError('Choose a CSV file');
  if (file.size > 1_000_000) throw new UserError('The file is larger than 1 MB');
  const result = await crm.importCsv(owner.id, await file.text());
  return { message: `Added ${result.added}. Already known: ${result.duplicates}. Not added: ${result.errors.length}.`, details: result.errors.slice(0, 20) };
});

export const discoverLeads = ownerAction(schemas.discovery, async (input, { transaction }) => {
  if (!getConfig().research) throw new UserError('The research service is not configured');
  start(await transaction((sql) => enqueue(sql, 'discover', { payload: input })));
  return 'Search started. Results appear below.';
});

export const researchLead = ownerAction(byId, async ({ id }, { transaction }) => {
  if (!getConfig().research) throw new UserError('The research service is not configured');
  start(await transaction((sql) => enqueue(sql, 'research', { leadId: id })));
  return 'Research started';
});

export const qualifyLead = ownerAction(byId, async ({ id }, { transaction }) => {
  const { score } = await transaction((sql) => qualify(sql, id));
  return `Scored ${score} out of 100`;
});

export const updateLead = ownerAction(schemas.leadUpdate, async (input, { transaction }) => {
  await transaction((sql) => crm.updateLead(sql, input));
});

export const archiveLead = ownerAction(z.object({ id: schemas.id, archived: z.enum(['yes', 'no']) }), async ({ id, archived }, { transaction }) => {
  await transaction((sql) => crm.archiveLead(sql, id, archived === 'yes'));
  return archived === 'yes' ? 'Archived' : 'Restored';
});

export const deleteLead = ownerAction(z.object({ id: schemas.id, confirm: z.literal(true, 'Tick the box to confirm') }), async ({ id }, { transaction }) => {
  await transaction((sql) => crm.deleteLead(sql, id));
  return { redirect: '/leads' };
});

export const addContact = ownerAction(schemas.contact, async (input, { transaction }) => {
  await transaction((sql) => crm.addContact(sql, input));
  return 'Contact added';
});

export const optOutContact = ownerAction(z.object({ id: schemas.id, lead_id: schemas.id }), async (input, { transaction }) => {
  await transaction((sql) => crm.optOutContact(sql, { contactId: input.id, leadId: input.lead_id }));
  return 'This address will not be contacted again';
});

/* Messages */

export const requestDraft = ownerAction(schemas.draftRequest, async ({ lead_id: leadId, ...payload }, { transaction }) => {
  start(await transaction((sql) => enqueue(sql, 'draft', { leadId, payload })));
  return 'Writing a draft';
});

export const reviewDraft = ownerAction(schemas.draftReview, async ({ id, hash, save, subject, body }, { owner }) => {
  if (save) {
    await outreach.editDraft(owner.id, id, { subject, body });
    return 'Saved. Approve this version before it can be sent.';
  }
  await outreach.decideDraft(owner.id, id, { decision: 'approved', hash, text: { subject, body } });
  return 'Approved. It has not been sent yet.';
});

export const rejectDraft = ownerAction(z.object({ id: schemas.id, hash: schemas.decision.shape.hash }), async ({ id, hash }, { owner }) => {
  await outreach.decideDraft(owner.id, id, { decision: 'rejected', hash });
  return 'Rejected';
});

export const rateDraft = ownerAction(z.object({ id: schemas.id, rating: z.enum(['1', '-1']) }), async ({ id, rating }, { transaction }) => {
  await transaction((sql) => sql`update app.drafts set rating = ${Number(rating)} where id = ${id}`);
  return 'Feedback saved';
});

export const sendDraft = ownerAction(byId, async ({ id }, { owner }) => {
  const result = await outreach.sendDraft(owner.id, id);
  if (result.state === 'failed') throw new UserError(`Not sent. ${result.error}.`);
  if (result.state === 'unknown') throw new UserError(`${result.error}, so it is not certain whether this was sent. Press Send again: the same email cannot be sent twice.`);
  return 'Sent';
});

export const recordManualSend = ownerAction(z.object({ id: schemas.id, confirm: z.literal(true, 'Tick the box to confirm you sent it') }), async ({ id }, { owner }) => {
  await outreach.recordManualSend(owner.id, id);
  return 'Recorded as sent';
});

export const addReply = ownerAction(schemas.reply, async ({ lead_id: leadId, contact_id: contactId, body }, { transaction }) => {
  const added = await transaction(async (sql) => {
    const [contact] = await sql`select k.channel from app.contacts k join app.leads l on l.company_id = k.company_id where k.id = ${contactId} and l.id = ${leadId}`;
    if (!contact) throw new UserError('Choose a contact of this lead');
    return outreach.addReply(sql, { leadId, contactId, channel: contact.channel, body }, 'owner');
  });
  start(added?.jobId);
  return 'Reply recorded';
});

export const confirmLabel = ownerAction(schemas.label, async ({ id, label }, { owner }) => {
  await outreach.confirmLabel(owner.id, id, label);
  return 'Confirmed';
});

export const scheduleFollowUp = ownerAction(schemas.followUp, async (input, { transaction }) => {
  await transaction((sql) => crm.scheduleFollowUp(sql, input));
  return 'Scheduled. A draft will be prepared that day for your approval.';
});

export const cancelFollowUp = ownerAction(byId, async ({ id }, { transaction }) => {
  await transaction((sql) => sql`update app.follow_ups set status = 'cancelled' where id = ${id} and status = 'scheduled'`);
  return 'Cancelled';
});

export const recordOutcome = ownerAction(schemas.outcome, async (input, { transaction }) => {
  await transaction((sql) => crm.recordOutcome(sql, input));
  return 'Outcome recorded';
});

/* Demos */

export const requestDemo = ownerAction(schemas.demoRequest, async (input, { transaction }) => {
  const { demoId, jobId } = await transaction((sql) => demos.requestDemo(sql, { leadId: input.lead_id, serviceId: input.service_id, requirements: input.requirements }));
  start(jobId);
  return { redirect: `/demos/${demoId}` };
});

export const decideDemo = ownerAction(schemas.decision, async ({ id, ...input }, { owner }) => {
  await demos.decideDemo(owner.id, id, input);
  return input.decision === 'approved' ? 'Approved. It is still private.' : 'Rejected';
});

export const shareDemo = ownerAction(schemas.share, async ({ id, days }, { owner }) => {
  return { message: 'Private link created. Copy it now, because it is shown once. An earlier link no longer works.', secret: await demos.shareDemo(owner.id, id, days) };
});

export const revokeDemo = ownerAction(byId, async ({ id }, { owner }) => {
  await demos.revokeDemo(owner.id, id);
  return 'The link no longer works';
});

/* Services, settings, and access */

export const saveService = ownerAction(schemas.service, async (input, { owner, transaction }) => {
  await transaction((sql) => crm.saveService(sql, input));
  after(() => requalifyAll(owner.id));
  return 'Service saved. Open leads are being scored again.';
});

export const saveSettings = ownerAction(schemas.settings, async (input, { owner, transaction }) => {
  await transaction((sql) => crm.saveSettings(sql, input));
  after(() => requalifyAll(owner.id));
  return 'Settings saved';
});

export const createToken = ownerAction(schemas.tokenRequest, async (input, { transaction }) => {
  return { message: 'Token created. Copy it now, because it is shown once.', secret: await transaction((sql) => crm.createToken(sql, input)) };
});

export const revokeToken = ownerAction(byId, async ({ id }, { transaction }) => {
  await transaction((sql) => crm.revokeToken(sql, id));
  return 'Revoked';
});

export const testIntegrations = ownerAction(nothing, async () => {
  const providers = configuredProviders();
  const results = await Promise.all([
    checkResearchService().then((result) => ['Research service', result]),
    ...providers.map(async (id) => [PROVIDER_NAMES[id], await checkProvider(id)]),
  ]);
  return { message: 'Checked just now', details: results.map(([name, { detail }]) => `${name}: ${detail}`) };
});

/* Learning */

export const registerModel = ownerAction(schemas.model, async (input, { transaction }) => {
  if (!configuredProviders().includes(input.provider)) throw new UserError('That provider is not configured');
  await transaction((sql) => crm.registerModel(sql, input));
  return 'Registered. Evaluate it before it can be used.';
});

export const evaluateModel = ownerAction(byId, async ({ id }, { transaction }) => {
  start(await transaction((sql) => enqueue(sql, 'evaluate', { payload: { model_id: id } })));
  return 'Evaluation started';
});

export const promoteModel = ownerAction(byId, async ({ id }, { owner }) => {
  await activateModel(owner.id, id);
  return 'This model is now in use';
});

export const retireModel = ownerAction(byId, async ({ id }, { transaction }) => {
  await transaction((sql) => sql`update app.models set status = 'retired' where id = ${id}`);
  return 'Stopped. The built-in version is used instead.';
});

export const buildDataset = ownerAction(schemas.dataset, async ({ task }, { owner }) => {
  const { version, created } = await createDataset(owner.id, task);
  return created ? `Version ${version} created` : `Nothing has changed since version ${version}`;
});

export const importTraining = ownerAction(z.object({
  file: z.instanceof(File, { error: 'Choose manifest.json' }), provider: schemas.model.shape.provider, model: schemas.model.shape.model,
}), async ({ file, provider, model }, { transaction }) => {
  if (file.size > 100_000) throw new UserError('That is not a training manifest');
  let parsed;
  try {
    parsed = schemas.trainingManifest.safeParse(JSON.parse(await file.text()));
  } catch {
    throw new UserError('That file is not valid JSON');
  }
  if (!parsed.success) throw new UserError('That is not a manifest from services/training, or the run used too few examples');
  await transaction((sql) => crm.registerFineTuned(sql, { manifest: parsed.data, provider, model }));
  return 'Fine-tuned model registered. Evaluate it before it can be used.';
});

export const learnWeights = ownerAction(nothing, async (_input, { owner }) => {
  const { version, metrics } = await learnScoring(owner.id);
  return metrics.passed ? `Version ${version} ranks better than the current one. Review it below.` : `Version ${version} is not better than the current one, so it cannot be used.`;
});

export const promoteScoring = ownerAction(byId, async ({ id }, { owner }) => {
  await activateScoring(owner.id, id);
  after(() => requalifyAll(owner.id));
  return 'In use. Open leads are being scored again.';
});

/* Background work */

/** Called by the page while work is running. Also recovers jobs that were cut off. */
export async function checkJobs(ids) {
  const owner = await requireOwner();
  const wanted = z.array(schemas.id).max(20).parse(ids);
  const jobs = await withOwner(owner.id, (sql) => sql`
    select id, status, (status = 'queued' and run_after <= now()) or (status = 'running' and locked_until < now()) as due
    from app.jobs where id = any(${wanted})`);
  jobs.filter((job) => job.due).forEach((job) => start(job.id));
  return jobs.map(({ id, status }) => ({ id, status }));
}

/* Session */

const credentials = z.object({ email: z.string().trim().toLowerCase().min(3).max(320), password: z.string().max(200).default(''), method: z.enum(['password', 'link']) });

export async function signIn(_state, form) {
  const { core } = getConfig();
  if (!core) return { ok: false, message: 'Sign-in is not configured' };
  const parsed = credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: 'Enter your email address' };
  const { email, password, method } = parsed.data;
  // One shared limit: there is only one account, so its owner is who it protects.
  const [{ allowed }] = await serverSql()`select app.hit_rate_limit(${`sign-in:${method}:${email}`}, 10, 900) as allowed`;
  if (!allowed) return { ok: false, message: 'Too many attempts. Wait 15 minutes and try again.' };
  const permitted = email === core.ownerEmail;
  const supabase = await authClient();
  if (method === 'link') {
    if (permitted) {
      const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${core.appUrl}/auth/confirm` } });
      if (error) log('warn', 'sign_in_link_failed', { code: error.code });
    }
    // The same answer for every address, so it does not reveal the owner's.
    return { ok: true, message: 'If that address can sign in, a link is on its way.' };
  }
  const { error } = permitted ? await supabase.auth.signInWithPassword({ email, password }) : { error: {} };
  if (error) return { ok: false, message: 'That email and password do not match.' };
  redirect('/');
}

export async function signOut() {
  const supabase = await authClient();
  await supabase.auth.signOut({ scope: 'local' });
  redirect('/login');
}
