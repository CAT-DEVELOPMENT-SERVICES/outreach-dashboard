// All reads and writes. Every write runs in a transaction (writeTx) and records
// one or more rows in `activity`; the transaction then moves on the data
// version in `meta` that clients poll to know when to refresh.

import { z } from 'zod'
import type { Db, Row } from './db'
import { contactDeleteEffects, removalSummary, sameNextStep } from './derive'
import { guardRecord } from './guard'
import {
  CompanyMatcher,
  ResearchFile,
  evidenceLabel,
  hostKey,
  matchKey,
  nameKey,
  normaliseBasis,
  plainKey,
  roleGroup,
  type CompanyMatch,
  type CompanyRef,
} from './research'
import { DEFAULT_STAGE, stageFromAny, stageLabel } from './stages'
import type { Activity, Company, DashboardState, Interaction, Person, Project, Software, Source } from './types'
import {
  CompanyCreate,
  CompanyDelete,
  CompanyPatch,
  InteractionCreate,
  InteractionPatch,
  PersonCreate,
  PersonPatch,
  ProjectCreate,
  ProjectPatch,
  SoftwareCreate,
  SoftwarePatch,
  SourceCreate,
  SourcePatch,
  formatZodError,
} from './validate'

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input)
  if (!r.success) throw new HttpError(400, formatZodError(r.error))
  return r.data
}

function guard(table: string, record: Record<string, unknown>) {
  const issues = guardRecord(table, record)
  if (issues.length) {
    throw new HttpError(
      400,
      `Personal contact details are not stored here. Remove ${issues.join('; ')}. Organisation mailboxes such as info@ are fine.`,
    )
  }
}

// ---------------------------------------------------------------- tables

type ChildTable = 'people' | 'projects' | 'software' | 'sources'

const ID_PREFIX: Record<ChildTable | 'companies', string> = {
  companies: 'C',
  people: 'P',
  projects: 'J',
  software: 'S',
  sources: 'R',
}

const LOCK: Record<ChildTable | 'companies', number> = {
  companies: 724511,
  people: 724512,
  projects: 724513,
  software: 724514,
  sources: 724515,
}

export const COMPANY_RESEARCH_FIELDS = [
  'name',
  'segment',
  'markets',
  'hq_city',
  'hq_country',
  'legal_entity',
  'ownership',
  'european_offices',
  'website',
  'contact_route',
  'fit_notes',
  'research_gaps',
  'researched_on',
] as const
export const COMPANY_TEAM_FIELDS = ['stage', 'owner', 'next_step', 'next_step_due', 'notes'] as const
const COMPANY_FIELDS = [...COMPANY_RESEARCH_FIELDS, ...COMPANY_TEAM_FIELDS] as const

const CHILD_FIELDS: Record<ChildTable, readonly string[]> = {
  people: ['company_id', 'name', 'title', 'office', 'role_group', 'evidence', 'source_url', 'seen', 'title_checked', 'notes'],
  projects: [
    'company_id',
    'type',
    'name',
    'city',
    'country',
    'capacity',
    'power_basis',
    'basis_as_stated',
    'status',
    'year',
    'evidence',
    'source_url',
  ],
  software: ['company_id', 'tool', 'category', 'evidence', 'source_url'],
  sources: ['company_id', 'title', 'publisher', 'date', 'type', 'url'],
}
// Fields the team edits; a research import never overwrites them.
const CHILD_TEAM_FIELDS: Record<ChildTable, readonly string[]> = {
  people: ['title_checked', 'notes'],
  projects: [],
  software: [],
  sources: [],
}

const CHILD_SCHEMAS = {
  people: { create: PersonCreate, patch: PersonPatch, label: 'person', nameField: 'name' },
  projects: { create: ProjectCreate, patch: ProjectPatch, label: 'project', nameField: 'name' },
  software: { create: SoftwareCreate, patch: SoftwarePatch, label: 'software', nameField: 'tool' },
  sources: { create: SourceCreate, patch: SourcePatch, label: 'source', nameField: 'title' },
} as const

const FIELD_LABEL: Record<string, string> = {
  stage: 'stage',
  owner: 'owner',
  next_step: 'next step',
  next_step_due: 'next step due date',
  notes: 'notes',
  contact_route: 'contact route',
  fit_notes: 'fit notes',
  research_gaps: 'research gaps',
  hq_city: 'HQ city',
  hq_country: 'HQ country',
  legal_entity: 'legal entity',
  european_offices: 'European offices',
  title_checked: 'title check',
  role_group: 'role group',
  source_url: 'source link',
  power_basis: 'power basis',
  basis_as_stated: 'basis as stated',
}
const label = (f: string) => FIELD_LABEL[f] ?? f.replace(/_/g, ' ')

// ---------------------------------------------------------------- helpers

// Transactions opened by writeTx, and those of them that recorded activity.
const writing = new WeakSet<Db>()
const logged = new WeakSet<Db>()

// The single place that writes activity rows. It marks its transaction, so the
// data version moves on when that transaction ends.
async function logActivity(
  tx: Db,
  a: { actor: string; action: string; entity: string; entityId: string; companyId: string | null; summary: string; detail?: unknown },
) {
  if (!writing.has(tx)) throw new Error('Activity is recorded only inside writeTx.')
  await tx.query(
    `insert into activity(actor, action, entity, entity_id, company_id, summary, detail)
     values ($1, $2, $3, $4, $5, $6, $7::text::jsonb)`,
    [a.actor, a.action, a.entity, a.entityId, a.companyId, a.summary, a.detail === undefined ? null : JSON.stringify(a.detail)],
  )
  logged.add(tx)
}

// The data version clients poll is a counter in meta. Every write transaction
// moves it on as its last statement. The row lock makes writers queue there, so
// versions follow commit order: a client that read version v before its data
// holds every change up to v, and any later commit shows a higher version. It
// never falls below the highest activity id, the version before the counter
// existed, so tabs opened earlier keep refreshing. Bumping last also means no
// writer waits for another lock while it holds this one, so it cannot deadlock.
const VERSION_KEY = 'data_version'

async function bumpVersion(tx: Db): Promise<void> {
  await tx.query(
    `insert into meta(key, value)
     select $1, coalesce(max(id), 0)::text from activity
     on conflict (key) do update set value = greatest(meta.value::bigint + 1, excluded.value::bigint)::text`,
    [VERSION_KEY],
  )
}

// Every write runs here: one transaction, and the version bump at its end when
// the write recorded activity (a write that changed nothing records none).
async function writeTx<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.tx(async (tx) => {
    writing.add(tx)
    const out = await fn(tx)
    if (logged.has(tx)) await bumpVersion(tx)
    return out
  })
}

type IdTable = ChildTable | 'companies'
const ID_TABLES: readonly IdTable[] = ['companies', 'people', 'projects', 'software', 'sources']

// Advisory locks per table, always taken in the order of ID_TABLES so two
// writers cannot deadlock. Anything that allocates or writes explicit ids holds
// the lock of that table until its transaction ends.
async function lockTables(tx: Db, tables: readonly IdTable[]): Promise<void> {
  for (const t of ID_TABLES) if (tables.includes(t)) await tx.query('select pg_advisory_xact_lock($1)', [LOCK[t]])
}

// Ids are never reused, even after a delete: meta keeps a high-water mark per
// table ('next_id:people' holds the next number to give out). The mark is at
// least max(existing) + 1, so ids written by an import also move it on. The
// schema sets the marks from the stored ids (lib/schema.ts). Numbers are
// bigint: an import takes ids of up to 7 digits (ImportFile), and nothing here
// may overflow, since a mark is never lowered.
const markKey = (table: IdTable) => `next_id:${table}`

async function raiseMark(tx: Db, table: IdTable): Promise<void> {
  await tx.query(
    `insert into meta(key, value)
     select $1, (coalesce(max(substring(id from 2)::bigint), 0) + 1)::text from ${table}
     on conflict (key) do update set value = greatest(meta.value::bigint, excluded.value::bigint)::text`,
    [markKey(table)],
  )
}

async function nextId(tx: Db, table: IdTable): Promise<string> {
  await lockTables(tx, [table])
  await raiseMark(tx, table)
  const rows = await tx.query<{ n: string }>(
    `update meta set value = (value::bigint + 1)::text where key = $1 returning (value::bigint - 1)::text as n`,
    [markKey(table)],
  )
  return `${ID_PREFIX[table]}${rows[0].n.padStart(3, '0')}`
}

// ---------------------------------------------------------------- deleted ids

