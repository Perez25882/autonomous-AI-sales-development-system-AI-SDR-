import { z } from 'zod';
import { log } from '../../lib/log.js';
import { getConfig } from '../config.js';
import { serverSql, withOwner } from '../db.js';
import { PROMPTS } from './prompts.js';

/** Requests per minute, kept at or below each provider's published free limits. */
const PROVIDERS = {
  openrouter: { name: 'OpenRouter', perMinute: 15 },
  groq: { name: 'Groq', perMinute: 25 },
  ollama: { name: 'Ollama', perMinute: 120 },
};
export const PROVIDER_NAMES = Object.fromEntries(Object.entries(PROVIDERS).map(([id, { name }]) => [id, name]));

const TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 2;
const MAX_RESPONSE_BYTES = 200_000;

export function configuredProviders() {
  return Object.entries(getConfig().ai).filter(([, provider]) => provider).map(([id]) => id);
}

/** Characters per token varies; three is cautious for English. */
const estimateTokens = (text) => Math.ceil(text.length / 3);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseJson(text) {
  // Some open models wrap JSON in reasoning tags or a code fence.
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```(?:json)?|```\s*$/g, '').trim();
  return JSON.parse(clean);
}

/** One HTTP call to an OpenAI-compatible chat endpoint. Never throws. */
async function request(provider, body) {
  try {
    const response = await fetch(`${provider.url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    if (response.status === 429) return { status: 'rate_limited' };
    if (!response.ok) return { status: 'error', detail: `HTTP ${response.status}`, retry: response.status >= 500 };
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) return { status: 'error', detail: 'Response too large' };
    const data = JSON.parse(text);
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return { status: 'invalid_output', detail: 'No content', tokens: data.usage?.total_tokens };
    return { status: 'ok', content, tokens: data.usage?.total_tokens };
  } catch (error) {
    if (error.name === 'TimeoutError') return { status: 'timeout' };
    return { status: 'error', detail: 'Provider unreachable or unreadable', retry: true };
  }
}

/**
 * The model the owner promoted for a task, if its provider is configured and it
 * passed with the prompt in use today. Editing a prompt therefore switches the
 * task back to its deterministic version until the model is evaluated again.
 */
export async function activeModel(ownerId, task) {
  const [model] = await withOwner(ownerId, (sql) => sql`
    select m.* from app.models m where m.task = ${task} and m.status = 'active'
      and (select e.passed and e.prompt_version = ${PROMPTS[task].version} from app.evaluations e
           where e.model_id = m.id order by e.created_at desc limit 1)`);
  return model && getConfig().ai[model.provider] ? model : null;
}

/**
 * Runs one structured task. Every attempt reserves its worst-case tokens first,
 * so the daily limit holds however many calls run at once.
 *
 * `check` returns a list of problems with otherwise well-formed output. Output
 * that fails it is rejected exactly like malformed output.
 *
 * @returns {Promise<{ok: true, data: object, model: object, promptVersion: string} | {ok: false, reason: string}>}
 */
export async function generate(ownerId, { task, input, model, check = () => [] }) {
  const chosen = model ?? (await activeModel(ownerId, task));
  if (!chosen) return { ok: false, reason: 'no_model' };
  const provider = getConfig().ai[chosen.provider];
  if (!provider) return { ok: false, reason: 'not_configured' };

  const prompt = PROMPTS[task];
  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user(input) },
  ];
  const jsonSchema = z.toJSONSchema(prompt.output);
  let reason = 'error';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const [{ ok: allowed }] = await serverSql()`
      select app.hit_rate_limit(${`ai:${ownerId}:${chosen.provider}`}, ${PROVIDERS[chosen.provider].perMinute}, 60) as ok`;
    if (!allowed) return { ok: false, reason: 'rate_limited' };

    const ceiling = estimateTokens(messages.map((message) => message.content).join('')) + prompt.maxTokens;
    const [{ id: usageId }] = await withOwner(ownerId, (sql) => sql`
      select app.reserve_ai_tokens(${task}, ${chosen.provider}, ${chosen.model}, ${prompt.version}, ${ceiling}) as id`);
    if (!usageId) return { ok: false, reason: 'budget' };

    const started = Date.now();
    const result = await request(provider, {
      model: chosen.model,
      messages,
      temperature: prompt.temperature,
      max_tokens: prompt.maxTokens,
      // Open "thinking" models otherwise spend the whole allowance on reasoning.
      ...(chosen.provider === 'ollama' ? { reasoning_effort: 'none' } : {}),
      response_format: { type: 'json_schema', json_schema: { name: task, strict: true, schema: jsonSchema } },
    });

    let data;
    let problems = [];
    if (result.status === 'ok') {
      try {
        const parsed = prompt.output.safeParse(parseJson(result.content));
        problems = parsed.success ? check(parsed.data) : ['The JSON did not match the required shape'];
        data = parsed.data;
      } catch {
        problems = ['The answer was not valid JSON'];
      }
      if (problems.length) result.status = 'invalid_output';
    }
    // Unknown usage keeps the full reservation: overcounting is the safe error.
    const tokens = Number.isInteger(result.tokens) && result.tokens >= 0 ? result.tokens : ceiling;
    await withOwner(ownerId, (sql) => sql`
      update app.ai_usage set status = ${result.status}, tokens = ${tokens}, latency_ms = ${Date.now() - started} where id = ${usageId}`);
    log(result.status === 'ok' ? 'info' : 'warn', 'ai_call', {
      task, provider: chosen.provider, model: chosen.model, status: result.status, detail: result.detail, attempt,
    });
    if (result.status === 'ok') return { ok: true, data, model: chosen, promptVersion: prompt.version };

    reason = result.status;
    if (result.status === 'error' && !result.retry) break;
    if (attempt < MAX_ATTEMPTS) {
      if (result.status === 'invalid_output') {
        messages.splice(2, messages.length, {
          role: 'user',
          content: `The last answer was rejected: ${problems.join('; ') || 'unreadable'}. Answer again, correcting this.`,
        });
      } else {
        await wait(1000);
      }
    }
  }
  return { ok: false, reason };
}

/** Confirms the provider answers and accepts the key, without spending tokens. */
export async function checkProvider(id) {
  const provider = getConfig().ai[id];
  if (!provider) return { ok: false, detail: 'Not configured' };
  // OpenRouter's model list is public, so only its key endpoint proves the key works.
  const path = id === 'openrouter' ? '/key' : '/models';
  try {
    const response = await fetch(`${provider.url}${path}`, {
      headers: provider.key ? { Authorization: `Bearer ${provider.key}` } : {},
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    return response.ok ? { ok: true, detail: 'Connected' } : { ok: false, detail: `Refused (HTTP ${response.status})` };
  } catch {
    return { ok: false, detail: 'Could not be reached' };
  }
}
