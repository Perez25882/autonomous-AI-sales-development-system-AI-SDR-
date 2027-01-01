import { z } from 'zod';
import { CHANNELS, CONTACT_BASES, INDUSTRIES, LEAD_STATUSES, OUTCOMES, PROBLEM_CATEGORIES, REPLY_LABELS } from '../lib/catalogue.js';

/** One schema per form. Every value from a browser or tool passes through here. */
const text = (max, label) => z.string().trim().max(max, `${label} is too long (at most ${max} characters)`);
const needed = (max, label) => text(max, label).min(1, `${label} is required`);
const oneOf = (options, message) => z.enum(Object.keys(options), message);
const country = z.string().trim().toUpperCase().regex(/^([A-Z]{2})?$/, 'Use a two-letter country code, such as GH');
const website = text(2000, 'Website');
const whole = (min, max, label) => z.coerce.number(`${label} must be a number`).int(`${label} must be a whole number`).min(min, `${label} must be at least ${min}`).max(max, `${label} must be at most ${max}`);

export const id = z.uuid('That item could not be found');
const hash = z.string().regex(/^[0-9a-f]{64}$/, 'Reload the page and try again');

export const company = z.object({
  name: needed(300, 'Company name'), website: website.default(''), industry: z.union([z.literal(''), oneOf(INDUSTRIES, 'Choose an industry')]).default(''),
  city: text(200, 'City').default(''), country: country.default(''),
});
export const discovery = z.object({
  category: oneOf(INDUSTRIES, 'Choose a business type'), city: needed(100, 'City'),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a two-letter country code, such as GH'), limit: whole(1, 50, 'Limit'),
});
export const leadUpdate = z.object({ id, status: oneOf(LEAD_STATUSES, 'Choose a status'), notes: text(10_000, 'Notes') });
export const contact = z.object({
  lead_id: id, name: text(200, 'Name').default(''), channel: oneOf(CHANNELS, 'Choose a channel'),
  address: needed(2000, 'Address').min(3, 'Address is too short'), basis: oneOf(CONTACT_BASES, 'Say why you may contact them'), source_url: text(2000, 'Source page').default(''),
}).superRefine((value, ctx) => {
  const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (value.channel === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.address)) issue('address', 'Enter a valid email address');
  if (['phone', 'whatsapp'].includes(value.channel) && !/^\+?[\d\s().-]{6,25}$/.test(value.address)) issue('address', 'Enter a valid phone number');
  if (value.source_url && !/^https?:\/\/\S+$/.test(value.source_url)) issue('source_url', 'Enter the full page address, starting with https://');
  if (value.basis === 'published_business_contact' && !value.source_url) issue('source_url', 'Enter the page where the business published this contact');
});
export const service = z.object({
  id: id.optional(), name: needed(200, 'Name'), description: text(2000, 'Description').default(''), price_note: text(200, 'Price note').default(''),
  addresses: z.array(oneOf(PROBLEM_CATEGORIES, 'Choose from the list')).default([]), enabled: z.boolean().default(false),
}).refine((value) => !value.enabled || value.addresses.length > 0, { path: ['addresses'], message: 'Choose at least one problem this service fixes' });
export const draftRequest = z.object({ lead_id: id, contact_id: id, service_id: id });
export const draftEdit = z.object({
  id, subject: text(200, 'Subject').refine((value) => !/[\r\n]/.test(value), 'The subject must be one line').default(''), body: needed(5000, 'Message'),
});
export const decision = z.object({ id, hash, decision: z.enum(['approved', 'rejected']), note: text(1000, 'Note').default('') });
/** Approving also submits the text on the screen, so an unsaved edit is never left out. */
export const draftReview = draftEdit.extend({ hash, save: z.literal('yes').optional() });
export const reply = z.object({ lead_id: id, contact_id: id, body: needed(20_000, 'Reply') });
export const label = z.object({ id, label: oneOf(REPLY_LABELS, 'Choose a label') });
export const followUp = z.object({ lead_id: id, contact_id: id, due_on: z.iso.date('Choose a date'), note: text(500, 'Note').default('') });
export const outcome = z.object({
  lead_id: id, result: oneOf(OUTCOMES, 'Choose a result'), reason: text(1000, 'Reason').default(''),
  value_amount: z.union([z.literal('').transform(() => null), z.coerce.number('Value must be a number').min(0, 'Value cannot be negative').max(999_999_999)]).default(null),
  currency: z.string().trim().toUpperCase().regex(/^([A-Z]{3})?$/, 'Use a three-letter currency code, such as GHS').default(''),
}).refine((value) => value.value_amount === null || value.currency, { path: ['currency'], message: 'Add a currency' });
export const demoRequest = z.object({ lead_id: id, service_id: z.union([z.literal('').transform(() => null), id]).default(null), requirements: needed(5000, 'Requirements').min(10, 'Describe what they asked for') });
export const share = z.object({ id, days: whole(1, 60, 'Days') });
export const settings = z.object({
  business_name: text(200, 'Business name'), sender_name: text(200, 'Sender name'), sender_address: text(500, 'Postal address'),
  target_industries: z.array(oneOf(INDUSTRIES, 'Choose from the list')).default([]),
  target_countries: z.string().trim().toUpperCase().transform((value) => value.split(/[\s,]+/).filter(Boolean)).pipe(z.array(z.string().regex(/^[A-Z]{2}$/, 'Use two-letter country codes, such as GH, NG')).max(50)),
  ai_enabled: z.boolean().default(false), ai_daily_token_limit: whole(0, 10_000_000, 'Daily AI limit'),
  daily_send_limit: whole(0, 200, 'Daily email limit'), retention_days: whole(30, 3650, 'Retention'),
});
export const model = z.object({
  task: z.enum(['reply_classification', 'outreach_draft', 'demo_copy']), provider: z.enum(['openrouter', 'groq', 'ollama'], 'Choose a provider'),
  model: needed(200, 'Model name').regex(/^[\w./:-]+$/, 'That is not a model name'),
});
export const dataset = z.object({ task: z.enum(['reply_classification', 'outreach_draft', 'lead_scoring']) });
export const trainingManifest = z.object({
  dataset_id: id, dataset_hash: hash, base_model: needed(300, 'Base model'), method: z.literal('lora'), artifact_sha256: hash,
  train_examples: z.int().min(50), test_examples: z.int().min(10), metrics: z.record(z.string(), z.number()),
});
export const tokenRequest = z.object({ name: needed(100, 'Name'), can_write: z.boolean().default(false), days: whole(1, 365, 'Days') });
