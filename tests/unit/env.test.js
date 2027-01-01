import { describe, expect, it } from 'vitest';
import { formatIssues, readEnv } from '../../src/lib/env.js';

const URL_VAR = 'NEXT_PUBLIC_SUPABASE_URL';
const KEY_VAR = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
const url = 'https://example-ref.supabase.co';
const key = 'sb_publishable_example';

/** Builds an unsigned, fake JWT at runtime so no token-shaped string is committed. */
function fakeJwt(payload) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none' })}.${encode(payload)}.signature`;
}

describe('readEnv', () => {
  it('accepts no configuration', () => {
    expect(readEnv({})).toEqual({ ok: true, config: { supabase: null } });
  });

  it('treats blank values as unset', () => {
    expect(readEnv({ [URL_VAR]: '', [KEY_VAR]: '  ' })).toEqual({
      ok: true,
      config: { supabase: null },
    });
  });

  it('accepts a complete pair and trims it', () => {
    expect(readEnv({ [URL_VAR]: ` ${url} `, [KEY_VAR]: key })).toEqual({
      ok: true,
      config: { supabase: { url, publishableKey: key } },
    });
  });

  it.each(['http://localhost:54321', 'http://127.0.0.1:54321'])('accepts local URL %s', (local) => {
    expect(readEnv({ [URL_VAR]: local, [KEY_VAR]: key }).ok).toBe(true);
  });

  it('accepts a legacy anon key', () => {
    expect(readEnv({ [URL_VAR]: url, [KEY_VAR]: fakeJwt({ role: 'anon' }) }).ok).toBe(true);
  });

  it.each([
    [{ [URL_VAR]: url }, KEY_VAR],
    [{ [KEY_VAR]: key }, URL_VAR],
  ])('names the missing half of a partial pair', (source, missing) => {
    const result = readEnv(source);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.variable)).toEqual([missing]);
    expect(result.issues[0].message).toContain('set both or neither');
  });

  it.each([
    'not-a-url',
    'http://example.com',
    'http://localhost.example.com',
    'ftp://example.com',
    'javascript:alert(1)',
    'https://user:hunter2@example.com',
  ])('rejects unsafe URL %s without echoing it', (bad) => {
    const result = readEnv({ [URL_VAR]: bad, [KEY_VAR]: key });
    expect(result.ok).toBe(false);
    expect(result.issues[0].variable).toBe(URL_VAR);
    expect(formatIssues(result.issues)).not.toContain(bad);
  });

  it.each([
    ['secret key', 'sb_secret_example'],
    ['service_role JWT', fakeJwt({ role: 'service_role' })],
  ])('rejects a %s in the public variable without echoing it', (_label, privileged) => {
    const result = readEnv({ [URL_VAR]: url, [KEY_VAR]: privileged });
    expect(result.ok).toBe(false);
    expect(result.issues[0].variable).toBe(KEY_VAR);
    expect(formatIssues(result.issues)).not.toContain(privileged);
  });
});
