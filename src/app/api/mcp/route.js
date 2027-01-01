import { after } from 'next/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { getConfig } from '../../../server/config.js';
import { hashToken } from '../../../server/crm.js';
import { serverSql } from '../../../server/db.js';
import { runJob } from '../../../server/jobs.js';
import { createMcpServer } from '../../../server/mcp.js';

export const maxDuration = 60;

const refuse = (status, message) => Response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message } }, { status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {} });

/** Stateless: each request carries its token and is checked from scratch. */
export async function POST(request) {
  const { core } = getConfig();
  if (!core) return refuse(503, 'Not configured');
  // Agents do not send Origin. A browser page from elsewhere has no business here.
  const origin = request.headers.get('origin');
  if (origin && origin !== core.appUrl) return refuse(403, 'Origin not allowed');
  const token = request.headers.get('authorization')?.match(/^Bearer (sdr_[\w-]{43})$/)?.[1];
  const [access] = token ? await serverSql()`select * from app.authenticate_mcp(${hashToken(token)})` : [];
  if (!access) return refuse(401, 'A valid token is required');
  const [{ allowed }] = await serverSql()`select app.hit_rate_limit(${`mcp:${access.token_id}`}, 60, 60) as allowed`;
  if (!allowed) return refuse(429, 'Too many requests');

  const server = createMcpServer({
    ownerId: access.owner_id, tokenId: access.token_id, canWrite: access.can_write,
    onJob: (id) => after(() => runJob(id).catch(() => {})),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
