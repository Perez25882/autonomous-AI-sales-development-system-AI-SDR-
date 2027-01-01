import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import { getConfig } from './server/config.js';

/** Sets a per-request script policy and keeps the session cookie fresh. */
export async function proxy(request) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const development = process.env.NODE_ENV === 'development';
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  request.headers.set('x-nonce', nonce);
  request.headers.set('Content-Security-Policy', policy);

  let response = NextResponse.next({ request });
  const { core } = getConfig();
  if (core && request.cookies.getAll().some(({ name }) => name.startsWith('sb-'))) {
    const supabase = createServerClient(core.supabaseUrl, core.supabaseKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookies, headers) => {
          cookies.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          Object.entries(headers ?? {}).forEach(([name, value]) => response.headers.set(name, value));
        },
      },
    });
    // Refreshes an expiring token. Pages still check the user themselves.
    await supabase.auth.getUser().catch(() => null);
  }
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  // API routes and shared demo pages set their own policy.
  matcher: ['/((?!api/|demo/|_next/static|_next/image|favicon.ico).*)'],
};
