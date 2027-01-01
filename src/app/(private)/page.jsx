import Link from 'next/link';
import { Badge, Empty, Page, Section, Stats, When } from '../../components/ui.jsx';
import { getConfig } from '../../server/config.js';
import { read } from '../../server/auth.js';

export default async function TodayPage() {
  if (!getConfig().core) return null;
  const data = await read(async (sql) => ({
    owner: (await sql`select * from app.owners`)[0],
    counts: (await sql`select
      (select count(*) from app.leads where archived_at is null)::int as leads,
      (select count(*) from app.services where enabled)::int as services,
      (select count(*) from app.drafts d join app.leads l on l.id = d.lead_id where d.status = 'draft' and l.archived_at is null)::int as review,
      (select count(*) from app.drafts d join app.leads l on l.id = d.lead_id where d.status = 'approved' and l.archived_at is null)::int as approved,
      (select count(*) from app.demos where status = 'ready')::int as demos,
      (select count(*) from app.messages where direction = 'inbound' and owner_label is null)::int as replies,
      (select count(*) from app.jobs where status = 'failed' and created_at > now() - interval '7 days')::int as failed`)[0],
    followUps: await sql`select f.*, c.name from app.follow_ups f join app.leads l on l.id = f.lead_id join app.companies c on c.id = l.company_id where f.status = 'scheduled' order by f.due_on limit 8`,
    best: await sql`select l.id, l.status, l.score, c.name, c.city, c.country from app.leads l join app.companies c on c.id = l.company_id
      where l.archived_at is null and l.status in ('researched', 'qualified') order by l.score desc nulls last limit 8`,
  }));
  const { counts, owner } = data;
  const setup = [
    [counts.services > 0, '/services', 'Add and enable the services you sell'],
    [Boolean(owner.sender_name && owner.sender_address), '/settings', 'Add your sender name and postal address, which every email must show'],
    [counts.leads > 0, '/leads/new', 'Add your first company'],
  ].filter(([done]) => !done);

  return (
    <Page title="Today" intro="What needs a decision from you. Nothing is sent or shared until you approve it.">
      {setup.length > 0 && (
        <Section title="Finish setting up">
          <ul className="list">{setup.map(([, href, text]) => <li key={href}><Link href={href}>{text}</Link></li>)}</ul>
        </Section>
      )}
      <Section title="Waiting for you">
        <Stats items={[
          { name: 'Messages to review', value: counts.review, href: '/approvals' },
          { name: 'Approved, not sent', value: counts.approved, href: '/approvals?status=approved' },
          { name: 'Replies to confirm', value: counts.replies, href: '/conversations' },
          { name: 'Demos to review', value: counts.demos, href: '/demos' },
        ]} />
        {counts.failed > 0 && <p className="state-bad"><Link href="/activity?show=jobs">{counts.failed} background {counts.failed === 1 ? 'task' : 'tasks'} failed this week</Link></p>}
      </Section>
      <Section title="Best leads to contact">
        {data.best.length ? (
          <ul className="list">{data.best.map((lead) => (
            <li key={lead.id} className="row">
              <span><Link href={`/leads/${lead.id}`}>{lead.name}</Link> <small>{[lead.city, lead.country].filter(Boolean).join(', ')}</small></span>
              <span className="row-end"><Badge status={lead.status} /><strong className="score">{lead.score ?? '–'}</strong></span>
            </li>))}
          </ul>
        ) : <Empty>No researched leads yet. <Link href="/leads/discover">Find companies</Link> or <Link href="/leads/new">add one</Link>.</Empty>}
      </Section>
      <Section title="Follow-ups">
        {data.followUps.length ? (
          <ul className="list">{data.followUps.map((item) => (
            <li key={item.id} className="row"><Link href={`/leads/${item.lead_id}`}>{item.name}</Link><When at={item.due_on} /></li>))}
          </ul>
        ) : <Empty>No follow-ups are scheduled.</Empty>}
      </Section>
    </Page>
  );
}
