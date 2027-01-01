import { WEBHOOK_SECRET } from '../support/servers.mjs';

export const PORTS = { app: 3100, misconfigured: 3101, unconfigured: 3102, resend: 3104, website: 3105, research: 3106, model: 3107, auth: 54331 };
export const at = (name) => `http://127.0.0.1:${PORTS[name]}`;
export const GOTRUE = process.env.TEST_AUTH_URL ?? 'http://127.0.0.1:54330';
export const JWT_SECRET = 'local-development-only-secret-of-sufficient-length';
export const DATABASE = 'test_browser';
export const OWNER = { email: 'owner@example.com', password: 'correct horse battery staple' };
export const STRANGER = { email: 'stranger@example.com', password: 'another long password here' };
export const CRON_SECRET = 'c'.repeat(40);
const RESEARCH_API_KEY = 'r'.repeat(40);

const database = new URL(process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://127.0.0.1:54329');
database.username = 'app_server';
database.password = 'app_server';
database.pathname = `/${DATABASE}`;

/** Every variable is set, so a developer's .env.local cannot change the results. */
export const NO_CONFIG = Object.fromEntries([
  'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'DATABASE_URL', 'OWNER_EMAIL', 'APP_URL',
  'RESEARCH_SERVICE_URL', 'RESEARCH_API_KEY', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'RESEND_WEBHOOK_SECRET',
  'RESEND_INBOUND_DOMAIN', 'RESEND_API_URL', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'OLLAMA_BASE_URL', 'CRON_SECRET',
].map((name) => [name, '']));

export const FULL_CONFIG = {
  ...NO_CONFIG,
  NEXT_PUBLIC_SUPABASE_URL: at('auth'),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local',
  DATABASE_URL: database.href,
  OWNER_EMAIL: OWNER.email,
  APP_URL: at('app'),
  RESEARCH_SERVICE_URL: at('research'),
  RESEARCH_API_KEY,
  RESEND_API_KEY: 're_test',
  RESEND_FROM_EMAIL: 'hello@sender.example',
  RESEND_WEBHOOK_SECRET: WEBHOOK_SECRET,
  RESEND_API_URL: at('resend'),
  RESEND_INBOUND_DOMAIN: 'replies.example',
  OLLAMA_BASE_URL: at('model'),
  CRON_SECRET,
};
