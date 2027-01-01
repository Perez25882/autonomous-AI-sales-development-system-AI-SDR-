import Link from 'next/link';
import { Badge, Empty, Page, When } from '../../../components/ui.jsx';
import { read } from '../../../server/auth.js';

export const metadata = { title: 'Demos' };

export default async function DemosPage() {
  const demos = await read((sql) => sql`select d.id, d.status, d.created_at, d.share_expires_at, c.name from app.demos d join app.leads l on l.id = d.lead_id join app.companies c on c.id = l.company_id order by d.created_at desc limit 100`);
  return (
    <Page title="Demos" intro="Concept pages for prospects who have shown interest. Each one says it is independent and unaffiliated, and stays private until you share it.">
      {demos.length ? <ul className="list">{demos.map((demo) => (
        <li key={demo.id} className="row"><span><Link href={`/demos/${demo.id}`}>{demo.name}</Link><br /><small><When at={demo.created_at} />{demo.status === 'shared' && <> · link works until <When at={demo.share_expires_at} /></>}</small></span><Badge status={demo.status}>{demo.status === 'ready' ? 'To review' : undefined}</Badge></li>))}
      </ul> : <Empty>No demos yet. Mark a lead as interested, then create one from its page.</Empty>}
    </Page>
  );
}
