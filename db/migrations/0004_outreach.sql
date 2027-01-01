-- Outreach: drafts, approvals, deliveries, conversations, suppression,
-- follow-ups, outcomes, demos. The approval rules are enforced here, so no
-- application bug can send unapproved or edited content.

create table app.approvals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  entity_type text not null check (entity_type in ('draft', 'demo')),
  entity_id uuid not null,
  content_hash text not null,
  decision text not null check (decision in ('approved', 'rejected')),
  note text not null default '' check (length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index on app.approvals (entity_id, created_at desc);
select private.protect('app.approvals', 'select, insert');

create table app.drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  contact_id uuid not null,
  service_id uuid,
  channel text not null,
  recipient text not null,
  subject text not null default '' check (length(subject) <= 200 and subject !~ '[\r\n]'),
  body text not null check (length(btrim(body)) between 1 and 5000),
  evidence_ids uuid[] not null default '{}',
  is_follow_up boolean not null default false,
  generator text not null check (generator in ('template', 'ai')),
  model text,
  prompt_version text,
  -- The text as generated, kept to measure how much the owner had to change.
  generated_body text not null,
  rating smallint check (rating in (-1, 1)),
  content_hash text not null default '',
  status text not null default 'draft' check (status in ('draft', 'approved', 'rejected', 'sent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, contact_id) references app.contacts (owner_id, id) on delete cascade,
  foreign key (owner_id, service_id) references app.services (owner_id, id) on delete set null (service_id),
  unique (owner_id, id),
  check (generator = 'template' or (model is not null and prompt_version is not null))
);
create index on app.drafts (owner_id, status);
create index on app.drafts (lead_id);
select private.protect('app.drafts');

create function app.content_hash(variadic parts text[]) returns text
language sql immutable
set search_path = ''
as $$ select encode(sha256(convert_to(to_json(parts)::text, 'UTF8')), 'hex') $$;

create function app.guard_draft() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c app.contacts;
begin
  if tg_op = 'INSERT' then
    select * into c from app.contacts where id = new.contact_id;
    if c.id is null or c.company_id is distinct from (select company_id from app.leads where id = new.lead_id) then
      raise exception 'Contact does not belong to this lead' using errcode = 'check_violation';
    end if;
    new.channel := c.channel;
    new.recipient := c.address;
    new.status := 'draft';
  elsif old.status = 'sent' and (new.subject, new.body, new.recipient, new.channel, new.status)
      is distinct from (old.subject, old.body, old.recipient, old.channel, old.status) then
    raise exception 'A sent message cannot be changed' using errcode = 'check_violation';
  end if;
  new.content_hash := app.content_hash(new.channel, new.recipient, new.subject, new.body);
  if tg_op = 'UPDATE' then
    -- Any change to recipient, channel, or content withdraws the decision.
    if new.content_hash <> old.content_hash then
      new.status := 'draft';
    elsif new.status = 'approved' and old.status <> 'approved' and not exists (
      select from app.approvals a where a.entity_type = 'draft' and a.entity_id = new.id
        and a.decision = 'approved' and a.content_hash = new.content_hash) then
      raise exception 'Approval record required' using errcode = 'check_violation';
    elsif new.status = 'sent' and old.status <> 'sent' and not exists (
      select from app.deliveries d where d.draft_id = new.id and d.status in ('sent', 'delivered', 'bounced', 'complained')) then
      raise exception 'Delivery record required' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
create trigger guard before insert or update on app.drafts for each row execute function app.guard_draft();

-- Addresses that must never be contacted again. No update or delete grant.
create table app.suppressions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  channel text not null check (channel in ('email', 'phone', 'whatsapp', 'contact_form')),
  address text not null check (address = lower(btrim(address))),
  reason text not null check (reason in ('unsubscribed', 'replied_stop', 'bounced', 'complained', 'owner')),
  created_at timestamptz not null default now(),
  unique (owner_id, channel, address)
);
select private.protect('app.suppressions', 'select, insert');

create table app.deliveries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  draft_id uuid not null,
  lead_id uuid not null,
  approval_id uuid references app.approvals,
  method text not null check (method in ('resend', 'manual')),
  channel text not null,
  recipient text not null,
  content_hash text not null,
  -- "unknown" means the provider may have accepted it; a retry reuses this
  -- row's id as the idempotency key, so it cannot send twice.
  status text not null default 'sending' check (status in
    ('sending', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'unknown')),
  provider_message_id text unique,
  error text check (length(error) <= 500),
  -- Unguessable keys used in the unsubscribe link and the reply address.
  unsubscribe_key uuid not null unique default gen_random_uuid(),
  reply_key uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, draft_id) references app.drafts (owner_id, id) on delete cascade,
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  unique (owner_id, id)
);
-- A definite failure may be tried again as a new delivery. Anything that was,
-- or may have been, sent blocks a second one.
create unique index deliveries_one_per_draft on app.deliveries (draft_id) where status <> 'failed';
create index on app.deliveries (owner_id, created_at desc);
select private.protect('app.deliveries', 'select, insert, update');

