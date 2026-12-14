import type { Db } from './db'

// Idempotent schema. Runs once per server process; an advisory lock stops two
// cold starts from creating the same objects at once. Calendar dates are text
// (YYYY-MM-DD) so no time zone can shift them.
const DATE = `~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`

export const SCHEMA_SQL = `
create table if not exists meta (
  key text primary key,
  value text not null
);

create table if not exists companies (
  id text primary key check (id ~ '^C[0-9]{3,}$'),
  name text not null check (length(trim(name)) > 0),
  stage text not null default 'need_to_contact',
  owner text not null default '',
  next_step text not null default '',
  next_step_due text check (next_step_due is null or next_step_due ${DATE}),
  segment text not null default '',
  markets text not null default '',
  hq_city text not null default '',
  hq_country text not null default '',
  legal_entity text not null default '',
  ownership text not null default '',
  european_offices text not null default '',
  website text not null default '',
  contact_route text not null default '',
  fit_notes text not null default '',
  research_gaps text not null default '',
  researched_on text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

create table if not exists people (
  id text primary key check (id ~ '^P[0-9]{3,}$'),
  company_id text not null references companies(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  title text not null default '',
  office text not null default '',
  role_group text not null default '',
  evidence text not null default '',
  source_url text not null default '',
  seen text not null default '',
  title_checked boolean not null default false,
  notes text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
create index if not exists people_company on people(company_id);

create table if not exists projects (
  id text primary key check (id ~ '^J[0-9]{3,}$'),
  company_id text not null references companies(id) on delete cascade,
  type text not null default '',
  name text not null default '',
  city text not null default '',
  country text not null default '',
  capacity text not null default '',
  power_basis text not null default '',
  basis_as_stated text not null default '',
  status text not null default '',
  year text not null default '',
  evidence text not null default '',
  source_url text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
create index if not exists projects_company on projects(company_id);

create table if not exists software (
  id text primary key check (id ~ '^S[0-9]{3,}$'),
  company_id text not null references companies(id) on delete cascade,
  tool text not null check (length(trim(tool)) > 0),
  category text not null default '',
  evidence text not null default '',
  source_url text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
create index if not exists software_company on software(company_id);

create table if not exists sources (
  id text primary key check (id ~ '^R[0-9]{3,}$'),
  company_id text not null references companies(id) on delete cascade,
  title text not null default '',
  publisher text not null default '',
  date text not null default '',
  type text not null default '',
  url text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
create index if not exists sources_company on sources(company_id);

create table if not exists interactions (
  id serial primary key,
  company_id text not null references companies(id) on delete cascade,
  person_id text references people(id) on delete set null,
  date text not null check (date ${DATE}),
  channel text not null,
  direction text not null,
  summary text not null default '',
  outcome text not null default '',
  next_step text not null default '',
  next_step_due text check (next_step_due is null or next_step_due ${DATE}),
  logged_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists interactions_company on interactions(company_id);

create table if not exists activity (
  id serial primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  entity text not null,
  entity_id text not null default '',
  company_id text,
  summary text not null default '',
  detail jsonb
);
create index if not exists activity_company on activity(company_id);
`

export const SCHEMA_VERSION = '1'

export async function ensureSchema(db: Db): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query('select pg_advisory_xact_lock(724501)')
    for (const statement of SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean)) {
      await tx.query(statement)
    }
    await tx.query(
      `insert into meta(key, value) values ('schema_version', $1)
       on conflict (key) do update set value = excluded.value`,
      [SCHEMA_VERSION],
    )
  })
}
