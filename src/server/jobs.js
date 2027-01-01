import { z } from 'zod';
import { log } from '../lib/log.js';
import { serverSql, withOwner } from './db.js';
import { evaluateModel } from './ai/evaluate.js';
import { runDemo } from './demos.js';
import { PermanentError, UserError } from './errors.js';
import { runDiscovery, runResearch } from './leads.js';
import { runClassification, runDraft } from './outreach.js';
import { audit } from './records.js';

/** Longer than any function may run, so a live job is never claimed twice. */
const LOCK_SECONDS = 330;

const HANDLERS = {
  discover: (job) => runDiscovery(job.owner_id, job.payload),
  research: (job) => runResearch(job.owner_id, job.lead_id),
  draft: (job) => runDraft(job.owner_id, job.lead_id, job.payload),
  classify_reply: (job) => runClassification(job.owner_id, job.payload),
  demo: (job) => runDemo(job.owner_id, job.payload),
  evaluate: (job) => evaluateModel(job.owner_id, job.payload.model_id),
};

/** Queues work. A matching job that is still waiting or running is returned instead. */
export async function enqueue(sql, kind, { leadId = null, payload = {} } = {}) {
  const [created] = await sql`insert into app.jobs ${sql({ kind, lead_id: leadId, payload })} on conflict do nothing returning id`;
  if (created) return created.id;
  const [live] = await sql`select id from app.jobs where kind = ${kind} and lead_id is not distinct from ${leadId} and payload = ${sql.json(payload)} and status in ('queued', 'running')`;
  return live?.id ?? null;
}

const publicMessage = (error) => {
  if (error instanceof PermanentError || error instanceof UserError) return error.message;
  // Errors raised by this code are written for the owner. Anything else is not.
  if (error.constructor === Error && !error.code) return error.message;
  return 'Something went wrong. The server log has the details';
};

/** Runs one due job, or the given one. Returns whether there was anything to run. */
export async function runJob(id = null) {
  const [job] = await serverSql()`select * from app.claim_job(${LOCK_SECONDS}, ${id})`;
  if (!job) return false;
  const started = Date.now();
  let change;
  try {
    const result = await HANDLERS[job.kind](job);
    change = { status: 'succeeded', result: result ?? {}, error: null };
  } catch (error) {
    const permanent = error instanceof PermanentError || error instanceof UserError || error instanceof z.ZodError;
    const last = permanent || job.attempts >= job.max_attempts;
    change = {
      status: last ? 'failed' : 'queued',
      error: publicMessage(error).slice(0, 500),
      run_after: new Date(Date.now() + 20_000 * 3 ** (job.attempts - 1)),
    };
    log('warn', 'job_error', { job: job.id, kind: job.kind, attempt: job.attempts, final: last, type: error.constructor.name, code: error.code });
  }
  await withOwner(job.owner_id, async (sql) => {
    // The lock token stops a worker that overran from overwriting its replacement.
    const [done] = await sql`update app.jobs set ${sql({ ...change, locked_until: null, lock_token: null })} where id = ${job.id} and lock_token = ${job.lock_token} returning id`;
    if (done && change.status === 'failed') {
      if (job.kind === 'demo') await sql`update app.demos set status = 'failed', failure = ${change.error} where id = ${job.payload.demo_id} and status = 'requested'`;
      await audit(sql, 'system', 'job.failed', 'job', job.id, { kind: job.kind, error: change.error });
    }
  });
  log('info', 'job_finished', { job: job.id, kind: job.kind, status: change.status, ms: Date.now() - started });
  return true;
}

/** Scheduled upkeep: due follow-ups become drafts, waiting jobs run, old data goes. */
export async function runSchedule({ budgetMs = 200_000, maxJobs = 20 } = {}) {
  const deadline = Date.now() + budgetMs;
  let followUps = 0;
  for (const due of await serverSql()`select * from app.due_follow_ups()`) {
    followUps += await withOwner(due.owner_id, async (sql) => {
      const [item] = await sql`select * from app.follow_ups where id = ${due.follow_up_id} and status = 'scheduled'`;
      if (!item) return 0;
      const [last] = await sql`select service_id from app.drafts where lead_id = ${item.lead_id} and status = 'sent' and service_id is not null order by updated_at desc limit 1`;
      if (!last) return 0;
      return (await enqueue(sql, 'draft', { leadId: item.lead_id, payload: { contact_id: item.contact_id, service_id: last.service_id, follow_up_id: item.id } })) ? 1 : 0;
    });
  }
  let jobs = 0;
  while (jobs < maxJobs && Date.now() < deadline && (await runJob())) jobs += 1;
  const [{ purged }] = await serverSql()`select app.purge_expired() as purged`;
  return { follow_ups: followUps, jobs, purged };
}
