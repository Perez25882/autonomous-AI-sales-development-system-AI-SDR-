import { getConfig } from './config.js';
import { describeDatabaseError, serverSql, withOwner } from './db.js';
import { emailFooter, fetchReceivedEmail, sendEmail } from './email.js';
import { PermanentError, UserError } from './errors.js';
import { activity, advanceLead, audit, loadLead } from './records.js';
import { generate } from './ai/gateway.js';
import { draftInput, draftProblems } from './ai/suites.js';
import { REPLY_LABELS } from '../lib/catalogue.js';
import { checkDraft, templateDraft } from '../lib/drafting.js';
import { classifyByRules } from '../lib/replies.js';

/** Resend keeps idempotency keys for 24 hours; stop safely before that. */
const RETRY_WINDOW_MS = 23 * 3600 * 1000;

/** The recorded facts a message may rely on. */
export async function draftContext(sql, leadId, contactId, serviceId, { previous } = {}) {
  const known = await loadLead(sql, leadId);
  const contact = known?.contacts.find((item) => item.id === contactId);
  const service = known?.services.find((item) => item.id === serviceId && item.enabled);
  if (!contact) throw new PermanentError('That contact is no longer available');
  if (!service) throw new PermanentError('That service is not enabled');
  const evidence = known.evidence.filter((item) => item.kind === 'problem' && service.addresses.includes(item.category)).slice(0, 5);
  if (!evidence.length) throw new PermanentError('There is no evidence that this service fits. Research the website first.');
  return { ...known, contact, service, evidence, channel: contact.channel, previous };
}

/** Writes a draft for review. Nothing here can send. */
export async function runDraft(ownerId, leadId, { contact_id: contactId, service_id: serviceId, follow_up_id: followUpId }) {
  const context = await withOwner(ownerId, async (sql) => {
    const [sent] = followUpId
      ? await sql`select to_char(created_at, 'FMDD FMMonth YYYY') as day from app.messages where lead_id = ${leadId} and direction = 'outbound' order by created_at desc limit 1`
      : [];
    return draftContext(sql, leadId, contactId, serviceId, { previous: sent?.day });
  });
  const result = await generate(ownerId, {
    task: 'outreach_draft', input: draftInput(context), check: (data) => draftProblems(data, context),
  });
  const written = result.ok ? result.data : templateDraft(context);
  const cited = result.ok ? context.evidence.filter((_, index) => result.data.evidence.includes(`E${index + 1}`)) : context.evidence.slice(0, 2);
  return withOwner(ownerId, async (sql) => {
    const [draft] = await sql`insert into app.drafts ${sql({
      lead_id: leadId, contact_id: contactId, service_id: serviceId, channel: context.channel, recipient: '',
      subject: context.channel === 'email' ? written.subject : '', body: written.body, generated_body: written.body,
      evidence_ids: cited.map((item) => item.id), is_follow_up: Boolean(followUpId),
      generator: result.ok ? 'ai' : 'template', model: result.ok ? `${result.model.provider}/${result.model.model}` : null,
      prompt_version: result.ok ? result.promptVersion : null,
    })} returning id`;
    if (followUpId) await sql`update app.follow_ups set status = 'drafted' where id = ${followUpId} and status = 'scheduled'`;
    await activity(sql, leadId, 'draft', `${followUpId ? 'Follow-up' : 'Message'} drafted ${result.ok ? 'with AI' : 'from a template'}, waiting for approval`);
    await audit(sql, 'system', 'draft.created', 'draft', draft.id, { generator: result.ok ? 'ai' : 'template', fallback_reason: result.ok ? null : result.reason });
    return { draft_id: draft.id, generator: result.ok ? 'ai' : 'template', fallback_reason: result.ok ? null : result.reason };
  });
}

/** Problems shown next to a draft. Recomputed, so they always match its current text. */
export async function reviewDraft(sql, draft) {
  const known = await loadLead(sql, draft.lead_id);
  const service = known.services.find((item) => item.id === draft.service_id);
  const evidence = draft.evidence_ids.length ? await sql`select * from app.evidence where id = any(${draft.evidence_ids})` : [];
  const [previous] = draft.is_follow_up
    ? await sql`select to_char(created_at, 'FMDD FMMonth YYYY') as day from app.messages where lead_id = ${draft.lead_id} and direction = 'outbound' order by created_at desc limit 1`
    : [];
  return { evidence, problems: checkDraft(draft, { ...known, channel: draft.channel, service, evidence, previous: previous?.day }) };
}