// Ids deleted in the app are kept in removed_ids, so that Merge never adds them
// back (docs/decisions/2026-12-14-import-integrity-follow-up.md). A deleted
// person also leaves a SHA-256 hash of their company id and name key, so that
// no import adds them back at that developer under a new id. The name itself
// is not kept.
async function personKey(companyId: string, name: string): Promise<string> {
  const data = new TextEncoder().encode(`${companyId}\n${matchKey(name)}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Whether a person of this name was deleted at this developer.
async function personDeleted(tx: Db, companyId: string, name: string): Promise<boolean> {
  const rows = await tx.query(`select 1 from removed_ids where person_key = $1 limit 1`, [await personKey(companyId, name)])
  return rows.length > 0
}

async function recordRemoved(tx: Db, rows: { id: string; company_id: string; name?: string }[]): Promise<void> {
  if (!rows.length) return
  const list = await Promise.all(
    rows.map(async (r) => ({ id: r.id, company_id: r.company_id, person_key: r.name === undefined ? '' : await personKey(r.company_id, r.name) })),
  )
  await tx.query(
    `insert into removed_ids(id, company_id, person_key)
     select id, company_id, person_key from jsonb_to_recordset($1::text::jsonb) as x(id text, company_id text, person_key text)
     on conflict (id) do update set company_id = excluded.company_id, person_key = excluded.person_key, removed_at = now()`,
    [JSON.stringify(list)],
  )
}

async function companyMatcher(tx: Db, exceptId?: string): Promise<CompanyMatcher> {
  const rows = await tx.query<CompanyRef>('select id, name, website from companies order by length(id), id')
  return new CompanyMatcher(rows.filter((r) => r.id !== exceptId))
}

function duplicateMessage(name: string, website: string | undefined, hit: CompanyMatch): string {
  const known = `${hit.company.name} (${hit.company.id})`
  if (hit.by === 'website') return `${hostKey(website)} is the website of ${known}, already on the board.`
  if (hit.company.name.trim().toLowerCase() === name.trim().toLowerCase()) return `${name} is already on the board (${hit.company.id}).`
  return `${name} is already on the board as ${known}.`
}

const COMPANY_SELECT = `
  select c.*,
    coalesce(i.n, 0)::int as contacts_count,
    coalesce(i.outbound, 0)::int as outbound_count,
    coalesce(i.inbound, 0)::int as inbound_count,
    i.last as last_contact
  from companies c
  left join (
    select company_id,
      count(*) as n,
      count(*) filter (where direction = 'Outbound') as outbound,
      count(*) filter (where direction = 'Inbound') as inbound,
      max(date) as last
    from interactions group by company_id
  ) i on i.company_id = c.id`

async function getCompany(tx: Db, id: string): Promise<Company | null> {
  const rows = await tx.query<Company>(`${COMPANY_SELECT} where c.id = $1`, [id])
  return rows[0] ?? null
}

async function requireCompany(tx: Db, id: string): Promise<Company> {
  const c = await getCompany(tx, id)
  if (!c) throw new HttpError(404, `No company ${id}`)
  return c
}

function changedFields(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((k) => {
    const a = before[k] ?? null
    const b = patch[k] ?? null
    return a !== b
  })
}

function describeChanges(changed: string[], before: Row, after: Row): string {
  if (changed.includes('stage')) {
    const rest = changed.filter((f) => f !== 'stage')
    const moved = `moved from ${stageLabel(String(before.stage))} to ${stageLabel(String(after.stage))}`
    return rest.length ? `${moved}; edited ${rest.map(label).join(', ')}` : moved
  }
  return `edited ${changed.map(label).join(', ')}`
}

function setClause(fields: string[], startAt: number): string {
  return fields.map((f, i) => `${f} = $${i + startAt}`).join(', ')
}

// ---------------------------------------------------------------- reads

// The key that signs sign-in cookies when SESSION_SECRET is not set: created
// once at random and kept in the database, never shown to anyone. It is server
// configuration, not a change to outreach data, so it records no activity row.
export async function sessionKey(db: Db): Promise<string> {
  return db.tx(async (tx) => {
    const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
    await tx.query(`insert into meta(key, value) values ('session_key', $1) on conflict (key) do nothing`, [fresh])
    const rows = await tx.query(`select value from meta where key = 'session_key'`)
    return String(rows[0].value)
  })
}

// Sign-in throttle. Failed sign-ins are counted per client and in total, in
// fixed 15-minute windows; past 10 from one client or 100 in total, sign-in is
// refused until the window ends. Like the session key, these counters are
// server configuration, not outreach data, so they record no activity row (the
// second exception to the rule that every write records one). A client is only
// the HMAC of its address (clientKey in lib/auth.ts), never the address. Every
// write also deletes counts older than a day.
//
// An attempt counts as a failure before its password is compared, inside one
// transaction that holds the counter rows, so parallel attempts cannot slip
// past a limit; a correct password then takes its count back (loginSucceeded).
// A client already at its limit adds nothing to the total, so one client alone
// cannot lock everyone out.
export const LOGIN_WINDOW_MS = 15 * 60 * 1000
export const LOGIN_CLIENT_LIMIT = 10
export const LOGIN_TOTAL_LIMIT = 100
const LOGIN_KEEP_MS = 24 * 60 * 60 * 1000
const TOTAL_BUCKET = 'total'
const clientBucket = (client: string) => `client:${client}`

export interface LoginAttempt {
  allowed: boolean
  // Seconds until the window ends, when refused.
  retryAfter: number
  // Start of the window the attempt was counted in (ISO).
  windowStart: string
}

export async function beginLoginAttempt(db: Db, client: string, now: Date = new Date()): Promise<LoginAttempt> {
  const start = Math.floor(now.getTime() / LOGIN_WINDOW_MS) * LOGIN_WINDOW_MS
  const windowStart = new Date(start).toISOString()
  const retryAfter = Math.max(1, Math.ceil((start + LOGIN_WINDOW_MS - now.getTime()) / 1000))
  const count = (tx: Db, bucket: string, limit: number) =>
    tx.query(
      `insert into login_failures(bucket, window_start, failures) values ($1, $2::timestamptz, 1)
       on conflict (bucket, window_start) do update set failures = login_failures.failures + 1
       where login_failures.failures < $3
       returning failures`,
      [bucket, windowStart, limit],
    )
  return db.tx(async (tx) => {
    // Rows another attempt is deleting are skipped, so attempts never wait
    // for each other here.
    await tx.query(
      `delete from login_failures where (bucket, window_start) in (
         select bucket, window_start from login_failures where window_start < $1::timestamptz for update skip locked)`,
      [new Date(now.getTime() - LOGIN_KEEP_MS).toISOString()],
    )
    // Once the total is full, refuse before the client's row is written, so
    // refused attempts from ever new addresses store nothing. A plain read: a
    // success that frees a place meanwhile only makes this refusal cautious.
    const full = await tx.query(
      `select 1 from login_failures where bucket = $1 and window_start = $2::timestamptz and failures >= $3`,
      [TOTAL_BUCKET, windowStart, LOGIN_TOTAL_LIMIT],
    )
    if (full.length) return { allowed: false, retryAfter, windowStart }
    if ((await count(tx, clientBucket(client), LOGIN_CLIENT_LIMIT)).length === 0) return { allowed: false, retryAfter, windowStart }
    if ((await count(tx, TOTAL_BUCKET, LOGIN_TOTAL_LIMIT)).length === 0) {
      // The total filled up meanwhile: take the client's count back, and drop
      // its row once that leaves nothing.
      await tx.query(
        `update login_failures set failures = failures - 1 where bucket = $1 and window_start = $2::timestamptz`,
        [clientBucket(client), windowStart],
      )
      await tx.query(`delete from login_failures where bucket = $1 and window_start = $2::timestamptz and failures = 0`, [
        clientBucket(client),
        windowStart,
      ])
      return { allowed: false, retryAfter, windowStart }
    }
    return { allowed: true, retryAfter: 0, windowStart }
  })
}

// A correct password: the attempt takes its own count back from the total,
// which is otherwise kept, and the client's count for the window is cleared.
export async function loginSucceeded(db: Db, client: string, attempt: LoginAttempt): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query(`delete from login_failures where bucket = $1 and window_start = $2::timestamptz`, [
      clientBucket(client),
      attempt.windowStart,
    ])
    await tx.query(
      `update login_failures set failures = greatest(failures - 1, 0) where bucket = $1 and window_start = $2::timestamptz`,
      [TOTAL_BUCKET, attempt.windowStart],
    )
  })
}

// The failure counts of the current window, for tests and diagnostics.
export async function loginFailures(db: Db, client: string, now: Date = new Date()): Promise<{ client: number; total: number }> {
  const windowStart = new Date(Math.floor(now.getTime() / LOGIN_WINDOW_MS) * LOGIN_WINDOW_MS).toISOString()
  const rows = await db.query<{ bucket: string; failures: number }>(
    `select bucket, failures from login_failures where window_start = $1::timestamptz and bucket in ($2, $3)`,
    [windowStart, clientBucket(client), TOTAL_BUCKET],
  )
  const of = (b: string) => Number(rows.find((r) => r.bucket === b)?.failures ?? 0)
  return { client: of(clientBucket(client)), total: of(TOTAL_BUCKET) }
}

export async function getVersion(db: Db): Promise<number> {
  const rows = await db.query<{ v: number }>(
    `select coalesce((select value::bigint from meta where key = $1), (select max(id) from activity), 0)::int as v`,
    [VERSION_KEY],
  )
  return rows[0]?.v ?? 0
}

// One read-only snapshot: every table and the version as of the same moment,
// so a person never arrives without their developer, nor a version without
// the data it stands for.
export async function getState(db: Db): Promise<DashboardState> {
  return db.tx(async (tx) => {
    const version = await getVersion(tx)
    const [companies, people, projects, software, sources, interactions, activity] = await Promise.all([
      tx.query<Company>(`${COMPANY_SELECT} order by lower(c.name)`),
      tx.query<Person>('select * from people order by company_id, id'),
      tx.query<Project>('select * from projects order by company_id, id'),
      tx.query<Software>('select * from software order by company_id, id'),
      tx.query<Source>('select * from sources order by company_id, id'),
      tx.query<Interaction>('select * from interactions order by date desc, id desc'),
      tx.query<Activity>(
        'select id, at, actor, action, entity, entity_id, company_id, summary from activity order by id desc limit 200',
      ),
    ])
    return { version, companies, people, projects, software, sources, interactions, activity }
  }, { snapshot: true })
}

// ---------------------------------------------------------------- companies

export async function createCompany(db: Db, input: unknown, actor: string): Promise<Company> {
  const data = parse(CompanyCreate, input)
  guard('companies', data)
  return writeTx(db, async (tx) => {
    // The same match as a research file, so one developer is never added twice.
    await lockTables(tx, ['companies'])
    const hit = (await companyMatcher(tx)).find(data.name, data.website)
    if (hit) throw new HttpError(409, duplicateMessage(data.name, data.website, hit))
    const id = await nextId(tx, 'companies')
    const fields = Object.keys(data)
    await tx.query(
      `insert into companies (id, ${fields.join(', ')}, updated_by) values ($1, ${fields.map((_, i) => `$${i + 2}`).join(', ')}, $${fields.length + 2})`,
      [id, ...fields.map((f) => (data as Row)[f]), actor],
    )
    await logActivity(tx, { actor, action: 'create', entity: 'company', entityId: id, companyId: id, summary: `added ${data.name}` })
    return requireCompany(tx, id)
  })
}

export async function updateCompany(db: Db, id: string, input: unknown, actor: string): Promise<Company> {
  const patch = parse(CompanyPatch, input) as Row
  guard('companies', patch)
  return writeTx(db, async (tx) => {
    if (typeof patch.name === 'string' || typeof patch.website === 'string') await lockTables(tx, ['companies'])
    const rows = await tx.query<Company>('select * from companies where id = $1 for update', [id])
    const before = rows[0]
    if (!before) throw new HttpError(404, `No company ${id}`)
    const changed = changedFields(before as unknown as Row, patch)
    if (!changed.length) return requireCompany(tx, id)
    // The rule of Add developer: a rename may not take the name of another
    // developer on the board, nor a new website the host of another developer.
    const newName = changed.includes('name') && nameKey(String(patch.name)) !== nameKey(before.name)
    const newHost = changed.includes('website') && hostKey(String(patch.website)) !== hostKey(before.website)
    if (newName || newHost) {
      const others = await companyMatcher(tx, id)
      const byName = newName ? others.find(String(patch.name)) : undefined
      if (byName) throw new HttpError(409, duplicateMessage(String(patch.name), undefined, byName))
      const byWebsite = newHost ? others.findWebsite(String(patch.website)) : undefined
      if (byWebsite) throw new HttpError(409, duplicateMessage(String(patch.name ?? before.name), String(patch.website), byWebsite))
    }
    await tx.query(
      `update companies set ${setClause(changed, 2)}, updated_at = now(), updated_by = $${changed.length + 2} where id = $1`,
      [id, ...changed.map((f) => patch[f]), actor],
    )
    const after = { ...before, ...patch }
    await logActivity(tx, {
      actor,
      action: changed.includes('stage') ? 'stage' : 'update',
      entity: 'company',
      entityId: id,
      companyId: id,
      summary: describeChanges(changed, before as unknown as Row, after),
      detail: Object.fromEntries(changed.map((f) => [f, { from: (before as unknown as Row)[f] ?? null, to: patch[f] ?? null }])),
    })
    return requireCompany(tx, id)
  })
}

const counted = (n: number, one: string, many = `${one}s`) => (n ? `${n} ${n === 1 ? one : many}` : '')

function listed(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '')
}

// Removes a developer and everything under it: people, projects, tools,
// sources and logged contacts. Its name must be typed again to confirm. Its
// people are erased from the history as a person delete erases them. One
// activity row names the developer, an organisation, so its name stays in the
// history (docs/decisions/2026-12-14-rename-and-remove-developer.md).
export async function deleteCompany(db: Db, id: string, input: unknown, actor: string): Promise<void> {
  const { confirm } = parse(CompanyDelete, input)
  await writeTx(db, async (tx) => {
    // Every id table, in the fixed order an import takes them, so the delete
    // waits for a running import and holds the people lock before it redacts
    // the history (docs/decisions/2026-12-14-person-delete-waits-for-imports.md).
    await lockTables(tx, ID_TABLES)
    // Its logged contacts before its row, the order the contact routes and
    // Replace take them in, so an edit or delete of one of its contacts and the
    // removal queue instead of deadlocking (docs/decisions/2026-12-14-remove-developer-follow-up.md).
    await tx.query('select id from interactions where company_id = $1 order by id for update', [id])
    const company = await lockCompany(tx, id)
    const name = company.name.trim()
    if (confirm !== name) throw new HttpError(400, `To remove ${name}, type its name exactly as shown.`)
    const people = await tx.query<{ id: string; name: string }>('select id, name from people where company_id = $1 order by id', [id])
    const [n] = await tx.query<{ projects: number; software: number; sources: number; contacts: number }>(
      `select (select count(*) from projects where company_id = $1)::int as projects,
              (select count(*) from software where company_id = $1)::int as software,
              (select count(*) from sources where company_id = $1)::int as sources,
              (select count(*) from interactions where company_id = $1)::int as contacts`,
      [id],
    )
    // Its id and every id under it stay deleted: Merge never adds them back.
    const under = await tx.query<{ id: string; company_id: string }>(
      `select id, company_id from projects where company_id = $1
       union all select id, company_id from software where company_id = $1
       union all select id, company_id from sources where company_id = $1`,
      [id],
    )
    await recordRemoved(tx, [{ id, company_id: id }, ...people.map((p) => ({ id: p.id, company_id: id, name: p.name })), ...under])
    // People, projects, tools, sources and logged contacts go with it (on delete cascade).
    await tx.query('delete from companies where id = $1', [id])
    if (people.length) await redactPeopleHistory(tx, people)
    const parts = [
      counted(people.length, 'person', 'people'),
      counted(n.projects, 'project'),
      counted(n.software, 'tool'),
      counted(n.sources, 'source'),
      counted(n.contacts, 'logged contact'),
    ].filter(Boolean)
    await logActivity(tx, {
      actor,
      action: 'delete',
      entity: 'company',
      entityId: id,
      companyId: id,
      summary: `${removalSummary(name, id)}${parts.length ? ` with ${listed(parts)}` : ''}`,
      detail: { people: people.length, ...n },
    })
  })
}

// ---------------------------------------------------------------- child rows

export async function createChild(db: Db, table: ChildTable, input: unknown, actor: string): Promise<Row> {
  const spec = CHILD_SCHEMAS[table]
  const data = parse(spec.create as z.ZodType<Row>, input)
  guard(table, data)
  return writeTx(db, async (tx) => {
    const company = await requireCompany(tx, String(data.company_id))
    const id = await nextId(tx, table)
    const fields = Object.keys(data)
    await tx.query(
      `insert into ${table} (id, ${fields.join(', ')}, updated_by) values ($1, ${fields.map((_, i) => `$${i + 2}`).join(', ')}, $${fields.length + 2})`,
      [id, ...fields.map((f) => data[f]), actor],
    )
    const name = String(data[spec.nameField] || data.url || id)
    await logActivity(tx, {
      actor,
      action: 'create',
      entity: spec.label,
      entityId: id,
      companyId: company.id,
      summary: `added ${spec.label} ${name}`,
    })
    const rows = await tx.query(`select * from ${table} where id = $1`, [id])
    return rows[0]
  })
}

export async function updateChild(db: Db, table: ChildTable, id: string, input: unknown, actor: string): Promise<Row> {
  const spec = CHILD_SCHEMAS[table]
  const patch = parse(spec.patch as z.ZodType<Row>, input)
  guard(table, patch)
  return writeTx(db, async (tx) => {
    const rows = await tx.query(`select * from ${table} where id = $1 for update`, [id])
    const before = rows[0]
    if (!before) throw new HttpError(404, `No ${spec.label} ${id}`)
    const changed = changedFields(before, patch)
    if (!changed.length) return before
    await tx.query(
      `update ${table} set ${setClause(changed, 2)}, updated_at = now(), updated_by = $${changed.length + 2} where id = $1`,
      [id, ...changed.map((f) => patch[f]), actor],
    )
    await logActivity(tx, {
      actor,
      action: 'update',
      entity: spec.label,
      entityId: id,
      companyId: String(before.company_id),
      summary: `edited ${spec.label} ${String(before[spec.nameField] || id)}: ${changed.map(label).join(', ')}`,
      // For a person, which fields changed but never their values, so nothing
      // about them outlives a delete (redactPeopleHistory).
      detail:
        table === 'people'
          ? { fields: changed }
          : Object.fromEntries(changed.map((f) => [f, { from: before[f] ?? null, to: patch[f] ?? null }])),
    })
    const after = await tx.query(`select * from ${table} where id = $1`, [id])
    return after[0]
  })
}

export async function deleteChild(db: Db, table: ChildTable, id: string, actor: string): Promise<void> {
  const spec = CHILD_SCHEMAS[table]
  await writeTx(db, async (tx) => {
    // A person delete redacts the history, as Replace does, but locks the
    // person and their contacts before their activity rows, the other way
    // round. Taking the people lock first, which every import holds until it
    // ends, makes the two queue instead of deadlocking.
    if (table === 'people') await lockTables(tx, ['people'])
    const rows = await tx.query(`delete from ${table} where id = $1 returning *`, [id])
    const gone = rows[0]
    if (!gone) throw new HttpError(404, `No ${spec.label} ${id}`)
    await recordRemoved(tx, [{ id, company_id: String(gone.company_id), name: table === 'people' ? String(gone.name) : undefined }])
    if (table === 'people') {
      // Deleting a person erases them: the history keeps only their id.
      await redactPeopleHistory(tx, [{ id, name: String(gone.name) }])
      await logActivity(tx, {
        actor,
        action: 'delete',
        entity: 'person',
        entityId: id,
        companyId: String(gone.company_id),
        summary: `removed ${personRef(id)}`,
      })
      return
    }
    await logActivity(tx, {
      actor,
      action: 'delete',
      entity: spec.label,
      entityId: id,
      companyId: String(gone.company_id),
      summary: `removed ${spec.label} ${String(gone[spec.nameField] || gone.url || id)}`,
      detail: gone,
    })
  })
}

// ---------------------------------------------------------------- person history

// How the history names a person once they are deleted: by id only.
const personRef = (id: string) => `a person (${id})`

// The fields an edit row names: { fields: [...] } since this rule, or the keys
// of { field: { from, to } } in rows written before it.
function detailFields(detail: unknown): string[] {
  let d = detail
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d)
    } catch {
      return []
    }
  }
  if (!d || typeof d !== 'object') return []
  const fields = (d as { fields?: unknown }).fields
  if (Array.isArray(fields)) return fields.map(String)
  return Object.keys(d)
}

// Removes people's names and recorded values from the history
// (docs/decisions/2026-12-14-person-history-retention.md). Rows about a person
// get a summary that names them by id and no detail; rows of logged contacts
// with them lose their detail, and their name if a summary holds it. Scope
// 'all' covers every person row, for Replace, which swaps out the people
// table; the names it passes are those of the people it deleted.
async function redactPeopleHistory(
  tx: Db,
  people: { id: string; name: string }[],
  scope: 'listed' | 'all' = 'listed',
): Promise<void> {
  const names = new Map(people.map((p) => [p.id, p.name]))
  const ids = scope === 'all' ? null : JSON.stringify(people.map((p) => p.id))
  const rows = await tx.query<{ id: number; action: string; entity: string; entity_id: string; summary: string; detail: unknown }>(
    `select id, action, entity, entity_id, summary, detail from activity
     where (entity = 'person' and ($1::text is null or entity_id in (select jsonb_array_elements_text($1::text::jsonb))))
        or (entity = 'interaction' and detail->>'person_id' is not null
            and ($1::text is null or detail->>'person_id' in (select jsonb_array_elements_text($1::text::jsonb))))`,
    [ids],
  )
  const rewrites: { id: number; summary: string }[] = []
  for (const r of rows) {
    if (r.entity === 'person') {
      const ref = personRef(r.entity_id)
      // Already redacted: keep it, so a second pass cannot lose its field list.
      if (r.detail === null && r.summary.includes(ref)) continue
      const fields = detailFields(r.detail)
      const summary =
        r.action === 'create'
          ? `added ${ref}`
          : r.action === 'delete'
            ? `removed ${ref}`
            : fields.length
              ? `edited ${ref}: ${fields.map(label).join(', ')}`
              : `edited ${ref}`
      rewrites.push({ id: r.id, summary })
    } else {
      const pid = String((typeof r.detail === 'string' ? JSON.parse(r.detail) : (r.detail as Row)).person_id)
      const name = names.get(pid)?.trim()
      rewrites.push({ id: r.id, summary: name ? r.summary.split(name).join(personRef(pid)) : r.summary })
    }
  }
  if (!rewrites.length) return
  await tx.query(
    `update activity a set summary = x.summary, detail = null
     from jsonb_to_recordset($1::text::jsonb) as x(id int, summary text)
     where a.id = x.id`,
    [JSON.stringify(rewrites)],
  )
}

// ---------------------------------------------------------------- interactions

// The company row, locked until the transaction ends, so a stage move or next
// step decided from it cannot overwrite a teammate's change made meanwhile.
async function lockCompany(tx: Db, id: string): Promise<Company> {
  const rows = await tx.query<Company>('select * from companies where id = $1 for update', [id])
  if (!rows[0]) throw new HttpError(404, `No company ${id}`)
  return rows[0]
}

// Applies the follow-on changes of a logged contact to its company, with their
// own activity row.
async function followOn(tx: Db, company: Company, patch: Row, actor: string, cause: string): Promise<void> {
  const changed = changedFields(company as unknown as Row, patch)
  if (!changed.length) return
  await tx.query(
    `update companies set ${setClause(changed, 2)}, updated_at = now(), updated_by = $${changed.length + 2} where id = $1`,
    [company.id, ...changed.map((f) => patch[f]), actor],
  )
  await logActivity(tx, {
    actor,
    action: changed.includes('stage') ? 'stage' : 'update',
    entity: 'company',
    entityId: company.id,
    companyId: company.id,
    summary: `${describeChanges(changed, company as unknown as Row, { ...company, ...patch })} (${cause})`,
    detail: Object.fromEntries(changed.map((f) => [f, { from: (company as unknown as Row)[f] ?? null, to: patch[f] ?? null }])),
  })
}

// True when a contact of the company logged after this one carries the
// company's next step and due date, so that contact, not this one, set them.
async function laterContactCarries(tx: Db, company: Company, id: number): Promise<boolean> {
  const rows = await tx.query<{ hit: boolean }>(
    `select exists (
       select 1 from interactions
       where company_id = $1 and id > $2 and next_step = $3 and next_step_due is not distinct from $4
     ) as hit`,
    [company.id, id, company.next_step ?? '', company.next_step_due ?? null],
  )
  return Boolean(rows[0]?.hit)
}

async function outboundCount(tx: Db, companyId: string): Promise<number> {
  const rows = await tx.query<{ n: number }>(
    `select count(*)::int as n from interactions where company_id = $1 and direction = 'Outbound'`,
    [companyId],
  )
  return rows[0]?.n ?? 0
}

export async function createInteraction(db: Db, input: unknown, actor: string): Promise<Interaction> {
  const data = parse(InteractionCreate, input)
  guard('interactions', data)
  return writeTx(db, async (tx) => {
    const company = await lockCompany(tx, data.company_id)
    if (data.person_id) {
      const p = await tx.query<{ company_id: string }>('select company_id from people where id = $1', [data.person_id])
      if (!p.length) throw new HttpError(400, `No person ${data.person_id}`)
      if (p[0].company_id !== company.id) throw new HttpError(400, `${data.person_id} does not work at ${company.name}`)
    }
    const rows = await tx.query<Interaction>(
      `insert into interactions (company_id, person_id, date, channel, direction, summary, outcome, next_step, next_step_due, logged_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
      [
        company.id,
        data.person_id ?? null,
        data.date,
        data.channel,
        data.direction,
        data.summary ?? '',
        data.outcome ?? '',
        data.next_step ?? '',
        data.next_step_due ?? null,
        actor,
      ],
    )
    const interaction = rows[0]
    await logActivity(tx, {
      actor,
      action: 'contact',
      entity: 'interaction',
      entityId: String(interaction.id),
      companyId: company.id,
      summary: `logged ${data.direction.toLowerCase()} ${data.channel.toLowerCase()} with ${company.name}`,
    })

    // Follow-on changes to the company. A next step and its due date are a
    // pair: a contact that gives either sets both, so a new step never keeps
    // the old step's date (docs/decisions/2026-12-14-contact-next-step-pair.md).
    const patch: Row = {}
    if (data.direction === 'Outbound' && company.stage === 'need_to_contact') patch.stage = 'contacted'
    if (interaction.next_step || interaction.next_step_due) {
      patch.next_step = interaction.next_step
      patch.next_step_due = interaction.next_step_due ?? null
    }
    await followOn(tx, company, patch, actor, 'from logged contact')
    return interaction
  })
}

