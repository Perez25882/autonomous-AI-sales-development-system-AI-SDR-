import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { formatIssues, readEnv } from './src/lib/env.js';

// src/proxy.js adds the content security policy to pages, with a nonce for each
// request. Shared demos set a stricter one of their own.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];
// Demos may be framed by this app's own preview.
const framed = '/((?!api/demos/|demo/).*)';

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
    experimental: { serverActions: { bodySizeLimit: '1.5mb' } },
    async headers() {
      return [
        { source: '/:path*', headers: securityHeaders },
        { source: framed, headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
        { source: '/api/:path((?!demos/).*)', headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'; frame-ancestors 'none'" }] },
      ];
    },
  };
}
