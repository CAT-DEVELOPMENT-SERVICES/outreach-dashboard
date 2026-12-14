'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'

type Kind = 'info' | 'error'
interface Toast {
  id: number
  message: string
  kind: Kind
}

const Ctx = createContext<(message: string, kind?: Kind) => void>(() => {})

export function useToast() {
  return useContext(Ctx)
}

let seq = 0

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((message: string, kind: Kind = 'info') => {
    const id = ++seq
    setToasts((t) => [...t.slice(-3), { id, message, kind }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 3500)
  }, [])
  const value = useMemo(() => push, [push])
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.kind === 'error' ? ' toast-error' : ''}`}>
            {t.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}
