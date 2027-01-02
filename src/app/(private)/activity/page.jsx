import Link from 'next/link';
import { Badge, Empty, Page, Pager, When } from '../../../components/ui.jsx';
import { read } from '../../../server/auth.js';

export const metadata = { title: 'Activity' };
const SIZE = 50;
const VIEWS = { leads: 'Lead history', audit: 'Audit trail', jobs: 'Background tasks' };
const ACTORS = { owner: 'You', system: 'System', mcp: 'Connected agent', webhook: 'Email service', recipient: 'Recipient' };

export default async function ActivityPage({ searchParams }) {
  const params = await searchParams;
  const view = Object.hasOwn(VIEWS, params.show) ? params.show : 'leads';
  const page = Math.max(1, Math.min(1000, Number.parseInt(params.page, 10) || 1));
  const rows = await read((sql) => {
    const window = sql`limit ${SIZE + 1} offset ${(page - 1) * SIZE}`;
    if (view === 'audit') return sql`select * from app.audit_events order by created_at desc, id ${window}`;
    if (view === 'jobs') return sql`select j.*, c.name from app.jobs j left join app.leads l on l.id = j.lead_id left join app.companies c on c.id = l.company_id order by j.created_at desc, j.id ${window}`;
    return sql`select a.*, c.name from app.activities a join app.leads l on l.id = a.lead_id join app.companies c on c.id = l.company_id order by a.created_at desc, a.id ${window}`;
  });
  const shown = rows.slice(0, SIZE);
  return (
    <Page title="Activity" intro={view === 'audit' ? 'Every approval, send, and setting change. Entries cannot be edited or removed.' : undefined}>
      <nav aria-label="Choose a log" className="tabs">{Object.entries(VIEWS).map(([key, text]) => <Link key={key} href={`/activity?show=${key}`} aria-current={key === view ? 'page' : undefined}>{text}</Link>)}</nav>
      {shown.length === 0 && <Empty>Nothing yet.</Empty>}
      <ul className="list compact">
        {view === 'leads' && shown.map((item) => <li key={item.id} className="row"><span><Link href={`/leads/${item.lead_id}`}>{item.name}</Link>: {item.summary}</span><small><When at={item.created_at} time /></small></li>)}
        {view === 'audit' && shown.map((item) => <li key={item.id} className="row"><span>{ACTORS[item.actor]} · {item.action.replaceAll('_', ' ').replace('.', ': ')}{Object.keys(item.detail).length > 0 && <><br /><small>{Object.entries(item.detail).filter(([, value]) => value !== null).map(([key, value]) => `${key.replaceAll('_', ' ')}: ${typeof value === 'object' ? JSON.stringify(value) : value}`).join(', ')}</small></>}</span><small><When at={item.created_at} time /></small></li>)}
        {view === 'jobs' && shown.map((item) => <li key={item.id} className="row"><span>{item.kind.replaceAll('_', ' ')}{item.name && <> · <Link href={`/leads/${item.lead_id}`}>{item.name}</Link></>}<br /><small>{item.attempts} {item.attempts === 1 ? 'attempt' : 'attempts'}{item.error && ` · ${item.error}`}</small></span><span className="row-end"><Badge status={item.status} /><small><When at={item.created_at} time /></small></span></li>)}
      </ul>
      <Pager path="/activity" params={{ show: view }} page={page} hasMore={rows.length > SIZE} />
    </Page>
  );
}
