import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { closeDatabase, serverSql, withOwner } from '../../src/server/db.js';
import { createDatabase } from '../support/database.mjs';
import { approveDraft, seedDraft, seedLead, setSender } from '../support/fixtures.mjs';

const A = randomUUID();
const B = randomUUID();
let admin;
let seeded;

beforeAll(async () => {
  const { serverUrl, migratorUrl } = await createDatabase('test_database');
  process.env.DATABASE_URL = serverUrl;
  admin = postgres(migratorUrl, { max: 1 });
});

afterAll(async () => {
  await closeDatabase();
  await admin?.end();
});

beforeEach(async () => {
  await admin`truncate app.owners, app.approvals cascade`;
  // A second owner cannot be created through the application, so isolation is
  // tested with one inserted directly.
  await admin`insert into app.owners (owner_id, email) values (${A}, 'a@example.com'), (${B}, 'b@example.com')`;
  seeded = await withOwner(A, (sql) => seedLead(sql));
});

const fails = (promise, pattern) => expect(promise).rejects.toThrow(pattern);

describe('access control', () => {
  it('forces row-level security on every table', async () => {
    const rows = await admin`
      select c.relname, c.relrowsecurity and c.relforcerowsecurity as forced,
        (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'r'`;
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.filter((row) => !row.forced || row.policies !== 1)).toEqual([]);
  });

  it('gives the server role no table access without choosing an owner', async () => {
    await fails(serverSql()`select * from app.leads`, /permission denied/);
    await fails(serverSql()`select * from app.owners`, /permission denied/);
    await fails(serverSql()`select * from private.rate_limits`, /permission denied/);
  });

  it('shows nothing when no owner is set', async () => {
    const rows = await serverSql().begin(async (sql) => {
      await sql`set local role app_user`;
      return sql`select * from app.leads`;
    });
    expect(rows).toHaveLength(0);
  });

  it('hides, and refuses changes to, another owner\'s rows in every table', async () => {
    const tables = await admin`select relname from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r'`;
    await withOwner(A, async (sql) => {
      await setSender(sql);
      const draft = await approveDraft(sql, await seedDraft(sql, seeded));
      await sql`insert into app.deliveries (draft_id, lead_id, method, channel, recipient, content_hash) values (${draft.id}, ${seeded.lead.id}, 'resend', '', '', '')`;
    });
    await withOwner(B, async (sql) => {
      for (const { relname } of tables) {
        const rows = await sql`select owner_id from app.${sql(relname)} where owner_id <> ${B}`;
        expect(rows, relname).toHaveLength(0);
      }
      expect((await sql`update app.leads set notes = 'x' where id = ${seeded.lead.id}`).count).toBe(0);
      expect((await sql`delete from app.companies where id = ${seeded.company.id}`).count).toBe(0);
    });
    await fails(withOwner(B, (sql) => sql`insert into app.services (owner_id, name) values (${A}, 'x')`), /row-level security/);
  });

  it('refuses links to another owner\'s records', async () => {
    await fails(withOwner(B, (sql) => sql`insert into app.leads (company_id) values (${seeded.company.id})`), /foreign key/);
  });

  it('keeps one owner from leaking into the next transaction', async () => {
    await withOwner(A, (sql) => sql`select 1`);
    const [row] = await serverSql()`select current_user as role, app.current_owner() as owner`;
    expect(row).toEqual({ role: 'app_server', owner: null });
  });

  it('lets only the first identity claim the installation', async () => {
    await admin`truncate app.owners cascade`;
    const claim = async (id, email) => (await serverSql()`select app.claim_owner(${id}, ${email}) as ok`)[0].ok;
    expect(await claim(A, 'Owner@Example.com')).toBe(true);
    expect(await claim(B, 'other@example.com')).toBe(false);
    expect(await claim(A, 'owner@example.com')).toBe(true);
  });

  it('grants nothing to other roles', async () => {
    const rows = await admin`
      select grantee, table_name from information_schema.role_table_grants
      where table_schema = 'app' and grantee not in ('app_user', 'migrator')`;
    expect(rows).toHaveLength(0);
  });
});

