import { getConfig } from '../../../../server/config.js';
import { unsubscribe } from '../../../../server/outreach.js';
import { id } from '../../../../server/schemas.js';

/** One-click unsubscribe (RFC 8058): mail apps POST here without opening a page. */
export async function POST(_request, { params }) {
  const key = id.safeParse((await params).key);
  const done = getConfig().core && key.success && (await unsubscribe(key.data));
  return new Response(null, { status: done ? 200 : 404 });
}

export async function GET(request, { params }) {
  const { core } = getConfig();
  return Response.redirect(new URL(`/unsubscribe/${encodeURIComponent((await params).key)}`, core?.appUrl ?? request.url));
}