export function editDraft(ownerId, id, { subject, body }) {
  return withOwner(ownerId, async (sql) => {
    const [draft] = await sql`update app.drafts set subject = ${subject}, body = ${body} where id = ${id} and status <> 'sent' returning lead_id`;
    if (!draft) throw new UserError('This message can no longer be edited');
    await audit(sql, 'owner', 'draft.edited', 'draft', id);
    return draft;
  });
}

/**
 * `hash` is the content the owner was looking at, so a stale page cannot approve
 * newer text. `text` holds what is on the screen, including edits not yet saved.
 */
export function decideDraft(ownerId, id, { decision, hash, note = '', text }) {
  return withOwner(ownerId, async (sql) => {
    let [draft] = await sql`select * from app.drafts where id = ${id} for update`;
    if (!draft || !['draft', 'approved'].includes(draft.status)) throw new UserError('This message has already been decided');
    if (draft.content_hash !== hash) throw new UserError('The message changed after you opened it. Review it again.');
    if (text && (text.subject !== draft.subject || text.body !== draft.body)) {
      [draft] = await sql`update app.drafts set ${sql(text, 'subject', 'body')} where id = ${id} returning *`;
      await audit(sql, 'owner', 'draft.edited', 'draft', id);
    }
    if (decision === 'approved' && /\[[^\]\n]{1,60}\]|\{\{/.test(`${draft.subject}\n${draft.body}`)) throw new UserError('Fill in the placeholder before approving');
    if (decision === 'approved' && draft.channel === 'email' && !draft.subject.trim()) throw new UserError('Add a subject before approving');
    await sql`insert into app.approvals ${sql({ entity_type: 'draft', entity_id: id, content_hash: draft.content_hash, decision, note })}`;
    await sql`update app.drafts set status = ${decision} where id = ${id}`;
    await audit(sql, 'owner', `draft.${decision}`, 'draft', id, { content_hash: draft.content_hash });
    await activity(sql, draft.lead_id, 'approval', `Message ${decision}`);
    return draft;
  });
}

async function recordSent(sql, draft, delivery, actor) {
  await sql`update app.drafts set status = 'sent' where id = ${draft.id}`;
  await sql`insert into app.messages ${sql({
    lead_id: draft.lead_id, contact_id: draft.contact_id, delivery_id: delivery.id, direction: 'outbound',
    channel: draft.channel, subject: draft.subject, body: draft.body,
  })}`;
  await advanceLead(sql, draft.lead_id, 'contacted');
  await sql`update app.follow_ups set status = 'done' where lead_id = ${draft.lead_id} and status = 'drafted'`;
  await activity(sql, draft.lead_id, 'sent', delivery.method === 'resend' ? `Email sent to ${delivery.recipient}` : `You recorded sending this by ${draft.channel.replace('_', ' ')}`);
  await audit(sql, actor, 'message.sent', 'delivery', delivery.id, { method: delivery.method, approval_id: delivery.approval_id, content_hash: delivery.content_hash });
}

/**
 * Sends an approved email. The database refuses unless an approval exists for
 * this exact recipient, channel, and text, and the recipient has not opted out.
 */
export async function sendDraft(ownerId, id) {
  const { core, email } = getConfig();
  if (!email) throw new UserError('Email sending is not configured. Copy the message and record it as sent instead.');
  const { draft, delivery, owner } = await withOwner(ownerId, async (sql) => {
    const [found] = await sql`select * from app.drafts where id = ${id} for update`;
    if (!found) throw new UserError('Message not found');
    const [settings] = await sql`select * from app.owners`;
    const [open] = await sql`select * from app.deliveries where draft_id = ${id} and status <> 'failed'`;
    if (open) {
      const stalled = open.status === 'sending' && Date.now() - open.updated_at.getTime() > 60_000;
      if (open.status !== 'unknown' && !stalled) throw new UserError('This message is already being sent or was sent');
      if (Date.now() - open.created_at.getTime() > RETRY_WINDOW_MS) {
        throw new UserError('It is not certain whether this was sent, and it is too late to retry safely. Check Resend’s log.');
      }
      const [again] = await sql`update app.deliveries set status = 'sending', error = null where id = ${open.id} returning *`;
      return { draft: found, delivery: again, owner: settings };
    }
    const [created] = await sql`insert into app.deliveries ${sql({ draft_id: id, lead_id: found.lead_id, method: 'resend', channel: '', recipient: '', content_hash: '' })} returning *`;
    return { draft: found, delivery: created, owner: settings };
  }).catch(rethrowRule);

  const unsubscribeUrl = `${core.appUrl}/unsubscribe/${delivery.unsubscribe_key}`;
  const result = await sendEmail({
    idempotencyKey: `outreach/${delivery.id}`,
    to: delivery.recipient,
    subject: draft.subject,
    text: `${draft.body}\n\n${emailFooter(owner, unsubscribeUrl)}`,
    replyTo: email.inboundDomain ? `reply+${delivery.reply_key}@${email.inboundDomain}` : owner.email,
    oneClickUrl: `${core.appUrl}/api/unsubscribe/${delivery.unsubscribe_key}`,
    senderName: owner.sender_name,
  });
  await withOwner(ownerId, async (sql) => {
    const [updated] = await sql`update app.deliveries set status = ${result.state}, provider_message_id = ${result.id ?? null}, error = ${result.error ?? null} where id = ${delivery.id} returning *`;
    if (result.state === 'sent') await recordSent(sql, draft, updated, 'owner');
    else await audit(sql, 'system', `message.${result.state}`, 'delivery', delivery.id, { error: result.error });
  });
  return { ...result, lead_id: draft.lead_id };
}

/** Records that the owner sent an approved message themselves, for example by phone. */
export function recordManualSend(ownerId, id) {
  return withOwner(ownerId, async (sql) => {
    const [draft] = await sql`select * from app.drafts where id = ${id} for update`;
    if (!draft) throw new UserError('Message not found');
    const [delivery] = await sql`insert into app.deliveries ${sql({ draft_id: id, lead_id: draft.lead_id, method: 'manual', channel: '', recipient: '', content_hash: '', status: 'sent' })} returning *`;
    await recordSent(sql, draft, delivery, 'owner');
    return draft;
  }).catch(rethrowRule);
}

function rethrowRule(error) {
  const message = describeDatabaseError(error);
  throw message ? new UserError(message) : error;
}

/** Stops all contact with an address: suppress it, cancel follow-ups, withdraw drafts. */
export async function suppress(sql, { channel, address, reason, leadId }, actor) {
  const clean = address.trim().toLowerCase();
  await sql`insert into app.suppressions ${sql({ channel, address: clean, reason })} on conflict do nothing`;
  await sql`update app.drafts set status = 'rejected' where channel = ${channel} and lower(recipient) = ${clean} and status in ('draft', 'approved')
    and not exists (select from app.deliveries d where d.draft_id = drafts.id and d.status in ('sending', 'unknown'))`;
  if (leadId) await sql`update app.follow_ups set status = 'cancelled' where lead_id = ${leadId} and status in ('scheduled', 'drafted')`;
  await audit(sql, actor, 'contact.suppressed', 'lead', leadId, { channel, reason });
  if (leadId) await activity(sql, leadId, 'opt_out', { bounced: 'Email address does not work; no more will be sent', complained: 'Marked as spam; no more will be sent' }[reason] ?? 'Opted out; no more messages will be sent');
}

/** Public link target. Returns false for an unknown key. */
export async function unsubscribe(key) {
  const [found] = await serverSql()`select * from app.delivery_owner(p_unsubscribe_key => ${key})`;
  if (!found) return false;
  await withOwner(found.owner_id, async (sql) => {
    const [delivery] = await sql`select * from app.deliveries where id = ${found.delivery_id}`;
    const [already] = await sql`select id from app.suppressions where channel = 'email' and address = ${delivery.recipient.trim().toLowerCase()}`;
    if (!already) await suppress(sql, { channel: 'email', address: delivery.recipient, reason: 'unsubscribed', leadId: delivery.lead_id }, 'recipient');
  });
  return true;
}

/** Stores a reply and queues it for labelling. Returns null if it was already stored. */
export async function addReply(sql, { leadId, contactId, deliveryId, channel, subject = '', body, externalId }, actor) {
  const [message] = await sql`insert into app.messages ${sql({
    lead_id: leadId, contact_id: contactId ?? null, delivery_id: deliveryId ?? null, direction: 'inbound', channel, subject, body, external_id: externalId ?? null,
  })} on conflict do nothing returning *`;
  if (!message) return null;
  // Rules run at once: an opt-out must take effect without waiting for a job.
  const label = classifyByRules(body);
  await sql`update app.messages set label = ${label}, label_source = 'rules' where id = ${message.id}`;
  await activity(sql, leadId, 'reply', `Reply received, read as: ${REPLY_LABELS[label].toLowerCase()}`);
  await audit(sql, actor, 'message.received', 'message', message.id, { label });
  if (label !== 'out_of_office') {
    await advanceLead(sql, leadId, 'replied');
    await sql`update app.follow_ups set status = 'cancelled' where lead_id = ${leadId} and status = 'scheduled'`;
  }
  if (label === 'opt_out') await suppressSender(sql, message, actor);
  const [job] = label === 'opt_out' ? [] : await sql`insert into app.jobs ${sql({ kind: 'classify_reply', lead_id: leadId, payload: { message_id: message.id } })} returning id`;
  return { message, jobId: job?.id };
}

async function suppressSender(sql, message, actor) {
  const [target] = message.delivery_id
    ? await sql`select channel, recipient as address from app.deliveries where id = ${message.delivery_id}`
    : message.contact_id ? await sql`select channel, address from app.contacts where id = ${message.contact_id}` : [];
  if (target) await suppress(sql, { ...target, reason: 'replied_stop', leadId: message.lead_id }, actor);
}

/** Improves on the rule label with a model, if the owner has promoted one. */
export async function runClassification(ownerId, { message_id: id }) {
  const [message] = await withOwner(ownerId, (sql) => sql`select * from app.messages where id = ${id}`);
  if (!message) throw new PermanentError('Reply not found');
  if (message.owner_label || message.label === 'opt_out') return { label: message.owner_label ?? message.label, source: 'kept' };
  const result = await generate(ownerId, { task: 'reply_classification', input: { reply: message.body.slice(0, 4000) } });
  if (!result.ok) return { label: message.label, source: 'rules', reason: result.reason };
  return withOwner(ownerId, async (sql) => {
    const [updated] = await sql`update app.messages set label = ${result.data.label}, label_source = 'ai', label_model = ${`${result.model.provider}/${result.model.model}`}
      where id = ${id} and owner_label is null returning *`;
    if (updated && result.data.label === 'opt_out') await suppressSender(sql, updated, 'system');
    return { label: result.data.label, source: 'ai' };
  });
}

/** The owner's answer is final, and is what evaluation and training use. */
export function confirmLabel(ownerId, id, label) {
  return withOwner(ownerId, async (sql) => {
    const [message] = await sql`update app.messages set owner_label = ${label} where id = ${id} and direction = 'inbound' returning *`;
    if (!message) throw new UserError('Reply not found');
    if (label === 'interested') await advanceLead(sql, message.lead_id, 'interested');
    if (label === 'opt_out') await suppressSender(sql, message, 'owner');
    await audit(sql, 'owner', 'message.labelled', 'message', id, { label, predicted: message.label });
    return message;
  });
}

/** Handles a verified Resend event. Safe to receive more than once, and in any order. */
export async function handleEmailEvent(event) {
  const id = event?.data?.email_id;
  if (typeof id !== 'string') return { handled: false };
  if (event.type === 'email.received') {
    const addresses = Array.isArray(event.data.to) ? event.data.to.join(' ') : '';
    const key = addresses.match(/reply\+([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})@/i)?.[1];
    const [found] = key ? await serverSql()`select * from app.delivery_owner(p_reply_key => ${key})` : [];
    if (!found) return { handled: false };
    const email = await fetchReceivedEmail(id);
    return withOwner(found.owner_id, async (sql) => {
      const [delivery] = await sql`select d.*, r.contact_id from app.deliveries d join app.drafts r on r.id = d.draft_id where d.id = ${found.delivery_id}`;
      const added = await addReply(sql, {
        leadId: delivery.lead_id, contactId: delivery.contact_id, deliveryId: delivery.id, channel: 'email', subject: email.subject, body: email.body, externalId: `resend:${id}`,
      }, 'webhook');
      return { handled: true, ownerId: found.owner_id, jobId: added?.jobId };
    });
  }
  const status = { 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.complained': 'complained', 'email.suppressed': 'bounced' }[event.type];
  if (!status) return { handled: false };
  const [found] = await serverSql()`select * from app.delivery_owner(p_provider_id => ${id})`;
  if (!found) return { handled: false };
  return withOwner(found.owner_id, async (sql) => {
    // A late "delivered" must not hide a complaint or bounce.
    const before = { delivered: ['sent'], bounced: ['sent', 'delivered'], complained: ['sent', 'delivered', 'bounced'] }[status];
    const [delivery] = await sql`update app.deliveries set status = ${status} where id = ${found.delivery_id} and status in ${sql(before)} returning *`;
    if (delivery && status !== 'delivered') {
      await suppress(sql, { channel: 'email', address: delivery.recipient, reason: status, leadId: delivery.lead_id }, 'webhook');
    }
    return { handled: Boolean(delivery) };
  });
}