export async function updateInteraction(db: Db, id: number, input: unknown, actor: string): Promise<Interaction> {
  const patch = parse(InteractionPatch, input) as Row
  guard('interactions', patch)
  return writeTx(db, async (tx) => {
    // The contact first, then its company: the order Replace takes them in.
    const rows = await tx.query<Interaction>('select * from interactions where id = $1 for update', [id])
    const before = rows[0]
    if (!before) throw new HttpError(404, `No logged contact ${id}`)
    const company = await lockCompany(tx, before.company_id)
    if (patch.person_id) {
      const p = await tx.query<{ company_id: string }>('select company_id from people where id = $1', [patch.person_id])
      if (!p.length || p[0].company_id !== before.company_id) throw new HttpError(400, `${String(patch.person_id)} is not at this company`)
    }
    const changed = changedFields(before as unknown as Row, patch)
    if (!changed.length) return before
    const updated = await tx.query<Interaction>(
      `update interactions set ${setClause(changed, 2)}, updated_at = now() where id = $1 returning *`,
      [id, ...changed.map((f) => patch[f])],
    )
    const after = updated[0]
    await logActivity(tx, {
      actor,
      action: 'update',
      entity: 'interaction',
      entityId: String(id),
      companyId: before.company_id,
      summary: `edited logged contact of ${before.date}: ${changed.map(label).join(', ')}`,
    })

    // The company follows while its next step is still the one this contact
    // set; a step changed since, by hand or by a later contact, is left alone.
    // When several contacts carry the company's pair, the latest of them set
    // it, so editing an earlier one leaves the company alone.
    const companyPatch: Row = {}
    if (
      (changed.includes('next_step') || changed.includes('next_step_due')) &&
      sameNextStep(company, before) &&
      !(await laterContactCarries(tx, company, id))
    ) {
      companyPatch.next_step = after.next_step
      companyPatch.next_step_due = after.next_step_due ?? null
    }
    if (changed.includes('direction')) {
      if (after.direction === 'Outbound' && company.stage === 'need_to_contact') companyPatch.stage = 'contacted'
      else if (before.direction === 'Outbound' && company.stage === 'contacted' && (await outboundCount(tx, company.id)) === 0) {
        companyPatch.stage = 'need_to_contact'
      }
    }
    await followOn(tx, company, companyPatch, actor, 'from edited contact')
    return after
  })
}

