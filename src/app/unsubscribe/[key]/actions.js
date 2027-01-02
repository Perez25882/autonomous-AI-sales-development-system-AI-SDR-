'use server';

import { id } from '../../../server/schemas.js';
import { getConfig } from '../../../server/config.js';
import { unsubscribe } from '../../../server/outreach.js';

export async function confirmUnsubscribe(_state, form) {
  const key = id.safeParse(form.get('key'));
  const done = getConfig().core && key.success && (await unsubscribe(key.data));
  return done
    ? { ok: true, message: 'Done. You will not be emailed again.' }
    : { ok: false, message: 'This link is not valid. Reply to the email with “stop” instead.' };
}
