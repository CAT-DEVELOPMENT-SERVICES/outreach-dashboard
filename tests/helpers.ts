import postgres from 'postgres'
import { pgliteDb, postgresDb, type Db, type TxOptions } from '@/lib/db'
import { ensureSchema } from '@/lib/schema'

// Tests run on PGlite by default. Set TEST_DATABASE_URL to a disposable
// Postgres server to run the same tests through the production driver; each
// test then gets its own throwaway database.
let counter = 0

// True when the tests run on a Postgres server, which can hold two
// transactions open at once; PGlite has a single connection.
export const onPostgres = Boolean(process.env.TEST_DATABASE_URL)

// A new empty database, with the schema unless { schema: false }.
export async function freshDb(opts: { schema?: boolean } = {}): Promise<Db> {
  const withSchema = opts.schema ?? true
  const admin = process.env.TEST_DATABASE_URL
  if (!admin) {
    const db = await pgliteDb()
    if (withSchema) await ensureSchema(db)
    return db
  }
  const name = `od_test_${process.pid}_${++counter}`
  const sql = postgres(admin, { max: 1, onnotice: () => {} })
  await sql.unsafe(`drop database if exists ${name}`)
  await sql.unsafe(`create database ${name}`)
  await sql.end()
  const url = new URL(admin)
  url.pathname = `/${name}`
  const db = postgresDb(url.toString())
  if (withSchema) await ensureSchema(db)
  const close = db.close
  db.close = async () => {
    await close()
    const s = postgres(admin, { max: 1, onnotice: () => {} })
    await s.unsafe(`drop database if exists ${name}`)
    await s.end()
  }
  return db
}

// A database that writes the text of every query it runs to log, inside
// transactions too, and throws what fail returns for a query, if anything.
export function recording(inner: Db, log: string[], fail?: (sql: string) => unknown): Db {
  const wrap = (d: Db): Db => ({
    kind: d.kind,
    async query<T>(text: string, params?: unknown[]) {
      log.push(text)
      const err = fail?.(text)
      if (err) throw err
      return d.query<T>(text, params)
    },
    tx: <T,>(fn: (x: Db) => Promise<T>, opts?: TxOptions) => d.tx((x) => fn(wrap(x)), opts),
    close: () => d.close(),
  })
  return wrap(inner)
}

export function sampleFile() {
  return {
    format: 'cat-outreach-dashboard',
    version: 1,
    companies: [
      { id: 'C001', name: 'Alpha Data Centres', status: 'Not contacted', segment: 'Developer', markets: 'Paris; London', hq_city: 'Paris', hq_country: 'France', website: 'https://alpha.example', contact_route: 'info@alpha.example, +33 1 23 45 67 89' },
      { id: 'C002', name: 'Beta Campus', status: 'Contacted', segment: 'Hyperscale', markets: 'Frankfurt' },
    ],
    people: [
      { id: 'P001', company_id: 'C001', name: 'Executive One', title: 'Chief Executive', office: 'Paris', role_group: 'Executive', source_url: 'https://alpha.example/team' },
      { id: 'P002', company_id: 'C002', name: 'Executive Two', title: 'Head of Development', role_group: 'Development' },
    ],
    projects: [
      { id: 'J001', company_id: 'C001', type: 'Completed', name: 'PAR1', city: 'Paris', country: 'France', capacity: '20', power_basis: 'IT MW', status: 'operational', year: '2021' },
      { id: 'J002', company_id: 'C001', type: 'Pipeline', name: 'PAR2', capacity: '', power_basis: 'not public', status: 'permitted' },
    ],
    software: [{ id: 'S001', company_id: 'C001', tool: 'Schneider EcoStruxure', category: 'DCIM', evidence: 'Case study' }],
    sources: [{ id: 'R001', company_id: 'C001', title: 'Annual report 2025', publisher: 'Alpha', date: '2026-03-01', type: 'Report', url: 'https://alpha.example/ar' }],
  }
}
