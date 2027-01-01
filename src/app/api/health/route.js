import { getSystemStatus } from '../../../lib/status.js';
import { serverSql } from '../../../server/db.js';

export const dynamic = 'force-dynamic';

async function databaseAnswers() {
  let timer;
  try {
    await Promise.race([
      serverSql()`select 1`,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 5000); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Public, so it reports states only. Variable names and fixes go to the server
 * log: telling anonymous callers that a key is exposed would invite its use.
 */
export async function GET() {
  const { configured, status, checks } = getSystemStatus(process.env);
  const reachable = configured ? await databaseAnswers() : null;
  const body = configured
    ? { status: reachable ? 'ok' : 'unavailable', checks: { ...checks, database: reachable ? 'connected' : 'unreachable' } }
    : { status, checks };
  return Response.json(
    { ...body, time: new Date().toISOString() },
    { status: body.status === 'ok' || body.status === 'setup_required' ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
