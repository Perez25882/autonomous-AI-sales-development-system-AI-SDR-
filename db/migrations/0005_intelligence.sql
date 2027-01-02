-- AI usage ledger, model registry, datasets, evaluations, training, MCP tokens.

create table app.ai_usage (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  task text not null,
  provider text not null,
  model text not null,
  prompt_version text not null,
  -- "reserved" rows hold the worst-case token count while a call is running, so
  -- concurrent calls cannot overspend. Unfinished reservations still count.
  status text not null default 'reserved' check (status in
    ('reserved', 'ok', 'invalid_output', 'timeout', 'rate_limited', 'error')),
  tokens integer not null check (tokens >= 0),
  latency_ms integer,
  created_at timestamptz not null default now()
);
create index on app.ai_usage (owner_id, created_at desc);
select private.protect('app.ai_usage', 'select, insert, update');

create function app.reserve_ai_tokens(p_task text, p_provider text, p_model text, p_prompt_version text, p_tokens integer)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  cap integer;
  used bigint;
  new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('app.ai_usage'), hashtext(app.current_owner()::text));
  select case when ai_enabled then ai_daily_token_limit else 0 end into cap from app.owners;
  select coalesce(sum(tokens), 0) into used from app.ai_usage where created_at > now() - interval '24 hours';
  if used + p_tokens > coalesce(cap, 0) then return null; end if;
  insert into app.ai_usage (task, provider, model, prompt_version, tokens)
  values (p_task, p_provider, p_model, p_prompt_version, p_tokens) returning id into new_id;
  return new_id;
end $$;

-- Frozen, versioned snapshots of owner-verified records.
create table app.datasets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  task text not null check (task in ('reply_classification', 'outreach_draft', 'lead_scoring')),
  version integer not null,
  content_hash text not null,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, task, version),
  unique (owner_id, task, content_hash)
);
select private.protect('app.datasets', 'select, insert');

create table app.dataset_examples (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  dataset_id uuid not null,
  split text not null check (split in ('train', 'test')),
  input jsonb not null,
  expected jsonb not null,
  -- The real record this came from. Nothing synthetic can be added.
  source_type text not null check (source_type in ('message', 'draft', 'outcome')),
  source_id uuid not null,
  foreign key (owner_id, dataset_id) references app.datasets (owner_id, id),
  unique (dataset_id, source_id)
);
select private.protect('app.dataset_examples', 'select, insert');

create function app.guard_example() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  verified boolean;
begin
  verified := case new.source_type
    when 'message' then exists (select from app.messages where id = new.source_id and owner_label is not null)
    when 'draft' then exists (select from app.drafts where id = new.source_id and status = 'sent')
    when 'outcome' then exists (select from app.outcomes where id = new.source_id)
  end;
  if not verified then
    raise exception 'Examples must come from a verified record' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger guard before insert on app.dataset_examples for each row execute function app.guard_example();

alter table app.scoring_models add foreign key (owner_id, dataset_id) references app.datasets (owner_id, id);

create table app.training_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  dataset_id uuid not null,
  base_model text not null,
  method text not null check (method in ('lora')),
  artifact_sha256 text not null check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  metrics jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (owner_id, dataset_id) references app.datasets (owner_id, id),
  unique (owner_id, id),
  unique (owner_id, artifact_sha256)
);
select private.protect('app.training_runs', 'select, insert');

create table app.models (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  task text not null check (task in ('reply_classification', 'outreach_draft', 'demo_copy')),
  provider text not null,
  model text not null check (length(model) between 1 and 200),
  kind text not null check (kind in ('base', 'fine_tuned')),
  training_run_id uuid,
  status text not null default 'candidate' check (status in ('candidate', 'active', 'retired')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, training_run_id) references app.training_runs (owner_id, id),
  unique (owner_id, id),
  unique (owner_id, task, provider, model),
  -- "Fine-tuned" is only possible with a recorded training run.
  check ((kind = 'fine_tuned') = (training_run_id is not null))
);
create unique index models_one_active on app.models (owner_id, task) where status = 'active';
select private.protect('app.models', 'select, insert, update');

create table app.evaluations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  task text not null,
  -- Null means the built-in rules, which are the baseline to beat.
  model_id uuid,
  prompt_version text not null,
  -- Null means the built-in regression suite shipped with the code.
  dataset_id uuid,
  suite_hash text not null,
  examples integer not null check (examples > 0),
  metrics jsonb not null,
  baseline_metrics jsonb not null,
  passed boolean not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, model_id) references app.models (owner_id, id),
  foreign key (owner_id, dataset_id) references app.datasets (owner_id, id)
);
create index on app.evaluations (model_id, created_at desc);
select private.protect('app.evaluations', 'select, insert');

create function app.guard_model() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'candidate';
  elsif (new.task, new.provider, new.model, new.kind, new.training_run_id)
      is distinct from (old.task, old.provider, old.model, old.kind, old.training_run_id) then
    raise exception 'Model identity cannot change' using errcode = 'check_violation';
  elsif new.status = 'active' and old.status <> 'active' and not coalesce((
    select e.passed from app.evaluations e where e.model_id = new.id order by e.created_at desc limit 1), false) then
    raise exception 'The latest evaluation must pass before a model is used' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger guard before insert or update on app.models for each row execute function app.guard_model();

create table app.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  name text not null check (length(btrim(name)) between 1 and 100),
  token_hash text not null unique,
  can_write boolean not null default false,
  expires_at timestamptz not null check (expires_at <= created_at + interval '366 days'),
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
select private.protect('app.mcp_tokens', 'select, insert, update');

create function app.authenticate_mcp(p_token_hash text) returns table (owner_id uuid, token_id uuid, can_write boolean)
language sql security definer
set search_path = ''
as $$
  update app.mcp_tokens t set last_used_at = now()
  where t.token_hash = p_token_hash and t.revoked_at is null and t.expires_at > now()
  returning t.owner_id, t.id, t.can_write
$$;

revoke execute on function app.reserve_ai_tokens(text, text, text, text, integer), app.authenticate_mcp(text) from public;
grant execute on function app.reserve_ai_tokens(text, text, text, text, integer) to app_user;
grant execute on function app.authenticate_mcp(text) to app_server;

create function app.guard_scoring_model() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.weights, new.metrics, new.origin, new.dataset_id)
      is distinct from (old.weights, old.metrics, old.origin, old.dataset_id) then
    raise exception 'A scoring version cannot be edited' using errcode = 'check_violation';
  end if;
  if new.status = 'active' and new.origin = 'learned' and (new.metrics ->> 'passed') is distinct from 'true' then
    raise exception 'This scoring version did not pass its evaluation' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger guard before insert or update on app.scoring_models for each row execute function app.guard_scoring_model();

-- Deleting a prospect also deletes the copies of their words in datasets.
-- Privacy outranks keeping an old dataset version complete.
create function app.forget_examples() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from app.dataset_examples where source_id = old.id;
  return old;
end $$;
revoke execute on function app.forget_examples() from public;
create index on app.dataset_examples (source_id);
create trigger forget after delete on app.messages for each row execute function app.forget_examples();
create trigger forget after delete on app.drafts for each row execute function app.forget_examples();
create trigger forget after delete on app.outcomes for each row execute function app.forget_examples();
