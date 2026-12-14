import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE, verifySession } from '@/lib/auth'
import { health } from '@/lib/health'

export const dynamic = 'force-dynamic'

// Public: says whether the deployment is configured, never what with, and
// runs no database query for it. A signed-in request also gets a live database
// check, cached per instance (lib/health.ts).
export async function GET(req: NextRequest) {
  const body = await health({ live: await signedIn(req) })
  return NextResponse.json(body, { status: body.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}

// Without a cookie this answers at once; a configuration error reads as not
// signed in, and the answer then says what is missing.
async function signedIn(req: NextRequest): Promise<boolean> {
  try {
    return Boolean(await verifySession(req.cookies.get(SESSION_COOKIE)?.value))
  } catch {
    return false
  }
}
