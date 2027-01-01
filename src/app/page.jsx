import { getSystemStatus } from '../lib/status.js';

export const dynamic = 'force-dynamic';

const LABELS = {
  valid: { text: 'Valid', tone: 'good' },
  invalid: { text: 'Invalid', tone: 'bad' },
  unknown: { text: 'Unknown', tone: 'bad' },
  not_configured: { text: 'Not configured', tone: 'idle' },
  configured_unverified: { text: 'Configured, not verified', tone: 'idle' },
};

const CHECKS = [
  {
    id: 'configuration',
    name: 'Environment',
    detail: 'Settings are checked at build time, at startup, and on every health request.',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    detail: 'Database and sign-in. The connection is not tested until milestone 1.',
  },
  {
    id: 'ai',
    name: 'AI provider',
    detail: 'Optional. No provider can be connected until milestone 5.',
  },
];

const WORKFLOW = [
  { name: 'Leads and companies', milestone: 2 },
  { name: 'Evidence and research', milestone: 3 },
  { name: 'Qualification and offers', milestone: 4 },
  { name: 'Drafts and approvals', milestone: 6 },
];

export default function HomePage() {
  const { status, checks } = getSystemStatus(process.env);
  const healthy = status === 'ok';

  return (
    <>
      <section className="intro">
        <h1>Workspace</h1>
        <p>
          Only the foundation is in place. There is no sign-in, no stored data, and nothing here can
          contact anyone.
        </p>
      </section>

      {!healthy && (
        <div className="notice" role="alert">
          <strong>Configuration needs attention</strong>
          <p>
            A setting is missing or invalid. The server log names the variable and how to fix it.
          </p>
        </div>
      )}

      <section aria-labelledby="status-heading">
        <h2 id="status-heading">System status</h2>
        <ul className="panel">
          {CHECKS.map(({ id, name, detail }) => {
            const { text, tone } = LABELS[checks[id]];
            return (
              <li key={id} data-check={id}>
                <div>
                  <h3>{name}</h3>
                  <p>{detail}</p>
                </div>
                <span className={`state state-${tone}`}>{text}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="workflow-heading">
        <h2 id="workflow-heading">Workflow</h2>
        <ul className="panel">
          {WORKFLOW.map(({ name, milestone }) => (
            <li key={name}>
              <h3>{name}</h3>
              <span className="state state-idle">Not built: milestone {milestone}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
