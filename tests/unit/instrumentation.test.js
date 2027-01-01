import { afterEach, describe, expect, it, vi } from 'vitest';
import { register } from '../../src/instrumentation.js';

const URL_VAR = 'NEXT_PUBLIC_SUPABASE_URL';
const KEY_VAR = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';

describe('startup configuration log', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is silent when configuration is valid', () => {
    vi.stubEnv(URL_VAR, undefined);
    vi.stubEnv(KEY_VAR, undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    register();
    expect(error).not.toHaveBeenCalled();
  });

  it('logs the variable to fix, but not its value', () => {
    vi.stubEnv(URL_VAR, 'https://example-ref.supabase.co');
    vi.stubEnv(KEY_VAR, 'sb_secret_example');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    register();
    expect(error).toHaveBeenCalledOnce();
    const line = error.mock.calls[0][0];
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      event: 'configuration_invalid',
    });
    expect(JSON.parse(line).issues.map(({ variable }) => variable)).toContain(KEY_VAR);
    expect(line).not.toMatch(/sb_secret_example|example-ref/);
  });
});