create function app.guard_delivery() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  d app.drafts;
  o app.owners;
begin
  if tg_op = 'UPDATE' then
    if (new.draft_id, new.recipient, new.channel, new.content_hash, new.method, new.approval_id)
       is distinct from (old.draft_id, old.recipient, old.channel, old.content_hash, old.method, old.approval_id) then
      raise exception 'A delivery record cannot be redirected' using errcode = 'check_violation';
    end if;
    -- Retrying an uncertain send must still respect a later opt-out.
    if new.status = 'sending' and exists (
      select from app.suppressions s where s.channel = new.channel and s.address = lower(btrim(new.recipient))) then
      raise exception 'Recipient has opted out' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('app.deliveries'), hashtext(new.owner_id::text));
  select * into d from app.drafts where id = new.draft_id for update;
  select * into o from app.owners where owner_id = new.owner_id;
  if d.id is null or d.status <> 'approved' then
    raise exception 'Draft is not approved' using errcode = 'check_violation';
  end if;
  select a.id into new.approval_id from app.approvals a
  where a.entity_type = 'draft' and a.entity_id = d.id and a.decision = 'approved' and a.content_hash = d.content_hash
  order by a.created_at desc limit 1;
  if new.approval_id is null then
    raise exception 'No approval matches this exact content' using errcode = 'check_violation';
  end if;
  if exists (select from app.suppressions s where s.channel = d.channel and s.address = lower(btrim(d.recipient))) then
    raise exception 'Recipient has opted out' using errcode = 'check_violation';
  end if;
  if new.method = 'resend' then
    if d.channel <> 'email' then
      raise exception 'Only email can be sent automatically' using errcode = 'check_violation';
    end if;
    if btrim(o.sender_name) = '' or btrim(o.sender_address) = '' then
      raise exception 'Sender name and postal address are required' using errcode = 'check_violation';
    end if;
    if (select count(*) from app.deliveries x where x.method = 'resend' and x.created_at > now() - interval '24 hours') >= o.daily_send_limit then
      raise exception 'Daily send limit reached' using errcode = 'check_violation';
    end if;
  end if;
  new.lead_id := d.lead_id;
  new.channel := d.channel;
  new.recipient := d.recipient;
  new.content_hash := d.content_hash;
  return new;
end $$;
create trigger guard before insert or update on app.deliveries for each row execute function app.guard_delivery();

create table app.messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  contact_id uuid,
  delivery_id uuid,
  direction text not null check (direction in ('outbound', 'inbound')),
  channel text not null,
  subject text not null default '' check (length(subject) <= 500),
  body text not null check (length(body) between 1 and 20000),
  external_id text,
  -- Predicted by rules or a model; owner_label is the verified answer.
  label text check (label in ('interested', 'question', 'not_interested', 'opt_out', 'out_of_office', 'other')),
  label_source text check (label_source in ('rules', 'ai')),
  label_model text,
  owner_label text check (owner_label in ('interested', 'question', 'not_interested', 'opt_out', 'out_of_office', 'other')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, contact_id) references app.contacts (owner_id, id) on delete set null (contact_id),
  foreign key (owner_id, delivery_id) references app.deliveries (owner_id, id) on delete set null (delivery_id),
  unique (owner_id, id)
);
create unique index messages_external_once on app.messages (owner_id, external_id) where external_id is not null;
create index on app.messages (lead_id, created_at);
select private.protect('app.messages', 'select, insert, update');