export async function deleteInteraction(db: Db, id: number, actor: string): Promise<void> {
  await writeTx(db, async (tx) => {
    const rows = await tx.query<Interaction>('delete from interactions where id = $1 returning *', [id])
    const gone = rows[0]
    if (!gone) throw new HttpError(404, `No logged contact ${id}`)
    const company = await lockCompany(tx, gone.company_id)
    await logActivity(tx, {
      actor,
      action: 'delete',
      entity: 'interaction',
      entityId: String(id),
      companyId: gone.company_id,
      summary: `removed logged ${gone.direction.toLowerCase()} ${gone.channel.toLowerCase()} of ${gone.date}`,
      detail: gone,
    })

    // Undo what the contact did to its company while nothing else changed it:
    // its next step, unless a remaining contact carries the same one, and the
    // move to Contacted once no outbound contact is left.
    const remaining = await tx.query<Pick<Interaction, 'direction' | 'next_step' | 'next_step_due'>>(
      'select direction, next_step, next_step_due from interactions where company_id = $1',
      [company.id],
    )
    const effects = contactDeleteEffects(gone, company, remaining)
    const companyPatch: Row = {}
    if (effects.clearsNextStep) {
      companyPatch.next_step = ''
      companyPatch.next_step_due = null
    }
    if (effects.backToNeedToContact) companyPatch.stage = 'need_to_contact'
    await followOn(tx, company, companyPatch, actor, 'from deleted contact')
  })
}

