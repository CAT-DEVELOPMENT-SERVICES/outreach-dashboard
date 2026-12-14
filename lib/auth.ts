// Shared-password login. Each teammate signs in with the team password and
// their own name; the name is stamped on every change they make. Sessions are
// signed cookies (HS256). Changing TEAM_PASSWORD or SESSION_SECRET signs
// everyone out, because each token carries a fingerprint of both.

import { SignJWT, jwtVerify } from 'jose'

export const SESSION_COOKIE = 'od_session'
export const SESSION_DAYS = 30
const DEV_SECRET = 'development-only-secret-do-not-use-in-production-0000'

export class AuthConfigError extends Error {}

function isProductionRuntime(): boolean {
  return Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production'
}

export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET
  if (s && s.length >= 32) return s
  if (s && s.length < 32) throw new AuthConfigError('SESSION_SECRET must be at least 32 characters.')
  if (isProductionRuntime()) throw new AuthConfigError('SESSION_SECRET is not set.')
  return DEV_SECRET
}

export function teamPassword(): string {
  const p = process.env.TEAM_PASSWORD
  if (p) {
    if (isProductionRuntime() && p.length < 12) {
      throw new AuthConfigError('TEAM_PASSWORD must be at least 12 characters.')
    }
    return p
  }
  if (isProductionRuntime()) throw new AuthConfigError('TEAM_PASSWORD is not set.')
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
  return (await hmac(sessionSecret(), `team-password:${teamPassword()}`)).slice(0, 24)
}

// Constant-time comparison of two strings via their HMACs.
export async function passwordMatches(candidate: string): Promise<boolean> {
  const key = sessionSecret()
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
    .sign(enc.encode(sessionSecret()))
}

export interface SessionUser {
  name: string
}

export async function verifySession(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, enc.encode(sessionSecret()), { algorithms: ['HS256'] })
    if (typeof payload.name !== 'string' || !payload.name) return null
    if (payload.pf !== (await fingerprint())) return null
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

// Only same-site relative paths may be used after login.
export function safeNext(next: string | undefined | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/'
  return next
}
