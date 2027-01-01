import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createServerClient } from '@supabase/ssr';
import { log } from '../lib/log.js';
import { getConfig } from './config.js';
import { serverSql, withOwner } from './db.js';

/** Session tokens stay in HTTP-only cookies. The browser never talks to Supabase. */
export async function authClient() {
  const { core } = getConfig();
  const store = await cookies();
  return createServerClient(core.supabaseUrl, core.supabaseKey, {
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: core.appUrl.startsWith('https:'), path: '/' },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (values) => {
        try {
          values.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Pages cannot set cookies; proxy.js has already refreshed the session.
        }
      },
    },
  });
}

/**
 * The signed-in owner, or null. Asks the auth server every time, so a revoked
 * session stops working at once. Three things must agree: a verified email, the
 * configured owner address, and the identity that first claimed the database.
 */
export const getOwner = cache(async () => {
  const { core } = getConfig();
  if (!core) return null;
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser().catch(() => ({ data: {} }));
  const user = data?.user;
  if (!user?.email_confirmed_at || user.email?.toLowerCase() !== core.ownerEmail) return null;
  const [{ allowed }] = await serverSql()`select app.claim_owner(${user.id}, ${user.email}) as allowed`;
  if (!allowed) {
    log('warn', 'owner_mismatch');
    return null;
  }
  return { id: user.id, email: user.email };
});

/** Use at the top of every private page and action. Layouts alone are not a check. */
export async function requireOwner() {
  const owner = await getOwner();
  if (!owner) redirect('/login');
  return owner;
}

/** A page's single read transaction. */
export async function read(work) {
  const owner = await requireOwner();
  return withOwner(owner.id, work);
}
