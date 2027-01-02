import { describe, expect, it } from 'vitest';
import { formatIssues, readEnv } from '../../src/lib/env.js';

/** Builds an unsigned, fake JWT at runtime so no token-shaped string is committed. */
function fakeJwt(payload) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none' })}.${encode(payload)}.signature`;
}

const core = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example-ref.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
  DATABASE_URL: 'postgres://app_server.example-ref:password@db.example:6543/postgres',
  OWNER_EMAIL: 'Owner@Example.com',
  APP_URL: 'https://app.example',
};
const research = { RESEARCH_SERVICE_URL: 'https://research.example', RESEARCH_API_KEY: 'r'.repeat(32) };
const email = { RESEND_API_KEY: 're_example', RESEND_FROM_EMAIL: 'hello@mail.example', RESEND_WEBHOOK_SECRET: 'whsec_ZXhhbXBsZQ==' };
const variables = (source) => readEnv(source).issues.map((issue) => issue.variable);

describe('readEnv', () => {
  it.each([[{}], [{ DATABASE_URL: '', OWNER_EMAIL: '  ' }]])('treats missing and blank values as not configured', (source) => {
    const { ok, config } = readEnv(source);
    expect(ok).toBe(true);
    expect(config).toMatchObject({ core: null, research: null, email: null, cronSecret: null });
  });

  it('accepts a full configuration and normalises it', () => {
    const { ok, config } = readEnv({ ...core, ...research, ...email, OPENROUTER_API_KEY: 'x', OLLAMA_BASE_URL: 'http://127.0.0.1:11434/' });
    expect(ok).toBe(true);
    expect(config.core).toMatchObject({ ownerEmail: 'owner@example.com', appUrl: 'https://app.example' });
    expect(config.ai.ollama.url).toBe('http://127.0.0.1:11434/v1');
    expect(config.ai.groq).toBeNull();
    expect(config.email.url).toBe('https://api.resend.com');
  });

  it.each([
    ['core', core], ['research', research], ['email', email],
  ])('names every missing variable of a half-set %s group', (_name, group) => {
    const [first, ...rest] = Object.keys(group);
    expect(variables({ [first]: group[first] })).toEqual(rest);
  });

  it.each(['http://localhost:54331', 'http://127.0.0.1:54331'])('accepts local URL %s', (local) => {
    expect(readEnv({ ...core, NEXT_PUBLIC_SUPABASE_URL: local }).ok).toBe(true);
  });

  it.each([
    ['NEXT_PUBLIC_SUPABASE_URL', 'not-a-url'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'http://example.com'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'http://localhost.example.com'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'javascript:alert(1)'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://user:hunter2@example.com'],
    ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_example'],
    ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', fakeJwt({ role: 'service_role' })],
    ['DATABASE_URL', 'postgres://postgres:hunter2@db.example/postgres'],
    ['DATABASE_URL', 'mysql://app_server:hunter2@db.example/x'],
    ['OWNER_EMAIL', 'two@example.com, three@example.com'],
    ['APP_URL', 'https://app.example/path'],
  ])('rejects %s = %s without echoing the value', (name, bad) => {
    const result = readEnv({ ...core, [name]: bad });
    expect(result.ok).toBe(false);
    expect(result.issues[0].variable).toBe(name);
    expect(formatIssues(result.issues)).not.toContain(bad);
  });

  it('accepts a legacy anon key', () => {
    expect(readEnv({ ...core, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fakeJwt({ role: 'anon' }) }).ok).toBe(true);
  });

  it('rejects weak shared secrets and an inbound domain without email', () => {
    expect(variables({ CRON_SECRET: 'short' })).toEqual(['CRON_SECRET']);
    expect(variables({ ...research, RESEARCH_API_KEY: 'short' })).toEqual(['RESEARCH_API_KEY']);
    expect(variables({ RESEND_INBOUND_DOMAIN: 'reply.example.com' })).toEqual(['RESEND_API_KEY']);
  });
});
