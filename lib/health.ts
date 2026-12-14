// The public health check. It says whether the deployment is configured, never
// with what. The database is checked at most once a minute per server instance
// (every 10 seconds after a failure), so calling the endpoint often neither
// loads the database nor opens a connection per request.

import { teamPassword } from './auth'
import { ConfigError } from './config-error'
import { getDb } from './db'

export type DatabaseState = 'ok' | 'not configured' | 'unreachable'

export const HEALTH_OK_MS = 60_000
export const HEALTH_FAIL_MS = 10_000

let cached: { until: number; state: Promise<DatabaseState> } | null = null

export function resetHealthCache(): void {
  cached = null
}

async function probeDatabase(): Promise<DatabaseState> {
  try {
    const db = await getDb()
    await db.query('select 1')
    return 'ok'
  } catch (e) {
    return e instanceof ConfigError ? 'not configured' : 'unreachable'
  }
}

// The database state, from the cache while it is fresh. Requests that arrive
// while a check runs share it.
export async function databaseState(
  opts: { now?: () => number; probe?: () => Promise<DatabaseState> } = {},
): Promise<DatabaseState> {
  const now = opts.now ?? Date.now
  const started = now()
  if (cached && started < cached.until) return cached.state
  const state = (opts.probe ?? probeDatabase)().catch((): DatabaseState => 'unreachable')
  const entry = { until: Infinity, state }
  cached = entry
  const result = await state
  if (cached === entry) entry.until = started + (result === 'ok' ? HEALTH_OK_MS : HEALTH_FAIL_MS)
  return result
}

export async function health(opts: Parameters<typeof databaseState>[0] = {}) {
  let password: 'set' | 'missing' = 'set'
  try {
    teamPassword()
  } catch {
    password = 'missing'
  }
  const database = await databaseState(opts)
  return { ok: password === 'set' && database === 'ok', password, database }
}
