import { after } from 'next/server';
import { log } from '../../../../lib/log.js';
import { getConfig } from '../../../../server/config.js';
import { verifyWebhook } from '../../../../server/email.js';
import { runJob } from '../../../../server/jobs.js';
import { handleEmailEvent } from '../../../../server/outreach.js';

const MAX_BYTES = 256_000;

export async function POST(request) {
  const { core, email } = getConfig();
  if (!core || !email) return new Response(null, { status: 503 });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) return new Response(null, { status: 413 });
  const payload = await request.text();
  const event = payload.length <= MAX_BYTES && verifyWebhook(payload, request.headers, email.webhookSecret);
  if (!event) return new Response(null, { status: 401 });
  try {
    const { handled, jobId } = await handleEmailEvent(event);
    if (jobId) after(() => runJob(jobId).catch(() => {}));
    log('info', 'email_event', { type: event.type, handled });
    return new Response(null, { status: 200 });
  } catch (error) {
    // A failure status makes Resend deliver the event again later.
    log('error', 'email_event_failed', { type: event.type, error: error.constructor.name });
    return new Response(null, { status: 500 });
  }
}
