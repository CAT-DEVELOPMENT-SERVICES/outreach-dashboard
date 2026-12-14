import { afterEach, describe, expect, it, vi } from 'vitest'
import { passwordMatches, safeNext, signSession, verifySession, cleanName } from '@/lib/auth'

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
    await expect(signSession('A')).rejects.toThrow(/SESSION_SECRET/)
    vi.stubEnv('SESSION_SECRET', 'z'.repeat(40))
    vi.stubEnv('TEAM_PASSWORD', 'short')
    await expect(passwordMatches('short')).rejects.toThrow(/at least 12/)
  })

  it('only redirects to local paths after login', () => {
    expect(safeNext('/import')).toBe('/import')
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'import', undefined]) expect(safeNext(bad)).toBe('/')
  })

  it('cleans names used for attribution', () => {
    expect(cleanName('  Alex   <b>Martin</b>\n')).toBe('Alex bMartin/b')
  })
})
