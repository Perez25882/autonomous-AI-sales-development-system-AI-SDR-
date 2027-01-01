import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

/** Starts a local HTTP server. `handler` returns { status, body } for each request. */
export async function startServer(handler, port = 0) {
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const answer = await handler({
      method: request.method, path: request.url, headers: request.headers, raw,
      json: raw.startsWith('{') ? JSON.parse(raw) : null,
    });
    if (answer === 'hang') return;
    response.writeHead(answer.status ?? 200, { 'Content-Type': 'application/json', ...answer.headers });
    response.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {}));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

/** Imitates Resend's documented contract, including its idempotency rules. */
export async function startFakeResend(port = 0) {
  const state = { sent: [], received: new Map(), keys: new Map(), next: null };
  const server = await startServer(({ method, path, headers, json, raw }) => {
    if (path === '/_sent') return { body: state.sent };
    if (method === 'POST' && path === '/_received') {
      state.received.set(json.id, json);
      return { body: {} };
    }
    if (headers.authorization !== 'Bearer re_test') return { status: 401, body: { name: 'restricted_api_key' } };
    if (method === 'POST' && path === '/emails') {
      const forced = state.next;
      state.next = null;
      if (forced?.before) return forced.before;
      const key = headers['idempotency-key'];
      const earlier = state.keys.get(key);
      if (earlier && earlier.raw !== raw) return { status: 409, body: { name: 'invalid_idempotent_request' } };
      const id = earlier?.id ?? `email-${state.sent.length + 1}`;
      if (!earlier) {
        state.keys.set(key, { id, raw });
        state.sent.push({ id, key, ...json });
      }
      return forced?.after ?? { body: { id } };
    }
    const received = path.match(/^\/emails\/receiving\/(.+)$/);
    if (received && state.received.has(received[1])) return { body: state.received.get(received[1]) };
    return { status: 404, body: {} };
  }, port);
  return { ...server, state };
}

export const WEBHOOK_SECRET = `whsec_${Buffer.from('local-test-webhook-secret').toString('base64')}`;

export function signWebhook(event, { secret = WEBHOOK_SECRET, at = Math.floor(Date.now() / 1000), id = 'msg_1' } = {}) {
  const payload = JSON.stringify(event);
  const key = Buffer.from(secret.replace('whsec_', ''), 'base64');
  const signature = createHmac('sha256', key).update(`${id}.${at}.${payload}`).digest('base64');
  return { payload, headers: { 'svix-id': id, 'svix-timestamp': String(at), 'svix-signature': `v1,${signature}` } };
}
