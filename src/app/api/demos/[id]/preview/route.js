import { getOwner } from '../../../../../server/auth.js';
import { withOwner } from '../../../../../server/db.js';
import { DEMO_HEADERS } from '../../../../../server/demos.js';
import { id as idSchema } from '../../../../../server/schemas.js';

export async function GET(_request, { params }) {
  const owner = await getOwner();
  if (!owner) return new Response('Sign in first', { status: 401 });
  const id = idSchema.safeParse((await params).id);
  const [demo] = id.success ? await withOwner(owner.id, (sql) => sql`select html from app.demos where id = ${id.data}`) : [];
  return demo?.html ? new Response(demo.html, { headers: DEMO_HEADERS }) : new Response('Not found', { status: 404 });
}
