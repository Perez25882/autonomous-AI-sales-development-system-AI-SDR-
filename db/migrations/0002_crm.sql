-- CRM: services, companies, contacts, leads, notes, activities.
-- Composite (owner_id, id) keys let foreign keys prove that linked records
-- belong to the same owner. Foreign key checks bypass RLS, so this matters.

create table app.services (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null default '' check (length(description) <= 2000),
  -- Kinds of observed problem this service can fix; matched to evidence.
  addresses text[] not null default '{}',
  price_note text not null default '' check (length(price_note) <= 200),
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, name)
);
select private.protect('app.services');

create table app.companies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  name text not null check (length(btrim(name)) between 1 and 300),
  website text check (website ~ '^https?://' and length(website) <= 2000),
  -- Normalised host, used to prevent duplicates.
  domain text check (domain = lower(domain)),
  industry text not null default '' check (length(industry) <= 200),
  city text not null default '' check (length(city) <= 200),
  country text not null default '' check (country = '' or country ~ '^[A-Z]{2}$'),
  identity_verified boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id)
);
create unique index companies_domain_once on app.companies (owner_id, domain) where domain is not null;
-- Without a website the best available identity is name plus place.
create unique index companies_name_once on app.companies (owner_id, lower(name), lower(city), country) where domain is null;
select private.protect('app.companies');

-- Where a record came from. Every lead has one; manual entry is explicit.
create table app.sources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  company_id uuid not null,
  kind text not null check (kind in ('manual', 'csv_import', 'openstreetmap', 'website')),
  url text check (url ~ '^https?://'),
  external_id text,
  attribution text not null default '',
  retrieved_at timestamptz not null default now(),
  foreign key (owner_id, company_id) references app.companies (owner_id, id) on delete cascade,
  unique (owner_id, id),
  check (kind in ('manual', 'csv_import') or url is not null)
);
create unique index sources_external_once on app.sources (owner_id, kind, external_id) where external_id is not null;
create index on app.sources (company_id);
select private.protect('app.sources', 'select, insert, delete');

create table app.contacts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  company_id uuid not null,
  name text not null default '' check (length(name) <= 200),
  role text not null default '' check (length(role) <= 200),
  channel text not null check (channel in ('email', 'phone', 'whatsapp', 'contact_form')),
  address text not null check (length(btrim(address)) between 3 and 2000),
  -- Why contacting this address is legitimate. Recorded before any outreach.
  basis text not null check (basis in ('published_business_contact', 'inbound_enquiry', 'existing_relationship', 'consent')),
  source_url text check (source_url ~ '^https?://'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, company_id) references app.companies (owner_id, id) on delete cascade,
  unique (owner_id, id),
  unique (owner_id, company_id, channel, address),
  check (basis <> 'published_business_contact' or source_url is not null),
  check (channel <> 'email' or address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
select private.protect('app.contacts');

create table app.leads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  company_id uuid not null,
  status text not null default 'new' check (status in
    ('new', 'researched', 'qualified', 'contacted', 'replied', 'interested', 'proposal', 'won', 'lost', 'disqualified')),
  notes text not null default '' check (length(notes) <= 10000),
  score integer check (score between 0 and 100),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, company_id) references app.companies (owner_id, id) on delete cascade,
  unique (owner_id, id),
  unique (owner_id, company_id)
);
create index on app.leads (owner_id, status);
select private.protect('app.leads');

create table app.activities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default app.current_owner() references app.owners,
  lead_id uuid not null,
  kind text not null check (length(kind) between 1 and 60),
  summary text not null check (length(summary) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (owner_id, lead_id) references app.leads (owner_id, id) on delete cascade
);
create index on app.activities (lead_id, created_at desc);
create index on app.activities (owner_id, created_at desc);
select private.protect('app.activities', 'select, insert');

create function app.record_status_change() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into app.activities (owner_id, lead_id, kind, summary)
  values (new.owner_id, new.id, 'status', format('Status changed from %s to %s', old.status, new.status));
  return new;
end $$;
create trigger status_change after update of status on app.leads
  for each row when (old.status is distinct from new.status) execute function app.record_status_change();
