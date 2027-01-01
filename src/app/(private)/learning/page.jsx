import { Field, Form } from '../../../components/form.jsx';
import { JobWatcher } from '../../../components/job-watcher.jsx';
import { Badge, Empty, Page, Section, Stats, When } from '../../../components/ui.jsx';
import { read } from '../../../server/auth.js';
import { MINIMUMS } from '../../../server/learning.js';
import { PROVIDER_NAMES, configuredProviders } from '../../../server/ai/gateway.js';
import { PROMPTS } from '../../../server/ai/prompts.js';
import * as actions from '../../actions.js';

export const metadata = { title: 'AI and learning' };
const TASKS = { reply_classification: 'Labelling replies', outreach_draft: 'Writing messages', demo_copy: 'Writing demo text' };
const DATASETS = { reply_classification: 'Confirmed replies', outreach_draft: 'Messages you approved and sent', lead_scoring: 'Recorded outcomes' };
const METRICS = { accuracy: 'correct', opt_out_recall: 'of opt-outs caught', unaided_opt_out_recall: 'of opt-outs caught without help from the rules', valid: 'followed the rules', answered: 'answered' };
const show = (metrics) => Object.entries(METRICS).filter(([key]) => key in metrics).map(([key, text]) => `${Math.round(metrics[key] * 100)}% ${text}`).join(', ');
const Hidden = ({ id }) => <input type="hidden" name="id" value={id} />;

