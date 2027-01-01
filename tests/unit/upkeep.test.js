import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '../../src/app/api/upkeep/route.js';

const call = (headers = {}) => POST(new Request('https://app.example.com/api/upkeep', { method: 'POST', headers }));
afterEach(() => vi.unstubAllEnvs());

it('does not exist outside Vercel, where nothing keeps it private', async () => {
  vi.stubEnv('VERCEL', '');
  expect((await call()).status).toBe(404);
});

it('refuses anything that is not a schedule run', async () => {
  vi.stubEnv('VERCEL', '1');
  expect((await call()).status).toBe(400);
});
