import { withOwner } from '../db.js';
import { PermanentError } from '../errors.js';
import { generate } from './gateway.js';
import { PROMPTS } from './prompts.js';
import { SUITES, demoProblems, draftProblems, suiteHash } from './suites.js';
import { classifyByRules } from '../../lib/replies.js';

/** Leaves room inside a 300-second function to record the result. */
const TIME_LIMIT_MS = 240_000;

const round = (value) => Math.round(value * 1000) / 1000;
const share = (items, test) => round(items.filter(test).length / items.length);

/** Scores answers for one task. `null` means the model gave no usable answer. */
export function measure(task, cases, answers) {
  const results = cases.map((item, index) => ({ item, answer: answers[index] }));
  const metrics = { answered: share(results, ({ answer }) => answer !== null) };
  if (task === 'reply_classification') {
    // Scored as the live system behaves: a model never sees a reply that the
    // rules already read as an opt-out. Its own recall is recorded beside it.
    const final = ({ item, answer }) => (item.baseline === 'opt_out' ? 'opt_out' : answer);
    const optOuts = results.filter(({ item }) => item.expected === 'opt_out');
    const recall = (read) => (optOuts.length ? share(optOuts, (result) => read(result) === 'opt_out') : 1);
    metrics.accuracy = share(results, (result) => final(result) === result.item.expected);
    metrics.opt_out_recall = recall(final);
    metrics.unaided_opt_out_recall = recall(({ answer }) => answer);
  } else {
    const problems = ({ item, answer }) =>
      task === 'outreach_draft' ? draftProblems(answer, item.context) : demoProblems(answer, item.brief);
    metrics.valid = share(results, (result) => result.answer !== null && problems(result).length === 0);
  }
  return metrics;
}

/**
 * Whether a model may be promoted. Classification must beat the built-in rules
 * outright and miss no opt-out. Generated text only has to be reliably valid:
 * templates are always valid, and quality is judged by the owner's edits.
 */
export function passes(task, metrics, baseline) {
  if (task === 'reply_classification') return metrics.opt_out_recall === 1 && metrics.accuracy > baseline.accuracy;
  return metrics.valid >= 0.75;
}

export async function evaluateModel(ownerId, modelId) {
  const { model, dataset, examples } = await withOwner(ownerId, async (sql) => {
    const [found] = await sql`select * from app.models where id = ${modelId}`;
    if (!found) return {};
    const [latest] = await sql`select * from app.datasets where task = ${found.task} order by version desc limit 1`;
    // Only held-out examples: a fine-tuned model has already seen the rest.
    const rows = latest && found.task === 'reply_classification'
      ? await sql`select input, expected from app.dataset_examples where dataset_id = ${latest.id} and split = 'test' order by source_id limit 60`
      : [];
    return { model: found, dataset: rows.length ? latest : null, examples: rows };
  });
  if (!model) throw new PermanentError('Model not found');

  const cases = [
    ...SUITES[model.task],
    ...examples.map(({ input, expected }) => ({ input, expected: expected.label, baseline: classifyByRules(input.reply) })),
  ];
  const answers = [];
  const deadline = Date.now() + TIME_LIMIT_MS;
  for (const item of cases) {
    let result = await generate(ownerId, { task: model.task, input: item.input, model });
    while (result.reason === 'rate_limited' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      result = await generate(ownerId, { task: model.task, input: item.input, model });
    }
    if (['budget', 'rate_limited', 'not_configured', 'error'].includes(result.reason) || Date.now() > deadline) {
      // Stopping is honest; scoring the unanswered cases as wrong is not.
      const cause = { budget: 'the daily AI limit was reached', not_configured: 'the provider is not configured', error: 'the provider could not be reached, or refused the key or model name' }[result.reason];
      throw new PermanentError(`Evaluation stopped: ${cause ?? 'the provider was too slow or limited requests'}`);
    }
    answers.push(!result.ok ? null : model.task === 'reply_classification' ? result.data.label : result.data);
  }
  const metrics = measure(model.task, cases, answers);
  const baseline = measure(model.task, cases, cases.map((item) => item.baseline));
  const passed = passes(model.task, metrics, baseline);
  await withOwner(ownerId, (sql) => sql`insert into app.evaluations ${sql({
    task: model.task, model_id: model.id, prompt_version: PROMPTS[model.task].version, dataset_id: dataset?.id ?? null,
    suite_hash: suiteHash(cases), examples: cases.length, metrics, baseline_metrics: baseline, passed,
  })}`);
  return { passed, metrics, baseline };
}