create table app.follow_ups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  contact_id uuid not null,
  due_on date not null,
  note text not null default '' check (length(note) <= 500),
  status text not null default 'scheduled' check (status in ('scheduled', 'drafted', 'done', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, contact_id) references app.contacts (owner_id, id) on delete cascade,
  unique (owner_id, id)
);
create unique index follow_ups_one_open on app.follow_ups (owner_id, lead_id) where status = 'scheduled';
select private.protect('app.follow_ups');

-- Owner-entered results. These are the only ground truth used for learning.
create table app.outcomes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  service_id uuid,
  result text not null check (result in ('won', 'lost', 'no_response', 'not_interested')),
  value_amount numeric(14,2) check (value_amount >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  reason text not null default '' check (length(reason) <= 1000),
  -- The factor values behind the score when the lead was contacted.
  factors jsonb,
  predicted_score integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, service_id) references app.services (owner_id, id) on delete set null (service_id),
  unique (owner_id, lead_id),
  check ((value_amount is null) = (currency is null))
);
select private.protect('app.outcomes');

create table app.demos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  service_id uuid,
  requirements text not null check (length(btrim(requirements)) between 10 and 5000),
  brief jsonb,
  html text check (length(html) <= 500000),
  checks jsonb,
  generator text check (generator in ('template', 'ai')),
  content_hash text not null default '',
  status text not null default 'requested' check (status in ('requested', 'ready', 'failed', 'approved', 'rejected', 'shared', 'revoked')),
  failure text check (length(failure) <= 500),
  share_token_hash text unique,
  share_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, service_id) references app.services (owner_id, id) on delete set null (service_id),
  unique (owner_id, id),
  check (status not in ('ready', 'approved', 'shared') or html is not null),
  check (status <> 'shared' or (share_token_hash is not null and share_expires_at is not null))
);
create index on app.demos (lead_id);
select private.protect('app.demos');

create function app.guard_demo() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.content_hash := case when new.html is null then '' else app.content_hash(new.html) end;
  if tg_op = 'INSERT' then
    new.status := 'requested';
  elsif new.content_hash <> old.content_hash and old.status in ('approved', 'shared') then
    new.status := 'ready';
    new.share_token_hash := null;
    new.share_expires_at := null;
  elsif new.status in ('approved', 'shared') and new.status <> old.status and not exists (
    select from app.approvals a where a.entity_type = 'demo' and a.entity_id = new.id
      and a.decision = 'approved' and a.content_hash = new.content_hash) then
    raise exception 'Approval record required' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger guard before insert or update on app.demos for each row execute function app.guard_demo();

-- Narrow lookups for callers that have no session. Each exchanges an
-- unguessable key for the minimum needed to continue under row-level security.
create function app.delivery_owner(p_unsubscribe_key uuid default null, p_reply_key uuid default null, p_provider_id text default null)
returns table (owner_id uuid, delivery_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select d.owner_id, d.id from app.deliveries d
  where d.unsubscribe_key = p_unsubscribe_key or d.reply_key = p_reply_key or d.provider_message_id = p_provider_id
  limit 1
$$;

create function app.shared_demo(p_token_hash text) returns text
language sql stable security definer
set search_path = ''
as $$
  select d.html from app.demos d
  where d.share_token_hash = p_token_hash and d.status = 'shared' and d.share_expires_at > now()
$$;

-- Due follow-ups across owners, for the scheduler.
create function app.due_follow_ups() returns table (owner_id uuid, follow_up_id uuid)
language sql stable security definer
set search_path = ''
as $$ select f.owner_id, f.id from app.follow_ups f where f.status = 'scheduled' and f.due_on <= current_date order by f.due_on limit 50 $$;

-- Deletes companies, and everything under them, once archived past retention.
create function app.purge_expired() returns integer
language plpgsql security definer
set search_path = ''
as $$
declare n integer;
begin
  delete from app.companies c using app.owners o
  where o.owner_id = c.owner_id and c.archived_at < now() - make_interval(days => o.retention_days);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function app.delivery_owner(uuid, uuid, text), app.shared_demo(text), app.due_follow_ups(), app.purge_expired(), app.content_hash(text[]) from public;
grant execute on function app.delivery_owner(uuid, uuid, text), app.shared_demo(text), app.due_follow_ups(), app.purge_expired() to app_server;
grant execute on function app.content_hash(text[]) to app_user;
