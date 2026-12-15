// Team login. Each teammate signs in with their work email (only the domains
// in ALLOWED_EMAIL_DOMAINS, default catdev.org) and the team password. The
// domain check alone proves nothing (anyone can type such an address); the
// password is what keeps others out. Only a display name taken from the email
// is kept and stamped on every change; the address itself is not stored, on
// the server or in the browser.
// Sessions are signed cookies (HS256). The signing key is SESSION_SECRET, or,
// when that is not set, a random key the server creates once and keeps in the
// database, so no secret has to be copied by hand. Changing TEAM_PASSWORD, the
// key or the allowed domains signs everyone out, because each token carries a
// fingerprint of them.
// The development password and signing key apply only to the embedded
// database on a developer's machine: with a real database URL the production
// rules hold, also under `next dev`.

import { SignJWT, jwtVerify } from 'jose'

export const SESSION_COOKIE = 'od_session'
export const SESSION_DAYS = 30
const DEV_SECRET = 'development-only-secret-do-not-use-in-production-0000'

export class AuthConfigError extends Error {}

function isProductionRuntime(): boolean {
  return Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production'
}

// True only for local development on the embedded database (PGlite): not in
// production, and no DATABASE_URL or POSTGRES_URL (the same test getDb in
// lib/db.ts uses to pick PGlite). Only then may the development password and
// signing key be used.
export function devFallbacksAllowed(): boolean {
  if (isProductionRuntime()) return false
  return !(process.env.DATABASE_URL || process.env.POSTGRES_URL)
}

// The key kept in the database, once this server instance has read it. Kept on
// globalThis, like the connection (lib/db.ts), so every route bundle of the
// instance shares it.
type KeyHolder = { pending?: Promise<string>; value?: string }
const keyHolder = globalThis as unknown as { __outreachSessionKey?: KeyHolder }
const stored = (): KeyHolder => (keyHolder.__outreachSessionKey ??= {})

export async function sessionSecret(): Promise<string> {
  const s = process.env.SESSION_SECRET
  if (s && s.length >= 32) return s
  if (s && s.length < 32) throw new AuthConfigError('SESSION_SECRET must be at least 32 characters.')
  if (devFallbacksAllowed()) return DEV_SECRET
  // A real database without SESSION_SECRET: the key kept in that database.
  const h = stored()
  if (h.value) return h.value
  if (!h.pending) {
    const p = (async () => {
      const [{ getDb }, { sessionKey }] = await Promise.all([import('./db'), import('./repo')])
      return sessionKey(await getDb())
    })()
    h.pending = p
    p.then(
      (key) => {
        h.value = key
      },
      () => {
        if (h.pending === p) h.pending = undefined
      },
    )
  }
  return h.pending
}

// Whether sessionSecret can answer without the database: SESSION_SECRET is
// set (or set wrongly, which it reports without a query), the development key
// applies, or this instance has already read the stored key. The public health
// check verifies a cookie only then, so an anonymous request never opens the
// database, whatever cookie it carries.
export function sessionSecretReady(): boolean {
  return Boolean(process.env.SESSION_SECRET) || devFallbacksAllowed() || Boolean(stored().value)
}

// For tests: forget the stored key this instance has read.
export function forgetStoredSessionKey(): void {
  keyHolder.__outreachSessionKey = {}
}

export function allowedDomains(): string[] {
  const v = process.env.ALLOWED_EMAIL_DOMAINS ?? 'catdev.org'
  return v
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean)
}

const EMAIL_SHAPE = /^[a-z0-9._%+'-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/

// The address if it is well formed and its domain is exactly an allowed one
// (not a subdomain or a lookalike), otherwise null.
export function allowedEmail(email: string): string | null {
  const e = email.trim().toLowerCase()
  const m = EMAIL_SHAPE.exec(e)
  if (!m || e.length > 254) return null
  return allowedDomains().includes(m[1]) ? e : null
}

// "jane.doe@catdev.org" -> "Jane Doe"; the address itself is never stored.
export function displayName(email: string): string {
  const local = email.split('@')[0].replace(/\+.*$/, '')
  const words = local.split(/[._'-]+/).filter(Boolean)
  const name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  return cleanName(name || local)
}

export function teamPassword(): string {
  const p = process.env.TEAM_PASSWORD
  const dev = devFallbacksAllowed()
  if (p) {
    if (!dev && p.length < 12) {
      throw new AuthConfigError('TEAM_PASSWORD must be at least 12 characters.')
    }
    return p
  }
  if (!dev) throw new AuthConfigError('TEAM_PASSWORD is not set.')
  return 'outreach-dev'
}

const enc = new TextEncoder()

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function hmac(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(data)))
}

async function fingerprint(): Promise<string> {
  const data = `team-password:${teamPassword()}|domains:${allowedDomains().join(',')}`
  return (await hmac(await sessionSecret(), data)).slice(0, 24)
}

// Constant-time comparison of two strings via their HMACs.
export async function passwordMatches(candidate: string): Promise<boolean> {
  const key = await sessionSecret()
  const [a, b] = await Promise.all([hmac(key, `pw:${candidate}`), hmac(key, `pw:${teamPassword()}`)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0 && a.length === b.length
}

export function cleanName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)
}

export async function signSession(name: string): Promise<string> {
  return new SignJWT({ name: cleanName(name), pf: await fingerprint() })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(enc.encode(await sessionSecret()))
}

export interface SessionUser {
  name: string
}

export async function verifySession(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null
  // Outside the try: a missing configuration must surface, not read as signed out.
  const key = enc.encode(await sessionSecret())
  const pf = await fingerprint()
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] })
    if (typeof payload.name !== 'string' || !payload.name) return null
    if (payload.pf !== pf) return null
    return { name: payload.name }
  } catch {
    return null
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: isProductionRuntime(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  }
}

// A placeholder origin to resolve `next` against; .invalid never resolves.
const LOCAL_ORIGIN = 'http://local.invalid'

// The page to open after sign-in: a path on this site, or '/'. Browsers drop
// tabs and line breaks from URLs and read a backslash as a slash, so
// '/\t/evil.example' would leave the site; any such character is refused. The
// value is then resolved as a browser would and kept only if it stays on this
// origin. The login page itself and API routes are not pages to land on.
export function safeNext(next: string | undefined | null): string {
  if (!next || !next.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(next)) return '/'
  let url: URL
  try {
    url = new URL(next, LOCAL_ORIGIN)
  } catch {
    return '/'
  }
  if (url.origin !== LOCAL_ORIGIN) return '/'
  const path = url.pathname
  // '/.//evil.example' resolves to the path '//evil.example', which a browser
  // reads as another site.
  if (path.startsWith('//')) return '/'
  const lower = path.toLowerCase()
  if (lower === '/login' || lower.startsWith('/login/') || lower === '/api' || lower.startsWith('/api/')) return '/'
  return path + url.search + url.hash
}

// The address a sign-in attempt comes from, as the platform reports it:
// x-vercel-forwarded-for, then x-real-ip, then the first x-forwarded-for value.
// On Vercel these are set by Vercel; elsewhere a client can choose them. The
// address is never stored, only clientKey's keyed hash of it.
export function clientAddress(headers: Headers): string {
  for (const name of ['x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for']) {
    const first = headers.get(name)?.split(',')[0]?.trim().toLowerCase()
    if (first) return first.slice(0, 100)
  }
  return 'unknown'
}

// An HMAC of the client's address, keyed with the session signing key, to
// count failed sign-ins per client without keeping the address.
export async function clientKey(headers: Headers): Promise<string> {
  return hmac(await sessionSecret(), `client:${clientAddress(headers)}`)
}
