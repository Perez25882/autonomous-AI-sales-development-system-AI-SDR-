import { z } from 'zod';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** Dashboards and .env files commonly leave unset variables as empty strings. */
const optional = (check, message) =>
  z
    .preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.string().trim().optional(),
    )
    .refine((value) => value === undefined || check(value), { message });

const text = () => optional(() => true, '');

function isSafeUrl(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
}
const serviceUrl = () =>
  optional(
    isSafeUrl,
    'must be an https:// URL without credentials (http:// is allowed for localhost only)',
  );

const secret = (length) =>
  optional((value) => value.length >= length, `must be at least ${length} characters`);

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

/** The runtime connection must be the restricted role, never an administrator. */
function isRuntimeDatabaseUrl(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    ['postgres:', 'postgresql:'].includes(url.protocol) &&
    (url.username === 'app_server' || url.username.startsWith('app_server.'))
  );
}

// Each group is set completely or not at all. A half-configured integration is
// always a mistake, so it is an error and not a silently disabled feature.
const GROUPS = {
  core: [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'DATABASE_URL',
    'OWNER_EMAIL',
    'APP_URL',
  ],
  research: ['RESEARCH_SERVICE_URL', 'RESEARCH_API_KEY'],
  email: ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'RESEND_WEBHOOK_SECRET'],
};

// Messages must name the variable and the fix, and must never include the value.
const envSchema = z
  .object({
    NEXT_PUBLIC_SUPABASE_URL: serviceUrl(),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optional(
      (value) => !isPrivilegedKey(value),
      'contains a secret or service_role key, which would be exposed to browsers; ' +
        'use the publishable key and rotate the exposed one',
    ),
    DATABASE_URL: optional(
      isRuntimeDatabaseUrl,
      'must be a postgres:// URL for the app_server role, not an administrator',
    ),
    OWNER_EMAIL: optional((value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), 'must be one email address'),
    APP_URL: optional(
      (value) => isSafeUrl(value) && new URL(value).pathname === '/',
      'must be the https:// address of this app, without a path',
    ),
    RESEARCH_SERVICE_URL: serviceUrl(),
    RESEARCH_API_KEY: secret(32),
    RESEND_API_KEY: text(),
    RESEND_FROM_EMAIL: optional((value) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(value), 'must be one email address'),
    RESEND_WEBHOOK_SECRET: optional((value) => value.startsWith('whsec_'), 'must start with whsec_'),
    RESEND_INBOUND_DOMAIN: optional((value) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value), 'must be a domain name'),
    RESEND_API_URL: serviceUrl(),
    OPENROUTER_API_KEY: text(),
    GROQ_API_KEY: text(),
    OLLAMA_BASE_URL: serviceUrl(),
    CRON_SECRET: secret(32),
  })
  .superRefine((env, ctx) => {
    const require = (missing, present) =>
      ctx.addIssue({
        code: 'custom',
        path: [missing],
        message: `is required when ${present} is set; set all of a group or none`,
      });
    for (const names of Object.values(GROUPS)) {
      const present = names.find((name) => env[name]);
      if (present) names.filter((name) => !env[name]).forEach((name) => require(name, present));
    }
    if (env.RESEND_INBOUND_DOMAIN && !env.RESEND_API_KEY) require('RESEND_API_KEY', 'RESEND_INBOUND_DOMAIN');
  });

function toConfig(env) {
  return {
    core: env.DATABASE_URL
      ? {
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          supabaseKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
          ownerEmail: env.OWNER_EMAIL.toLowerCase(),
          appUrl: new URL(env.APP_URL).origin,
        }
      : null,
    research: env.RESEARCH_API_KEY ? { url: env.RESEARCH_SERVICE_URL, key: env.RESEARCH_API_KEY } : null,
    email: env.RESEND_API_KEY
      ? {
          key: env.RESEND_API_KEY,
          from: env.RESEND_FROM_EMAIL,
          webhookSecret: env.RESEND_WEBHOOK_SECRET,
          inboundDomain: env.RESEND_INBOUND_DOMAIN ?? null,
          url: env.RESEND_API_URL ?? 'https://api.resend.com',
        }
      : null,
    ai: {
      openrouter: env.OPENROUTER_API_KEY
        ? { url: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY }
        : null,
      groq: env.GROQ_API_KEY ? { url: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY } : null,
      ollama: env.OLLAMA_BASE_URL ? { url: `${env.OLLAMA_BASE_URL.replace(/\/$/, '')}/v1`, key: null } : null,
    },
    cronSecret: env.CRON_SECRET ?? null,
  };
}

/**
 * Validates configuration without throwing, so callers can report a truthful state.
 * @param {Record<string, string | undefined>} source
 */
export function readEnv(source) {
  const result = envSchema.safeParse(source);
  if (result.success) return { ok: true, config: toConfig(result.data) };
  const issues = result.error.issues.map(({ path, message }) => ({ variable: path.join('.'), message }));
  return { ok: false, issues };
}

/** @param {{ variable: string, message: string }[]} issues */
export function formatIssues(issues) {
  const lines = issues.map(({ variable, message }) => `  - ${variable} ${message}`);
  return ['Invalid environment configuration:', ...lines, 'See .env.example.'].join('\n');
}
