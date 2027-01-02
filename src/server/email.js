import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { getConfig } from './config.js';

const TIMEOUT_MS = 15_000;
const WEBHOOK_TOLERANCE_SECONDS = 300;

/** The footer recipients see. Shown during approval and added when sending. */
export function emailFooter(owner, unsubscribeUrl) {
  const name = [owner.sender_name, owner.business_name].filter(Boolean).join(', ');
  return `--\n${name}\n${owner.sender_address}\n\nTo stop these emails: ${unsubscribeUrl}`;
}

/**
 * Sends one email. Never throws; `state` says what is known:
 * "sent", "failed" (certainly not sent), or "unknown" (it might have been).
 */
export async function sendEmail({ idempotencyKey, to, subject, text, replyTo, oneClickUrl, senderName }) {
  const { email } = getConfig();
  if (!email) return { state: 'failed', error: 'Email sending is not configured' };
  const safeName = senderName.replace(/["\\<>\r\n]/g, ' ').trim();
  let response;
  try {
    response = await fetch(`${email.url}/emails`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${email.key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        from: `"${safeName}" <${email.from}>`,
        to: [to],
        subject,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
        headers: { 'List-Unsubscribe': `<${oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    return { state: 'unknown', error: 'Resend did not answer' };
  }
  const body = await response.json().catch(() => null);
  if (response.ok) {
    return typeof body?.id === 'string' ? { state: 'sent', id: body.id } : { state: 'unknown', error: 'Resend answered without an email id' };
  }
  // 409 means this key was already used, so an earlier attempt may have worked.
  if (response.status >= 500 || response.status === 409) return { state: 'unknown', error: `Resend error (HTTP ${response.status})` };
  const reason = { 401: 'Resend refused the API key', 403: 'Resend refused the sender. Verify the sending domain', 429: 'Resend is limiting requests. Try again later' };
  return { state: 'failed', error: reason[response.status] ?? `Resend rejected the email (HTTP ${response.status})` };
}

/** Webhooks carry metadata only, so the text of a reply is fetched separately. */
export async function fetchReceivedEmail(id) {
  const { email } = getConfig();
  const response = await fetch(`${email.url}/emails/receiving/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${email.key}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`Could not read the received email (HTTP ${response.status})`);
  const data = z.object({
    from: z.string(), subject: z.string().nullish(), text: z.string().nullish(), html: z.string().nullish(),
  }).parse(await response.json());
  const text = data.text?.trim() || (data.html ?? '')
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<(br|\/p|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').trim();
  return { subject: (data.subject ?? '').slice(0, 500), body: text.slice(0, 20_000) || '(The email had no text)' };
}

/** Verifies a Svix signature, the scheme Resend uses, and returns the event or null. */
export function verifyWebhook(payload, headers, secret, now = Date.now()) {
  const id = headers.get('svix-id');
  const timestamp = headers.get('svix-timestamp');
  const signatures = headers.get('svix-signature');
  if (!id || !/^\d{1,12}$/.test(timestamp ?? '') || !signatures) return null;
  if (Math.abs(now / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return null;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest();
  // More than one signature is present while a secret is being rotated.
  const valid = signatures.split(' ').some((entry) => {
    const [version, value] = entry.split(',');
    const given = Buffer.from(value ?? '', 'base64');
    return version === 'v1' && given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!valid) return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
