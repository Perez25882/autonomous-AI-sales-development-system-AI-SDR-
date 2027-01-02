import { createHash, randomBytes } from 'node:crypto';
import { getConfig } from './config.js';
import { serverSql, withOwner } from './db.js';
import { PermanentError, UserError } from './errors.js';
import { activity, audit, loadLead } from './records.js';
import { generate } from './ai/gateway.js';
import { demoInput, demoProblems } from './ai/suites.js';
import { buildBrief, checkDemo, renderDemo, templateCopy } from '../lib/demo.js';

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/** Demos follow interest: the prospect must have asked, and said what they need. */
export const DEMO_STATUSES = ['interested', 'proposal', 'won'];

export async function requestDemo(sql, { leadId, serviceId, requirements }) {
  const known = await loadLead(sql, leadId);
  if (!known) throw new UserError('Lead not found');
  if (!DEMO_STATUSES.includes(known.lead.status)) throw new UserError('Mark the lead as interested first. Demos are only for prospects who have shown interest.');
  const service = known.services.find((item) => item.id === serviceId) ?? null;
  const brief = buildBrief({ ...known, service, requirements, studio: known.owner.business_name });
  if (!brief.requirements.length) throw new UserError('List at least one thing the prospect asked for');
  const [demo] = await sql`insert into app.demos ${sql({ lead_id: leadId, service_id: service?.id ?? null, requirements, brief: sql.json(brief) })} returning id`;
  const [job] = await sql`insert into app.jobs ${sql({ kind: 'demo', lead_id: leadId, payload: { demo_id: demo.id } })} returning id`;
  await activity(sql, leadId, 'demo', 'Concept demo requested');
  await audit(sql, 'owner', 'demo.requested', 'demo', demo.id);
  return { demoId: demo.id, jobId: job.id };
}

async function store(sql, demo, html, generator, actor) {
  const { passed, checks } = checkDemo(html, demo.brief);
  await sql`update app.demos set html = ${html}, checks = ${sql.json(checks)}, generator = ${generator},
    status = ${passed ? 'ready' : 'failed'}, failure = ${passed ? null : 'The page did not pass its checks'} where id = ${demo.id}`;
  await activity(sql, demo.lead_id, 'demo', passed ? 'Concept demo ready for review' : 'Concept demo failed its checks');
  await audit(sql, actor, passed ? 'demo.ready' : 'demo.failed', 'demo', demo.id, { generator });
  return { passed, checks };
}

export async function runDemo(ownerId, { demo_id: id }) {
  const [demo] = await withOwner(ownerId, (sql) => sql`select * from app.demos where id = ${id}`);
  if (!demo) throw new PermanentError('Demo not found');
  const result = await generate(ownerId, { task: 'demo_copy', input: demoInput(demo.brief), check: (copy) => demoProblems(copy, demo.brief) });
  const html = renderDemo(demo.brief, result.ok ? result.data : templateCopy(demo.brief));
  const { passed } = await withOwner(ownerId, (sql) => store(sql, demo, html, result.ok ? 'ai' : 'template', 'system'));
  return { demo_id: id, passed, fallback_reason: result.ok ? null : result.reason };
}

/** Accepts a page built by an authorised coding agent. Same checks, same approval. */
export async function submitDemoHtml(sql, id, html, actor) {
  const [demo] = await sql`select * from app.demos where id = ${id} for update`;
  if (!demo) throw new UserError('Demo not found');
  if (['approved', 'shared'].includes(demo.status)) throw new UserError('This demo is approved. Ask the owner to withdraw it before replacing it.');
  return store(sql, demo, html, 'ai', actor);
}

export function decideDemo(ownerId, id, { decision, hash }) {
  return withOwner(ownerId, async (sql) => {
    const [demo] = await sql`select * from app.demos where id = ${id} for update`;
    if (!demo || demo.status !== 'ready') throw new UserError('This demo is not waiting for a decision');
    if (demo.content_hash !== hash) throw new UserError('The demo changed after you opened it. Review it again.');
    await sql`insert into app.approvals ${sql({ entity_type: 'demo', entity_id: id, content_hash: hash, decision })}`;
    await sql`update app.demos set status = ${decision} where id = ${id}`;
    await activity(sql, demo.lead_id, 'demo', `Concept demo ${decision}`);
    await audit(sql, 'owner', `demo.${decision}`, 'demo', id, { content_hash: hash });
  });
}

/** Creates a private link that expires. Only its hash is stored, so it is shown once. */
export function shareDemo(ownerId, id, days) {
  const token = randomBytes(24).toString('base64url');
  return withOwner(ownerId, async (sql) => {
    const [demo] = await sql`update app.demos set status = 'shared', share_token_hash = ${hashToken(token)},
      share_expires_at = now() + make_interval(days => ${days}) where id = ${id} and status in ('approved', 'shared') returning lead_id`;
    if (!demo) throw new UserError('Approve the demo before sharing it');
    await activity(sql, demo.lead_id, 'demo', `Private demo link created for ${days} days`);
    await audit(sql, 'owner', 'demo.shared', 'demo', id, { days });
    return `${getConfig().core.appUrl}/demo/${token}`;
  });
}

export function revokeDemo(ownerId, id) {
  return withOwner(ownerId, async (sql) => {
    const [demo] = await sql`update app.demos set status = 'revoked', share_token_hash = null, share_expires_at = null where id = ${id} and status in ('approved', 'shared') returning lead_id`;
    if (!demo) throw new UserError('This demo is not shared');
    await audit(sql, 'owner', 'demo.revoked', 'demo', id);
  });
}

export async function findSharedDemo(token) {
  if (!/^[\w-]{32}$/.test(token)) return null;
  const [row] = await serverSql()`select app.shared_demo(${hashToken(token)}) as html`;
  return row.html;
}

/** Locks the page down in the browser whatever its HTML contains. */
export const DEMO_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};
