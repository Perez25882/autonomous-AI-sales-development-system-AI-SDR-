import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Field, Form } from '../../../../components/form.jsx';
import { JobWatcher } from '../../../../components/job-watcher.jsx';
import { Badge, Page, Section, When } from '../../../../components/ui.jsx';
import { read } from '../../../../server/auth.js';
import { id as idSchema } from '../../../../server/schemas.js';
import * as actions from '../../../actions.js';

export const metadata = { title: 'Demo' };

export default async function DemoPage({ params }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const { demo, jobs } = await read(async (sql) => ({
    demo: (await sql`select d.id, d.lead_id, d.status, d.brief, d.checks, d.failure, d.generator, d.content_hash, d.share_expires_at, d.html is not null as built, c.name from app.demos d join app.leads l on l.id = d.lead_id join app.companies c on c.id = l.company_id where d.id = ${id}`)[0],
    jobs: await sql`select id, status from app.jobs where kind = 'demo' and payload ->> 'demo_id' = ${id} and status in ('queued', 'running')`,
  }));
  if (!demo) notFound();
  return (
    <Page title={`Concept for ${demo.name}`} intro={<Link href={`/leads/${demo.lead_id}`}>Back to the lead</Link>} actions={<Badge status={demo.status}>{demo.status === 'ready' ? 'To review' : undefined}</Badge>}>
      <JobWatcher jobs={jobs}>Building and checking the page…</JobWatcher>
      {demo.failure && <p className="callout state-bad" role="alert">{demo.failure}</p>}
      {demo.built && (
        <Section title="Preview" note={demo.generator === 'ai' ? 'The text was written by a model or an agent. Check that it is true.' : 'The text comes from a template.'}>
          <iframe className="preview" title={`Preview of the concept for ${demo.name}`} src={`/api/demos/${id}/preview`} sandbox="" />
          <p><a href={`/api/demos/${id}/preview`} target="_blank" rel="noreferrer">Open the preview in a new tab</a></p>
        </Section>)}
      {demo.checks && <Section title="Checks"><ul className="list compact">{demo.checks.map((check) => <li key={check.name} className="row"><span>{check.name}</span><Badge status={check.passed ? 'approved' : 'failed'}>{check.passed ? 'Passed' : 'Failed'}</Badge></li>)}</ul></Section>}
      <Section title="Brief">
        <ul className="list compact">{demo.brief.requirements.map((item) => <li key={item.text}>{item.text}</li>)}</ul>
        {demo.brief.problems_to_fix.length > 0 && <details><summary>Problems this should avoid</summary><ul className="list compact">{demo.brief.problems_to_fix.map((item) => <li key={item}>{item}</li>)}</ul></details>}
      </Section>
      {demo.status === 'ready' && (
        <Section title="Decision"><div className="actions">
          <Form action={actions.decideDemo} submit="Approve this demo" inline><input type="hidden" name="id" value={id} /><input type="hidden" name="hash" value={demo.content_hash} /><input type="hidden" name="decision" value="approved" /></Form>
          <Form action={actions.decideDemo} submit="Reject" quiet inline><input type="hidden" name="id" value={id} /><input type="hidden" name="hash" value={demo.content_hash} /><input type="hidden" name="decision" value="rejected" /></Form>
        </div></Section>)}
      {(demo.status === 'approved' || demo.status === 'shared') && (
        <Section title="Share" note="Anyone with the link can open the page until it expires. Search engines are told not to list it.">
          {demo.status === 'shared' && <p>The current link works until <When at={demo.share_expires_at} time />.</p>}
          <Form action={actions.shareDemo} submit={demo.status === 'shared' ? 'Replace the link' : 'Create a private link'}><input type="hidden" name="id" value={id} /><Field label="Days until it expires" name="days" type="number" min={1} max={60} defaultValue={14} /></Form>
          <Form action={actions.revokeDemo} submit="Withdraw this demo" quiet><input type="hidden" name="id" value={id} /></Form>
        </Section>)}
    </Page>
  );
}
