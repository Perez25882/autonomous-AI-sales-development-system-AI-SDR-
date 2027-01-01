import { readEnv } from './env.js';

/**
 * What the configuration alone can tell. "configured" never means "working":
 * live checks are made by the health endpoint and the Integrations page.
 * @param {Record<string, string | undefined>} source
 */
export function getSystemStatus(source) {
  const env = readEnv(source);
  if (!env.ok) return { configured: false, status: 'misconfigured', checks: { configuration: 'invalid', database: 'unknown' } };
  return env.config.core
    ? { configured: true, status: 'ok', checks: { configuration: 'valid', database: 'unknown' } }
    : { configured: false, status: 'setup_required', checks: { configuration: 'valid', database: 'not_configured' } };
}
