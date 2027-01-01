import { getSystemStatus } from '../../../lib/status.js';

export const dynamic = 'force-dynamic';

/**
 * Public, so it reports states only. Variable names and fixes go to the server
 * log: telling anonymous callers that a key is exposed would invite its use.
 */
export function GET() {
  const { status, checks } = getSystemStatus(process.env);
  return Response.json(
    { status, checks, time: new Date().toISOString() },
    { status: status === 'ok' ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
