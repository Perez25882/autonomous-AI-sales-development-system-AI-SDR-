import { Bars, Empty, Page, Section, Stats } from '../../../components/ui.jsx';
import { CHANNELS, LEAD_STATUSES, OUTCOMES } from '../../../lib/catalogue.js';
import { read } from '../../../server/auth.js';

export const metadata = { title: 'Analytics' };
const percent = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '–');

export default async function AnalyticsPage() {
  const data = await read(async (sql) => ({
    statuses: await sql`select status, count(*)::int as n from app.leads where archived_at is null group by status`,
    funnel: (await sql`select
      (select count(*) from app.leads)::int as leads,
      (select count(distinct lead_id) from app.research_reports where status <> 'failed')::int as researched,
      (select count(distinct lead_id) from app.messages where direction = 'outbound')::int as contacted,
      (select count(distinct lead_id) from app.messages where direction = 'inbound' and coalesce(owner_label, label) is distinct from 'out_of_office')::int as replied,
      (select count(*) from app.outcomes where result = 'won')::int as won`)[0],
    outcomes: await sql`select result, count(*)::int as n from app.outcomes group by result`,
    value: await sql`select currency, sum(value_amount) as total from app.outcomes where result = 'won' and value_amount is not null group by currency order by currency`,
    services: await sql`select s.name, count(*)::int as sent, count(*) filter (where exists (select from app.messages m where m.lead_id = d.lead_id and m.direction = 'inbound' and coalesce(m.owner_label, m.label) is distinct from 'out_of_office'))::int as replied
      from app.drafts d join app.services s on s.id = d.service_id where d.status = 'sent' and not d.is_follow_up group by s.name order by sent desc limit 10`,
    channels: await sql`select channel, count(*)::int as n from app.deliveries where status not in ('failed', 'sending') group by channel order by n desc`,
    delivery: (await sql`select count(*) filter (where status in ('sent', 'delivered', 'bounced', 'complained'))::int as sent, count(*) filter (where status = 'bounced')::int as bounced, count(*) filter (where status = 'complained')::int as complained from app.deliveries where method = 'resend'`)[0],
    bands: await sql`select case when predicted_score >= 75 then '75 to 100' when predicted_score >= 50 then '50 to 74' else 'Under 50' end as band, count(*)::int as n, count(*) filter (where result = 'won')::int as won from app.outcomes where predicted_score is not null group by band order by band desc`,
  }));
  const { funnel, delivery } = data;
  const by = (rows, key) => Object.fromEntries(rows.map((row) => [row[key], row.n]));
  const statuses = by(data.statuses, 'status');
  const outcomes = by(data.outcomes, 'result');
  if (!funnel.leads) return <Page title="Analytics"><Empty>There is nothing to measure yet. Figures appear once you have leads.</Empty></Page>;
  return (
    <Page title="Analytics" intro="Counted from your own records. Small numbers can change quickly, so treat early percentages with care.">
      <Stats items={[
        { name: 'Companies contacted', value: funnel.contacted },
        { name: 'Replied', value: percent(funnel.replied, funnel.contacted), note: `${funnel.replied} of ${funnel.contacted}` },
        { name: 'Won', value: funnel.won, note: data.value.map((row) => `${Number(row.total).toLocaleString('en-GB')} ${row.currency}`).join(', ') || undefined },
        { name: 'Bounced or marked as spam', value: percent(delivery.bounced + delivery.complained, delivery.sent), note: `${delivery.bounced + delivery.complained} of ${delivery.sent} emails` },
      ]} />
      <Section title="From lead to customer">
        <Bars label="Companies that reached each step" rows={[['Leads', funnel.leads], ['Researched', funnel.researched], ['Contacted', funnel.contacted], ['Replied', funnel.replied], ['Won', funnel.won]].map(([name, value]) => ({ name, value, note: name === 'Leads' ? '' : percent(value, funnel.leads) }))} />
      </Section>
      <Section title="Where leads are now"><Bars label="Leads by status" rows={Object.entries(LEAD_STATUSES).filter(([key]) => statuses[key]).map(([key, name]) => ({ name, value: statuses[key] }))} /></Section>
      <Section title="Outcomes">{data.outcomes.length ? <Bars label="Recorded outcomes" rows={Object.entries(OUTCOMES).map(([key, name]) => ({ name, value: outcomes[key] ?? 0 }))} /> : <Empty>No outcomes recorded yet.</Empty>}</Section>
      <Section title="Does the score predict wins?">{data.bands.length ? <Bars label="Won leads by score" rows={data.bands.map((row) => ({ name: `Score ${row.band}`, value: row.won, note: `won of ${row.n}` }))} /> : <Empty>This needs recorded outcomes for leads that were scored.</Empty>}</Section>
      <Section title="First messages by service">{data.services.length ? <Bars label="Messages sent by service" rows={data.services.map((row) => ({ name: row.name, value: row.sent, note: `sent, ${row.replied} replied` }))} /> : <Empty>Nothing has been sent yet.</Empty>}</Section>
      {data.channels.length > 0 && <Section title="Messages by channel"><Bars label="Messages by channel" rows={data.channels.map((row) => ({ name: CHANNELS[row.channel], value: row.n }))} /></Section>}
    </Page>
  );
}
