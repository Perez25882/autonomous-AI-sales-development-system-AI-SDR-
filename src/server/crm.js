import { createHash, randomBytes } from 'node:crypto';
import * as schemas from './schemas.js';
import { withOwner } from './db.js';
import { UserError } from './errors.js';
import { addLead, qualify } from './leads.js';
import { activity, audit } from './records.js';
import { suppress } from './outreach.js';
import { parseCsv } from '../lib/csv.js';
import { OUTCOMES } from '../lib/catalogue.js';

const IMPORT_COLUMNS = ['name', 'website', 'industry', 'city', 'country'];
const MAX_IMPORT_ROWS = 500;

/** Imports every valid row and reports the others by line, so one typo does not lose the file. */
export function importCsv(ownerId, text) {
  const [header, ...rows] = parseCsv(text);
  const columns = (header ?? []).map((cell) => cell.toLowerCase());
  if (!columns.includes('name')) throw new UserError('The first line must name the columns and include “name”. The others are website, industry, city, and country.');
  if (rows.length > MAX_IMPORT_ROWS) throw new UserError(`Import at most ${MAX_IMPORT_ROWS} rows at a time`);
  return withOwner(ownerId, async (sql) => {
    const result = { added: 0, duplicates: 0, errors: [] };
    for (const [index, row] of rows.entries()) {
      const values = Object.fromEntries(IMPORT_COLUMNS.filter((name) => columns.includes(name)).map((name) => [name, row[columns.indexOf(name)] ?? '']));
      const parsed = schemas.company.safeParse({ ...values, industry: (values.industry ?? '').toLowerCase() });
      try {
        if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
        const { created } = await addLead(sql, parsed.data, { kind: 'csv_import' });
        result[created ? 'added' : 'duplicates'] += 1;
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        result.errors.push(`Row ${index + 2}: ${error.message}`);
      }
    }
    return result;
  });
}

export async function updateLead(sql, { id, status, notes }) {
  const [lead] = await sql`update app.leads set status = ${status}, notes = ${notes} where id = ${id} returning id`;
  if (!lead) throw new UserError('Lead not found');
  await audit(sql, 'owner', 'lead.updated', 'lead', id, { status });
}

/** Archived companies are deleted after the retention period in Settings. */
export async function archiveLead(sql, id, archived) {
  const at = archived ? new Date() : null;
  const [lead] = await sql`update app.leads set archived_at = ${at} where id = ${id} returning company_id`;
  if (!lead) throw new UserError('Lead not found');
  await sql`update app.companies set archived_at = ${at} where id = ${lead.company_id}`;
  if (archived) await sql`update app.follow_ups set status = 'cancelled' where lead_id = ${id} and status = 'scheduled'`;
  await audit(sql, 'owner', archived ? 'lead.archived' : 'lead.restored', 'lead', id);
}

/** Permanent. Opt-outs are kept, so the address still cannot be contacted. */
export async function deleteLead(sql, id) {
  const [company] = await sql`delete from app.companies where id = (select company_id from app.leads where id = ${id}) returning id`;
  if (!company) throw new UserError('Lead not found');
  await audit(sql, 'owner', 'lead.deleted', 'lead', id);
}

export async function addContact(sql, { lead_id: leadId, source_url: source, ...input }) {
  const [lead] = await sql`select company_id from app.leads where id = ${leadId}`;
  if (!lead) throw new UserError('Lead not found');
  const [contact] = await sql`insert into app.contacts ${sql({ ...input, company_id: lead.company_id, source_url: source || null })} on conflict do nothing returning id`;
  if (!contact) throw new UserError('That contact is already recorded');
  await activity(sql, leadId, 'contact', 'Contact added');
  await qualify(sql, leadId);
}

export async function optOutContact(sql, { leadId, contactId }) {
  const [contact] = await sql`select channel, address from app.contacts where id = ${contactId}`;
  if (!contact) throw new UserError('Contact not found');
  await suppress(sql, { ...contact, reason: 'owner', leadId }, 'owner');
}

export async function saveService(sql, { id, ...input }) {
  const [saved] = id
    ? await sql`update app.services set ${sql(input)} where id = ${id} returning id`
    : await sql`insert into app.services ${sql(input)} returning id`;
  if (!saved) throw new UserError('Service not found');
  await audit(sql, 'owner', 'service.saved', 'service', saved.id, { enabled: input.enabled });
}

export async function scheduleFollowUp(sql, input) {
  const [{ today }] = await sql`select current_date::text as today`;
  if (input.due_on < today) throw new UserError('Choose today or a later date');
  const [sent] = await sql`select id from app.messages where lead_id = ${input.lead_id} and direction = 'outbound' limit 1`;
  if (!sent) throw new UserError('Send a first message before scheduling a follow-up');
  const [created] = await sql`insert into app.follow_ups ${sql(input)} on conflict do nothing returning id`;
  if (!created) throw new UserError('A follow-up is already scheduled for this lead');
  await activity(sql, input.lead_id, 'follow_up', `Follow-up scheduled for ${input.due_on}`);
}

