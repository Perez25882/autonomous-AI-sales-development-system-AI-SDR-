/** Small writers shared by every workflow. All run inside an owner transaction. */

export const audit = (sql, actor, action, entityType, entityId, detail = {}) =>
  sql`insert into app.audit_events ${sql({ actor, action, entity_type: entityType, entity_id: entityId ?? null, detail })}`;

export const activity = (sql, leadId, kind, summary) =>
  sql`insert into app.activities ${sql({ lead_id: leadId, kind, summary: summary.slice(0, 1000) })}`;

/** Moves a lead forward only. A later manual status is never overwritten by automation. */
const ORDER = ['new', 'researched', 'qualified', 'contacted', 'replied', 'interested', 'proposal', 'won'];
export async function advanceLead(sql, leadId, status) {
  const earlier = ORDER.slice(0, ORDER.indexOf(status));
  await sql`update app.leads set status = ${status} where id = ${leadId} and status in ${sql(earlier)}`;
}

/** Everything known about a lead that scoring, drafting, and demos read. */
export async function loadLead(sql, leadId) {
  const [lead] = await sql`select * from app.leads where id = ${leadId}`;
  if (!lead) return null;
  const [company] = await sql`select * from app.companies where id = ${lead.company_id}`;
  const [owner] = await sql`select * from app.owners`;
  const [report] = await sql`select * from app.research_reports where lead_id = ${leadId} order by created_at desc limit 1`;
  // After a failed attempt the last readable report still holds the facts.
  const [readable] = await sql`select * from app.research_reports where lead_id = ${leadId} and status <> 'failed' order by created_at desc limit 1`;
  const evidence = readable
    ? await sql`select * from app.evidence where report_id = ${readable.id} order by severity * confidence desc, created_at, id`
    : [];
  const contacts = await sql`select * from app.contacts where company_id = ${company.id} order by created_at`;
  const services = await sql`select * from app.services order by name`;
  return { lead, company, owner, report: readable ?? report, latestReport: report, evidence, contacts, services };
}
