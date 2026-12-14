'use client'

import { useEffect, useState } from 'react'

const NAME_KEY = 'outreach.name'

export default function LoginForm({ next }: { next: string }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setName(window.localStorage.getItem(NAME_KEY) ?? '')
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password, next }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; next?: string }
      if (!res.ok) throw new Error(data.error ?? 'Sign-in failed.')
      window.localStorage.setItem(NAME_KEY, name.trim())
      window.location.href = data.next ?? '/'
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form className="card login-card stack" onSubmit={submit} aria-labelledby="login-title">
      <div className="brand" style={{ color: 'var(--ink)' }}>
        <span className="brand-mark" style={{ color: '#fff' }} aria-hidden>
          C
        </span>
        <span>Cat Development</span>
      </div>
      <div className="stack-sm">
        <h1 id="login-title">Outreach dashboard</h1>
        <p className="muted small" style={{ margin: 0 }}>
          Team access only. Your name is shown on every change you make.
        </p>
      </div>
      <div className="field">
        <label htmlFor="name">Your name</label>
        <input
          id="name"
          className="input"
          autoComplete="name"
          required
          minLength={2}
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="password">Team password</label>
        <input
          id="password"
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
