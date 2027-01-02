import { createHash } from 'node:crypto';
import { DEFAULT_WEIGHTS, FACTORS } from '../lib/scoring.js';
import { withOwner } from './db.js';
import { UserError } from './errors.js';
import { audit } from './records.js';
import { PROMPTS } from './ai/prompts.js';

/** Below these counts a fit would mostly reflect chance. */
export const MINIMUMS = {
  scoring: { examples: 40, perClass: 10 },
  fineTuning: { train: 50, test: 10 },
};

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** Stable assignment: a record stays in the same split in every dataset version. */
export const splitFor = (sourceId) => (parseInt(sha256(sourceId).slice(0, 8), 16) % 10 < 7 ? 'train' : 'test');

const SOURCES = {
  reply_classification: async (sql) =>
    (await sql`select id, body, owner_label from app.messages where direction = 'inbound' and owner_label is not null`).map((row) => ({
      source_type: 'message', source_id: row.id, input: { reply: row.body.slice(0, 4000) }, expected: { label: row.owner_label },
    })),
  // Messages the owner approved and sent, in their final wording.
  outreach_draft: async (sql) =>
    (await sql`
      select d.id, d.channel, d.subject, d.body, d.evidence_ids, c.name as company, s.name as service, s.description,
        (select json_agg(json_build_object('claim', e.claim, 'quote', e.excerpt) order by array_position(d.evidence_ids, e.id))
         from app.evidence e where e.id = any(d.evidence_ids)) as observations
      from app.drafts d join app.leads l on l.id = d.lead_id join app.companies c on c.id = l.company_id
        join app.services s on s.id = d.service_id
      where d.status = 'sent' and not d.is_follow_up and d.rating is distinct from -1`)
      .filter((row) => row.observations?.length)
      .map((row) => ({
        source_type: 'draft', source_id: row.id,
        input: {
          channel: row.channel, company: row.company, contact_name: null, previous_contact: null,
          service: { name: row.service, description: row.description },
          observations: row.observations.map((item, index) => ({ id: `E${index + 1}`, ...item })),
        },
        expected: { subject: row.subject, body: row.body, evidence: row.observations.slice(0, 5).map((_, index) => `E${index + 1}`) },
      })),
  lead_scoring: async (sql) =>
    (await sql`select id, factors, result from app.outcomes where factors is not null`).map((row) => ({
      source_type: 'outcome', source_id: row.id, input: row.factors, expected: { won: row.result === 'won' },
    })),
};

/** Freezes the current verified records as a new version. Unchanged data reuses the last one. */
export function createDataset(ownerId, task) {
  return withOwner(ownerId, async (sql) => {
    await sql`select pg_advisory_xact_lock(hashtext(${`dataset:${ownerId}`}))`;
    const examples = (await SOURCES[task](sql)).sort((a, b) => a.source_id.localeCompare(b.source_id));
    if (!examples.length) throw new UserError('There are no verified records to build this dataset from yet');
    const hash = sha256(JSON.stringify(examples));
    const [existing] = await sql`select * from app.datasets where task = ${task} and content_hash = ${hash}`;
    if (existing) return { ...existing, created: false };
    const [{ next }] = await sql`select coalesce(max(version), 0) + 1 as next from app.datasets where task = ${task}`;
    const [dataset] = await sql`insert into app.datasets ${sql({ task, version: next, content_hash: hash })} returning *`;
    for (let start = 0; start < examples.length; start += 500) {
      const rows = examples.slice(start, start + 500).map((item) => ({ ...item, dataset_id: dataset.id, split: splitFor(item.source_id) }));
      await sql`insert into app.dataset_examples ${sql(rows)}`;
    }
    await audit(sql, 'owner', 'dataset.created', 'dataset', dataset.id, { task, version: next, examples: examples.length });
    return { ...dataset, created: true };
  });
}

/** Probability that a won lead outranks a lost one. 0.5 is chance. */
export function rankingQuality(rows, weights) {
  const score = (row) => FACTORS.reduce((total, factor) => total + weights[factor] * row.input[factor], 0);
  const won = rows.filter((row) => row.expected.won).map(score);
  const lost = rows.filter((row) => !row.expected.won).map(score);
  if (!won.length || !lost.length) return null;
  let wins = 0;
  for (const a of won) for (const b of lost) wins += a > b + 1e-9 ? 1 : Math.abs(a - b) <= 1e-9 ? 0.5 : 0;
  return Math.round((wins / (won.length * lost.length)) * 1000) / 1000;
}

/**
 * Logistic regression with non-negative weights, pulled towards the defaults so
 * that a small dataset changes little. Plain gradient descent, deterministic.
 */
