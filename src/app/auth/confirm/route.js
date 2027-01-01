import { NextResponse } from 'next/server';
import { authClient, getOwner } from '../../../server/auth.js';
import { getConfig } from '../../../server/config.js';

/** Target of the sign-in email. Accepts Supabase's code or token-hash link. */
export async function GET(request) {
  const { core } = getConfig();
  if (!core) return new Response('Not configured', { status: 503 });
  const params = request.nextUrl.searchParams;
  const supabase = await authClient();
  const code = params.get('code');
  const hash = params.get('token_hash');
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : hash ? await supabase.auth.verifyOtp({ type: 'email', token_hash: hash }) : { error: true };
  // Always a fixed address, so the link cannot be used to redirect elsewhere.
  const destination = !error && (await getOwner()) ? '/' : '/login?failed=1';
  if (destination !== '/') await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  return NextResponse.redirect(new URL(destination, core.appUrl));
}
