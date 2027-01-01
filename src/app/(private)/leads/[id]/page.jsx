import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Check, Field, Form } from '../../../../components/form.jsx';
import { JobWatcher } from '../../../../components/job-watcher.jsx';
import { Badge, Empty, Outside, Page, Section, When } from '../../../../components/ui.jsx';
import { CHANNELS, CONTACT_BASES, INDUSTRIES, LEAD_STATUSES, OUTCOMES, PROBLEM_CATEGORIES, REPLY_LABELS } from '../../../../lib/catalogue.js';
import { read } from '../../../../server/auth.js';
import { getConfig } from '../../../../server/config.js';
import { DEMO_STATUSES } from '../../../../server/demos.js';
import { loadLead } from '../../../../server/records.js';
import { id as idSchema } from '../../../../server/schemas.js';
import * as actions from '../../../actions.js';

export const metadata = { title: 'Lead' };

const SOURCES = { manual: 'Added by hand', csv_import: 'CSV import', openstreetmap: 'OpenStreetMap', website: 'Website' };
const WORKING = { research: 'Reading the website…', draft: 'Writing a draft…', classify_reply: 'Reading the reply…', demo: 'Building the demo…' };
const SEVERITY = ['', 'Minor', 'Moderate', 'Serious'];

export default async function LeadPage({ params, searchParams }) {
  const { id } = await params;
  const { existing } = await searchParams;
  if (!idSchema.safeParse(id).success) notFound();
  const data = await read(async (sql) => {
    const known = await loadLead(sql, id);
    return known && {
      ...known,
      score: (await sql`select q.*, s.version, s.origin from app.qualification_scores q join app.scoring_models s on s.id = q.scoring_model_id where q.lead_id = ${id} order by q.created_at desc limit 1`)[0],
      recommendations: await sql`select r.*, s.name from app.recommendations r join app.services s on s.id = r.service_id where r.lead_id = ${id} order by r.strength desc`,
      sources: await sql`select * from app.sources where company_id = ${known.company.id} order by retrieved_at desc limit 10`,
      jobs: await sql`select distinct on (kind) * from app.jobs where lead_id = ${id} order by kind, created_at desc`,
      drafts: await sql`select id, channel, subject, status, created_at from app.drafts where lead_id = ${id} order by created_at desc limit 20`,
      messages: await sql`select * from app.messages where lead_id = ${id} order by created_at desc limit 50`,
      followUps: await sql`select * from app.follow_ups where lead_id = ${id} and status = 'scheduled'`,
      demos: await sql`select id, status, created_at from app.demos where lead_id = ${id} order by created_at desc`,
      outcome: (await sql`select * from app.outcomes where lead_id = ${id}`)[0],
      activities: await sql`select * from app.activities where lead_id = ${id} order by created_at desc limit 30`,
      optedOut: new Set((await sql`select channel || ':' || address as key from app.suppressions where address in (select lower(btrim(address)) from app.contacts where company_id = ${known.company.id})`).map((row) => row.key)),
    };
  });
  if (!data) notFound();

  const { lead, company, report, latestReport, evidence, contacts, services, score, recommendations, jobs, messages, outcome } = data;
  const live = jobs.filter((job) => job.status === 'queued' || job.status === 'running');
  const failed = jobs.filter((job) => job.status === 'failed');
  const isOptedOut = (contact) => data.optedOut.has(`${contact.channel}:${contact.address.trim().toLowerCase()}`);
  const open = contacts.filter((contact) => !isOptedOut(contact));
  const contactOptions = open.map((contact) => [contact.id, `${CHANNELS[contact.channel]}: ${contact.address}`]);
  const claims = new Map(evidence.map((item) => [item.id, item]));
  const problems = evidence.filter((item) => item.kind === 'problem');
  const facts = evidence.filter((item) => item.kind === 'fact');
  const contacted = messages.some((message) => message.direction === 'outbound');

  return (
    <Page
      title={company.name}
      intro={<>{[INDUSTRIES[company.industry], company.city, company.country].filter(Boolean).join(' · ')}{company.website && <> · <Outside href={company.website} /></>}</>}
      actions={<><Badge status={lead.status} />{lead.score !== null && <strong className="score" title="Score out of 100">{lead.score}</strong>}</>}
    >
      {existing && <p className="callout" role="status">You already had this company, so nothing was added.</p>}
      {lead.archived_at && <p className="callout">Archived. It will be deleted after your retention period.</p>}
      <JobWatcher jobs={live}>{live.map((job) => WORKING[job.kind]).join(' ')}</JobWatcher>
      {failed.map((job) => <p key={job.id} className="callout state-bad" role="alert">{job.error}</p>)}

      <Section title="Research">
        {!company.website ? <Empty>No website is recorded, so there is nothing to read.</Empty> : (
          <>
            {latestReport ? (
              <p>{latestReport.status === 'failed' ? <span className="state-bad">Could not be read: {latestReport.failure}</span> : latestReport.summary} <small><When at={latestReport.retrieved_at} time /></small></p>
            ) : <Empty>The website has not been read yet.</Empty>}
            {latestReport?.status === 'failed' && report?.status !== 'failed' && <p className="note">Showing the last successful report.</p>}
            {getConfig().research
              ? <Form action={actions.researchLead} submit={latestReport ? 'Read again' : 'Read the website'} pending="Starting…" quiet><input type="hidden" name="id" value={id} /></Form>
              : <p className="note">The research service is not configured.</p>}
          </>
        )}
        {problems.length > 0 && (
          <>
            <h3>Problems seen</h3>
            <ul className="list">{problems.map((item) => (
              <li key={item.id} id={`e-${item.id}`}>
                <p>{item.claim}</p>
                <p className="excerpt">{item.excerpt}</p>
                <small>{PROBLEM_CATEGORIES[item.category] ?? item.category} · {SEVERITY[item.severity]} · {Math.round(item.confidence * 100)}% sure · <Outside href={item.source_url} /> · <When at={item.retrieved_at} /></small>
              </li>))}
            </ul>
          </>
        )}
        {facts.length > 0 && (
          <details><summary>{facts.length} facts from the website</summary>
            <ul className="list">{facts.map((item) => <li key={item.id}><p>{item.claim}</p><p className="excerpt">{item.excerpt}</p><small><Outside href={item.source_url} /></small></li>)}</ul>
          </details>
        )}
      </Section>

      <Section title="Qualification">
        {score ? (
          <>
            <p><strong>{score.score} out of 100</strong> <small>Scoring version {score.version} ({score.origin === 'learned' ? 'learned from your outcomes' : 'starting weights'})</small></p>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Score by factor"><table className="table">
              <thead><tr><th scope="col">Factor</th><th scope="col">Why</th><th scope="col" className="number">Points</th></tr></thead>
              <tbody>{score.breakdown.map((item) => <tr key={item.factor}><td>{item.name}</td><td>{item.reason}</td><td className="number">{item.points} / {item.weight}</td></tr>)}</tbody>
            </table></div>
          </>
        ) : <Empty>Not scored yet.</Empty>}
        <Form action={actions.qualifyLead} submit={score ? 'Score again' : 'Score this lead'} pending="Scoring…" quiet><input type="hidden" name="id" value={id} /></Form>
        <h3>Services that fit</h3>
        {recommendations.length ? (
          <ul className="list">{recommendations.map((item) => (
            <li key={item.id}>
              <p><strong>{item.name}</strong></p><p>{item.reason}</p>
              <small>Based on: {item.evidence_ids.map((key) => claims.get(key)?.claim).filter(Boolean).join('; ') || 'an earlier report'}</small>
            </li>))}
          </ul>
        ) : <Empty>{services.some((service) => service.enabled) ? 'None of your services fixes a problem seen here.' : <>You have no enabled services. <Link href="/services">Add one</Link>.</>}</Empty>}
      </Section>

      <Section title="Contacts">
        {contacts.length ? (
          <ul className="list">{contacts.map((contact) => (
            <li key={contact.id} className="row">
              <span>{contact.name && <>{contact.name} · </>}{CHANNELS[contact.channel]}: {contact.address}<br /><small>{CONTACT_BASES[contact.basis]}{contact.source_url && <> · <Outside href={contact.source_url} /></>}</small></span>
              <span className="row-end">{isOptedOut(contact) ? <Badge status="rejected">Do not contact</Badge> : (
                <Form action={actions.optOutContact} submit="Do not contact" quiet inline label={`Stop contacting ${contact.address}`}><input type="hidden" name="id" value={contact.id} /><input type="hidden" name="lead_id" value={id} /></Form>)}
              </span>
            </li>))}
          </ul>
        ) : <Empty>No contacts yet. Research records the ones a business publishes.</Empty>}
        <details><summary>Add a contact</summary>
          <Form action={actions.addContact} submit="Add contact" resetOnSuccess>
            <input type="hidden" name="lead_id" value={id} />
            <Field label="Name (optional)" name="name" autoComplete="off" />
            <div className="pair"><Field label="Channel" name="channel" options={Object.entries(CHANNELS)} /><Field label="Address or number" name="address" required autoComplete="off" /></div>
            <Field label="Why you may contact them" name="basis" options={Object.entries(CONTACT_BASES)} />
            <Field label="Page where it is published" name="source_url" inputMode="url" autoComplete="off" help="Needed if the business published it." />
          </Form>
        </details>
      </Section>

      <Section title="Messages">
        {data.drafts.length > 0 && <ul className="list">{data.drafts.map((draft) => (
          <li key={draft.id} className="row"><span>{CHANNELS[draft.channel]}{draft.subject && <>: {draft.subject}</>}<br /><small><When at={draft.created_at} time /></small></span>
            <span className="row-end"><Badge status={draft.status} />{['draft', 'approved'].includes(draft.status) && <Link href={`/approvals?status=${draft.status}#d-${draft.id}`}>Review</Link>}</span></li>))}
        </ul>}
        {recommendations.length && open.length ? (
          <Form action={actions.requestDraft} submit="Write a draft" pending="Starting…">
            <input type="hidden" name="lead_id" value={id} />
            <div className="pair"><Field label="Send to" name="contact_id" options={contactOptions} /><Field label="About" name="service_id" options={recommendations.map((item) => [item.service_id, item.name])} /></div>
          </Form>
        ) : <Empty>A draft needs a contact who has not opted out, and a service that fits the evidence.</Empty>}
        {messages.length > 0 && <>
          <h3>Conversation</h3>
          <ul className="list">{messages.map((message) => (
            <li key={message.id}><small>{message.direction === 'inbound' ? 'They wrote' : 'You wrote'} · {CHANNELS[message.channel]} · <When at={message.created_at} time />{message.label && <> · {REPLY_LABELS[message.owner_label ?? message.label]}{!message.owner_label && ' (not confirmed)'}</>}</small><p className="pre">{message.body}</p></li>))}
          </ul></>}
        {contacted && contacts.length > 0 && (
          <details><summary>Record a reply you received elsewhere</summary>
            <Form action={actions.addReply} submit="Save reply" resetOnSuccess>
              <input type="hidden" name="lead_id" value={id} />
              <Field label="From" name="contact_id" options={contacts.map((contact) => [contact.id, `${CHANNELS[contact.channel]}: ${contact.address}`])} />
              <Field label="What they said" name="body" rows={4} required />
            </Form>
          </details>)}
        {data.followUps.map((item) => (
          <Form key={item.id} action={actions.cancelFollowUp} submit="Cancel follow-up" quiet inline><input type="hidden" name="id" value={item.id} /><span>Follow-up due <When at={item.due_on} />{item.note && <>: {item.note}</>}</span></Form>))}
        {contacted && open.length > 0 && data.followUps.length === 0 && (
          <details><summary>Schedule a follow-up</summary>
            <Form action={actions.scheduleFollowUp} submit="Schedule">
              <input type="hidden" name="lead_id" value={id} />
              <div className="pair"><Field label="Contact" name="contact_id" options={contactOptions} /><Field label="Date" name="due_on" type="date" required /></div>
              <Field label="Note (optional)" name="note" />
            </Form>
          </details>)}
      </Section>

      <Section title="Demo">
        {data.demos.length > 0 && <ul className="list">{data.demos.map((demo) => <li key={demo.id} className="row"><Link href={`/demos/${demo.id}`}>Concept from <When at={demo.created_at} /></Link><Badge status={demo.status} /></li>)}</ul>}
        {DEMO_STATUSES.includes(lead.status) ? (
          <Form action={actions.requestDemo} submit="Create a concept demo" pending="Creating…">
            <input type="hidden" name="lead_id" value={id} />
            <Field label="What they asked for" name="requirements" rows={4} required placeholder={'Online booking\nPrice list\nContact form'} help="One request per line, up to eight." />
            <Field label="Service" name="service_id" options={[['', 'Not linked'], ...services.filter((service) => service.enabled).map((service) => [service.id, service.name])]} />
          </Form>
        ) : <Empty>Available once the lead is marked as interested.</Empty>}
      </Section>

      <Section title="Status and outcome">
        <Form action={actions.updateLead} submit="Save">
          <input type="hidden" name="id" value={id} />
          <Field label="Status" name="status" options={Object.entries(LEAD_STATUSES)} defaultValue={lead.status} key={lead.status} />
          <Field label="Private notes" name="notes" rows={3} defaultValue={lead.notes} />
        </Form>
        <details open={Boolean(outcome)}><summary>{outcome ? `Outcome: ${OUTCOMES[outcome.result]}` : 'Record the outcome'}</summary>
          <p className="note">Scoring learns only from the outcomes you record, so record lost leads as well as won ones.</p>
          <Form action={actions.recordOutcome} submit="Save outcome">
            <input type="hidden" name="lead_id" value={id} />
            <Field label="Result" name="result" options={Object.entries(OUTCOMES)} defaultValue={outcome?.result} />
            <div className="pair"><Field label="Value (optional)" name="value_amount" type="number" min={0} step="0.01" defaultValue={outcome?.value_amount ?? ''} /><Field label="Currency" name="currency" maxLength={3} placeholder="GHS" defaultValue={outcome?.currency ?? ''} /></div>
            <Field label="Reason (optional)" name="reason" rows={2} defaultValue={outcome?.reason ?? ''} />
          </Form>
        </details>
      </Section>

      <Section title="History">
        <ul className="list compact">{data.activities.map((item) => <li key={item.id} className="row"><span>{item.summary}</span><small><When at={item.created_at} time /></small></li>)}</ul>
        <details><summary>Where this record came from</summary>
          <ul className="list compact">{data.sources.map((source) => <li key={source.id} className="row"><span>{SOURCES[source.kind]}{source.url && <> · <Outside href={source.url} /></>}{source.attribution && <> · {source.attribution}</>}</span><small><When at={source.retrieved_at} /></small></li>)}</ul>
        </details>
      </Section>

      <Section title="Remove">
        <Form action={actions.archiveLead} submit={lead.archived_at ? 'Restore' : 'Archive'} quiet><input type="hidden" name="id" value={id} /><input type="hidden" name="archived" value={lead.archived_at ? 'no' : 'yes'} /></Form>
        <details><summary>Delete permanently</summary>
          <Form action={actions.deleteLead} submit="Delete this company" danger>
            <p className="note">Deletes the company with its research, contacts, messages, and demos. Opt-outs are kept, so those addresses still cannot be contacted.</p>
            <input type="hidden" name="id" value={id} /><Check name="confirm" label="I understand this cannot be undone" />
          </Form>
        </details>
      </Section>
    </Page>
  );
}