// ---------------------------------------------------------------- import and export

export const EXPORT_FORMAT = 'cat-outreach-dashboard'

const str = z.preprocess((v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v), z.string().trim().max(5000))
const dateOrNull = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() ? v.trim() : null),
  z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'), z.null()]),
)
// An id is its letter and 3 to 7 digits. A longer number is refused with the
// row named, since it is almost always a typo, and every id given out after it
// would be as long (marks are never lowered).
const importId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}[0-9]{3,7}$`), {
    error: (iss) => `${JSON.stringify(String(iss.input)).slice(0, 40)} is not an id: use ${prefix} and 3 to 7 digits, such as ${prefix}012`,
  })
const ImportCompany = z.object({
  id: importId('C'),
  name: z.string().trim().min(1).max(300),
  stage: z.unknown().optional(),
  status: z.unknown().optional(),
  owner: str.optional(),
  next_step: str.optional(),
  next_step_due: dateOrNull.optional(),
  segment: str.optional(),
  markets: str.optional(),
  hq_city: str.optional(),
  hq_country: str.optional(),
  legal_entity: str.optional(),
  ownership: str.optional(),
  european_offices: str.optional(),
  website: str.optional(),
  contact_route: str.optional(),
  fit_notes: str.optional(),
  research_gaps: str.optional(),
  researched_on: str.optional(),
  notes: str.optional(),
})
const ImportPerson = z.object({
  id: importId('P'),
  company_id: z.string(),
  name: z.string().trim().min(1).max(300),
  title: str.optional(),
  office: str.optional(),
  role_group: str.optional(),
  evidence: str.optional(),
  source_url: str.optional(),
  seen: str.optional(),
  title_checked: z.preprocess((v) => v === true || v === 'TRUE' || v === 'true', z.boolean()).optional(),
  notes: str.optional(),
})
const ImportProject = z.object({
  id: importId('J'),
  company_id: z.string(),
  type: str.optional(),
  name: str.optional(),
  city: str.optional(),
  country: str.optional(),
  capacity: str.optional(),
  power_basis: str.optional(),
  basis_as_stated: str.optional(),
  status: str.optional(),
  year: str.optional(),
  evidence: str.optional(),
  source_url: str.optional(),
})
const ImportSoftware = z.object({
  id: importId('S'),
  company_id: z.string(),
  tool: z.string().trim().min(1).max(300),
  category: str.optional(),
  evidence: str.optional(),
  source_url: str.optional(),
})
const ImportSource = z.object({
  id: importId('R'),
  company_id: z.string(),
  title: str.optional(),
  publisher: str.optional(),
  date: str.optional(),
  type: str.optional(),
  url: str.optional(),
})
const ImportInteraction = z.object({
  // A logged contact's id is a Postgres serial (int); a margin below its
  // maximum leaves room for the contacts logged after a restore.
  id: z.number().int().positive().max(999_999_999, { error: (iss) => `${String(iss.input)} is not a logged contact id: use at most 9 digits` }),
  company_id: z.string(),
  person_id: z.preprocess((v) => (typeof v === 'string' && v.trim() ? v.trim() : null), z.string().nullable()),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  channel: z.string().min(1),
  direction: z.string().min(1),
  summary: str.optional(),
  outcome: str.optional(),
  next_step: str.optional(),
  next_step_due: dateOrNull.optional(),
  logged_by: str.optional(),
})
export const ImportFile = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(1),
  companies: z.array(ImportCompany).max(5000),
  people: z.array(ImportPerson).max(20000).default([]),
  projects: z.array(ImportProject).max(20000).default([]),
  software: z.array(ImportSoftware).max(20000).default([]),
  sources: z.array(ImportSource).max(50000).default([]),
  interactions: z.array(ImportInteraction).max(100000).default([]),
})
export type ImportFileT = z.infer<typeof ImportFile>

export interface ImportCount {
  inserted: number
  // Merge only: rows already here in which at least one value changed.
  updated: number
  // Merge only: rows already here that the file left as they were.
  unchanged: number
}

export interface ImportResult {
  mode: 'merge' | 'replace'
  counts: Record<string, ImportCount>
  skipped: string[]
}

// Merge rules (docs/decisions/2026-12-14-merge-import-rules.md). On a row
// already here Merge never changes a company's name, a child row's company or
// a team field; all the fields it may change are text.
const mergeable = (table: ChildTable) =>
  CHILD_FIELDS[table].filter((f) => f !== 'company_id' && !CHILD_TEAM_FIELDS[table].includes(f))
const MERGE_UPDATE: Record<IdTable, readonly string[]> = {
  companies: COMPANY_RESEARCH_FIELDS.filter((f) => f !== 'name'),
  people: mergeable('people'),
  projects: mergeable('projects'),
  software: mergeable('software'),
  sources: mergeable('sources'),
}
// Filled from the file only while empty here: what the team edits in the
// drawer (website, contact route) and what identifies a child row, which a
// file can otherwise only change in case, accents or punctuation.
const MERGE_FILL_ONLY: Record<IdTable, readonly string[]> = {
  companies: ['website', 'contact_route'],
  people: ['name'],
  projects: ['name'],
  software: ['tool'],
  sources: ['title', 'url'],
}

const keyOf = (v: unknown) => matchKey(String(v ?? ''))
const text = (v: unknown) => (typeof v === 'string' ? v : '')

// Is the row stored under this id the same thing as the file's row with that
// id? An id is a claim the name must confirm. Companies: the same name by
// nameKey; a shared website host is not enough, because group companies can
// share one. Child rows: the same company and the same name or tool; sources:
// the same company and either the same link or the same title.
function sameRecord(table: IdTable, stored: Row, file: Row): boolean {
  if (table === 'companies') return nameKey(text(stored.name)) === nameKey(text(file.name))
  if (stored.company_id !== file.company_id) return false
  if (table === 'sources') {
    const a = text(stored.url).trim()
    const b = text(file.url).trim()
    if (a && a === b) return true
    const ta = keyOf(stored.title)
    const tb = keyOf(file.title)
    if (ta || tb) return ta === tb
    // No title on either side: two different links are two sources.
    return !a || !b
  }
  const field = CHILD_SCHEMAS[table].nameField
  return keyOf(stored[field]) === keyOf(file[field])
}

function describeRecord(table: IdTable, r: Row): string {
  const raw = table === 'software' ? r.tool : table === 'sources' ? r.title || r.url : r.name
  const name = `"${text(raw).trim() || 'no name'}"`
  return table === 'companies' ? name : `${name} at ${text(r.company_id)}`
}

// What tells the two rows apart, for a conflict whose short descriptions read
// the same: the identifying fields that differ.
const IDENTITY: Record<IdTable, [string, string][]> = {
  companies: [['name', 'name'], ['website', 'website']],
  people: [['name', 'name'], ['company_id', 'company']],
  projects: [['name', 'name'], ['company_id', 'company']],
  software: [['tool', 'tool'], ['company_id', 'company']],
  sources: [['title', 'title'], ['url', 'link'], ['company_id', 'company']],
}
function conflictLine(table: IdTable, here: Row, file: Row): string {
  let a = describeRecord(table, here)
  let b = describeRecord(table, file)
  if (a === b) {
    const differ = IDENTITY[table].filter(([f]) => text(here[f]).trim() !== text(file[f]).trim())
    const show = (r: Row) => differ.map(([f, l]) => `${l} "${text(r[f]).trim() || 'none'}"`).join(', ')
    a = `${a} (${show(here)})`
    b = `${b} (${show(file)})`
  }
  return `${String(file.id)} is ${a} here but ${b} in the file`
}

// A project's figure and what describes it: its power basis, status, year and
// evidence. They are one statement from one source, so Merge writes them
// together or not at all; a new capacity never keeps an old basis, nor a new
// basis an old capacity.
export const PROJECT_FIGURE_FIELDS = ['capacity', 'power_basis', 'basis_as_stated', 'status', 'year', 'evidence', 'source_url'] as const
const isFigureField = (f: string) => (PROJECT_FIGURE_FIELDS as readonly string[]).includes(f)

// The values Merge writes on a row already here: only fields the file gives a
// value for; an absent or blank field keeps the stored value. A project's
// figure fields are the exception: if the file gives any of them a value, all
// of them are written from the file, a blank basis as "not public"
// (docs/decisions/2026-12-14-import-integrity-follow-up.md).
function mergePatch(table: IdTable, stored: Row, file: Row): Row {
  const patch: Row = {}
  const figure = table === 'projects' && PROJECT_FIGURE_FIELDS.some((f) => typeof file[f] === 'string' && file[f] !== '')
  for (const f of MERGE_UPDATE[table]) {
    const now = text(stored[f])
    let v = file[f]
    if (table === 'projects' && isFigureField(f)) {
      if (!figure) continue
      v = text(v)
      if (f === 'power_basis' && v === '') v = 'not public'
    } else {
      if (typeof v !== 'string' || v === '') continue
      if (MERGE_FILL_ONLY[table].includes(f) && now !== '') continue
    }
    if (v !== now) patch[f] = v
  }
  return patch
}

function conflictMessage(conflicts: string[]): string {
  const n = conflicts.length
  const more = n > 10 ? ` (and ${n - 10} more)` : ''
  return (
    `Import refused, nothing was changed: ${n === 1 ? '1 id in the file already belongs' : `${n} ids in the file already belong`} ` +
    `to a different record here. ${conflicts.slice(0, 10).join('; ')}${more}. ` +
    'Give those rows new ids, or add the developers with a research file, which matches them by name and website.'
  )
}

// Ids in the file that name a different record here, as "id is X here but Y in
// the file". Merge refuses the whole file if there is any.
function mergeConflicts(table: IdTable, rows: Row[], stored: Map<string, Row>): string[] {
  const out: string[] = []
  for (const r of rows) {
    const here = stored.get(String(r.id))
    if (here && !sameRecord(table, here, r)) out.push(conflictLine(table, here, r))
  }
  return out
}

function fill(row: Row, fields: readonly string[]): Row {
  const out: Row = { id: row.id }
  for (const f of fields) {
    const v = row[f]
    out[f] = v === undefined ? (f === 'title_checked' ? false : f.endsWith('_due') ? null : '') : v
  }
  return out
}

function checkImport(file: ImportFileT): string[] {
  const problems: string[] = []
  const companyIds = new Set<string>()
  for (const c of file.companies) {
    if (companyIds.has(c.id)) problems.push(`companies: ${c.id} appears twice`)
    companyIds.add(c.id)
  }
  const personCompany = new Map<string, string>()
  const tables: [string, { id: string | number; company_id: string }[]][] = [
    ['people', file.people],
    ['projects', file.projects],
    ['software', file.software],
    ['sources', file.sources],
    ['interactions', file.interactions],
  ]
  for (const [name, rows] of tables) {
    const seen = new Set<string | number>()
    for (const r of rows) {
      if (seen.has(r.id)) problems.push(`${name}: ${r.id} appears twice`)
      seen.add(r.id)
      if (!companyIds.has(r.company_id)) problems.push(`${name}: ${r.id} names company ${r.company_id}, which is not in the file`)
    }
  }
  for (const p of file.people) personCompany.set(p.id, p.company_id)
  for (const i of file.interactions) {
    if (i.person_id && personCompany.get(i.person_id) !== i.company_id)
      problems.push(`interactions: ${i.id} names person ${i.person_id}, who is not at ${i.company_id} in the file`)
  }
  const groups: [string, Row[]][] = [
    ['companies', file.companies as Row[]],
    ['people', file.people as Row[]],
    ['projects', file.projects as Row[]],
    ['software', file.software as Row[]],
    ['sources', file.sources as Row[]],
    ['interactions', file.interactions as Row[]],
  ]
  for (const [name, rows] of groups) {
    for (const r of rows) {
      for (const issue of guardRecord(name, r)) problems.push(`${name} ${String(r.id)}: ${issue}`)
    }
  }
  return problems
}

async function insertRows(tx: Db, table: IdTable, rows: Row[], fields: readonly string[], actor: string): Promise<number> {
  if (!rows.length) return 0
  const cols = ['id', ...fields]
  await tx.query(
    `insert into ${table} (${cols.join(', ')}, updated_by)
     select ${cols.join(', ')}, $2 from json_populate_recordset(null::${table}, $1::text::json)`,
    [JSON.stringify(rows.map((r) => fill(r, fields))), actor],
  )
  return rows.length
}

// Applies Merge patches ({ id, field: value }) in one statement. A field a
// patch does not name keeps its stored value.
async function updateRows(tx: Db, table: IdTable, patches: Row[], actor: string): Promise<void> {
  if (!patches.length) return
  const cols = [...new Set(patches.flatMap((p) => Object.keys(p).filter((k) => k !== 'id')))]
  await tx.query(
    `update ${table} t set ${cols.map((c) => `${c} = coalesce(x.${c}, t.${c})`).join(', ')}, updated_at = now(), updated_by = $2
     from jsonb_to_recordset($1::text::jsonb) as x(id text, ${cols.map((c) => `${c} text`).join(', ')})
     where t.id = x.id`,
    [JSON.stringify(patches), actor],
  )
}

async function storedRows(tx: Db, table: IdTable, ids: string[]): Promise<Map<string, Row>> {
  if (!ids.length) return new Map()
  const rows = await tx.query(
    `select * from ${table} where id in (select jsonb_array_elements_text($1::text::jsonb)) for update`,
    [JSON.stringify(ids)],
  )
  return new Map(rows.map((r) => [String(r.id), r]))
}

// The file's rows that Merge leaves out because they were deleted here
// (removed_ids): a row whose own id was deleted, every row under a developer
// that was removed, and a new person whose company and name key match a
// deleted person. A row already on the board is never left out. The lines
// name developers, an organisation, but people only by id, since they also go
// into the import's activity row.
async function removedInFile(
  tx: Db,
  tables: [IdTable, Row[]][],
  stored: Map<IdTable, Map<string, Row>>,
): Promise<{ ids: Set<string>; lines: string[] }> {
  const fileIds = tables.flatMap(([, rows]) => rows.map((r) => String(r.id)))
  const people = tables.find(([t]) => t === 'people')?.[1] ?? []
  const fresh = people.filter((p) => !stored.get('people')?.has(String(p.id)))
  const keys = new Map<string, string>()
  for (const p of fresh) keys.set(String(p.id), await personKey(String(p.company_id), text(p.name)))
  const hits = await tx.query<{ id: string; person_key: string }>(
    `select id, person_key from removed_ids
     where id in (select jsonb_array_elements_text($1::text::jsonb))
        or (person_key <> '' and person_key in (select jsonb_array_elements_text($2::text::jsonb)))`,
    [JSON.stringify(fileIds), JSON.stringify([...keys.values()])],
  )
  const deletedIds = new Set(hits.map((h) => h.id))
  const deletedKeys = new Set(hits.map((h) => h.person_key).filter(Boolean))
  const out = new Set<string>()
  const lines: string[] = []
  const list = (ids: string[]) => `${ids.slice(0, 10).join(', ')}${ids.length > 10 ? ` and ${ids.length - 10} more` : ''}`

  const companies = (tables.find(([t]) => t === 'companies')?.[1] ?? []).filter(
    (c) => deletedIds.has(String(c.id)) && !stored.get('companies')?.has(String(c.id)),
  )
  const gone = new Set(companies.map((c) => String(c.id)))
  for (const c of companies) out.add(String(c.id))
  let under = 0
  for (const [table, rows] of tables) {
    if (table === 'companies') continue
    for (const r of rows) {
      if (!gone.has(String(r.company_id)) || stored.get(table)?.has(String(r.id))) continue
      out.add(String(r.id))
      under++
    }
  }
  if (companies.length) {
    const names = companies.map((c) => `${String(c.id)} ${text(c.name).trim()}`)
    lines.push(
      `${counted(companies.length, 'developer')} removed here earlier, with ${under === 1 ? '1 row' : `${under} rows`} under ${companies.length === 1 ? 'it' : 'them'} in the file (${list(names)}): Merge does not add them back`,
    )
  }
  const labels: Record<ChildTable, [string, string]> = {
    people: ['person', 'people'],
    projects: ['project', 'projects'],
    software: ['tool', 'tools'],
    sources: ['source', 'sources'],
  }
  for (const [table, rows] of tables) {
    if (table === 'companies') continue
    const ids = rows
      .filter((r) => !out.has(String(r.id)) && !stored.get(table)?.has(String(r.id)))
      .filter((r) => deletedIds.has(String(r.id)) || (table === 'people' && deletedKeys.has(keys.get(String(r.id)) ?? '')))
      .map((r) => String(r.id))
    if (!ids.length) continue
    for (const id of ids) out.add(id)
    const [one, many] = labels[table]
    lines.push(`${counted(ids.length, one, many)} deleted here earlier (${list(ids)}): Merge does not add ${ids.length === 1 ? 'it' : 'them'} back`)
  }
  return { ids: out, lines }
}

export async function importData(
  db: Db,
  input: unknown,
  mode: 'merge' | 'replace',
  actor: string,
): Promise<ImportResult> {
  const r = ImportFile.safeParse(input)
  if (!r.success) throw new HttpError(400, `Not a valid dashboard file: ${formatZodError(r.error)}`)
  const file = r.data
  if (mode === 'replace' && file.companies.length === 0) {
    throw new HttpError(400, 'This file holds no companies, so replacing would empty the dashboard. Nothing was changed.')
  }
  const problems = checkImport(file)
  if (problems.length) {
    const more = problems.length > 15 ? ` (and ${problems.length - 15} more)` : ''
    throw new HttpError(400, `Import refused: ${problems.slice(0, 15).join('; ')}${more}`)
  }
  const companies: Row[] = file.companies.map((c) => {
    const { status, stage, ...rest } = c
    return { ...rest, stage: stageFromAny(stage) ?? stageFromAny(status) ?? DEFAULT_STAGE }
  })
  const skipped: string[] = []

  return writeTx(db, async (tx) => {
    // The same locks as nextId, so ids written from the file cannot race an id
    // given out by Add developer or a research import.
    await lockTables(tx, ID_TABLES)
    const tables: [IdTable, Row[]][] = [
      ['companies', companies],
      ['people', file.people as Row[]],
      ['projects', file.projects as Row[]],
      ['software', file.software as Row[]],
      ['sources', file.sources as Row[]],
    ]
    const fieldsOf = (table: IdTable) => (table === 'companies' ? COMPANY_FIELDS : CHILD_FIELDS[table])
    const counts: ImportResult['counts'] = {}

    if (mode === 'replace') {
      // The history outlives a Replace; the people it names do not. The rows
      // go first and the history after: a delete waits for any open edit of a
      // person or a contact, and the redaction, a later statement, then sees
      // every such edit committed (docs/decisions/2026-12-14-import-integrity-follow-up.md).
      let gone: { id: string; name: string }[] = []
      for (const t of ['interactions', 'software', 'sources', 'projects', 'people', 'companies']) {
        if (t === 'people') gone = await tx.query<{ id: string; name: string }>('delete from people returning id, name')
        else await tx.query(`delete from ${t}`)
      }
      await redactPeopleHistory(tx, gone, 'all')
      // What the file restores is no longer counted as deleted.
      await tx.query(`delete from removed_ids where id in (select jsonb_array_elements_text($1::text::jsonb))`, [
        JSON.stringify(tables.flatMap(([, rows]) => rows.map((r) => String(r.id)))),
      ])
      for (const [table, rows] of tables) {
        counts[table] = { inserted: await insertRows(tx, table, rows, fieldsOf(table), actor), updated: 0, unchanged: 0 }
      }
    } else {
      // Check every id against what is here before writing anything.
      const stored = new Map<IdTable, Map<string, Row>>()
      const conflicts: string[] = []
      for (const [table, rows] of tables) {
        const here = await storedRows(tx, table, rows.map((r) => String(r.id)))
        stored.set(table, here)
        conflicts.push(...mergeConflicts(table, rows, here))
      }
      if (conflicts.length) throw new HttpError(409, conflictMessage(conflicts))
      // Rows deleted here are not added back, nor the rows under a removed
      // developer, nor a deleted person under a new id at the same developer.
      const removed = await removedInFile(tx, tables, stored)
      skipped.push(...removed.lines)
      for (const entry of tables) entry[1] = entry[1].filter((r) => !removed.ids.has(String(r.id)))
      for (const [table, rows] of tables) {
        const here = stored.get(table)!
        const fresh = rows.filter((r) => !here.has(String(r.id)))
        const patches: Row[] = []
        for (const r of rows) {
          const before = here.get(String(r.id))
          if (!before) continue
          const patch = mergePatch(table, before, r)
          if (Object.keys(patch).length) patches.push({ id: r.id, ...patch })
        }
        await insertRows(tx, table, fresh, fieldsOf(table), actor)
        await updateRows(tx, table, patches, actor)
        counts[table] = { inserted: fresh.length, updated: patches.length, unchanged: rows.length - fresh.length - patches.length }
      }
    }
    // Ids written from the file are never given out again, even once deleted.
    for (const table of ID_TABLES) await raiseMark(tx, table)

    if (mode === 'replace') {
      if (file.interactions.length) {
        const fields = ['company_id', 'person_id', 'date', 'channel', 'direction', 'summary', 'outcome', 'next_step', 'next_step_due', 'logged_by']
        await tx.query(
          `insert into interactions (id, ${fields.join(', ')})
           select id, ${fields.join(', ')} from json_populate_recordset(null::interactions, $1::text::json)`,
          [JSON.stringify(file.interactions.map((i) => fill(i as Row, fields)))],
        )
      }
      await tx.query(`select setval(pg_get_serial_sequence('interactions', 'id'), coalesce((select max(id) from interactions), 0) + 1, false)`)
      counts.interactions = { inserted: file.interactions.length, updated: 0, unchanged: 0 }
    } else if (file.interactions.length) {
      skipped.push(`${file.interactions.length} logged contacts (they are restored only with Replace)`)
    }
    const total = Object.values(counts).reduce((a, c) => a + c.inserted + c.updated, 0)
    await logActivity(tx, {
      actor,
      action: 'import',
      entity: 'dataset',
      entityId: '',
      companyId: null,
      summary:
        mode === 'replace'
          ? `replaced all data from a file (${file.companies.length} companies)`
          : `imported research (${total} rows added or refreshed)`,
      detail: { counts, skipped: skipped.slice(0, 50) },
    })
    return { mode, counts, skipped }
  })
}

// A backup is one read-only snapshot, so every row it holds can be restored:
// a teammate's write committed while it is read is either all in it or not in
// it at all (docs/decisions/2026-12-14-import-integrity-follow-up.md).
export async function exportData(db: Db) {
  return db.tx(async (tx) => {
    const strip = (rows: Row[]) =>
      rows.map((r) => {
        const { created_at, updated_at, updated_by, ...rest } = r
        void created_at
        void updated_at
        void updated_by
        return rest
      })
    const [companies, people, projects, software, sources, interactions, activity] = await Promise.all([
      tx.query('select * from companies order by id'),
      tx.query('select * from people order by id'),
      tx.query('select * from projects order by id'),
      tx.query('select * from software order by id'),
      tx.query('select * from sources order by id'),
      tx.query('select * from interactions order by id'),
      tx.query('select id, at, actor, action, entity, entity_id, company_id, summary from activity order by id'),
    ])
    return {
      format: EXPORT_FORMAT,
      version: 1 as const,
      exported_at: new Date().toISOString(),
      companies: strip(companies),
      people: strip(people),
      projects: strip(projects),
      software: strip(software),
      sources: strip(sources),
      interactions: interactions.map((r) => {
        const { created_at, updated_at, ...rest } = r
        void created_at
        void updated_at
        return rest
      }),
      activity,
    }
  }, { snapshot: true })
}

// ---------------------------------------------------------------- research files

export interface ResearchImportResult {
  companies: { created: string[]; matched: string[] }
  added: { people: number; projects: number; software: number; sources: number }
  skipped_duplicates: number
  // Rows with no name, title or tool: reported, never added.
  skipped_unnamed: number
  // People deleted at that developer earlier (removed_ids): never added back.
  skipped_deleted: number
}

// The keys a source is known by within its company: its link, and its title
// with its publisher.
function sourceKeys(url: string | undefined, title: string | undefined, publisher: string | undefined): string[] {
  const keys: string[] = []
  const u = (url ?? '').trim()
  if (u) keys.push(`url:${u}`)
  if ((title ?? '').trim()) keys.push(`title:${plainKey(title ?? '')}|${plainKey(publisher ?? '')}`)
  return keys
}

// Adds companies from a research file (docs/research.md). A company already on
// the dashboard (same name or same website) keeps its id, stage and every team
// field; only people, projects, tools and sources it does not have are added.
// A new company gets the next unused id and starts in Need to contact.
export async function importResearch(db: Db, input: unknown, actor: string): Promise<ResearchImportResult> {
  const r = ResearchFile.safeParse(input)
  if (!r.success) throw new HttpError(400, `Not a valid research file: ${formatZodError(r.error)}`)
  const list = r.data

  const problems: string[] = []
  list.forEach((c, i) => {
    const where = `${c.company || `entry ${i + 1}`}`
    const flat: Record<string, unknown> = { ...c, leadership: undefined, completed: undefined, pipeline: undefined, software: undefined, sources: undefined }
    for (const issue of guardRecord('companies', flat)) problems.push(`${where}: ${issue}`)
    for (const [name, rows] of [
      ['people', c.leadership],
      ['projects', [...c.completed, ...c.pipeline]],
      ['software', c.software],
      ['sources', c.sources],
    ] as const) {
      for (const row of rows) for (const issue of guardRecord(name, row as Record<string, unknown>)) problems.push(`${where} ${name}: ${issue}`)
    }
  })
  if (problems.length) {
    const more = problems.length > 15 ? ` (and ${problems.length - 15} more)` : ''
    throw new HttpError(400, `Import refused: ${problems.slice(0, 15).join('; ')}${more}`)
  }

  const today = new Date().toISOString().slice(0, 10)
  return writeTx(db, async (tx) => {
    const result: ResearchImportResult = {
      companies: { created: [], matched: [] },
      added: { people: 0, projects: 0, software: 0, sources: 0 },
      skipped_duplicates: 0,
      skipped_unnamed: 0,
      skipped_deleted: 0,
    }
    // All id locks first, in a fixed order, so this cannot deadlock with Merge.
    await lockTables(tx, ID_TABLES)
    const known = await companyMatcher(tx)

    for (const c of list) {
      let id = known.find(c.company, c.website)?.company.id
      const isNew = !id
      if (id) {
        result.companies.matched.push(id)
      } else {
        id = await nextId(tx, 'companies')
        const seen = c.leadership.find((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.seen ?? ''))?.seen ?? today
        const website = /^https?:\/\//i.test(c.website ?? '') ? (c.website ?? '') : ''
        await tx.query(
          `insert into companies (id, name, segment, markets, hq_city, hq_country, legal_entity, ownership, european_offices,
             website, fit_notes, research_gaps, researched_on, updated_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            id,
            c.company,
            c.segment ?? '',
            c.markets ?? '',
            c.hq_city ?? '',
            c.hq_country ?? '',
            c.legal_or_parent ?? '',
            c.ownership ?? '',
            c.european_offices ?? '',
            website,
            c.fit_notes ?? '',
            c.gaps ?? '',
            seen,
            actor,
          ],
        )
        known.add({ id, name: c.company, website })
        result.companies.created.push(id)
      }

      const have = {
        people: new Set((await tx.query<{ name: string }>('select name from people where company_id = $1', [id])).map((x) => plainKey(x.name))),
        projects: new Set((await tx.query<{ name: string }>('select name from projects where company_id = $1', [id])).map((x) => plainKey(x.name))),
        software: new Set((await tx.query<{ tool: string }>('select tool from software where company_id = $1', [id])).map((x) => plainKey(x.tool))),
        sources: new Set(
          (await tx.query<{ url: string; title: string; publisher: string }>('select url, title, publisher from sources where company_id = $1', [id])).flatMap(
            (x) => sourceKeys(x.url, x.title, x.publisher),
          ),
        ),
      }
      let added = 0

      for (const l of c.leadership) {
        const k = plainKey(l.name)
        if (!k) {
          result.skipped_unnamed++
          continue
        }
        if (have.people.has(k)) {
          result.skipped_duplicates++
          continue
        }
        if (await personDeleted(tx, id, l.name)) {
          result.skipped_deleted++
          continue
        }
        const pid = await nextId(tx, 'people')
        await tx.query(
          `insert into people (id, company_id, name, title, office, role_group, evidence, source_url, seen, updated_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [pid, id, l.name, l.title ?? '', l.office ?? '', roleGroup(l.title), evidenceLabel(l.source_type), l.source_url ?? '', l.seen ?? '', actor],
        )
        have.people.add(k)
        result.added.people++
        added++
      }

      const projects = [
        ...c.completed.map((p) => ({ ...p, type: 'Completed', status: 'operating', expected: undefined as string | undefined })),
        ...c.pipeline.map((p) => ({ ...p, type: 'Pipeline' })),
      ]
      for (const p of projects) {
        const k = plainKey(p.project)
        if (!k) {
          result.skipped_unnamed++
          continue
        }
        if (have.projects.has(k)) {
          result.skipped_duplicates++
          continue
        }
        const jid = await nextId(tx, 'projects')
        const basis = normaliseBasis(p.basis)
        const asStated = p.basis && p.basis.trim() !== basis ? p.basis.trim() : ''
        const status = 'status' in p && p.status ? p.status : p.type === 'Completed' ? 'operating' : ''
        const year = p.type === 'Completed' ? (p.year ?? '') : ((p as { expected?: string }).expected ?? p.year ?? '')
        await tx.query(
          `insert into projects (id, company_id, type, name, city, country, capacity, power_basis, basis_as_stated, status, year, evidence, source_url, updated_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            jid,
            id,
            p.type,
            p.project,
            p.city ?? '',
            p.country ?? '',
            p.capacity || 'not public',
            basis,
            asStated,
            status,
            year || 'not public',
            p.evidence || evidenceLabel(p.source_type),
            p.source_url ?? '',
            actor,
          ],
        )
        have.projects.add(k)
        result.added.projects++
        added++
      }

      for (const t of c.software) {
        const k = plainKey(t.tool)
        if (!k) {
          result.skipped_unnamed++
          continue
        }
        if (have.software.has(k)) {
          result.skipped_duplicates++
          continue
        }
        const sid = await nextId(tx, 'software')
        await tx.query(
          `insert into software (id, company_id, tool, category, evidence, source_url, updated_by) values ($1, $2, $3, $4, $5, $6, $7)`,
          [sid, id, t.tool, t.category ?? '', t.evidence ?? '', t.source_url ?? '', actor],
        )
        have.software.add(k)
        result.added.software++
        added++
      }

      for (const src of c.sources) {
        const url = (src.url ?? '').trim()
        if (!url && !src.title) {
          result.skipped_unnamed++
          continue
        }
        // A link identifies a source; without one, its title and publisher do.
        if (have.sources.has(url ? `url:${url}` : sourceKeys('', src.title, src.publisher)[0])) {
          result.skipped_duplicates++
          continue
        }
        const rid = await nextId(tx, 'sources')
        await tx.query(
          `insert into sources (id, company_id, title, publisher, date, type, url, updated_by) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [rid, id, src.title ?? '', src.publisher ?? '', src.date ?? '', src.type ?? '', url, actor],
        )
        for (const k of sourceKeys(url, src.title, src.publisher)) have.sources.add(k)
        result.added.sources++
        added++
      }

      const created = isNew
      await logActivity(tx, {
        actor,
        action: created ? 'create' : 'update',
        entity: 'company',
        entityId: id,
        companyId: id,
        summary: created ? `added ${c.company} from a research file (${added} research rows)` : `added ${added} research rows from a research file`,
      })
    }
    return result
  })
}