/** Records the real result, with the factors as they were when the lead was first contacted. */
export async function recordOutcome(sql, { lead_id: leadId, currency, ...input }) {
  const [first] = await sql`select created_at from app.messages where lead_id = ${leadId} and direction = 'outbound' order by created_at limit 1`;
  const [score] = await sql`select score, breakdown from app.qualification_scores where lead_id = ${leadId}
    and created_at <= ${first?.created_at ?? new Date()} order by created_at desc limit 1`;
  const factors = score ? Object.fromEntries(score.breakdown.map((item) => [item.factor, item.value])) : null;
  const [service] = await sql`select service_id from app.drafts where lead_id = ${leadId} and status = 'sent' order by updated_at desc limit 1`;
  const row = { ...input, currency: input.value_amount === null ? null : currency, service_id: service?.service_id ?? null, factors: factors && sql.json(factors), predicted_score: score?.score ?? null };
  await sql`insert into app.outcomes ${sql({ ...row, lead_id: leadId })}
    on conflict (owner_id, lead_id) do update set ${sql(row)}`;
  await sql`update app.leads set status = ${input.result === 'won' ? 'won' : 'lost'} where id = ${leadId}`;
  await sql`update app.follow_ups set status = 'cancelled' where lead_id = ${leadId} and status = 'scheduled'`;
  await activity(sql, leadId, 'outcome', `Outcome recorded: ${OUTCOMES[input.result].toLowerCase()}`);
  await audit(sql, 'owner', 'outcome.recorded', 'lead', leadId, { result: input.result });
}

export async function saveSettings(sql, input) {
  await sql`update app.owners set ${sql(input)}`;
  await audit(sql, 'owner', 'settings.saved', 'owner', null);
}

export async function registerModel(sql, input) {
  const [created] = await sql`insert into app.models ${sql({ ...input, kind: 'base' })} on conflict do nothing returning id`;
  if (!created) throw new UserError('That model is already registered for this task');
  await audit(sql, 'owner', 'model.registered', 'model', created.id, input);
}

/** Registers the result of services/training. The manifest must match a frozen dataset. */
export async function registerFineTuned(sql, { manifest, provider, model }) {
  const [dataset] = await sql`select * from app.datasets where id = ${manifest.dataset_id}`;
  if (!dataset || dataset.content_hash !== manifest.dataset_hash) throw new UserError('This training run does not match any of your datasets');
  const [run] = await sql`insert into app.training_runs ${sql({
    dataset_id: dataset.id, base_model: manifest.base_model, method: manifest.method, artifact_sha256: manifest.artifact_sha256, metrics: manifest.metrics,
  })} on conflict do nothing returning id`;
  if (!run) throw new UserError('This training run is already registered');
  const [created] = await sql`insert into app.models ${sql({ task: dataset.task, provider, model, kind: 'fine_tuned', training_run_id: run.id })} on conflict do nothing returning id`;
  if (!created) throw new UserError('A model with that name is already registered for this task');
  await audit(sql, 'owner', 'model.fine_tuned_registered', 'model', created.id, { training_run_id: run.id, artifact_sha256: manifest.artifact_sha256 });
}

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/** Returns the token once. Only its hash is stored. */
export async function createToken(sql, { name, can_write: canWrite, days }) {
  const token = `sdr_${randomBytes(32).toString('base64url')}`;
  const [row] = await sql`insert into app.mcp_tokens (name, token_hash, can_write, expires_at)
    values (${name}, ${hashToken(token)}, ${canWrite}, now() + make_interval(days => ${days})) returning id`;
  await audit(sql, 'owner', 'token.created', 'mcp_token', row.id, { can_write: canWrite, days });
  return token;
}

export async function revokeToken(sql, id) {
  await sql`update app.mcp_tokens set revoked_at = now() where id = ${id} and revoked_at is null`;
  await audit(sql, 'owner', 'token.revoked', 'mcp_token', id);
}

const EXPORTS = {
  leads: (sql) => sql`select c.name, c.website, c.industry, c.city, c.country, l.status, l.score, l.notes, l.created_at, l.archived_at from app.leads l join app.companies c on c.id = l.company_id order by c.name`,
  contacts: (sql) => sql`select c.name as company, k.name, k.channel, k.address, k.basis, k.source_url, k.created_at from app.contacts k join app.companies c on c.id = k.company_id order by c.name`,
  messages: (sql) => sql`select c.name as company, m.direction, m.channel, m.subject, m.body, coalesce(m.owner_label, m.label) as label, m.created_at from app.messages m join app.leads l on l.id = m.lead_id join app.companies c on c.id = l.company_id order by m.created_at`,
  evidence: (sql) => sql`select c.name as company, e.kind, e.category, e.claim, e.excerpt, e.source_url, e.severity, e.confidence, e.retrieved_at from app.evidence e join app.leads l on l.id = e.lead_id join app.companies c on c.id = l.company_id order by c.name, e.created_at`,
  outcomes: (sql) => sql`select c.name as company, o.result, o.value_amount, o.currency, o.reason, o.predicted_score, o.created_at from app.outcomes o join app.leads l on l.id = o.lead_id join app.companies c on c.id = l.company_id order by o.created_at`,
  suppressions: (sql) => sql`select channel, address, reason, created_at from app.suppressions order by created_at`,
  audit: (sql) => sql`select created_at, actor, action, entity_type, entity_id, detail from app.audit_events order by created_at`,
};
export const EXPORT_NAMES = Object.keys(EXPORTS);

export function exportRows(ownerId, name) {
  return withOwner(ownerId, async (sql) => {
    const rows = await EXPORTS[name](sql);
    await audit(sql, 'owner', 'data.exported', 'export', null, { name, rows: rows.length });
    return rows;
  });
}
