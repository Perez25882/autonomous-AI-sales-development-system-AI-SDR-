// Starts everything the app talks to. Real: PostgreSQL, Supabase's auth server,
// and the Python research service. Local stand-ins: the prospect's website, the
// map API, the email provider, and the model.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '../support/database.mjs';
import { startFakeResend, startServer } from '../support/servers.mjs';
import { DATABASE, FULL_CONFIG, GOTRUE, OWNER, PORTS, STRANGER, at } from './settings.mjs';
import { MAP_RESULTS, PAGES, modelAnswer } from './world.mjs';

await createDatabase(DATABASE);

// Supabase serves its auth server under /auth/v1.
await startServer(async ({ method, path, headers, raw }) => {
  const own = new Set(['host', 'content-length', 'connection']);
  const forwarded = Object.fromEntries(Object.entries(headers).filter(([name]) => !own.has(name)));
  const response = await fetch(GOTRUE + path.replace(/^\/auth\/v1/, ''), {
    method, headers: forwarded, body: ['GET', 'HEAD'].includes(method) ? undefined : raw, redirect: 'manual',
  });
  const location = response.headers.get('location');
  return { status: response.status, headers: location ? { location } : {}, body: (await response.text()) || ' ' };
}, PORTS.auth);

for (const user of [OWNER, STRANGER]) {
  const response = await fetch(`${GOTRUE}/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(user) });
  const body = await response.json();
  if (!response.ok && body.error_code !== 'user_already_exists') throw new Error(`Could not create ${user.email}: ${JSON.stringify(body)}`);
}

await startFakeResend(PORTS.resend);
await startServer(({ json }) => ({ body: modelAnswer(json) }), PORTS.model);
await startServer(({ path }) => {
  if (path.startsWith('/overpass')) return { body: MAP_RESULTS };
  const html = PAGES[path.split('?')[0]];
  return { status: html ? 200 : 404, headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: html ?? 'Not found' };
}, PORTS.website);

const research = spawn('uv', ['run', '--frozen', 'uvicorn', 'tests.local_app:app', '--host', '127.0.0.1', '--port', String(PORTS.research), '--log-level', 'warning'], {
  cwd: fileURLToPath(new URL('../../services/research/', import.meta.url)),
  env: { ...process.env, RESEARCH_API_KEY: FULL_CONFIG.RESEARCH_API_KEY, TEST_SITE_PORT: String(PORTS.website), OVERPASS_URL: `${at('website')}/overpass` },
  stdio: 'inherit',
});
const stop = () => { research.kill(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
research.on('exit', (code) => process.exit(code ?? 1));
