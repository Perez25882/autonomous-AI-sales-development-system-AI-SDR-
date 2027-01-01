import { readEnv } from '../lib/env.js';

const EMPTY = {
  core: null,
  research: null,
  email: null,
  ai: { openrouter: null, groq: null, ollama: null },
  cronSecret: null,
};

/** An invalid configuration disables every integration instead of half-working. */
export function getConfig() {
  const env = readEnv(process.env);
  return env.ok ? env.config : EMPTY;
}
