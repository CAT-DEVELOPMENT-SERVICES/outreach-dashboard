import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@/lib/db'
import {
  LOGIN_CLIENT_LIMIT,
  LOGIN_TOTAL_LIMIT,
  beginLoginAttempt,
  loginFailures,
  loginSucceeded,
} from '@/lib/repo'
import { freshDb, onPostgres, recording } from './helpers'

// The route and the health check take their database from getDb; here it is
// the test database, or a counting fake for the health check.
const dbHolder = vi.hoisted(() => ({ get: null as null | (() => Promise<unknown>) }))
vi.mock('@/lib/db', async (orig) => ({
  ...(await orig<typeof import('@/lib/db')>()),
  getDb: () => (dbHolder.get ? dbHolder.get() : Promise.reject(new Error('no test database'))),
}))

const { POST } = await import('@/app/api/login/route')
const { GET } = await import('@/app/api/health/route')
const { HEALTH_FAIL_MS, HEALTH_OK_MS, databaseState, health, resetHealthCache } = await import('@/lib/health')
const { ConfigError } = await import('@/lib/config-error')
const { databaseSeen, noteDatabase, postgresDb } = await import('@/lib/db')
const { forgetStoredSessionKey, sessionSecretReady, signSession } = await import('@/lib/auth')
const { NextRequest } = await import('next/server')

const PASSWORD = 'correct horse battery staple'

afterEach(() => {
  vi.unstubAllEnvs()
  dbHolder.get = null
})

