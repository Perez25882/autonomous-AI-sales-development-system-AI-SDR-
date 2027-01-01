import Link from 'next/link';
import { Check, Field, Form } from '../../../components/form.jsx';
import { Badge, Empty, Outside, Page } from '../../../components/ui.jsx';
import { CHANNELS } from '../../../lib/catalogue.js';
import { keptShare } from '../../../lib/drafting.js';
import { read } from '../../../server/auth.js';
import { getConfig } from '../../../server/config.js';
import { emailFooter } from '../../../server/email.js';
import { reviewDraft } from '../../../server/outreach.js';
import * as actions from '../../actions.js';

export const metadata = { title: 'Approvals' };
const VIEWS = { draft: 'To review', approved: 'Approved, not sent', sent: 'Sent', rejected: 'Rejected' };
const EMPTY = { draft: 'Nothing to review. Drafts you request on a lead appear here.', approved: 'Nothing is approved and waiting to be sent.', sent: 'Nothing has been sent yet.', rejected: 'No rejected messages.' };

/** Approving submits the text shown here, so what is approved is what was read. */
function Editor({ draft, email, approved }) {
  const form = (
    <Form action={actions.reviewDraft} submit={approved ? 'Approve the changed message' : 'Approve this message'} quiet={approved} label="Edit message">
      <input type="hidden" name="id" value={draft.id} /><input type="hidden" name="hash" value={draft.content_hash} />
      {email && <Field label="Subject" name="subject" defaultValue={draft.subject} maxLength={200} />}
      <Field label="Message" name="body" defaultValue={draft.body} rows={12} required maxLength={5000} />
      <button type="submit" name="save" value="yes">Save without approving</button>
    </Form>
  );
  return approved ? <details><summary>Change this message</summary>{form}</details> : form;
}

export default async function ApprovalsPage({ searchParams }) {
  const requested = (await searchParams).status;
  const view = Object.hasOwn(VIEWS, requested) ? requested : 'draft';
  const { drafts, owner } = await read(async (sql) => {
    const rows = await sql`select d.*, c.name as company, s.name as service,
        (select row_to_json(x) from (select status, error, updated_at from app.deliveries where draft_id = d.id order by created_at desc limit 1) x) as delivery
      from app.drafts d join app.leads l on l.id = d.lead_id join app.companies c on c.id = l.company_id left join app.services s on s.id = d.service_id
      where d.status = ${view} and l.archived_at is null order by d.updated_at desc limit 30`;
    const reviewed = [];
    for (const draft of rows) reviewed.push({ ...draft, ...(await reviewDraft(sql, draft)) });
    return { drafts: reviewed, owner: (await sql`select * from app.owners`)[0] };
  });
  const canEmail = Boolean(getConfig().email);
  const senderReady = Boolean(owner.sender_name && owner.sender_address);

  return (
    <Page title="Approvals" intro="Read each message before it goes out. Approving does not send it, and any edit cancels the approval.">
      <nav aria-label="Filter messages" className="tabs">{Object.entries(VIEWS).map(([key, text]) => <Link key={key} href={`/approvals?status=${key}`} aria-current={key === view ? 'page' : undefined}>{text}</Link>)}</nav>
      {drafts.length === 0 && <Empty>{EMPTY[view]}</Empty>}
      {drafts.map((draft) => {
        const email = draft.channel === 'email';
        const uncertain = draft.delivery?.status === 'unknown' || draft.delivery?.status === 'sending';
        return (
          <article key={draft.id} id={`d-${draft.id}`} className="card" aria-label={`Message to ${draft.company}`}>
            <header className="row"><h2><Link href={`/leads/${draft.lead_id}`}>{draft.company}</Link></h2><Badge status={draft.delivery?.status === 'failed' ? 'failed' : draft.status}>{draft.delivery && draft.delivery.status !== 'sent' ? draft.delivery.status : undefined}</Badge></header>
            <p className="note">{CHANNELS[draft.channel]} to {draft.recipient}{draft.service && <> · {draft.service}</>} · {draft.generator === 'ai' ? `Written by ${draft.model}` : 'Written from a template'}{draft.is_follow_up && ' · Follow-up'}</p>
            {draft.problems.length > 0 && view !== 'sent' && <div className="callout"><strong>Check before approving</strong><ul>{draft.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></div>}
            {view !== 'draft' && <>{draft.subject && <p><strong>{draft.subject}</strong></p>}<p className="pre">{draft.body}</p></>}
            {(view === 'draft' || view === 'approved') && (
              <Editor draft={draft} email={email} approved={view === 'approved'} />)}
            {email && view !== 'rejected' && (senderReady
              ? <div><p className="note">Added below the message when it is sent:</p><p className="pre excerpt">{emailFooter(owner, 'a private unsubscribe link')}</p></div>
              : <p className="callout">Add your sender name and postal address in <Link href="/settings">Settings</Link> before sending.</p>)}
            {draft.evidence.length > 0 && <details><summary>Evidence for this message ({draft.evidence.length})</summary><ul className="list">{draft.evidence.map((item) => <li key={item.id}><p>{item.claim}</p><p className="excerpt">{item.excerpt}</p><small><Outside href={item.source_url} /></small></li>)}</ul></details>}
            {draft.delivery?.error && <p className="state-bad">{draft.delivery.error}</p>}
            {view === 'draft' && <Form action={actions.rejectDraft} submit="Reject" quiet inline><input type="hidden" name="id" value={draft.id} /><input type="hidden" name="hash" value={draft.content_hash} /></Form>}
            {view === 'approved' && (email && canEmail ? (
              <Form action={actions.sendDraft} submit={uncertain ? 'Send again safely' : `Send to ${draft.recipient}`} pending="Sending…"><input type="hidden" name="id" value={draft.id} />
                {uncertain && <p className="note">It is not certain that the last attempt arrived. Sending again cannot deliver it twice.</p>}</Form>
            ) : (
              <Form action={actions.recordManualSend} submit="Record as sent" pending="Saving…">
                <p className="note">{email ? 'Email sending is not configured.' : `${CHANNELS[draft.channel]} messages are sent by you, not by this app.`} Copy the message, send it yourself, then record it here.</p>
                <input type="hidden" name="id" value={draft.id} /><Check name="confirm" label="I sent this exact message" />
              </Form>))}
            {view === 'sent' && <div className="actions">
              <span className="note">You kept {Math.round(keptShare(draft.generated_body, draft.body) * 100)}% of the draft. Was it good?</span>
              {[['1', 'Good'], ['-1', 'Poor']].map(([value, text]) => <Form key={value} action={actions.rateDraft} submit={draft.rating === Number(value) ? `${text} ✓` : text} quiet inline><input type="hidden" name="id" value={draft.id} /><input type="hidden" name="rating" value={value} /></Form>)}
            </div>}
          </article>);
      })}
    </Page>
  );
}
