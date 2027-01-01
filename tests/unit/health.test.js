import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/app/api/health/route.js';

const CORE = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example-ref.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
  // Nothing listens on port 1, so the connection is refused at once.
  DATABASE_URL: 'postgres://app_server:hidden-password@127.0.0.1:1/postgres',
  OWNER_EMAIL: 'owner@example.com',
  APP_URL: 'https://app.example',
};
const configure = (values) => Object.keys(CORE).forEach((name) => vi.stubEnv(name, values[name]));

describe('GET /api/health', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));

  it('says setup is required when nothing is configured', async () => {
    configure({});
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ status: 'setup_required', checks: { configuration: 'valid', database: 'not_configured' } });
  });

  it('returns 503 when the database cannot be reached, without saying where it is', async () => {
    configure(CORE);
    const response = await GET();
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text).checks.configuration).toBe('valid');
    expect(text).not.toMatch(/127\.0\.0\.1|hidden-password|example-ref/);
  });

  it('returns 503 without revealing values or variable names', async () => {
    configure({ ...CORE, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example' });
    const response = await GET();
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ status: 'misconfigured', checks: { configuration: 'invalid' } });
    expect(text).not.toMatch(/sb_secret|example-ref|NEXT_PUBLIC/);
  });
});
