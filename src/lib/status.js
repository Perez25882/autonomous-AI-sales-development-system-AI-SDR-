import { readEnv } from './env.js';

/**
 * Reports only what is actually known. Configured does not mean reachable:
 * nothing here contacts Supabase until the M1 connection check exists, and the
 * AI gateway has no adapter to configure until M5.
 * @param {Record<string, string | undefined>} source
 */
export function getSystemStatus(source) {
  const env = readEnv(source);

  if (!env.ok) {
    return {
      status: 'misconfigured',
      checks: { configuration: 'invalid', supabase: 'unknown', ai: 'not_configured' },
    };
  }

  return {
    status: 'ok',
    checks: {
      configuration: 'valid',
      supabase: env.config.supabase ? 'configured_unverified' : 'not_configured',
      ai: 'not_configured',
    },
  };
}
