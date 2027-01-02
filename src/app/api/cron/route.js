import { createHash, timingSafeEqual } from 'node:crypto';
import { log } from '../../../lib/log.js';
import { getConfig } from '../../../server/config.js';
import { runSchedule } from '../../../server/jobs.js';

export const maxDuration = 300;

const digest = (value) => createHash('sha256').update(value).digest();

/** Runs upkeep for a scheduler outside Vercel. It can prepare drafts, and cannot send. */
export async function POST(request) {
  const { core, cronSecret } = getConfig();
  if (!core || !cronSecret) return new Response(null, { status: 503 });
  const given = request.headers.get('authorization') ?? '';
  if (!timingSafeEqual(digest(given), digest(`Bearer ${cronSecret}`))) return new Response(null, { status: 401 });
  const result = await runSchedule();
  log('info', 'schedule_finished', result);
  return Response.json(result);
}
export const GET = POST;
