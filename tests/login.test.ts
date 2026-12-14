import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@/lib/db'
import {
  LOGIN_CLIENT_LIMIT,
  LOGIN_TOTAL_LIMIT,
  beginLoginAttempt,
  loginFailures,
  loginSucceeded,
} from '@/lib/repo'
import { freshDb } from './helpers'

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

  it('sends only safe pages back after sign-in', async () => {
    const res = await login(PASSWORD, '203.0.113.7', '/\t/evil.example')
    expect(await res.json()).toMatchObject({ next: '/' })
  })
})

describe('health check', () => {
  beforeEach(() => {
    resetHealthCache()
  })

  function countingDb() {
    const calls = { n: 0 }
    dbHolder.get = async () => ({
      query: async () => {
        calls.n++
        return []
      },
    })
    return calls
  }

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

  it('the endpoint reuses the cached result and says only set or missing for the password', async () => {
    const calls = countingDb()
    vi.stubEnv('TEAM_PASSWORD', PASSWORD)
    for (let i = 0; i < 5; i++) {
      const res = await GET()
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, password: 'set', database: 'ok' })
    }
    expect(calls.n).toBe(1)
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('TEAM_PASSWORD', 'short')
    expect(await health()).toEqual({ ok: false, password: 'missing', database: 'ok' })
    vi.stubEnv('TEAM_PASSWORD', '')
    expect(await health()).toEqual({ ok: false, password: 'missing', database: 'ok' })
  })
})
