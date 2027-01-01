import { createHash } from 'node:crypto';
import { getConfig } from '../../../server/config.js';
import { serverSql } from '../../../server/db.js';
import { DEMO_HEADERS, findSharedDemo } from '../../../server/demos.js';

export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  const { token } = await params;
  const gone = new Response('This link is not valid or has expired.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!getConfig().core) return gone;
  const caller = createHash('sha256').update(request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').digest('hex');
  const [{ allowed }] = await serverSql()`select app.hit_rate_limit(${`demo:${caller}`}, 60, 60) as allowed`;
  if (!allowed) return new Response('Too many requests', { status: 429 });
  const html = await findSharedDemo(token);
  return html ? new Response(html, { headers: DEMO_HEADERS }) : gone;
}
