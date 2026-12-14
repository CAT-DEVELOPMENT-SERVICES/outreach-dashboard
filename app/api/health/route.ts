import { NextResponse } from 'next/server'
import { teamPassword } from '@/lib/auth'
import { ConfigError } from '@/lib/config-error'
import { getDb } from '@/lib/db'

export const dynamic = 'force-dynamic'

// Public: says whether the deployment is configured, never what with.
export async function GET() {
  let password = 'set'
  try {
    teamPassword()
  } catch {
    password = 'missing or too short'
  }
  let database = 'ok'
  try {
    const db = await getDb()
    await db.query('select 1')
  } catch (e) {
    database = e instanceof ConfigError ? 'not configured' : 'unreachable'
  }
  const ok = password === 'set' && database === 'ok'
  return NextResponse.json({ ok, password, database }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
