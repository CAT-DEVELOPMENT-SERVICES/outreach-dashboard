import { NextResponse, type NextRequest } from 'next/server'
import { AuthConfigError, SESSION_COOKIE, verifySession } from './lib/auth'
import { ConfigError } from './lib/config-error'

// Every page and API route needs a valid session, except the login page, the
// login endpoint and the health check. Writes must come from this site.
const PUBLIC = new Set(['/login', '/api/login', '/api/health'])

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl
  const isApi = pathname.startsWith('/api/')

  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.get('origin')
    const site = req.headers.get('sec-fetch-site')
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
    let sameOrigin = true
    if (origin) {
      try {
        sameOrigin = new URL(origin).host === host
      } catch {
        sameOrigin = false
      }
    }
    if (!sameOrigin || (site && site !== 'same-origin' && site !== 'none')) {
      return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403 })
    }
  }

  if (PUBLIC.has(pathname)) return NextResponse.next()

  let user = null
  try {
    user = await verifySession(req.cookies.get(SESSION_COOKIE)?.value)
  } catch (e) {
    if (e instanceof AuthConfigError || e instanceof ConfigError) {
      const msg = `Not configured: ${e.message} See README, "Deploy to Vercel".`
      return isApi ? NextResponse.json({ error: msg }, { status: 503 }) : new NextResponse(msg, { status: 503 })
    }
    throw e
  }
  if (user) return NextResponse.next()

  if (isApi) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 })
  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + req.nextUrl.search)}`
  return NextResponse.redirect(url)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt).*)'],
}
