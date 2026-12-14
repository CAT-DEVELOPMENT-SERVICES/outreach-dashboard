import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { AuthConfigError, SESSION_COOKIE, verifySession, type SessionUser } from './auth'
import { ConfigError, getDb, type Db } from './db'
import { HttpError } from './repo'

export async function currentUser(): Promise<SessionUser> {
  const jar = await cookies()
  const user = await verifySession(jar.get(SESSION_COOKIE)?.value)
  if (!user) throw new HttpError(401, 'Sign in first.')
  return user
}

export async function readJson(req: Request, maxBytes = 200_000): Promise<unknown> {
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > maxBytes) throw new HttpError(413, 'Request too large.')
  const type = req.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) throw new HttpError(415, 'Send JSON.')
  const body = await req.text()
  if (body.length > maxBytes) throw new HttpError(413, 'Request too large.')
  try {
    return JSON.parse(body)
  } catch {
    throw new HttpError(400, 'Body is not valid JSON.')
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' }

export function ok(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE })
}

// Wraps a route: resolves the signed-in user and the database, and turns known
// errors into JSON. Unknown errors are logged and reported without details.
export function route<C>(handler: (args: { req: Request; ctx: C; user: SessionUser; db: Db }) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const user = await currentUser()
      const db = await getDb()
      return await handler({ req, ctx, user, db })
    } catch (e) {
      return errorResponse(e)
    }
  }
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status, headers: NO_STORE })
  if (e instanceof ConfigError || e instanceof AuthConfigError)
    return NextResponse.json({ error: e.message }, { status: 503, headers: NO_STORE })
  const code = (e as { code?: string })?.code
  if (code === '23505') return NextResponse.json({ error: 'That record already exists.' }, { status: 409, headers: NO_STORE })
  if (code === '23503') return NextResponse.json({ error: 'A linked record is missing.' }, { status: 400, headers: NO_STORE })
  if (code === '23514') return NextResponse.json({ error: 'A value is not allowed.' }, { status: 400, headers: NO_STORE })
  console.error(e)
  return NextResponse.json({ error: 'Something went wrong on the server.' }, { status: 500, headers: NO_STORE })
}
