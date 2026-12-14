import { NextResponse } from 'next/server'
import { SESSION_COOKIE, cleanName, passwordMatches, safeNext, sessionCookieOptions, signSession } from '@/lib/auth'
import { errorResponse, readJson } from '@/lib/http'
import { HttpError } from '@/lib/repo'
import { LoginBody, formatZodError } from '@/lib/validate'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function POST(req: Request) {
  try {
    const parsed = LoginBody.safeParse(await readJson(req, 5_000))
    if (!parsed.success) throw new HttpError(400, formatZodError(parsed.error))
    const { name, password, next } = parsed.data
    if (!(await passwordMatches(password))) {
      // Slows down guessing; the password should still be long.
      await sleep(800 + Math.floor(Math.random() * 400))
      throw new HttpError(401, 'Wrong password.')
    }
    const res = NextResponse.json({ ok: true, name: cleanName(name), next: safeNext(next) })
    res.cookies.set(SESSION_COOKIE, await signSession(name), sessionCookieOptions())
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