export default async function LearningPage() {
  const data = await read(async (sql) => ({
    owner: (await sql`select * from app.owners`)[0],
    models: await sql`select m.*, r.base_model, (select row_to_json(e) from (select * from app.evaluations where model_id = m.id order by created_at desc limit 1) e) as evaluation from app.models m left join app.training_runs r on r.id = m.training_run_id order by m.task, m.created_at desc`,
    usage: await sql`select task, provider, model, count(*)::int as calls, sum(tokens)::int as tokens, count(*) filter (where status = 'ok')::int as ok, (percentile_cont(0.5) within group (order by latency_ms))::int as latency from app.ai_usage where created_at > now() - interval '30 days' group by task, provider, model order by calls desc limit 20`,
    today: (await sql`select coalesce(sum(tokens), 0)::int as tokens from app.ai_usage where created_at > now() - interval '24 hours'`)[0].tokens,
    datasets: await sql`select d.*, count(e.id)::int as examples, count(e.id) filter (where e.split = 'train')::int as train from app.datasets d left join app.dataset_examples e on e.dataset_id = d.id group by d.id order by d.created_at desc limit 20`,
    scoring: await sql`select * from app.scoring_models order by version desc limit 10`,
    outcomes: (await sql`select count(*) filter (where factors is not null)::int as total, count(*) filter (where factors is not null and result = 'won')::int as won from app.outcomes`)[0],
    jobs: await sql`select distinct on (payload) * from app.jobs where kind = 'evaluate' order by payload, created_at desc`,
  }));
  const providers = configuredProviders();
  const live = data.jobs.filter((job) => ['queued', 'running'].includes(job.status));
  const failure = Object.fromEntries(data.jobs.filter((job) => job.status === 'failed').map((job) => [job.payload.model_id, job.error]));
  return (
    <Page title="AI and learning" intro="Everything works without AI, using rules and templates. A model takes over a task only after it passes a test and you choose to use it.">
      <Stats items={[
        { name: 'AI', value: !data.owner.ai_enabled ? 'Off' : providers.length ? 'Available' : 'Not configured', note: providers.map((item) => PROVIDER_NAMES[item]).join(', ') || undefined },
        { name: 'Tokens in the last 24 hours', value: data.today.toLocaleString('en-GB'), note: `Limit ${data.owner.ai_daily_token_limit.toLocaleString('en-GB')}` },
        { name: 'Outcomes to learn from', value: data.outcomes.total, note: `${data.outcomes.won} won` },
      ]} />
      <JobWatcher jobs={live}>Evaluating. This can take a few minutes.</JobWatcher>

      <Section title="Models" note="Each test runs the same cases on the model and on the built-in version. To label replies, a model must do better than the rules and catch every opt-out. To write text, at least three in four answers must follow all the rules.">
        {data.models.length ? data.models.map((model) => {
          const { evaluation } = model;
          const stale = evaluation && evaluation.prompt_version !== PROMPTS[model.task].version;
          return (
            <article key={model.id} className="card" aria-label={`${TASKS[model.task]} with ${model.model}`}>
              <header className="row"><h3>{TASKS[model.task]}</h3><Badge status={stale && model.status === 'active' ? 'failed' : model.status}>{stale && model.status === 'active' ? 'Paused' : model.status === 'active' ? 'In use' : model.status === 'candidate' ? 'Not in use' : 'Retired'}</Badge></header>
              <p className="note">{PROVIDER_NAMES[model.provider] ?? model.provider} · {model.model} · {model.kind === 'fine_tuned' ? `Fine-tuned from ${model.base_model}` : 'Not fine-tuned'}</p>
              {evaluation ? <p><strong className={evaluation.passed ? 'state-good' : 'state-bad'}>{evaluation.passed ? 'Passed' : 'Did not pass'}</strong>: {show(evaluation.metrics)}. Built-in version: {show(evaluation.baseline_metrics)}. <small>{evaluation.examples} cases, <When at={evaluation.created_at} /></small></p> : <p className="note">Not tested yet.</p>}
              {stale && <p className="state-bad">The prompt has changed since this test. The built-in version is used until you test again.</p>}
              {failure[model.id] && <p className="state-bad">{failure[model.id]}</p>}
              <div className="actions">
                {providers.includes(model.provider) && <Form action={actions.evaluateModel} submit={evaluation ? 'Test again' : 'Test'} quiet inline><Hidden id={model.id} /></Form>}
                {evaluation?.passed && !stale && model.status !== 'active' && <Form action={actions.promoteModel} submit="Use this model" inline><Hidden id={model.id} /></Form>}
                {model.status === 'active' && <Form action={actions.retireModel} submit="Stop using" quiet inline><Hidden id={model.id} /></Form>}
              </div>
            </article>);
        }) : <Empty>No models are registered. Rules and templates do all the work.</Empty>}
        {providers.length ? (
          <details><summary>Register a model</summary>
            <Form action={actions.registerModel} submit="Register" resetOnSuccess>
              <div className="pair"><Field label="Task" name="task" options={Object.entries(TASKS)} /><Field label="Provider" name="provider" options={providers.map((item) => [item, PROVIDER_NAMES[item]])} /></div>
              <Field label="Model name" name="model" required maxLength={200} help="Exactly as the provider writes it." />
            </Form>
          </details>
        ) : <p className="note">Set a key for OpenRouter or Groq, or the address of an Ollama server, to use AI.</p>}
      </Section>

      <Section title="Lead scoring" note={`Weights can be learned from your own outcomes once there are ${MINIMUMS.scoring.examples}, with at least ${MINIMUMS.scoring.perClass} won and ${MINIMUMS.scoring.perClass} not won. New weights are tested on outcomes they have not seen.`}>
        {data.scoring.length ? <ul className="list">{data.scoring.map((item) => (
          <li key={item.id}>
            <div className="row"><strong>Version {item.version}</strong><Badge status={item.status}>{item.status === 'active' ? 'In use' : item.status === 'candidate' ? 'Not in use' : 'Retired'}</Badge></div>
            <p className="note">{Object.entries(item.weights).map(([name, weight]) => `${name} ${weight}`).join(', ')}</p>
            {item.origin === 'learned' && <p>{item.metrics.passed ? 'Better' : 'Not better'} than the version it was compared with: it ranked wins above losses {Math.round(item.metrics.ranking * 100)}% of the time, against {Math.round(item.metrics.current_ranking * 100)}%, on {item.metrics.test_examples} unseen outcomes.</p>}
            {item.status !== 'active' && (item.origin === 'default' || item.metrics.passed) && <Form action={actions.promoteScoring} submit="Use this version" quiet inline><Hidden id={item.id} /></Form>}
          </li>))}
        </ul> : <Empty>The starting weights are used. They appear here after the first lead is scored.</Empty>}
        <Form action={actions.learnWeights} submit="Learn from outcomes" pending="Learning…" quiet />
      </Section>

      <Section title="Datasets" note="Fixed snapshots of records you have verified. Three in ten examples are held back for testing.">
        {data.datasets.length > 0 && <ul className="list">{data.datasets.map((item) => (
          <li key={item.id} className="row"><span>{DATASETS[item.task]}, version {item.version}<br /><small>{item.train} to train, {item.examples - item.train} to test · <When at={item.created_at} /></small></span>
            {item.task !== 'lead_scoring' && <a href={`/api/datasets/${item.id}`}>Download</a>}</li>))}
        </ul>}
        <Form action={actions.buildDataset} submit="Create a snapshot" quiet><Field label="Records" name="task" options={Object.entries(DATASETS)} /></Form>
      </Section>

      <Section title="Fine-tuning" note={`Training runs on your own computer with the program in services/training, and needs at least ${MINIMUMS.fineTuning.train} training examples. Upload the manifest it writes. Changing a prompt is never recorded as fine-tuning.`}>
        {providers.length ? <details><summary>Register a fine-tuned model</summary>
          <Form action={actions.importTraining} submit="Register" resetOnSuccess>
            <Field label="Training manifest" name="file" type="file" accept="application/json,.json" required />
            <div className="pair"><Field label="Served by" name="provider" options={providers.map((item) => [item, PROVIDER_NAMES[item]])} /><Field label="Model name" name="model" required /></div>
          </Form>
        </details> : <Empty>Configure the provider that will serve the model first.</Empty>}
      </Section>

      <Section title="Usage in the last 30 days">
        {data.usage.length ? <div className="table-wrap" tabIndex={0} role="region" aria-label="AI usage"><table className="table">
          <thead><tr><th scope="col">Task</th><th scope="col">Model</th><th scope="col" className="number">Calls</th><th scope="col" className="number">Usable</th><th scope="col" className="number">Tokens</th><th scope="col" className="number">Typical time</th></tr></thead>
          <tbody>{data.usage.map((row) => <tr key={`${row.task}${row.provider}${row.model}`}><td>{TASKS[row.task]}</td><td>{PROVIDER_NAMES[row.provider] ?? row.provider}: {row.model}</td><td className="number">{row.calls}</td><td className="number">{Math.round((row.ok / row.calls) * 100)}%</td><td className="number">{row.tokens.toLocaleString('en-GB')}</td><td className="number">{row.latency === null ? '–' : `${(row.latency / 1000).toFixed(1)} s`}</td></tr>)}</tbody>
        </table></div> : <Empty>No AI calls yet.</Empty>}
      </Section>
    </Page>
  );
}