describe('approval and sending', () => {
  const deliver = (sql, draft, method = 'resend') =>
    sql`insert into app.deliveries (draft_id, lead_id, method, channel, recipient, content_hash)
      values (${draft.id}, ${seeded.lead.id}, ${method}, 'x', 'attacker@example.com', 'x') returning *`;

  it('cannot mark a draft approved without a matching record', async () => {
    const draft = await withOwner(A, (sql) => seedDraft(sql, seeded));
    await fails(withOwner(A, (sql) => sql`update app.drafts set status = 'approved' where id = ${draft.id}`), /Approval record required/);
    await withOwner(A, (sql) => sql`insert into app.approvals ${sql({ entity_type: 'draft', entity_id: draft.id, content_hash: 'wrong', decision: 'approved' })}`);
    await fails(withOwner(A, (sql) => sql`update app.drafts set status = 'approved' where id = ${draft.id}`), /Approval record required/);
  });

  it('withdraws approval when content or recipient changes', async () => {
    await withOwner(A, async (sql) => {
      await setSender(sql);
      for (const change of [{ body: 'Different' }, { subject: 'Different' }, { recipient: 'else@example.com' }]) {
        const draft = await approveDraft(sql, await seedDraft(sql, seeded));
        const [edited] = await sql`update app.drafts set ${sql(change)} where id = ${draft.id} returning *`;
        expect(edited.status).toBe('draft');
      }
    });
  });

  it('sends only approved content, to the approved recipient, once', async () => {
    const draft = await withOwner(A, async (sql) => {
      await setSender(sql);
      return seedDraft(sql, seeded);
    });
    await fails(withOwner(A, (sql) => deliver(sql, draft)), /not approved/);
    const [delivery] = await withOwner(A, async (sql) => deliver(sql, await approveDraft(sql, draft)));
    expect(delivery.recipient).toBe('hello@a.example');
    expect(delivery.approval_id).toBeTruthy();
    await fails(withOwner(A, (sql) => deliver(sql, draft)), /duplicate key/);
    await fails(withOwner(A, (sql) => sql`update app.deliveries set recipient = 'x@example.com' where id = ${delivery.id}`), /cannot be redirected/);
    await fails(withOwner(A, (sql) => sql`update app.drafts set status = 'sent' where id = ${draft.id}`), /Delivery record required/);
    await withOwner(A, async (sql) => {
      await sql`update app.deliveries set status = 'sent' where id = ${delivery.id}`;
      await sql`update app.drafts set status = 'sent' where id = ${draft.id}`;
    });
    await fails(withOwner(A, (sql) => sql`update app.drafts set body = 'changed' where id = ${draft.id}`), /cannot be changed/);
  });

  it('blocks opted-out recipients, and the opt-out cannot be removed', async () => {
    const draft = await withOwner(A, async (sql) => {
      await setSender(sql);
      await sql`insert into app.suppressions (channel, address, reason) values ('email', 'hello@a.example', 'unsubscribed')`;
      return approveDraft(sql, await seedDraft(sql, seeded));
    });
    await fails(withOwner(A, (sql) => deliver(sql, draft)), /opted out/);
    await fails(withOwner(A, (sql) => deliver(sql, draft, 'manual')), /opted out/);
    await fails(withOwner(A, (sql) => sql`delete from app.suppressions`), /permission denied/);
  });

  it('requires sender identity and enforces the daily limit', async () => {
    const draft = await withOwner(A, async (sql) => approveDraft(sql, await seedDraft(sql, seeded)));
    await fails(withOwner(A, (sql) => deliver(sql, draft)), /postal address/);
    await fails(withOwner(A, async (sql) => {
      await setSender(sql);
      await sql`update app.owners set daily_send_limit = 0`;
      await deliver(sql, draft);
    }), /Daily send limit/);
  });

  it('refuses a contact from a different company', async () => {
    const other = await withOwner(A, (sql) => seedLead(sql, 'b'));
    await fails(withOwner(A, (sql) => seedDraft(sql, { ...seeded, contact: other.contact })), /does not belong/);
  });

  it('shares a demo only after approval, and withdraws it on change', async () => {
    const demo = await withOwner(A, async (sql) => {
      const [row] = await sql`insert into app.demos (lead_id, requirements) values (${seeded.lead.id}, 'A booking page') returning *`;
      const [ready] = await sql`update app.demos set html = '<p>x</p>', status = 'ready' where id = ${row.id} returning *`;
      return ready;
    });
    const share = (sql) => sql`update app.demos set status = 'shared', share_token_hash = 'hash', share_expires_at = now() + interval '1 day' where id = ${demo.id}`;
    await fails(withOwner(A, share), /Approval record required/);
    const shown = async () => (await serverSql()`select app.shared_demo('hash') as html`)[0].html;
    await withOwner(A, async (sql) => {
      await sql`insert into app.approvals ${sql({ entity_type: 'demo', entity_id: demo.id, content_hash: demo.content_hash, decision: 'approved' })}`;
      await share(sql);
    });
    expect(await shown()).toBe('<p>x</p>');
    await withOwner(A, (sql) => sql`update app.demos set html = '<p>y</p>' where id = ${demo.id}`);
    expect(await shown()).toBe(null);
  });
});

