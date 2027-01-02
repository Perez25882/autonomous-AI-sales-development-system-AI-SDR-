import { z } from 'zod';
import { getConfig } from './config.js';
import { PermanentError } from './errors.js';

const httpUrl = z.string().max(4000).regex(/^https?:\/\//);
const evidence = z.object({
  kind: z.enum(['fact', 'problem']),
  category: z.string().min(1).max(60),
  claim: z.string().min(1).max(500),
  excerpt: z.string().min(1).max(1000),
  source_url: httpUrl,
  severity: z.int().min(0).max(3),
  confidence: z.number().min(0).max(1),
  retrieved_at: z.iso.datetime({ offset: true }),
});
const researchResult = z.object({
  status: z.enum(['complete', 'partial']),
  final_url: httpUrl,
  http_status: z.int(),
  pages: z.array(z.object({ url: z.string(), status: z.int().optional(), failure: z.string().optional() })).max(10),
  retrieved_at: z.iso.datetime({ offset: true }),
  evidence: z.array(evidence).max(100),
  contacts: z.array(z.object({ channel: z.enum(['email', 'phone']), address: z.string().min(3).max(300), source_url: httpUrl })).max(10),
});
const discoverResult = z.object({
  results: z.array(z.object({
    name: z.string().min(1).max(300),
    website: z.string().nullable(),
    industry: z.string(),
    city: z.string(),
    country: z.string(),
    external_id: z.string(),
    source_url: httpUrl,
    attribution: z.string(),
  })).max(50),
});

async function call(path, body, schema) {
  const service = getConfig().research;
  if (!service) throw new PermanentError('The research service is not configured');
  let response;
  try {
    response = await fetch(new URL(path, service.url), {
      method: 'POST',
      headers: { Authorization: `Bearer ${service.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      // A sleeping free instance can take about a minute to wake.
      signal: AbortSignal.timeout(120_000),
      redirect: 'error',
    });
  } catch {
    throw new Error('The research service did not respond. It may be starting up');
  }
  if (response.status === 422) {
    const { failure } = await response.json().catch(() => ({}));
    return { failure: typeof failure === 'string' ? failure.slice(0, 500) : 'The request was not accepted' };
  }
  if (response.status === 401) throw new PermanentError('The research service refused the key');
  if (!response.ok) throw new Error(`The research service failed (HTTP ${response.status})`);
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new PermanentError('The research service returned an unexpected answer');
  return parsed.data;
}

export const requestResearch = (url) => call('/research', { url }, researchResult);
export const requestDiscovery = (input) => call('/discover', input, discoverResult);

export async function checkResearchService() {
  const service = getConfig().research;
  if (!service) return { ok: false, detail: 'Not configured' };
  try {
    const response = await fetch(new URL('/health', service.url), { signal: AbortSignal.timeout(8000) });
    return response.ok ? { ok: true, detail: 'Connected' } : { ok: false, detail: `Unhealthy (HTTP ${response.status})` };
  } catch {
    return { ok: false, detail: 'No answer. A free instance may be asleep; try again in a minute' };
  }
}
