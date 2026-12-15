import type { Db } from './db'

// Idempotent schema. Checked once per server process: when meta already holds
// the current SCHEMA_VERSION or a newer one no DDL runs at all, so a cold start
// never queues behind a write. Bump SCHEMA_VERSION with every change to SCHEMA_SQL, or
// existing databases never receive it. When DDL must run, an advisory lock
// stops two cold starts from creating the same objects at once. Calendar dates
// are text (YYYY-MM-DD) so no time zone can shift them.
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

create table if not exists login_failures (
  bucket text not null,
  window_start timestamptz not null,
  failures int not null default 0 check (failures >= 0),
  primary key (bucket, window_start)
);

insert into meta(key, value)
select 'data_version', coalesce(max(id), 0)::text from activity
on conflict (key) do nothing;

-- Ids deleted in the app, so that Merge never adds them back, and, for a
-- deleted person, a SHA-256 hash of their company id and name key, so that no
-- import adds them back under a new id either. The name itself is not kept.
create table if not exists removed_ids (
  id text primary key,
  company_id text not null default '',
  person_key text not null default '',
  removed_at timestamptz not null default now()
);
create index if not exists removed_ids_person_key on removed_ids(person_key);

-- The high-water mark of each id table (lib/repo.ts nextId), set from the ids
-- already stored, so that data written before the marks existed never gives a
-- deleted top id out again.
insert into meta(key, value)
select 'next_id:companies', (coalesce(max(substring(id from 2)::bigint), 0) + 1)::text from companies
on conflict (key) do update set value = greatest(meta.value::bigint, excluded.value::bigint)::text;

insert into meta(key, value)
select 'next_id:people', (coalesce(max(substring(id from 2)::bigint), 0) + 1)::text from people
on conflict (key) do update set value = greatest(meta.value::bigint, excluded.value::bigint)::text;

insert into meta(key, value)
select 'next_id:projects', (coalesce(max(substring(id from 2)::bigint), 0) + 1)::text from projects
on conflict (key) do update set value = greatest(meta.value::bigint, excluded.value::bigint)::text;

insert into meta(key, value)
select 'next_id:software', (coalesce(max(substring(id from 2)::bigint), 0) + 1)::text from software
on conflict (key) do update set value = greatest(meta.value::bigint, excluded.value::bigint)::text;

insert into meta(key, value)
select 'next_id:sources', (coalesce(max(substring(id from 2)::bigint), 0) + 1)::text from sources
on conflict (key) do update set value = greatest(meta.value::bigint, excluded.value::bigint)::text
`

export const SCHEMA_VERSION = '4'

// How long DDL may wait for a table lock before it gives up and tries again.
// CREATE INDEX IF NOT EXISTS locks its table even when the index exists, so
// without a limit a cold start waits for every open write, and it can deadlock
// with a Replace import that locks the same tables in the other order.
export const SCHEMA_LOCK_TIMEOUT = '3s'

const RETRYABLE = new Set(['40P01', '55P03']) // deadlock detected, lock not available

// The schema version stored in the database, or null when there is none yet
// (a new database has no meta table).
export async function storedSchemaVersion(db: Db): Promise<string | null> {
  const t = await db.query<{ t: string | null }>(`select to_regclass('meta')::text as t`)
  if (!t[0]?.t) return null
  const rows = await db.query<{ value: string }>(`select value from meta where key = 'schema_version'`)
  return rows[0]?.value ?? null
}

// True when the stored version is the code's or newer. A newer one means a
// newer build already upgraded the database, for example after an Instant
// Rollback or with a preview deployment on the shared database; schema changes
// are additive, so the older build runs no DDL either. Anything that is not a
// whole number counts as out of date and is written over.
export function schemaIsCurrent(stored: string | null): boolean {
  return stored !== null && /^[0-9]+$/.test(stored) && Number(stored) >= Number(SCHEMA_VERSION)
}

async function applySchema(db: Db, lockTimeout: string): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query(`select set_config('lock_timeout', $1, true)`, [lockTimeout])
    await tx.query('select pg_advisory_xact_lock(724501)')
    // Another cold start may have finished while this one waited.
    if (schemaIsCurrent(await storedSchemaVersion(tx))) return
    for (const statement of SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean)) {
      await tx.query(statement)
    }
    // Never lowers the version, so an older build still running cannot make
    // every newer cold start run the DDL again.
    await tx.query(
      `insert into meta(key, value) values ('schema_version', $1)
       on conflict (key) do update set value = excluded.value
       where case when meta.value ~ '^[0-9]+$' then meta.value::int < excluded.value::int else true end`,
      [SCHEMA_VERSION],
    )
  })
}

export async function ensureSchema(db: Db, opts: { lockTimeout?: string } = {}): Promise<void> {
  if (schemaIsCurrent(await storedSchemaVersion(db))) return
  const lockTimeout = opts.lockTimeout ?? SCHEMA_LOCK_TIMEOUT
  try {
    await applySchema(db, lockTimeout)
  } catch (e) {
    if (!RETRYABLE.has(String((e as { code?: unknown })?.code ?? ''))) throw e
    await applySchema(db, lockTimeout)
  }
}
