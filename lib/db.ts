// Database access. Production uses Postgres (Neon on Vercel) through the
// `postgres` driver. Local development and tests use PGlite, an embedded
// Postgres, so nobody needs a database server to try the app. PGlite is never
// used on Vercel or in a production build unless ALLOW_LOCAL_DB=1 is set (the
// end-to-end tests set it).

import postgres from 'postgres'
import { ConfigError } from './config-error'
import { ensureSchema } from './schema'

export { ConfigError }

export type Row = Record<string, unknown>

export interface Db {
  kind: 'postgres' | 'pglite'
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>
  close(): Promise<void>
}


// Timestamps come back as JavaScript dates from both drivers; the API speaks
// ISO strings. Calendar dates are stored as text, so they are untouched.
function normalise<T>(rows: Row[]): T[] {
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      const v = row[key]
      if (v instanceof Date) row[key] = v.toISOString()
      else if (typeof v === 'bigint') row[key] = Number(v)
    }
  }
  return rows as T[]
}

export function postgresDb(url: string): Db {
  const sql = postgres(url, {
    max: 5,
    idle_timeout: 20,
    connect_timeout: 15,
    // Neon's pooled endpoint runs PgBouncer in transaction mode.
    prepare: false,
    onnotice: () => {},
  })
  const wrap = (s: postgres.Sql | postgres.TransactionSql): Db => ({
    kind: 'postgres',
    async query<T>(text: string, params: unknown[] = []) {
      const rows = (await s.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as Row[]
      return normalise<T>([...rows])
    },
    async tx<T>(fn: (db: Db) => Promise<T>) {
      if ('savepoint' in s) return (await s.savepoint((inner) => fn(wrap(inner)))) as T
      return (await sql.begin((inner) => fn(wrap(inner)))) as T
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  })
  return wrap(sql)
}

interface PGliteQuery {
  query<T>(text: string, params?: unknown[]): Promise<{ rows: T[] }>
}
interface PGliteLike extends PGliteQuery {
  transaction<T>(fn: (tx: PGliteQuery) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export async function pgliteDb(dataDir?: string): Promise<Db> {
  // Loaded at runtime so production bundles never include it.
  const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '@electric-sql/pglite')) as unknown as {
    PGlite: new (dataDir?: string) => PGliteLike
  }
  const pg = new mod.PGlite(dataDir)
  const wrap = (s: PGliteQuery, nested: boolean): Db => ({
    kind: 'pglite',
    async query<T>(text: string, params: unknown[] = []) {
      const res = await s.query<Row>(text, params)
      return normalise<T>(res.rows)
    },
    async tx<T>(fn: (db: Db) => Promise<T>) {
      // PGlite has one connection and serialises transactions itself; nested
      // work runs inside the transaction already open.
      if (nested) return fn(wrap(s, true))
      return pg.transaction((t) => fn(wrap(t, true)))
    },
    async close() {
      await pg.close()
    },
  })
  return wrap(pg, false)
}

function databaseUrl(): string | undefined {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || undefined
}

export function localDbAllowed(): boolean {
  if (process.env.VERCEL) return false
  return process.env.NODE_ENV !== 'production' || process.env.ALLOW_LOCAL_DB === '1'
}

type Holder = { db?: Promise<Db> }
const holder = globalThis as unknown as { __outreachDb?: Holder }
holder.__outreachDb ??= {}

export function getDb(): Promise<Db> {
  const h = holder.__outreachDb!
  if (!h.db) {
    h.db = (async () => {
      const url = databaseUrl()
      let db: Db
      if (url) db = postgresDb(url)
      else if (localDbAllowed()) db = await pgliteDb(process.env.LOCAL_DB_DIR || '.data/pglite')
      else throw new ConfigError('DATABASE_URL is not set. Add a Postgres database (see README, "Deploy to Vercel").')
      await ensureSchema(db)
      return db
    })()
    h.db.catch(() => {
      h.db = undefined
    })
  }
  return h.db
}