export function fitWeights(rows, { steps = 3000, rate = 0.5, pull = 0.02 } = {}) {
  const prior = FACTORS.map((factor) => DEFAULT_WEIGHTS[factor] / 25);
  let weights = [...prior];
  let bias = -2;
  for (let step = 0; step < steps; step += 1) {
    const slope = FACTORS.map(() => 0);
    let biasSlope = 0;
    for (const row of rows) {
      const x = FACTORS.map((factor) => row.input[factor]);
      const z = bias + x.reduce((total, value, index) => total + value * weights[index], 0);
      const error = 1 / (1 + Math.exp(-z)) - (row.expected.won ? 1 : 0);
      x.forEach((value, index) => { slope[index] += error * value; });
      biasSlope += error;
    }
    weights = weights.map((weight, index) =>
      Math.max(0, weight - rate * (slope[index] / rows.length + pull * (weight - prior[index]))));
    bias -= (rate * biasSlope) / rows.length;
  }
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(FACTORS.map((factor, index) => [factor, Math.round((weights[index] / total) * 1000) / 10]));
}

/** The active scoring version, creating the hand-set one on first use. */
export async function activeScoring(sql) {
  const [active] = await sql`select * from app.scoring_models where status = 'active'`;
  if (active) return active;
  await sql`insert into app.scoring_models ${sql({ version: 1, origin: 'default', weights: DEFAULT_WEIGHTS, status: 'active' })} on conflict do nothing`;
  return (await sql`select * from app.scoring_models where status = 'active'`)[0];
}

/** Fits weights on recorded outcomes and tests them on outcomes not used for fitting. */
export async function learnScoring(ownerId) {
  const counts = await withOwner(ownerId, (sql) => sql`
    select count(*)::int as total, count(*) filter (where result = 'won')::int as won from app.outcomes where factors is not null`);
  const { total, won } = counts[0];
  const { examples, perClass } = MINIMUMS.scoring;
  if (total < examples || won < perClass || total - won < perClass) {
    throw new UserError(`Learning needs ${examples} recorded outcomes with at least ${perClass} won and ${perClass} not won. You have ${total}, of which ${won} won.`);
  }
  const dataset = await createDataset(ownerId, 'lead_scoring');
  return withOwner(ownerId, async (sql) => {
    const rows = await sql`select split, input, expected from app.dataset_examples where dataset_id = ${dataset.id} order by source_id`;
    const train = rows.filter((row) => row.split === 'train');
    const test = rows.filter((row) => row.split === 'test');
    const current = await activeScoring(sql);
    const weights = fitWeights(train);
    const metrics = {
      train_examples: train.length, test_examples: test.length,
      ranking: rankingQuality(test, weights), current_ranking: rankingQuality(test, current.weights),
    };
    if (metrics.ranking === null) throw new UserError('The held-out outcomes are all the same result. Record more outcomes first.');
    metrics.passed = metrics.ranking >= metrics.current_ranking + 0.02;
    const [{ next }] = await sql`select max(version) + 1 as next from app.scoring_models`;
    const [created] = await sql`insert into app.scoring_models ${sql({ version: next, origin: 'learned', weights, dataset_id: dataset.id, metrics })} returning *`;
    await audit(sql, 'owner', 'scoring.learned', 'scoring_model', created.id, metrics);
    return created;
  });
}

export function activateScoring(ownerId, id) {
  return withOwner(ownerId, async (sql) => {
    await sql`update app.scoring_models set status = 'retired' where status = 'active' and id <> ${id}`;
    const [row] = await sql`update app.scoring_models set status = 'active' where id = ${id} returning version`;
    if (!row) throw new UserError('Scoring version not found');
    await audit(sql, 'owner', 'scoring.activated', 'scoring_model', id, { version: row.version });
  });
}

export function activateModel(ownerId, id) {
  return withOwner(ownerId, async (sql) => {
    const [model] = await sql`select * from app.models where id = ${id}`;
    if (!model) throw new UserError('Model not found');
    const [latest] = await sql`select prompt_version from app.evaluations where model_id = ${id} order by created_at desc limit 1`;
    if (latest && latest.prompt_version !== PROMPTS[model.task].version) {
      throw new UserError('The prompt has changed since this model was evaluated. Evaluate it again first.');
    }
    await sql`update app.models set status = 'retired' where task = ${model.task} and status = 'active' and id <> ${id}`;
    await sql`update app.models set status = 'active' where id = ${id}`;
    await audit(sql, 'owner', 'model.activated', 'model', id, { task: model.task, model: model.model });
  });
}

/** One chat-format line per example: the same prompt the live system sends. */
export async function exportTrainingData(ownerId, datasetId) {
  const { dataset, rows } = await withOwner(ownerId, async (sql) => ({
    dataset: (await sql`select * from app.datasets where id = ${datasetId}`)[0],
    rows: await sql`select split, input, expected from app.dataset_examples where dataset_id = ${datasetId} order by source_id`,
  }));
  const prompt = dataset && PROMPTS[dataset.task];
  if (!prompt) return null;
  const lines = rows.map(({ split, input, expected }) => JSON.stringify({
    split,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user(input) },
      { role: 'assistant', content: JSON.stringify(expected) },
    ],
  }));
  const header = JSON.stringify({ dataset_id: dataset.id, task: dataset.task, version: dataset.version, content_hash: dataset.content_hash, prompt_version: prompt.version });
  return { name: `${dataset.task}-v${dataset.version}.jsonl`, body: `${[header, ...lines].join('\n')}\n` };
}
