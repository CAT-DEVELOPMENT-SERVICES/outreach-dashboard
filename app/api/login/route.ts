import { NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  allowedDomains,
  allowedEmail,
  displayName,
  passwordMatches,
  safeNext,
  sessionCookieOptions,
  signSession,
} from '@/lib/auth'
import { errorResponse, readJson } from '@/lib/http'
import { HttpError } from '@/lib/repo'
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
    if (!(await passwordMatches(password))) {
      // Slows down guessing; the password should still be long.
      await sleep(800 + Math.floor(Math.random() * 400))
      throw new HttpError(401, 'Wrong password.')
    }
    // Only the display name is kept, in the cookie and on every change.
    const name = displayName(address)
    const res = NextResponse.json({ ok: true, name, next: safeNext(next) })
    res.cookies.set(SESSION_COOKIE, await signSession(name), sessionCookieOptions())
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
