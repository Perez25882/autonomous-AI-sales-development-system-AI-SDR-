/** Inserts a minimal company, lead, contact, service, and draft for one owner. */
export async function seedLead(sql, suffix = 'a') {
  const [company] = await sql`insert into app.companies ${sql({
    name: `Test Company ${suffix}`, website: `https://${suffix}.example`, domain: `${suffix}.example`, country: 'GH',
  })} returning *`;
  const [lead] = await sql`insert into app.leads (company_id) values (${company.id}) returning *`;
  const [contact] = await sql`insert into app.contacts ${sql({
    company_id: company.id, channel: 'email', address: `hello@${suffix}.example`,
    basis: 'published_business_contact', source_url: `https://${suffix}.example/contact`,
  })} returning *`;
  const [service] = await sql`insert into app.services ${sql({
    name: `Service ${suffix}`, addresses: ['mobile'], enabled: true,
  })} returning *`;
  return { company, lead, contact, service };
}

export async function seedDraft(sql, { lead, contact, service }, body = 'Hello there') {
  const [draft] = await sql`insert into app.drafts ${sql({
    lead_id: lead.id, contact_id: contact.id, service_id: service.id, channel: '', recipient: '',
    subject: 'Subject', body, generated_body: body, generator: 'template',
  })} returning *`;
  return draft;
}

export async function approveDraft(sql, draft) {
  await sql`insert into app.approvals ${sql({
    entity_type: 'draft', entity_id: draft.id, content_hash: draft.content_hash, decision: 'approved',
  })}`;
  const [approved] = await sql`update app.drafts set status = 'approved' where id = ${draft.id} returning *`;
  return approved;
}

export async function setSender(sql) {
  await sql`update app.owners set sender_name = 'Test Sender', sender_address = '1 Test Street, Accra'`;
}
