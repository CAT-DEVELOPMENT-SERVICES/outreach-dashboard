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

// snapshot: a read-only transaction in which every statement sees the same
// committed data (REPEATABLE READ READ ONLY), for reads made of several
// queries, such as a backup or the dashboard state. Ignored when the
// transaction is nested in one already open.
export interface TxOptions {
  snapshot?: boolean
}

export interface Db {
  kind: 'postgres' | 'pglite'
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>
  tx<T>(fn: (db: Db) => Promise<T>, opts?: TxOptions): Promise<T>
  close(): Promise<void>
}

const SNAPSHOT = 'isolation level repeatable read read only'

// What this server instance last learnt about the database in the course of
// its work: opening it, a query, or a signed-in health check. The public health
// check reports it without a query of its own, so polling that check never
// wakes the database. Kept on globalThis, like the connection, so every route
// bundle of the instance shares it.
export type DatabaseSeen = 'not checked' | 'ok' | 'unreachable'
const seen = globalThis as unknown as { __outreachDbSeen?: DatabaseSeen }

export function databaseSeen(): DatabaseSeen {
  return seen.__outreachDbSeen ?? 'not checked'
}

export function noteDatabase(state: DatabaseSeen): void {
  seen.__outreachDbSeen = state
}

// A Postgres error is an answer from the server (a constraint, a syntax
// error), so the database was reached; anything else from the driver is a
// connection that failed.
const reached = (e: unknown) => e instanceof postgres.PostgresError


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
      let rows: Row[]
      try {
        rows = (await s.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as Row[]
      } catch (e) {
        noteDatabase(reached(e) ? 'ok' : 'unreachable')
        throw e
      }
      noteDatabase('ok')
      return normalise<T>([...rows])
    },
    async tx<T>(fn: (db: Db) => Promise<T>, opts: TxOptions = {}) {
      if ('savepoint' in s) return (await s.savepoint((inner) => fn(wrap(inner)))) as T
      // An error before fn runs is the connection or BEGIN failing; errors
      // from fn itself are the caller's and say nothing about the database.
      let began = false
      try {
        return (await sql.begin(opts.snapshot ? SNAPSHOT : '', (inner) => {
          began = true
          return fn(wrap(inner))
        })) as T
      } catch (e) {
        if (!began) noteDatabase(reached(e) ? 'ok' : 'unreachable')
        throw e
      }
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
    async tx<T>(fn: (db: Db) => Promise<T>, opts: TxOptions = {}) {
      // PGlite has one connection and serialises transactions itself; nested
      // work runs inside the transaction already open.
      if (nested) return fn(wrap(s, true))
      return pg.transaction(async (t) => {
        if (opts.snapshot) await t.query(`set transaction ${SNAPSHOT}`)
        return fn(wrap(t, true))
      })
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

// Whether getDb has a database to open, decided without connecting: a URL, or
// the embedded database where it is allowed.
export function databaseConfigured(): boolean {
  return Boolean(databaseUrl()) || localDbAllowed()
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
      noteDatabase('ok')
      return db
    })()
    h.db.catch((e) => {
      h.db = undefined
      if (!(e instanceof ConfigError)) noteDatabase('unreachable')
    })
  }
  return h.db
}
