import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { log } from '../lib/log.js';
import { requireOwner } from './auth.js';
import { describeDatabaseError, serverSql, withOwner } from './db.js';
import { UserError } from './errors.js';

/** Form values as plain data. Names ending in [] collect every checked value. */
export function formValues(form) {
  const values = {};
  for (const key of new Set(form.keys())) {
    if (key.startsWith('$')) continue;
    if (key.endsWith('[]')) values[key.slice(0, -2)] = form.getAll(key).filter(Boolean);
    else {
      const value = form.get(key);
      values[key] = value === 'on' ? true : value;
    }
  }
  return values;
}

/**
 * Builds a server action: checks the owner, validates input, runs `work`, and
 * turns the result into a state the form can show. Next.js itself rejects
 * requests from other origins.
 *
 * `work` returns a message, or { message, redirect, ...extra }.
 */
export function ownerAction(schema, work) {
  return async (_state, form) => {
    const owner = await requireOwner();
    const [{ allowed }] = await serverSql()`select app.hit_rate_limit(${`action:${owner.id}`}, 120, 60) as allowed`;
    if (!allowed) return { ok: false, message: 'Too many requests. Wait a minute and try again.' };
    const values = formValues(form);
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      const errors = {};
      for (const issue of parsed.error.issues) errors[issue.path[0] ?? ''] ??= issue.message;
      return { ok: false, message: Object.values(errors)[0], errors, values };
    }
    try {
      const result = await work(parsed.data, { owner, transaction: (run) => withOwner(owner.id, run) });
      revalidatePath('/', 'layout');
      if (result?.redirect) redirect(result.redirect);
      return { ok: true, message: 'Saved', ...(typeof result === 'string' ? { message: result } : result) };
    } catch (error) {
      unstable_rethrow(error);
      const message = error instanceof UserError ? error.message : describeDatabaseError(error);
      if (message) return { ok: false, message, values };
      log('error', 'action_failed', { type: error.constructor.name, code: error.code });
      return { ok: false, message: 'That did not work, and nothing was changed. Try again.', values };
    }
  };
}
