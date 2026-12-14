import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowedEmail, cleanName, displayName, passwordMatches, safeNext, signSession, verifySession } from '@/lib/auth'
import { ConfigError } from '@/lib/config-error'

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
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'import', undefined]) expect(safeNext(bad)).toBe('/')
  })

  it('cleans names used for attribution', () => {
    expect(cleanName('  Alex   <b>Martin</b>\n')).toBe('Alex bMartin/b')
  })
})
