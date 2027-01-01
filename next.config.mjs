import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { formatIssues, readEnv } from './src/lib/env.js';

const securityHeaders = [
  // Script and style sources are not restricted yet: that needs per-request
  // nonces, which belong with the authenticated app in M1.
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

export default function config(phase) {
  if (phase === PHASE_PRODUCTION_BUILD) {
    // NEXT_PUBLIC_ values can be inlined into browser bundles at build time, so
    // a bad value has to stop the build rather than surface after deployment.
    const env = readEnv(process.env);
    if (!env.ok) throw new Error(formatIssues(env.issues));
  }

  return {
    poweredByHeader: false,
    reactStrictMode: true,
    async headers() {
      return [{ source: '/:path*', headers: securityHeaders }];
    },
  };
}
