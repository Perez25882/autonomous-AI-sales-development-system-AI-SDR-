import { handleSchedule } from '@vercel/schedules';
import { log } from '../../../lib/log.js';
import { getConfig } from '../../../server/config.js';
import { runSchedule } from '../../../server/jobs.js';

export const maxDuration = 300;

const run = handleSchedule(async () => {
  if (!getConfig().core) return;
  log('info', 'schedule_finished', await runSchedule());
});

/**
 * The daily schedule on Vercel. vercel.json makes this a private function that
 * only Vercel's scheduler can call. Elsewhere it would be public, so it is off:
 * use /api/cron, which checks a secret.
 */
export async function POST(request) {
  return process.env.VERCEL === '1' ? run(request) : new Response(null, { status: 404 });
}