describe('sign-in throttle counters', () => {
  let db: Db
  beforeEach(async () => {
    db = await freshDb()
  })
  afterEach(async () => {
    await db.close()
  })

  // 10:03 UTC: the window runs from 10:00 to 10:15.
  const t0 = new Date('2026-12-14T10:03:00Z')

  it('refuses a client after 10 failures in a window, until the window ends', async () => {
    for (let i = 0; i < LOGIN_CLIENT_LIMIT; i++) expect((await beginLoginAttempt(db, 'a', t0)).allowed).toBe(true)
    const refused = await beginLoginAttempt(db, 'a', t0)
    expect(refused).toMatchObject({ allowed: false, retryAfter: 12 * 60 })
    expect(await loginFailures(db, 'a', t0)).toEqual({ client: 10, total: 10 })
    // Another client is still let through.
    expect((await beginLoginAttempt(db, 'b', t0)).allowed).toBe(true)
    // Refused attempts add nothing to the total.
    await beginLoginAttempt(db, 'a', t0)
    expect(await loginFailures(db, 'a', t0)).toEqual({ client: 10, total: 11 })
    // Retry-After counts down to the end of the window.
    expect((await beginLoginAttempt(db, 'a', new Date('2026-12-14T10:14:59.500Z'))).retryAfter).toBe(1)
    // The next window starts afresh.
    expect((await beginLoginAttempt(db, 'a', new Date('2026-12-14T10:15:00Z'))).allowed).toBe(true)
  })

  it('refuses everyone after 100 failures in total in a window', async () => {
    for (let c = 0; c < LOGIN_TOTAL_LIMIT / LOGIN_CLIENT_LIMIT; c++)
      for (let i = 0; i < LOGIN_CLIENT_LIMIT; i++) expect((await beginLoginAttempt(db, `c${c}`, t0)).allowed).toBe(true)
    const refused = await beginLoginAttempt(db, 'newcomer', t0)
    expect(refused).toMatchObject({ allowed: false, retryAfter: 12 * 60 })
    // The refused client's own count is taken back, so it is not blocked by it later.
    expect(await loginFailures(db, 'newcomer', t0)).toEqual({ client: 0, total: LOGIN_TOTAL_LIMIT })
    expect((await beginLoginAttempt(db, 'newcomer', new Date('2026-12-14T10:15:00Z'))).allowed).toBe(true)
  })

  it('once the total is full, refused attempts from new clients write no rows', async () => {
    for (let c = 0; c < LOGIN_TOTAL_LIMIT / LOGIN_CLIENT_LIMIT; c++)
      for (let i = 0; i < LOGIN_CLIENT_LIMIT; i++) await beginLoginAttempt(db, `c${c}`, t0)
    const before = await db.query(`select bucket, failures from login_failures order by bucket`)
    for (let i = 0; i < 30; i++) expect((await beginLoginAttempt(db, `new${i}`, t0)).allowed).toBe(false)
    expect(await db.query(`select bucket, failures from login_failures order by bucket`)).toEqual(before)
  })

  it('a client refused because the total filled up meanwhile leaves no row behind', async () => {
    for (let i = 0; i < LOGIN_TOTAL_LIMIT - 1; i++) await beginLoginAttempt(db, `c${Math.floor(i / LOGIN_CLIENT_LIMIT)}`, t0)
    // Another attempt fills the total between this one's check and its count.
    const racing: Db = {
      kind: db.kind,
      query: db.query.bind(db),
      close: () => db.close(),
      tx: (fn) =>
        db.tx((tx) =>
          fn({
            ...tx,
            async query<T>(text: string, params?: unknown[]) {
              const rows = await tx.query<T>(text, params)
              if (text.startsWith('insert into login_failures') && String(params?.[0]).startsWith('client:'))
                await tx.query(`update login_failures set failures = $1 where bucket = 'total'`, [LOGIN_TOTAL_LIMIT])
              return rows
            },
          }),
        ),
    }
    expect((await beginLoginAttempt(racing, 'late', t0)).allowed).toBe(false)
    expect(await db.query(`select 1 from login_failures where bucket = $1`, ['client:late'])).toEqual([])
    expect(await db.query(`select 1 from login_failures where failures = 0`)).toEqual([])
  })

  it('a correct password clears the client count but not the total', async () => {
    for (let i = 0; i < 3; i++) await beginLoginAttempt(db, 'a', t0)
    await beginLoginAttempt(db, 'b', t0)
    const ok = await beginLoginAttempt(db, 'a', t0)
    expect(await loginFailures(db, 'a', t0)).toEqual({ client: 4, total: 5 })
    await loginSucceeded(db, 'a', ok)
    // The three failures of a and the one of b stay in the total; only the
    // successful attempt's own count is taken back.
    expect(await loginFailures(db, 'a', t0)).toEqual({ client: 0, total: 4 })
    expect(await loginFailures(db, 'b', t0)).toEqual({ client: 1, total: 4 })
  })

  it('counts parallel attempts exactly', async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => beginLoginAttempt(db, 'a', t0)))
    expect(results.filter((r) => r.allowed)).toHaveLength(LOGIN_CLIENT_LIMIT)
    expect(await loginFailures(db, 'a', t0)).toEqual({ client: 10, total: 10 })
  })

  it('deletes counts older than a day when it writes', async () => {
    await beginLoginAttempt(db, 'a', t0)
    await beginLoginAttempt(db, 'b', new Date('2026-12-15T09:00:00Z'))
    expect(await db.query(`select 1 from login_failures`)).toHaveLength(4)
    await beginLoginAttempt(db, 'c', new Date('2026-12-15T10:20:00Z'))
    const rows = await db.query<{ window_start: string }>(`select window_start from login_failures order by window_start`)
    expect(rows.map((r) => r.window_start)).not.toContain(new Date('2026-12-14T10:00:00Z').toISOString())
    expect(rows).toHaveLength(4)
  })

  it('records no activity and leaves the data version alone', async () => {
    const before = await db.query(`select value from meta where key = 'data_version'`)
    await beginLoginAttempt(db, 'a', t0)
    expect(await db.query(`select 1 from activity`)).toHaveLength(0)
    expect(await db.query(`select value from meta where key = 'data_version'`)).toEqual(before)
  })
})

