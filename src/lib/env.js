import { z } from 'zod';

const URL_VAR = 'NEXT_PUBLIC_SUPABASE_URL';
const KEY_VAR = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** Dashboards and .env files commonly leave unset variables as empty strings. */
const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().optional(),
);

function isSafeSupabaseUrl(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
}

/** Detects Supabase keys that bypass row-level security and must stay server-side. */
function isPrivilegedKey(value) {
  if (value.startsWith('sb_secret_')) return true;
  const payload = value.split('.')[1];
  if (!payload) return false;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))?.role === 'service_role';
  } catch {
    return false;
  }
}

// Messages must name the variable and the fix, and must never include the value.
const envSchema = z
  .object({
    [URL_VAR]: optionalString.refine((value) => value === undefined || isSafeSupabaseUrl(value), {
      message: 'must be an https:// URL without credentials (http:// is allowed for localhost only)',
    }),
    [KEY_VAR]: optionalString.refine((value) => value === undefined || !isPrivilegedKey(value), {
      message:
        'contains a secret or service_role key, which would be exposed to browsers; ' +
        'use the publishable key and rotate the exposed one',
    }),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env[URL_VAR]) === Boolean(env[KEY_VAR])) return;
    const [missing, present] = env[URL_VAR] ? [KEY_VAR, URL_VAR] : [URL_VAR, KEY_VAR];
    ctx.addIssue({
      code: 'custom',
      path: [missing],
      message: `is required when ${present} is set; set both or neither`,
    });
  });

/**
 * Validates configuration without throwing, so callers can report a truthful state.
 * @param {Record<string, string | undefined>} source
 */
export function readEnv(source) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map(({ path, message }) => ({
      variable: path.join('.'),
      message,
    }));
    return { ok: false, issues };
  }

  const url = result.data[URL_VAR];
  return {
    ok: true,
    config: { supabase: url ? { url, publishableKey: result.data[KEY_VAR] } : null },
  };
}

/** @param {{ variable: string, message: string }[]} issues */
export function formatIssues(issues) {
  const lines = issues.map(({ variable, message }) => `  - ${variable} ${message}`);
  return ['Invalid environment configuration:', ...lines, 'See .env.example.'].join('\n');
}
