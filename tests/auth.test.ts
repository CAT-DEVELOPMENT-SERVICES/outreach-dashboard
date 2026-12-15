import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  allowedEmail,
  cleanName,
  clientAddress,
  clientKey,
  devFallbacksAllowed,
  displayName,
  passwordMatches,
  safeNext,
  signSession,
  teamPassword,
  verifySession,
} from '@/lib/auth'
import { ConfigError } from '@/lib/config-error'
import { sessionKey } from '@/lib/repo'
import { freshDb } from './helpers'

afterEach(() => {
  vi.unstubAllEnvs()
})

function env(password = 'correct horse battery staple', secret = 'x'.repeat(40)) {
  vi.stubEnv('TEAM_PASSWORD', password)
  vi.stubEnv('SESSION_SECRET', secret)
}

describe('auth', () => {
  it('checks the team password', async () => {
    env()
    expect(await passwordMatches('correct horse battery staple')).toBe(true)
    expect(await passwordMatches('correct horse battery stapl')).toBe(false)
    expect(await passwordMatches('')).toBe(false)
  })

  it('round-trips a session and rejects tampering', async () => {
    env()
    const token = await signSession('Alex Martin')
    expect(await verifySession(token)).toEqual({ name: 'Alex Martin' })
    const [h, p, s] = token.split('.')
    const forged = JSON.parse(Buffer.from(p, 'base64url').toString())
    forged.name = 'Someone Else'
    const bad = `${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${s}`
    expect(await verifySession(bad)).toBeNull()
    expect(await verifySession('nonsense')).toBeNull()
    expect(await verifySession(undefined)).toBeNull()
  })

  it('signs everyone out when the password or secret changes', async () => {
    env()
    const token = await signSession('Alex')
    env('a different long password')
    expect(await verifySession(token)).toBeNull()
    env('correct horse battery staple', 'y'.repeat(40))
    expect(await verifySession(token)).toBeNull()
  })

  it('refuses to run in production without configuration', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('TEAM_PASSWORD', '')
    vi.stubEnv('SESSION_SECRET', '')
    await expect(signSession('A')).rejects.toThrow(/TEAM_PASSWORD is not set/)
    // Without SESSION_SECRET the key comes from the database, which is not configured here.
    vi.stubEnv('TEAM_PASSWORD', 'a long enough team password')
    await expect(signSession('A')).rejects.toThrow(ConfigError)
    vi.stubEnv('SESSION_SECRET', 'too short')
    await expect(signSession('A')).rejects.toThrow(/at least 32/)
    vi.stubEnv('SESSION_SECRET', 'z'.repeat(40))
    vi.stubEnv('TEAM_PASSWORD', 'short')
    await expect(passwordMatches('short')).rejects.toThrow(/at least 12/)
  })

  it('accepts only work emails on an allowed domain, exactly', () => {
    expect(allowedEmail('  Simba@CatDev.org ')).toBe('simba@catdev.org')
    expect(allowedEmail('jane.doe+x@catdev.org')).toBe('jane.doe+x@catdev.org')
    for (const bad of [
      'x@catdev.org.evil.com',
      'x@evilcatdev.org',
      'x@sub.catdev.org',
      'x@gmail.com',
      'catdev.org',
      '@catdev.org',
      'x@catdev.org>',
      'x y@catdev.org',
    ])
      expect(allowedEmail(bad), bad).toBeNull()
    vi.stubEnv('ALLOWED_EMAIL_DOMAINS', 'catdev.org, @example.com')
    expect(allowedEmail('a@example.com')).toBe('a@example.com')
  })

  it('names people from their email and keeps no address', () => {
    expect(displayName('simba@catdev.org')).toBe('Simba')
    expect(displayName('jane.doe@catdev.org')).toBe('Jane Doe')
    expect(displayName('j-p.smith+test@catdev.org')).toBe('J P Smith')
  })

  it('signs everyone out when the allowed domains change', async () => {
    env()
    const token = await signSession('Alex')
    vi.stubEnv('ALLOWED_EMAIL_DOMAINS', 'example.com')
    expect(await verifySession(token)).toBeNull()
  })

  it('only redirects to local paths after login', () => {
    expect(safeNext('/import')).toBe('/import')
    expect(safeNext('/import?tab=people#top')).toBe('/import?tab=people#top')
    // Encoded twice: the browser keeps it as a path on this site.
    expect(safeNext('/%09/evil.example')).toBe('/%09/evil.example')
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'import',
      '',
      undefined,
      null,
      // Browsers drop tabs and line breaks, which would leave '//evil.example'.
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '/\t\\evil.example',
      '/\u0000/evil.example',
      '\t//evil.example',
      // Dot segments that resolve to a path starting with '//'.
      '/.//evil.example',
      '/..//evil.example',
      '/a/..//evil.example',
      '/%2e%2e//evil.example',
      // Not pages to land on after sign-in.
      '/login',
      '/login?next=/import',
      '/Login/',
      '/api/export',
      '/api',
    ])
      expect(safeNext(bad), JSON.stringify(bad)).toBe('/')
  })

  it('keeps every next value, as the login page receives it, on this site', () => {
    // The query strings of the review finding, decoded as the login page does.
    const queries = [
      'next=/%09/evil.example',
      'next=/%0A/evil.example',
      'next=/%0D/evil.example',
      'next=/%09%5Cevil.example',
      'next=/%5Cevil.example',
      'next=%2F%2Fevil.example',
      'next=/%2509/evil.example',
      'next=/.%2F/evil.example',
      'next=/import',
    ]
    for (const q of queries) {
      const next = new URLSearchParams(q).get('next')
      const target = new URL(safeNext(next), 'https://dash.example/login')
      expect(target.origin, q).toBe('https://dash.example')
      expect(target.pathname.startsWith('//'), q).toBe(false)
    }
  })

  it('identifies a client by the platform headers, in order, and keeps only a keyed hash', async () => {
    env()
    const h = (o: Record<string, string>) => new Headers(o)
    expect(clientAddress(h({ 'x-vercel-forwarded-for': '203.0.113.1', 'x-real-ip': '203.0.113.2', 'x-forwarded-for': '203.0.113.3' }))).toBe(
      '203.0.113.1',
    )
    expect(clientAddress(h({ 'x-real-ip': '203.0.113.2', 'x-forwarded-for': '203.0.113.3' }))).toBe('203.0.113.2')
    expect(clientAddress(h({ 'x-forwarded-for': ' 203.0.113.3 , 10.0.0.1' }))).toBe('203.0.113.3')
    expect(clientAddress(h({}))).toBe('unknown')
    const key = await clientKey(h({ 'x-real-ip': '203.0.113.2' }))
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(key).not.toContain('203.0.113.2')
    expect(await clientKey(h({ 'x-forwarded-for': '203.0.113.2' }))).toBe(key)
    expect(await clientKey(h({ 'x-real-ip': '203.0.113.9' }))).not.toBe(key)
    // Keyed with the signing key: another key gives another hash.
    env('correct horse battery staple', 'q'.repeat(40))
    expect(await clientKey(h({ 'x-real-ip': '203.0.113.2' }))).not.toBe(key)
  })

  it('uses the development password only with the embedded database', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('TEAM_PASSWORD', '')
    vi.stubEnv('SESSION_SECRET', '')
    vi.stubEnv('DATABASE_URL', '')
    vi.stubEnv('POSTGRES_URL', '')
    expect(devFallbacksAllowed()).toBe(true)
    expect(await passwordMatches('outreach-dev')).toBe(true)
    for (const name of ['DATABASE_URL', 'POSTGRES_URL']) {
      vi.stubEnv(name, 'postgres://db.example.invalid/outreach')
      expect(devFallbacksAllowed(), name).toBe(false)
      expect(() => teamPassword(), name).toThrow(/TEAM_PASSWORD is not set/)
      vi.stubEnv('TEAM_PASSWORD', 'short')
      expect(() => teamPassword(), name).toThrow(/at least 12/)
      vi.stubEnv('TEAM_PASSWORD', '')
      vi.stubEnv(name, '')
    }
    vi.stubEnv('NODE_ENV', 'production')
    expect(devFallbacksAllowed()).toBe(false)
  })

  it('signs with the database key, never the development key, when a real database is set', async () => {
    const db = await freshDb()
    try {
      vi.resetModules()
      vi.doMock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getDb: async () => db }))
      const auth = await import('@/lib/auth')
      vi.stubEnv('NODE_ENV', 'development')
      vi.stubEnv('SESSION_SECRET', '')
      vi.stubEnv('TEAM_PASSWORD', 'a long enough team password')
      vi.stubEnv('DATABASE_URL', '')
      vi.stubEnv('POSTGRES_URL', '')
      const devToken = await auth.signSession('Intruder')
      expect(await auth.verifySession(devToken)).toEqual({ name: 'Intruder' })
      vi.stubEnv('DATABASE_URL', 'postgres://db.example.invalid/outreach')
      expect(await auth.sessionSecret()).toBe(await sessionKey(db))
      // A cookie signed with the development key from the source is refused.
      expect(await auth.verifySession(devToken)).toBeNull()
      const token = await auth.signSession('Alex')
      expect(await auth.verifySession(token)).toEqual({ name: 'Alex' })
    } finally {
      ;(await import('@/lib/auth')).forgetStoredSessionKey()
      vi.doUnmock('@/lib/db')
      vi.resetModules()
      await db.close()
    }
  })

  it('cleans names used for attribution', () => {
    expect(cleanName('  Alex   <b>Martin</b>\n')).toBe('Alex bMartin/b')
  })
})
