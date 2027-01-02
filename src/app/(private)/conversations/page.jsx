import Link from 'next/link';
import { Field, Form } from '../../../components/form.jsx';
import { JobWatcher } from '../../../components/job-watcher.jsx';
import { Badge, Empty, Page, Pager, When } from '../../../components/ui.jsx';
import { CHANNELS, REPLY_LABELS } from '../../../lib/catalogue.js';
import { read } from '../../../server/auth.js';
import { confirmLabel } from '../../actions.js';

export const metadata = { title: 'Conversations' };
const SIZE = 30;

export default async function ConversationsPage({ searchParams }) {
  const params = await searchParams;
  const all = params.show === 'all';
  const page = Math.max(1, Math.min(1000, Number.parseInt(params.page, 10) || 1));
  const { messages, jobs } = await read(async (sql) => ({
    messages: await sql`select m.*, c.name as company, l.status as lead_status from app.messages m join app.leads l on l.id = m.lead_id join app.companies c on c.id = l.company_id
      where m.direction = 'inbound' ${all ? sql`` : sql`and m.owner_label is null`} order by m.created_at desc, m.id limit ${SIZE + 1} offset ${(page - 1) * SIZE}`,
    jobs: await sql`select id, status from app.jobs where kind = 'classify_reply' and status in ('queued', 'running') limit 20`,
  }));
  return (
    <Page title="Conversations" intro="Each reply is labelled automatically. Your confirmation is what counts, and it is the only thing used to test and improve the labelling.">
      <nav aria-label="Filter replies" className="tabs"><Link href="/conversations" aria-current={all ? undefined : 'page'}>To confirm</Link><Link href="/conversations?show=all" aria-current={all ? 'page' : undefined}>All replies</Link></nav>
      <JobWatcher jobs={jobs}>Reading replies…</JobWatcher>
      {messages.length === 0 && <Empty>{all ? 'No replies yet.' : 'No replies to confirm.'}</Empty>}
      {messages.slice(0, SIZE).map((message) => (
        <article key={message.id} className="card" aria-label={`Reply from ${message.company}`}>
          <header className="row"><h2><Link href={`/leads/${message.lead_id}`}>{message.company}</Link></h2><Badge status={message.lead_status} /></header>
          <p className="note">{CHANNELS[message.channel]} · <When at={message.created_at} time /></p>
          <p className="pre">{message.body}</p>
          <Form action={confirmLabel} submit={message.owner_label ? 'Change' : 'Confirm'} inline>
            <input type="hidden" name="id" value={message.id} />
            <Field key={message.owner_label ?? message.label} label={message.owner_label ? 'Confirmed as' : `Suggested by ${message.label_source === 'ai' ? message.label_model : 'rules'}`} name="label" options={Object.entries(REPLY_LABELS)} defaultValue={message.owner_label ?? message.label ?? 'other'} />
          </Form>
        </article>))}
      <Pager path="/conversations" params={all ? { show: 'all' } : {}} page={page} hasMore={messages.length > SIZE} />
    </Page>
  );
}
