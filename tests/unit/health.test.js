import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/app/api/health/route.js';

const URL_VAR = 'NEXT_PUBLIC_SUPABASE_URL';
const KEY_VAR = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';

describe('GET /api/health', () => {
  beforeEach(() => {
    vi.stubEnv(URL_VAR, undefined);
    vi.stubEnv(KEY_VAR, undefined);
  });

  it('is healthy and reports integrations as not configured', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({
      status: 'ok',
      checks: { configuration: 'valid', supabase: 'not_configured', ai: 'not_configured' },
      time: expect.any(String),
    });
  });

  it('does not claim a connection it has not verified', async () => {
    vi.stubEnv(URL_VAR, 'https://example-ref.supabase.co');
    vi.stubEnv(KEY_VAR, 'sb_publishable_example');
    const body = await GET().json();
    expect(body.checks.supabase).toBe('configured_unverified');
  });

  it('returns 503 without revealing values or variable names', async () => {
    vi.stubEnv(URL_VAR, 'https://example-ref.supabase.co');
    vi.stubEnv(KEY_VAR, 'sb_secret_example');
    const response = GET();
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      status: 'misconfigured',
      checks: { configuration: 'invalid', supabase: 'unknown' },
    });
    expect(text).not.toMatch(/sb_secret|example-ref|NEXT_PUBLIC/);
  });
});
