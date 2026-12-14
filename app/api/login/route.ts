import { NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  allowedDomains,
  allowedEmail,
  clientKey,
  displayName,
  passwordMatches,
  safeNext,
  sessionCookieOptions,
  signSession,
  teamPassword,
} from '@/lib/auth'
import { getDb } from '@/lib/db'
import { errorResponse, readJson } from '@/lib/http'
import { HttpError, beginLoginAttempt, loginSucceeded } from '@/lib/repo'
import { LoginBody, formatZodError } from '@/lib/validate'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function POST(req: Request) {
  try {
    const parsed = LoginBody.safeParse(await readJson(req, 5_000))
    if (!parsed.success) throw new HttpError(400, formatZodError(parsed.error))
    const { email, password, next } = parsed.data
    const address = allowedEmail(email)
    if (!address) {
      const domains = allowedDomains().map((d) => `@${d}`).join(' or ')
      throw new HttpError(403, `Use your ${domains} work email address.`)
    }
    // A missing or short TEAM_PASSWORD, or a bad signing key, answers 503
    // here, before the attempt is counted: no password was wrong, so nobody
    // should be locked out once the configuration is fixed.
    teamPassword()
    const client = await clientKey(req.headers)
    // Counted before the password is compared; refused past the limits.
    const db = await getDb()
    const attempt = await beginLoginAttempt(db, client)
    if (!attempt.allowed) {
      const minutes = Math.ceil(attempt.retryAfter / 60)
      return NextResponse.json(
        { error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` },
        { status: 429, headers: { 'Retry-After': String(attempt.retryAfter), 'Cache-Control': 'no-store' } },
      )
    }
    if (!(await passwordMatches(password))) {
      // The attempt stays counted; the wait slows each guess as well.
      await sleep(800 + Math.floor(Math.random() * 400))
      throw new HttpError(401, 'Wrong password.')
    }
    await loginSucceeded(db, client, attempt)
    // Only the display name is kept, in the cookie and on every change.
    const name = displayName(address)
    const res = NextResponse.json({ ok: true, name, next: safeNext(next) }, { headers: { 'Cache-Control': 'no-store' } })
    res.cookies.set(SESSION_COOKIE, await signSession(name), sessionCookieOptions())
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
