import { withOwner } from './db.js';
import { PermanentError, UserError } from './errors.js';
import { activeScoring } from './learning.js';
import { activity, advanceLead, audit, loadLead } from './records.js';
import { requestDiscovery, requestResearch } from './research-client.js';
import { recommendServices, scoreLead } from '../lib/scoring.js';

/** Accepts "example.com" as people type it. Returns null for anything unusable. */
export function normaliseWebsite(input) {
  const value = (input ?? '').trim();
  if (!value) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  if (!URL.canParse(candidate)) return null;
  const url = new URL(candidate);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return null;
  url.hash = '';
  return { website: url.href, domain: url.hostname.toLowerCase().replace(/^www\./, '') };
}

// Sites shared by many businesses cannot identify one of them.
const SHARED_HOSTS = /(^|\.)(facebook|instagram|linkedin|twitter|x|tiktok|youtube|google|wa|whatsapp|linktr|business\.site)\.(com|me|ee|site)$/;

/** Adds a company and its lead, or returns the existing one. */
export async function addLead(sql, input, source) {
  let site = normaliseWebsite(input.website);
  if (input.website?.trim() && !site && source.kind !== 'openstreetmap') throw new UserError(`“${input.website}” is not a usable website address`);
  if (site && SHARED_HOSTS.test(site.domain)) {
    if (source.kind !== 'openstreetmap') throw new UserError('Enter the business’s own website, not a social media page. Leave it empty if there is none.');
    site = null;
  }
  const company = {
    name: input.name.trim().slice(0, 300), website: site?.website ?? null, domain: site?.domain ?? null,
    industry: input.industry ?? '', city: (input.city ?? '').trim(), country: input.country ?? '',
  };
  const [created] = await sql`insert into app.companies ${sql(company)} on conflict do nothing returning *`;
  const [existing] = created ? [created] : company.domain
    ? await sql`select * from app.companies where domain = ${company.domain}`
    : await sql`select * from app.companies where domain is null and lower(name) = lower(${company.name}) and lower(city) = lower(${company.city}) and country = ${company.country}`;
  await sql`insert into app.leads (company_id) values (${existing.id}) on conflict do nothing`;
  const [lead] = await sql`select * from app.leads where company_id = ${existing.id}`;
  await sql`insert into app.sources ${sql({ company_id: existing.id, kind: source.kind, url: source.url ?? null, external_id: source.external_id ?? null, attribution: source.attribution ?? '' })} on conflict do nothing`;
  if (created) {
    await activity(sql, lead.id, 'created', `Added from ${{ manual: 'manual entry', csv_import: 'a CSV file', openstreetmap: 'OpenStreetMap' }[source.kind]}`);
    await audit(sql, 'owner', 'lead.created', 'lead', lead.id, { source: source.kind });
  }
  return { lead, created: Boolean(created) };
}

export async function runDiscovery(ownerId, { category, city, country, limit }) {
  const answer = await requestDiscovery({ category, city, country, limit });
  if (answer.failure) throw new Error(answer.failure);
  return withOwner(ownerId, async (sql) => {
    let added = 0;
    for (const item of answer.results) {
      // Already imported under this map object, even if it was renamed since.
      const [known] = await sql`select id from app.sources where kind = 'openstreetmap' and external_id = ${item.external_id}`;
      if (known) continue;
      const { created } = await addLead(sql, item, { kind: 'openstreetmap', url: item.source_url, external_id: item.external_id, attribution: item.attribution });
      if (created) added += 1;
    }
    return { found: answer.results.length, added };
  });
}

/** Scores a lead and refreshes its service recommendations from stored facts. */
export async function qualify(sql, leadId) {
  const known = await loadLead(sql, leadId);
  if (!known) throw new UserError('Lead not found');
  const scoring = await activeScoring(sql);
  const { score, breakdown } = scoreLead(known, scoring.weights);
  await sql`insert into app.qualification_scores ${sql({
    lead_id: leadId, report_id: known.report?.id ?? null, scoring_model_id: scoring.id, score, breakdown: sql.json(breakdown),
  })}`;
  await sql`update app.leads set score = ${score} where id = ${leadId}`;
  const recommendations = known.evidence.length ? recommendServices(known.services, known.evidence) : [];
  await sql`delete from app.recommendations where lead_id = ${leadId}`;
  if (recommendations.length) await sql`insert into app.recommendations ${sql(recommendations.map((item) => ({ ...item, lead_id: leadId })))}`;
  if (score >= 50 && recommendations.length) await advanceLead(sql, leadId, 'qualified');
  return { score, recommendations: recommendations.length };
}

/** Re-scores open leads after services, targets, or weights change. */
export async function requalifyAll(ownerId) {
  const leads = await withOwner(ownerId, (sql) => sql`
    select id from app.leads where archived_at is null and score is not null
      and status in ('new', 'researched', 'qualified') order by updated_at desc limit 200`);
  for (const { id } of leads) await withOwner(ownerId, (sql) => qualify(sql, id));
  return leads.length;
}

export async function runResearch(ownerId, leadId) {
  const known = await withOwner(ownerId, (sql) => loadLead(sql, leadId));
  if (!known) throw new PermanentError('Lead not found');
  if (!known.company.website) throw new PermanentError('This company has no website to read');
  const answer = await requestResearch(known.company.website);
  return withOwner(ownerId, async (sql) => {
    if (answer.failure) {
      await sql`insert into app.research_reports ${sql({ lead_id: leadId, status: 'failed', url: known.company.website, failure: answer.failure, retrieved_at: new Date() })}`;
      await activity(sql, leadId, 'research', `The website could not be read: ${answer.failure}`);
      await qualify(sql, leadId);
      return { status: 'failed', failure: answer.failure };
    }
    const problems = answer.evidence.filter((item) => item.kind === 'problem').length;
    const read = answer.pages.filter((page) => page.status && page.status < 400).length;
    const summary = `Read ${read} ${read === 1 ? 'page' : 'pages'} and recorded ${answer.evidence.length} observations, ${problems} of them problems.`;
    const [report] = await sql`insert into app.research_reports ${sql({
      lead_id: leadId, status: answer.status, url: known.company.website, final_url: answer.final_url,
      http_status: answer.http_status, pages: sql.json(answer.pages), summary, retrieved_at: answer.retrieved_at,
    })} returning id`;
    if (answer.evidence.length) await sql`insert into app.evidence ${sql(answer.evidence.map((item) => ({ ...item, lead_id: leadId, report_id: report.id })))}`;
    await sql`insert into app.sources ${sql({ company_id: known.company.id, kind: 'website', url: answer.final_url, retrieved_at: answer.retrieved_at })}`;
    for (const contact of answer.contacts) {
      await sql`insert into app.contacts ${sql({ ...contact, company_id: known.company.id, basis: 'published_business_contact' })} on conflict do nothing`;
    }
    await advanceLead(sql, leadId, 'researched');
    await activity(sql, leadId, 'research', summary);
    const { score } = await qualify(sql, leadId);
    return { status: answer.status, score };
  });
}