describe('POST /api/login', () => {
  let db: Db
  beforeEach(async () => {
    db = await freshDb()
    dbHolder.get = async () => db
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    vi.stubEnv('SESSION_SECRET', 's'.repeat(40))
  })
  afterEach(async () => {
    await db.close()
  })

  const login = (password: string, ip: string, next?: string) =>
    POST(
      new Request('http://localhost/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': ip },
        body: JSON.stringify({ email: 'alex.martin@catdev.org', password, next }),
      }),
    )

  it('answers 429 with Retry-After after 10 wrong passwords, before comparing the password', async () => {
    const wrong = await Promise.all(Array.from({ length: LOGIN_CLIENT_LIMIT }, () => login('a wrong guess', '203.0.113.7')))
    expect(wrong.map((r) => r.status)).toEqual(Array(LOGIN_CLIENT_LIMIT).fill(401))
    // Even the right password is refused now.
    const res = await login(PASSWORD, '203.0.113.7')
    expect(res.status).toBe(429)
    const seconds = Number(res.headers.get('Retry-After'))
    expect(seconds).toBeGreaterThanOrEqual(1)
    expect(seconds).toBeLessThanOrEqual(15 * 60)
    const minutes = Math.ceil(seconds / 60)
    expect(await res.json()).toEqual({ error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` })
    expect(res.headers.get('set-cookie')).toBeNull()
    // Another client signs in.
    const other = await login(PASSWORD, '198.51.100.4', '/import')
    expect(other.status).toBe(200)
    expect(await other.json()).toMatchObject({ ok: true, name: 'Alex Martin', next: '/import' })
    expect(other.headers.get('set-cookie')).toMatch(/od_session=/)
  })

  it('stores only a keyed hash of the client, never its address', async () => {
    await login('a wrong guess', '203.0.113.7')
    const rows = await db.query<{ bucket: string }>(`select bucket from login_failures order by bucket`)
    expect(rows.map((r) => r.bucket)).toHaveLength(2)
    for (const { bucket } of rows) {
      expect(bucket).not.toContain('203.0.113')
      expect(bucket).toMatch(/^(client:[0-9a-f]{64}|total)$/)
    }
  })

  it('a successful sign-in clears its client count and keeps the total', async () => {
    await Promise.all([login('one', '203.0.113.7'), login('two', '203.0.113.7'), login('three', '198.51.100.4')])
    expect((await login(PASSWORD, '203.0.113.7')).status).toBe(200)
    const rows = await db.query<{ bucket: string; failures: number }>(`select bucket, failures from login_failures order by bucket`)
    const total = rows.find((r) => r.bucket === 'total')
    expect(Number(total?.failures)).toBe(3)
    // Only the other client's failure is left among the client counts.
    expect(rows.filter((r) => r.bucket.startsWith('client:')).map((r) => Number(r.failures))).toEqual([1])
  })

  it('a configuration error answers 503 and counts no attempt', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    // TEAM_PASSWORD one character short of the minimum, then missing.
    vi.stubEnv('TEAM_PASSWORD', 'elevenchars')
    for (let i = 0; i < LOGIN_CLIENT_LIMIT + 2; i++) {
      const res = await login(PASSWORD, '203.0.113.7')
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'TEAM_PASSWORD must be at least 12 characters.' })
    }
    vi.stubEnv('TEAM_PASSWORD', '')
    expect((await login(PASSWORD, '203.0.113.7')).status).toBe(503)
    // A signing key that is too short.
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    vi.stubEnv('SESSION_SECRET', 'too short')
    expect((await login(PASSWORD, '203.0.113.7')).status).toBe(503)
    expect(await db.query(`select 1 from login_failures`)).toHaveLength(0)
    // Once the configuration is fixed, the same client signs in at once.
    vi.stubEnv('SESSION_SECRET', 's'.repeat(40))
    const res = await login(PASSWORD, '203.0.113.7')
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toMatch(/od_session=/)
  })

  it('sends only safe pages back after sign-in', async () => {
    const res = await login(PASSWORD, '203.0.113.7', '/\t/evil.example')
    expect(await res.json()).toMatchObject({ next: '/' })
  })
})

describe('health check', () => {
  beforeEach(() => {
    resetHealthCache()
    noteDatabase('not checked')
  })

  // Counts both opening the database and queries on it.
  function countingDb() {
    const calls = { n: 0, opened: 0 }
    dbHolder.get = async () => {
      calls.opened++
      return {
        query: async () => {
          calls.n++
          return []
        },
      }
    }
    return calls
  }

  const healthRequest = (cookie?: string) =>
    new NextRequest('http://localhost/api/health', { headers: cookie ? { cookie: `od_session=${cookie}` } : {} })

  it('checks the database at most once a minute', async () => {
    const calls = countingDb()
    let t = 1_000_000
    const now = () => t
    expect(await databaseState({ now })).toBe('ok')
    expect(calls.n).toBe(1)
    t += HEALTH_OK_MS - 1
    expect(await databaseState({ now })).toBe('ok')
    expect(calls.n).toBe(1)
    t += 1
    expect(await databaseState({ now })).toBe('ok')
    expect(calls.n).toBe(2)
  })

  it('keeps a failed check for 10 seconds', async () => {
    let fail = true
    let attempts = 0
    dbHolder.get = async () => {
      attempts++
      if (fail) throw new Error('connection refused')
      return { query: async () => [] }
    }
    let t = 5_000_000
    const now = () => t
    expect(await databaseState({ now })).toBe('unreachable')
    t += HEALTH_FAIL_MS - 1
    expect(await databaseState({ now })).toBe('unreachable')
    expect(attempts).toBe(1)
    fail = false
    t += 1
    expect(await databaseState({ now })).toBe('ok')
    expect(attempts).toBe(2)
    resetHealthCache()
    dbHolder.get = () => Promise.reject(new ConfigError('DATABASE_URL is not set.'))
    expect(await databaseState({ now })).toBe('not configured')
  })

  it('shares one check between requests that arrive together', async () => {
    const calls = countingDb()
    const states = await Promise.all([databaseState(), databaseState(), databaseState()])
    expect(states).toEqual(['ok', 'ok', 'ok'])
    expect(calls.n).toBe(1)
  })

  it('the public answer runs no database query, however often it is called', async () => {
    const calls = countingDb()
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    for (let i = 0; i < 20; i++) {
      const res = await GET(healthRequest())
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, password: 'set', database: 'not checked' })
    }
    expect(calls).toEqual({ n: 0, opened: 0 })
    // A cookie that is not a valid session gets the public answer too.
    expect(await (await GET(healthRequest('not-a-session'))).json()).toMatchObject({ database: 'not checked' })
    expect(calls).toEqual({ n: 0, opened: 0 })
  })

  it('the public answer reports what the instance last saw of the database', async () => {
    const calls = countingDb()
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    noteDatabase('unreachable')
    const down = await GET(healthRequest())
    expect(down.status).toBe(503)
    expect(await down.json()).toEqual({ ok: false, password: 'set', database: 'unreachable' })
    noteDatabase('ok')
    expect(await (await GET(healthRequest())).json()).toEqual({ ok: true, password: 'set', database: 'ok' })
    expect(calls).toEqual({ n: 0, opened: 0 })
  })

  it('a signed-in request gets a live check, cached, which the public answer then reports', async () => {
    const calls = countingDb()
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    vi.stubEnv('SESSION_SECRET', 's'.repeat(40))
    const token = await signSession('Alex Martin')
    for (let i = 0; i < 5; i++) {
      const res = await GET(healthRequest(token))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, password: 'set', database: 'ok' })
    }
    expect(calls.n).toBe(1)
    expect(databaseSeen()).toBe('ok')
    expect(await (await GET(healthRequest())).json()).toMatchObject({ database: 'ok' })
    expect(calls.n).toBe(1)
  })

  // As on Vercel without SESSION_SECRET: the signing key is in the database.
  function storedKeyDeployment() {
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    vi.stubEnv('SESSION_SECRET', '')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', 'postgres://user@db.invalid/outreach')
    forgetStoredSessionKey()
  }

  it('a cookie never makes the public answer open the database before the instance has its signing key', async () => {
    const calls = countingDb()
    storedKeyDeployment()
    expect(sessionSecretReady()).toBe(false)
    const forged = 'eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoiQWxleCJ9.c2lnbmF0dXJl'
    for (const cookie of ['junk', forged]) {
      const res = await GET(healthRequest(cookie))
      expect(await res.json()).toEqual({ ok: true, password: 'set', database: 'not checked' })
    }
    expect(calls).toEqual({ n: 0, opened: 0 })
    expect(databaseSeen()).toBe('not checked')
  })

  it('once the instance has read its stored key, a signed-in request gets a live check and a made-up cookie still none', async () => {
    const db = await freshDb()
    try {
      const log: string[] = []
      dbHolder.get = async () => recording(db, log)
      storedKeyDeployment()
      const token = await signSession('Alex Martin')
      expect(sessionSecretReady()).toBe(true)
      log.length = 0
      // The anonymous answer: what the instance last saw (the Postgres driver
      // notes its own queries, PGlite does not), with no query of its own.
      const seen = databaseSeen()
      expect(await (await GET(healthRequest('junk'))).json()).toEqual({ ok: true, password: 'set', database: seen })
      expect(log).toEqual([])
      expect(await (await GET(healthRequest(token))).json()).toEqual({ ok: true, password: 'set', database: 'ok' })
      expect(log).toEqual(['select 1'])
    } finally {
      forgetStoredSessionKey()
      await db.close()
    }
  })

  it('says not configured without a database URL, and only set or missing for the password', async () => {
    const calls = countingDb()
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DATABASE_URL', '')
    vi.stubEnv('POSTGRES_URL', '')
    vi.stubEnv('ALLOW_LOCAL_DB', '')
    expect(await health()).toEqual({ ok: false, password: 'set', database: 'not configured' })
    expect(await health({ live: true })).toEqual({ ok: false, password: 'set', database: 'not configured' })
    vi.stubEnv('DATABASE_URL', 'postgres://user@db.invalid/outreach')
    expect(await health()).toEqual({ ok: true, password: 'set', database: 'not checked' })
    vi.stubEnv('TEAM_PASSWORD', 'short')
    expect(await health()).toEqual({ ok: false, password: 'missing', database: 'not checked' })
    vi.stubEnv('TEAM_PASSWORD', '')
    expect(await health()).toEqual({ ok: false, password: 'missing', database: 'not checked' })
    expect(calls).toEqual({ n: 0, opened: 0 })
  })
})

describe('what the instance last saw of the database', () => {
  beforeEach(() => {
    noteDatabase('not checked')
  })

  it('a connection that fails is noted as unreachable', async () => {
    // Port 1 on this machine refuses connections at once.
    const db = postgresDb('postgres://nobody@127.0.0.1:1/none')
    await expect(db.query('select 1')).rejects.toThrow()
    expect(databaseSeen()).toBe('unreachable')
    noteDatabase('not checked')
    await expect(db.tx(async () => 'never runs')).rejects.toThrow()
    expect(databaseSeen()).toBe('unreachable')
    await db.close()
  })

  it.skipIf(!onPostgres)('a query, or an error the server answers with, is noted as ok', async () => {
    const db = postgresDb(process.env.TEST_DATABASE_URL!)
    await db.query('select 1')
    expect(databaseSeen()).toBe('ok')
    noteDatabase('unreachable')
    await expect(db.query('select * from no_such_table')).rejects.toThrow()
    expect(databaseSeen()).toBe('ok')
    // An error from the caller's own work inside a transaction says nothing
    // about the database.
    noteDatabase('not checked')
    await expect(
      db.tx(async () => {
        throw new Error('the caller failed')
      }),
    ).rejects.toThrow('the caller failed')
    expect(databaseSeen()).toBe('not checked')
    await db.close()
  })
})
