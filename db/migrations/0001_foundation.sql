-- Foundation: schema, runtime role, owner context, shared helpers.
--
-- Everything lives in the "app" schema, which Supabase's Data API does not
-- expose. The web server connects as "app_server", which has no table access of
-- its own: it must switch to "app_user" and name an owner, after which row-level
-- security limits it to that owner's rows. Supabase's anon, authenticated, and
-- service_role API roles receive no grants here.

create schema app;
create schema private;
revoke all on schema app, private from public;

do $$
begin
  if not exists (select from pg_roles where rolname = 'app_user') then
    create role app_user nologin noinherit;
  end if;
  -- Created without LOGIN. The operator grants login and a password out of band
  -- (see docs/DEPLOYMENT.md), so no credential is ever in a migration.
  if not exists (select from pg_roles where rolname = 'app_server') then
    create role app_server nologin noinherit;
  end if;
end $$;
grant app_user to app_server;
alter role app_server set statement_timeout = '15s';
grant usage on schema app to app_user, app_server;

create function app.current_owner() returns uuid
language sql stable
set search_path = ''
as $$ select nullif(current_setting('app.owner_id', true), '')::uuid $$;

create function app.touch_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;

-- Applies the standard owner rules to a table: forced RLS, one owner policy,
-- an updated_at trigger when the column exists, and an explicit grant list.
create function private.protect(tbl regclass, privileges text default 'select, insert, update, delete')
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('alter table %s enable row level security', tbl);
  execute format('alter table %s force row level security', tbl);
  execute format(
    'create policy owner_only on %s to app_user using (owner_id = (select app.current_owner())) with check (owner_id = (select app.current_owner()))',
    tbl);
  execute format('grant %s on %s to app_user', privileges, tbl);
  if exists (select from pg_attribute where attrelid = tbl and attname = 'updated_at' and not attisdropped) then
    execute format('create trigger touch before update on %s for each row execute function app.touch_updated_at()', tbl);
  end if;
end $$;

-- The owner. The id matches the Supabase Auth user id.
create table app.owners (
  owner_id uuid primary key,
  email text not null unique check (email = lower(email) and length(email) <= 320),
  business_name text not null default '' check (length(business_name) <= 200),
  sender_name text not null default '' check (length(sender_name) <= 200),
  sender_address text not null default '' check (length(sender_address) <= 500),
  target_industries text[] not null default '{}',
  target_countries text[] not null default '{}',
  ai_enabled boolean not null default true,
  ai_daily_token_limit integer not null default 100000 check (ai_daily_token_limit between 0 and 10000000),
  daily_send_limit integer not null default 20 check (daily_send_limit between 0 and 200),
  retention_days integer not null default 730 check (retention_days between 30 and 3650),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select private.protect('app.owners', 'select, update');

-- Single-owner product: the first approved sign-in claims the installation, and
-- every later identity is refused here, whatever the application layer does.
create function app.claim_owner(p_id uuid, p_email text) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('app.claim_owner'));
  if not exists (select from app.owners) then
    insert into app.owners (owner_id, email) values (p_id, lower(p_email));
    return true;
  end if;
  return exists (select from app.owners where owner_id = p_id);
end $$;

-- Append-only audit trail. There is no update or delete grant, and the trigger
-- stops privileged roles from rewriting history by accident.
create table app.audit_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  actor text not null check (actor in ('owner', 'system', 'mcp', 'webhook', 'recipient')),
  action text not null check (length(action) between 1 and 100),
  entity_type text not null,
  entity_id uuid,
  detail jsonb not null default '{}' check (pg_column_size(detail) <= 8192),
  created_at timestamptz not null default clock_timestamp()
);
create index on app.audit_events (owner_id, created_at desc);
create index on app.audit_events (entity_id);
select private.protect('app.audit_events', 'select, insert');

create function app.refuse_change() returns trigger
language plpgsql
set search_path = ''
as $$ begin raise exception '% is append-only', tg_table_name using errcode = 'restrict_violation'; end $$;
create trigger append_only before update or delete on app.audit_events
  for each row execute function app.refuse_change();

-- Fixed-window rate limits. Keys are hashes, so no address or email is stored.
create table private.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  primary key (key, window_start)
);
create function app.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  h text := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  n integer;
begin
  delete from private.rate_limits where window_start < now() - interval '2 days';
  insert into private.rate_limits as r (key, window_start) values (h, w)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning hits into n;
  return n <= p_limit;
end $$;

revoke execute on all functions in schema app from public;
grant execute on function app.current_owner() to app_user, app_server;
grant execute on function app.claim_owner(uuid, text), app.hit_rate_limit(text, integer, integer) to app_server;
