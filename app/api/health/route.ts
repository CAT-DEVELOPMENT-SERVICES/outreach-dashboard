import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE, sessionSecretReady, verifySession } from '@/lib/auth'
import { health } from '@/lib/health'

export const dynamic = 'force-dynamic'

// Public: says whether the deployment is configured, never what with, and
// runs no database query for it. A signed-in request also gets a live database
// check, cached per instance (lib/health.ts), once the instance has its
// signing key without asking the database (sessionSecretReady).
export async function GET(req: NextRequest) {
  const body = await health({ live: await signedIn(req) })
  return NextResponse.json(body, { status: body.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}

// Without a cookie this answers at once. With one, it is checked only when the
// signing key is at hand: reading the stored key would open the database for
// anyone who sends a cookie, even a made-up one. A configuration error reads as
// not signed in, and the answer then says what is missing.
async function signedIn(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get(SESSION_COOKIE)?.value
  if (!token || !sessionSecretReady()) return false
  try {
    return Boolean(await verifySession(token))
  } catch {
    return false
  }
}