describe('records and limits', () => {
  it('keeps audit events append-only, even for privileged roles', async () => {
    await withOwner(A, (sql) => sql`insert into app.audit_events (actor, action, entity_type) values ('owner', 'x', 'lead')`);
    await fails(withOwner(A, (sql) => sql`delete from app.audit_events`), /permission denied/);
    await fails(admin`update app.audit_events set action = 'y'`, /append-only/);
  });

  it('prevents duplicate companies by domain and by name', async () => {
    await fails(withOwner(A, (sql) => sql`insert into app.companies (name, domain) values ('Other', 'a.example')`), /duplicate key/);
    await withOwner(A, (sql) => sql`insert into app.companies (name, city, country) values ('Salon', 'Accra', 'GH')`);
    await fails(withOwner(A, (sql) => sql`insert into app.companies (name, city, country) values ('SALON', 'accra', 'GH')`), /duplicate key/);
  });

  it('claims each job once, recovers stalled jobs, and then gives up', async () => {
    const claim = () => serverSql()`select * from app.claim_job(60)`;
    await withOwner(A, (sql) => sql`insert into app.jobs (kind, lead_id, max_attempts) values ('research', ${seeded.lead.id}, 2)`);
    await fails(withOwner(A, (sql) => sql`insert into app.jobs (kind, lead_id) values ('research', ${seeded.lead.id})`), /duplicate key/);
    const claims = await Promise.all([claim(), claim(), claim()]);
    expect(claims.flat()).toHaveLength(1);
    await admin`update app.jobs set locked_until = now() - interval '1 second'`;
    const [second] = await claim();
    expect(second.attempts).toBe(2);
    expect(second.lock_token).not.toBe(claims.flat()[0].lock_token);
    await admin`update app.jobs set locked_until = now() - interval '1 second'`;
    expect(await claim()).toHaveLength(0);
    expect((await admin`select status from app.jobs`)[0].status).toBe('failed');
  });

  it('limits request rates', async () => {
    const hit = async (key) => (await serverSql()`select app.hit_rate_limit(${key}, 2, 86400) as ok`)[0].ok;
    const key = randomUUID();
    expect([await hit(key), await hit(key), await hit(key), await hit(randomUUID())]).toEqual([true, true, false, true]);
  });

  it('never lets concurrent calls exceed the AI budget', async () => {
    await withOwner(A, (sql) => sql`update app.owners set ai_daily_token_limit = 1000`);
    const reserve = () => withOwner(A, async (sql) => (await sql`select app.reserve_ai_tokens('t', 'p', 'm', 'v', 400) as id`)[0].id);
    const ids = await Promise.all([reserve(), reserve(), reserve(), reserve()]);
    expect(ids.filter(Boolean)).toHaveLength(2);
    await withOwner(A, (sql) => sql`update app.owners set ai_enabled = false, ai_daily_token_limit = 1000000`);
    expect(await reserve()).toBe(null);
  });

  it('purges archived companies only after the retention period', async () => {
    const purge = async () => (await serverSql()`select app.purge_expired() as n`)[0].n;
    await admin`update app.companies set archived_at = now() - interval '729 days'`;
    expect(await purge()).toBe(0);
    await admin`update app.companies set archived_at = now() - interval '731 days'`;
    expect(await purge()).toBe(1);
    expect(await withOwner(A, (sql) => sql`select * from app.leads`)).toHaveLength(0);
  });
});

describe('learning integrity', () => {
  it('only calls a model fine-tuned when a training run exists', async () => {
    await fails(withOwner(A, (sql) => sql`insert into app.models (task, provider, model, kind) values ('outreach_draft', 'p', 'm', 'fine_tuned')`), /violates check constraint/);
  });

  it('activates a model only after its latest evaluation passes', async () => {
    const [model] = await withOwner(A, (sql) => sql`insert into app.models (task, provider, model, kind, status) values ('outreach_draft', 'p', 'm', 'base', 'active') returning *`);
    expect(model.status).toBe('candidate');
    const activate = () => withOwner(A, (sql) => sql`update app.models set status = 'active' where id = ${model.id}`);
    const evaluate = (passed) => withOwner(A, (sql) => sql`insert into app.evaluations ${sql({
      task: 'outreach_draft', model_id: model.id, prompt_version: 'v', suite_hash: 'h', examples: 1, metrics: {}, baseline_metrics: {}, passed,
    })}`);
    await fails(activate(), /evaluation must pass/);
    await evaluate(true);
    await evaluate(false);
    await fails(activate(), /evaluation must pass/);
    await evaluate(true);
    await activate();
  });

  it('refuses examples that do not come from a verified record', async () => {
    const [set] = await withOwner(A, (sql) => sql`insert into app.datasets (task, version, content_hash) values ('reply_classification', 1, 'h') returning *`);
    const add = (id) => withOwner(A, (sql) => sql`insert into app.dataset_examples ${sql({
      dataset_id: set.id, split: 'train', input: {}, expected: {}, source_type: 'message', source_id: id,
    })}`);
    await fails(add(randomUUID()), /verified record/);
    const [message] = await withOwner(A, (sql) => sql`insert into app.messages (lead_id, direction, channel, body, label, label_source) values (${seeded.lead.id}, 'inbound', 'email', 'hi', 'other', 'rules') returning id`);
    await fails(add(message.id), /verified record/);
    await withOwner(A, (sql) => sql`update app.messages set owner_label = 'other' where id = ${message.id}`);
    await add(message.id);
  });

  it('blocks a learned scoring version that failed its evaluation', async () => {
    await fails(withOwner(A, async (sql) => {
      const [set] = await sql`insert into app.datasets (task, version, content_hash) values ('lead_scoring', 1, 'h') returning *`;
      await sql`insert into app.scoring_models ${sql({ version: 2, origin: 'learned', weights: {}, dataset_id: set.id, metrics: { passed: false }, status: 'active' })}`;
    }), /did not pass/);
  });
});
