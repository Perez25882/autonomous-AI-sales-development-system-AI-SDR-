-- Background jobs, research reports, evidence, qualification, recommendations.

create table app.jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  kind text not null check (kind in ('discover', 'research', 'draft', 'classify_reply', 'demo', 'evaluate')),
  lead_id uuid,
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  attempts integer not null default 0,
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  -- Fences a worker whose lock expired and was taken by another.
  lock_token uuid,
  error text check (length(error) <= 500),
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade
);
create index jobs_ready on app.jobs (run_after) where status in ('queued', 'running');
create index on app.jobs (owner_id, created_at desc);
-- One live job per kind and target: repeat clicks cannot queue duplicates.
create unique index jobs_one_live on app.jobs (owner_id, kind, coalesce(lead_id::text, ''), md5(payload::text))
  where status in ('queued', 'running');
select private.protect('app.jobs', 'select, insert, update');

-- Claims one due job across owners. Expired locks are recovered; a job that used
-- all its attempts is failed rather than run again.
create function app.claim_job(p_lock_seconds integer, p_job_id uuid default null)
returns table (id uuid, owner_id uuid, kind text, lead_id uuid, payload jsonb, attempts integer, max_attempts integer, lock_token uuid)
language plpgsql security definer
set search_path = ''
as $$
begin
  update app.jobs j set status = 'failed', locked_until = null, lock_token = null,
    error = 'Stopped responding on every attempt'
  where j.status = 'running' and j.locked_until < now() and j.attempts >= j.max_attempts;

  return query
  update app.jobs j set status = 'running', attempts = j.attempts + 1, error = null,
    locked_until = now() + make_interval(secs => p_lock_seconds), lock_token = gen_random_uuid()
  where j.id = (
    select c.id from app.jobs c
    where (p_job_id is null or c.id = p_job_id)
      and c.attempts < c.max_attempts
      and ((c.status = 'queued' and c.run_after <= now()) or (c.status = 'running' and c.locked_until < now()))
    order by c.run_after limit 1 for update skip locked)
  returning j.id, j.owner_id, j.kind, j.lead_id, j.payload, j.attempts, j.max_attempts, j.lock_token;
end $$;
revoke execute on function app.claim_job(integer, uuid) from public;
grant execute on function app.claim_job(integer, uuid) to app_server;

create table app.research_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  status text not null check (status in ('complete', 'partial', 'failed')),
  url text not null,
  final_url text,
  http_status integer,
  failure text check (length(failure) <= 500),
  pages jsonb not null default '[]',
  summary text not null default '' check (length(summary) <= 4000),
  retrieved_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  unique (owner_id, id),
  check (status <> 'failed' or failure is not null)
);
create index on app.research_reports (lead_id, created_at desc);
select private.protect('app.research_reports', 'select, insert, delete');

-- A claim cannot exist without a source URL, a retrieval time, and an excerpt.
create table app.evidence (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  report_id uuid not null,
  kind text not null check (kind in ('fact', 'problem')),
  category text not null check (length(category) between 1 and 60),
  claim text not null check (length(claim) between 1 and 500),
  excerpt text not null check (length(excerpt) between 1 and 1000),
  source_url text not null check (source_url ~ '^https?://'),
  severity integer not null default 0 check (severity between 0 and 3),
  confidence numeric(3,2) not null check (confidence between 0 and 1),
  retrieved_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, report_id) references app.research_reports (owner_id, id) on delete cascade,
  unique (owner_id, id)
);
create index on app.evidence (lead_id);
create index on app.evidence (report_id);
select private.protect('app.evidence', 'select, insert, delete');

-- Scoring weights. Version 1 is hand-set; later versions are fitted to outcomes.
create table app.scoring_models (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  version integer not null check (version > 0),
  origin text not null check (origin in ('default', 'learned')),
  weights jsonb not null,
  dataset_id uuid,
  metrics jsonb not null default '{}',
  status text not null default 'candidate' check (status in ('candidate', 'active', 'retired')),
  created_at timestamptz not null default now(),
  unique (owner_id, version),
  unique (owner_id, id),
  check (origin = 'default' or dataset_id is not null)
);
create unique index scoring_one_active on app.scoring_models (owner_id) where status = 'active';
select private.protect('app.scoring_models', 'select, insert, update');

create table app.qualification_scores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  report_id uuid,
  scoring_model_id uuid not null,
  score integer not null check (score between 0 and 100),
  -- [{factor, value, weight, points, reason, evidence_ids}]
  breakdown jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, report_id) references app.research_reports (owner_id, id) on delete cascade,
  foreign key (owner_id, scoring_model_id) references app.scoring_models (owner_id, id)
);
create index on app.qualification_scores (lead_id, created_at desc);
select private.protect('app.qualification_scores', 'select, insert, delete');

create table app.recommendations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  service_id uuid not null,
  strength integer not null check (strength between 1 and 100),
  reason text not null check (length(reason) <= 1000),
  evidence_ids uuid[] not null check (cardinality(evidence_ids) > 0),
  created_at timestamptz not null default now(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade,
  foreign key (owner_id, service_id) references app.services (owner_id, id) on delete cascade,
  unique (owner_id, lead_id, service_id)
);
select private.protect('app.recommendations');
