import { getOwner } from '../../../../server/auth.js';
import { exportTrainingData } from '../../../../server/learning.js';
import { id as idSchema } from '../../../../server/schemas.js';

export async function GET(_request, { params }) {
  const owner = await getOwner();
  if (!owner) return new Response('Sign in first', { status: 401 });
  const id = idSchema.safeParse((await params).id);
  const file = id.success ? await exportTrainingData(owner.id, id.data) : null;
  if (!file) return new Response('Not found', { status: 404 });
  return new Response(file.body, { headers: { 'Content-Type': 'application/x-ndjson', 'Content-Disposition': `attachment; filename="${file.name}"`, 'Cache-Control': 'no-store' } });
}
