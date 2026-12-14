// The health check. It says whether the deployment is configured, never with
// what. Anyone may call it, so its public answer runs no query: it reports what
// this server instance last saw of the database in its own work ("not
// checked" until it has used it). Polling the public check therefore neither
// loads the database nor keeps Neon's compute awake. A signed-in request also
// gets a live check, made at most once a minute per instance (every 10 seconds
// after a failure).

import { teamPassword } from './auth'
import { ConfigError } from './config-error'
import { databaseConfigured, databaseSeen, getDb, noteDatabase } from './db'

export type DatabaseState = 'ok' | 'not configured' | 'unreachable' | 'not checked'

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

// The live database state, from the cache while it is fresh. Requests that
// arrive while a check runs share it. The result also becomes what the public
// check reports.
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
  if (cached === entry) {
    entry.until = started + (result === 'ok' ? HEALTH_OK_MS : HEALTH_FAIL_MS)
    if (result === 'ok' || result === 'unreachable') noteDatabase(result)
  }
  return result
}

// `live` only for a signed-in request: everyone else gets what the instance
// already knows. "not checked" is not a failure: the instance has simply not
// needed the database yet.
export async function health(opts: Parameters<typeof databaseState>[0] & { live?: boolean } = {}) {
  let password: 'set' | 'missing' = 'set'
  try {
    teamPassword()
  } catch {
    password = 'missing'
  }
  const database: DatabaseState = !databaseConfigured()
    ? 'not configured'
    : opts.live
      ? await databaseState(opts)
      : databaseSeen()
  return { ok: password === 'set' && (database === 'ok' || database === 'not checked'), password, database }
}
