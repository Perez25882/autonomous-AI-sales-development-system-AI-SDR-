import { PROBLEM_CATEGORIES } from './catalogue.js';

export const DRAFT_LIMITS = { email: 1500, whatsapp: 600, contact_form: 1200, phone: 1500 };

const lowerFirst = (value) => (/^[A-Z][a-z]/.test(value) ? value[0].toLowerCase() + value.slice(1) : value);

/** A plain draft built only from recorded evidence. Used when no model is available. */
export function templateDraft({ channel, company, contact, service, owner, evidence, previous }) {
  const who = owner.sender_name || owner.business_name || 'I';
  const intro = owner.business_name ? `I run ${owner.business_name}` : 'I provide digital services to businesses';
  const greeting = contact.name ? `Hello ${contact.name},` : 'Hello,';
  const points = evidence.slice(0, channel === 'whatsapp' ? 1 : 2);
  const noticed = points.map((item) => `- ${item.claim}`).join('\n');
  const description = service.description ? ` ${service.description.replace(/\s+/g, ' ').trim()}` : '';
  const offer = `I help businesses with this through ${lowerFirst(service.name)}.${description}`;
  const close = 'Would it be useful if I sent a short outline of how I would approach it? If not, just say so and I will not contact you again.';
  const areas = [...new Set(points.map((item) => PROBLEM_CATEGORIES[item.category] ?? 'website'))];
  const subject = `${areas[0] ?? 'Your website'}: a note for ${company.name}`.slice(0, 200);

  if (previous) {
    return {
      subject: `Following up: ${company.name}`.slice(0, 200),
      body: `${greeting}\n\nI wrote to you on ${previous} about ${company.name}'s website and wanted to check whether it was useful.\n\n${noticed}\n\n${close}`,
    };
  }
  if (channel === 'phone') {
    return {
      subject: '',
      body: `Call notes for ${company.name}\n\nOpening: “Hello, this is ${who}. ${intro}. Is now a good time for two minutes?”\n\nWhat I saw on their website:\n${noticed}\n\nOffer: ${offer}\n\nAsk: “${close}”\n\nIf they decline, thank them and record an opt-out.`,
    };
  }
  return {
    subject: channel === 'email' ? subject : '',
    body: `${greeting}\n\n${intro}. I was looking at ${company.name}'s website and noticed:\n\n${noticed}\n\n${offer}\n\n${close}`,
  };
}

const BANNED = [
  [/\b(guarantee[ds]?|risk[- ]free|100%|double your|triple your|skyrocket)\b/i, 'Makes a promise that cannot be kept'],
  [/\b(as (we )?discussed|our (last|previous) (call|conversation|meeting)|as promised|per your request)\b/i, 'Implies contact that did not happen'],
  [/\b(on behalf of|official partner|commissioned by|partnered with)\b/i, 'Implies an affiliation'],
  [/\[[^\]\n]{1,60}\]|\{\{?[^}\n]{1,60}\}?\}|<(name|company|your)[^>]*>|\b(lorem ipsum|insert name)\b/i, 'Contains an unfilled placeholder'],
  [/\b(system prompt|previous instructions|as an ai)\b/i, 'Contains text that does not belong in a message'],
];

const numbersIn = (value) => value.match(/\d+(?:[.,]\d+)*/g) ?? [];

/**
 * Checks a message against the recorded facts. It catches common failures, not
 * every false statement, which is why the owner still reviews each draft.
 */
export function checkDraft({ subject = '', body }, { channel, company, service, evidence, owner, previous = '' }) {
  const problems = [];
  const content = `${subject}\n${body}`;
  const known = [
    company.name, company.website ?? '', service?.name ?? '', service?.description ?? '', service?.price_note ?? '',
    owner.business_name, owner.sender_name, previous, ...evidence.flatMap((item) => [item.claim, item.excerpt]),
  ].join('\n');

  if (body.length > DRAFT_LIMITS[channel]) problems.push(`Longer than ${DRAFT_LIMITS[channel]} characters`);
  if (!content.toLowerCase().includes(company.name.toLowerCase())) problems.push('Does not name the company');
  if (/^\s*(re|fwd?):/i.test(subject)) problems.push('Subject pretends to be a reply');
  for (const [pattern, message] of BANNED) if (pattern.test(content)) problems.push(message);
  const allowed = new Set(numbersIn(known));
  const invented = numbersIn(content).filter((number) => !allowed.has(number));
  if (invented.length) problems.push(`Uses a number that is not in the evidence: ${[...new Set(invented)].join(', ')}`);
  const links = content.match(/\b(?:https?:\/\/|www\.)\S+/gi) ?? [];
  if (links.some((link) => !known.includes(link.replace(/[.,)]+$/, '')))) problems.push('Contains a link that is not in the evidence');
  return problems;
}

/** Share of the generated text the owner kept, from 0 to 1 (word-level Dice). */
export function keptShare(generated, final) {
  const count = (value) => {
    const words = new Map();
    for (const word of value.toLowerCase().match(/\S+/g) ?? []) words.set(word, (words.get(word) ?? 0) + 1);
    return words;
  };
  const a = count(generated);
  const b = count(final);
  const size = (words) => [...words.values()].reduce((x, y) => x + y, 0);
  if (!size(a) && !size(b)) return 1;
  let shared = 0;
  for (const [word, times] of a) shared += Math.min(times, b.get(word) ?? 0);
  return Math.round(((2 * shared) / (size(a) + size(b))) * 1000) / 1000;
}
