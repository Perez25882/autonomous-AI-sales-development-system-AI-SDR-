import { readEnv } from './lib/env.js';
import { log } from './lib/log.js';

/** Runs once at server start, so operators see which variable to fix. */
export function register() {
  const env = readEnv(process.env);
  if (!env.ok) log('error', 'configuration_invalid', { issues: env.issues });
}
