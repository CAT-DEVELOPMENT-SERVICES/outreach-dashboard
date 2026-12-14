'use client'

import { useEffect, useState } from 'react'

// Earlier versions kept the last email in this key. The app no longer stores the
// address anywhere; the browser's own autofill offers it instead. The key is
// removed wherever it is left.
export const OLD_EMAIL_KEY = 'outreach.email'

export function forgetStoredEmail(): void {
  try {
    window.localStorage.removeItem(OLD_EMAIL_KEY)
  } catch {
    // Storage can be unavailable (private modes); nothing is kept then either.
  }
}

export default function LoginForm({ next, domains }: { next: string; domains: string[] }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    forgetStoredEmail()
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, next }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; next?: string }
      if (res.status === 429) throw new Error(data.error ?? 'Too many attempts. Try again later.')
      if (!res.ok) throw new Error(data.error ?? 'Sign-in failed.')
      window.location.href = data.next ?? '/'
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  // method="post": a submit before the script has loaded (a password manager
  // that submits at once, Enter on a slow connection) is a plain form post to
  // this page, which only shows the form again. Without it the browser would
  // send the fields in the address, password included.
  return (
    <form method="post" className="card login-card stack" onSubmit={submit} aria-labelledby="login-title">
      <div className="brand" style={{ color: 'var(--ink)' }}>
        <span className="brand-mark" style={{ color: '#fff' }} aria-hidden>
          C
        </span>
        <span>Cat Development</span>
      </div>
      <div className="stack-sm">
        <h1 id="login-title">Outreach dashboard</h1>
        <p className="muted small" style={{ margin: 0 }}>
          Team access only: your {domains.map((d) => `@${d}`).join(' or ')} work email and the team password. Your name, taken
          from the email, is shown on every change you make.
        </p>
      </div>
      <div className="field">
        <label htmlFor="email">Work email</label>
        <input
          id="email"
          name="email"
          className="input"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          placeholder={domains[0] ? `name@${domains[0]}` : undefined}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="password">Team password</label>
        <input
          id="password"
          name="password"
          className="input"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      {error && (
        <p className="form-error" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}
      <button className="btn btn-primary" type="submit" disabled={busy} style={{ height: 38 }}>
        {busy ? 'Signing in...' : 'Sign in'}
      </button>
    </form>
  )
}
