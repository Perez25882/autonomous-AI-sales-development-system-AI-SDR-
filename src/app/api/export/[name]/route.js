import { toCsv } from '../../../../lib/csv.js';
import { getOwner } from '../../../../server/auth.js';
import { EXPORT_NAMES, exportRows } from '../../../../server/crm.js';

export async function GET(_request, { params }) {
  const owner = await getOwner();
  if (!owner) return new Response('Sign in first', { status: 401 });
  const { name } = await params;
  if (!EXPORT_NAMES.includes(name)) return new Response('Not found', { status: 404 });
  const body = toCsv(await exportRows(owner.id, name));
  return new Response(`\uFEFF${body}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'no-store' } });
}
