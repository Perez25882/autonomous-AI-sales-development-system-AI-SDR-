import Link from 'next/link';
import { Badge, Empty, Page, Pager } from '../../../components/ui.jsx';
import { INDUSTRIES, LEAD_STATUSES } from '../../../lib/catalogue.js';
import { read } from '../../../server/auth.js';

export const metadata = { title: 'Leads' };
const SIZE = 50;

export default async function LeadsPage({ searchParams }) {
  const params = await searchParams;
  const q = String(params.q ?? '').slice(0, 100);
  const status = Object.hasOwn(LEAD_STATUSES, params.status) ? params.status : '';
  const archived = params.archived === '1';
  const page = Math.max(1, Math.min(1000, Number.parseInt(params.page, 10) || 1));
  const match = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = await read((sql) => sql`
    select l.id, l.status, l.score, c.name, c.industry, c.city, c.country, c.domain from app.leads l join app.companies c on c.id = l.company_id
    where (l.archived_at is not null) = ${archived} ${status ? sql`and l.status = ${status}` : sql``}
      ${q ? sql`and (c.name ilike ${match} or c.domain ilike ${match} or c.city ilike ${match})` : sql``}
    order by l.score desc nulls last, l.created_at desc, l.id limit ${SIZE + 1} offset ${(page - 1) * SIZE}`);
  const filtered = q || status || archived;
  const kept = { ...(q && { q }), ...(status && { status }), ...(archived && { archived: '1' }) };

  return (
    <Page title="Leads" actions={<><Link className="button" href="/leads/import">Import</Link><Link className="button" href="/leads/discover">Find</Link><Link className="button button-main" href="/leads/new">Add company</Link></>}>
      <form className="filters" role="search">
        <div className="field"><label htmlFor="q">Search</label><input id="q" name="q" type="search" defaultValue={q} /></div>
        <div className="field"><label htmlFor="status">Status</label>
          <select id="status" name="status" defaultValue={status}><option value="">Any</option>{Object.entries(LEAD_STATUSES).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
        </div>
        <label className="check"><input type="checkbox" name="archived" value="1" defaultChecked={archived} /><span>Archived</span></label>
        <button type="submit">Apply</button>
      </form>
      {rows.length ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Leads"><table className="table">
          <thead><tr><th scope="col">Company</th><th scope="col">Place</th><th scope="col">Status</th><th scope="col" className="number">Score</th></tr></thead>
          <tbody>{rows.slice(0, SIZE).map((lead) => (
            <tr key={lead.id}>
              <td><Link href={`/leads/${lead.id}`}>{lead.name}</Link><br /><small>{[INDUSTRIES[lead.industry], lead.domain ?? 'No website'].filter(Boolean).join(' · ')}</small></td>
              <td>{[lead.city, lead.country].filter(Boolean).join(', ') || '–'}</td>
              <td><Badge status={lead.status} /></td>
              <td className="number">{lead.score ?? '–'}</td>
            </tr>))}
          </tbody>
        </table></div>
      ) : <Empty>{filtered ? <>No leads match. <Link href="/leads">Clear the filters</Link>.</> : 'No leads yet. Add a company, import a list, or search public map data.'}</Empty>}
      <Pager path="/leads" params={kept} page={page} hasMore={rows.length > SIZE} />
    </Page>
  );
}
