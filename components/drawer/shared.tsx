'use client'

// Pieces shared by the drawer tabs: a mutation wrapper that reports errors as
// toasts, a field that saves on blur, a generic add or edit form, and long text
// with a Show more toggle.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import { useToast } from '../Toaster'
import { Value } from '../ui'
import styles from './drawer.module.css'

export type Result = { ok: true } | { ok: false; message: string }

export function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message
  return 'Something went wrong. Try again.'
}

// Runs one mutation. On failure the server's message is shown as an error toast
// and returned, so a form can also show it inline. On success an optional short
// info toast is shown.
export function useRun() {
  const toast = useToast()
  return useCallback(
    async (fn: () => Promise<unknown>, success?: string): Promise<Result> => {
      try {
        await fn()
        if (success) toast(success)
        return { ok: true }
      } catch (e) {
        const message = errorMessage(e)
        toast(message, 'error')
        return { ok: false, message }
      }
    },
    [toast],
  )
}

// The fields of `next` whose value differs from `initial`.
export function changedFields(initial: Record<string, string>, next: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(next)) {
    if ((initial[k] ?? '').trim() !== v.trim()) out[k] = v
  }
  return out
}

export function trimAll(v: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, val.trim()]))
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

// "today", "3 days ago", "in 2 days"
export function relativeDays(days: number | null): string {
  if (days === null) return ''
  if (days === 0) return 'today'
  if (days > 0) return days === 1 ? '1 day ago' : `${days} days ago`
  return days === -1 ? 'in 1 day' : `in ${-days} days`
}

/* ------------------------------------------------------------ BlurField */

interface BlurFieldProps {
  label: string
  value: string
  onSave: (next: string) => Promise<Result>
  multiline?: boolean
  type?: 'text' | 'date' | 'url'
  placeholder?: string
  inputClassName?: string
  hint?: ReactNode
  rows?: number
}

// A text field that saves when it loses focus, and only if the value changed.
// While the field has focus or is saving, a teammate's change (or an optimistic
// update being rolled back) does not overwrite what was typed; a failed save
// keeps the text and shows the server's message under it.
export function BlurField({ label, value, onSave, multiline, type = 'text', placeholder, inputClassName, hint, rows }: BlurFieldProps) {
  const id = useId()
  const [draft, setDraft] = useState(value)
  const [base, setBase] = useState(value)
  const [focused, setFocused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Adopt a new server value when the field is neither being edited nor saved.
  if (!focused && !saving && value !== base) {
    setBase(value)
    setDraft(value)
    setError(null)
  }

  async function commit() {
    setFocused(false)
    if (draft.trim() === base.trim()) {
      setBase(value)
      setDraft(value)
      return
    }
    setBase(value)
    setSaving(true)
    const r = await onSave(draft)
    setSaving(false)
    setError(r.ok ? null : r.message)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.blur()
    }
  }

  const describedBy = [error ? `${id}-err` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined
  const cls = `${multiline ? 'textarea' : 'input'}${inputClassName ? ` ${inputClassName}` : ''}${error ? ` ${styles.inputInvalid}` : ''}`

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea
          id={id}
          className={cls}
          rows={rows ?? 3}
          value={draft}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onFocus={() => setFocused(true)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
        />
      ) : (
        <input
          id={id}
          className={cls}
          type={type}
          value={draft}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onFocus={() => setFocused(true)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={onKeyDown}
        />
      )}
      {hint && (
        <span id={`${id}-hint`} className="muted xs">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-err`} className="form-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

/* ----------------------------------------------------------- RecordForm */

export type Option = string | { value: string; label: string }

export interface FieldSpec {
  key: string
  label: string
  kind?: 'text' | 'textarea' | 'select' | 'url' | 'date'
  options?: readonly Option[]
  required?: boolean
  placeholder?: string
  wide?: boolean
}

interface RecordFormProps {
  label: string
  fields: FieldSpec[]
  initial: Record<string, string>
  submitLabel: string
  // `base` holds the values the form opened with. An edit form sends only the
  // fields that differ from it, so a teammate's change to another field while
  // the form is open is not overwritten with the old value.
  onSubmit: (values: Record<string, string>, base: Record<string, string>) => Promise<boolean>
  onCancel?: () => void
  resetOnSuccess?: boolean
  validate?: (values: Record<string, string>) => string | null
  note?: ReactNode
  autoFocus?: boolean
}

function optionPairs(options: readonly Option[], current: string): { value: string; label: string }[] {
  const pairs = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
  // A stored value outside the list (older data, or blank) stays selectable and
  // is what the control shows, so an edit never changes it silently.
  if (!pairs.some((p) => p.value === current)) pairs.unshift({ value: current, label: current || 'Not set' })
  return pairs
}

function pick(fields: FieldSpec[], from: Record<string, string>): Record<string, string> {
  const v: Record<string, string> = {}
  for (const f of fields) v[f.key] = from[f.key] ?? ''
  return v
}

// One form for adding or editing a record. Values are strings; the caller maps
// them to the API. A form with unsaved input carries data-dirty, which the
// drawer checks before it closes.
export function RecordForm({
  label,
  fields,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  resetOnSuccess,
  validate,
  note,
  autoFocus,
}: RecordFormProps) {
  const id = useId()
  // The values the form opened with, fixed until a reset; the dashboard state
  // refreshes every few seconds and must not move them.
  const [base, setBase] = useState<Record<string, string>>(() => pick(fields, initial))
  const [values, setValues] = useState<Record<string, string>>(base)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty = fields.some((f) => (values[f.key] ?? '') !== (base[f.key] ?? ''))

  function set(key: string, v: string) {
    setValues((cur) => ({ ...cur, [key]: v }))
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const missing = fields.filter((f) => f.required && !(values[f.key] ?? '').trim())
    if (missing.length) {
      setError(`${missing.map((f) => f.label).join(', ')}: required.`)
      return
    }
    const problem = validate?.(values) ?? null
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    setBusy(true)
    const ok = await onSubmit(values, base)
    setBusy(false)
    if (ok && resetOnSuccess) {
      const v = pick(fields, initial)
      setBase(v)
      setValues(v)
    }
  }

  return (
    <form className={styles.formCard} aria-label={label} data-dirty={dirty ? 'true' : undefined} onSubmit={submit} noValidate>
      <div className={styles.formGrid}>
        {fields.map((f, i) => {
          const fid = `${id}-${f.key}`
          const v = values[f.key] ?? ''
          const kind = f.kind ?? 'text'
          const wide = f.wide || kind === 'textarea'
          return (
            <div key={f.key} className={`field${wide ? ` ${styles.wide}` : ''}`}>
              <label htmlFor={fid}>
                {f.label}
                {f.required ? ' (required)' : ''}
              </label>
              {kind === 'textarea' ? (
                <textarea
                  id={fid}
                  className="textarea"
                  rows={3}
                  value={v}
                  placeholder={f.placeholder}
                  autoFocus={autoFocus && i === 0}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : kind === 'select' ? (
                <select
                  id={fid}
                  className="select"
                  value={v}
                  required={f.required}
                  autoFocus={autoFocus && i === 0}
                  onChange={(e) => set(f.key, e.target.value)}
                >
                  {optionPairs(f.options ?? [], v).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={fid}
                  className="input"
                  type={kind === 'url' ? 'url' : kind === 'date' ? 'date' : 'text'}
                  inputMode={kind === 'url' ? 'url' : undefined}
                  value={v}
                  placeholder={f.placeholder ?? (kind === 'url' ? 'https://' : undefined)}
                  required={f.required}
                  aria-required={f.required || undefined}
                  autoFocus={autoFocus && i === 0}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
            </div>
          )
        })}
      </div>
      {error && (
        <p className={`form-error ${styles.formError}`} role="alert">
          {error}
        </p>
      )}
      <div className={styles.formActions}>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving...' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
      {note && <p className={styles.note}>{note}</p>}
    </form>
  )
}

/* ------------------------------------------------------------- ShowMore */

// Long evidence text, cut at a word boundary with a toggle. Blank text is an
// explicit unknown, never hidden.
export function ShowMore({ text, limit = 220, unknown = 'not recorded' }: { text: string; limit?: number; unknown?: string }) {
  const [open, setOpen] = useState(false)
  const t = text.trim()
  if (!t) return <Value v="" unknown={unknown} />
  if (t.length <= limit) return <span className={styles.pre}>{t}</span>
  const cut = t.slice(0, limit)
  const short = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), limit * 0.6)).trimEnd()}...`
  return (
    <span className={styles.pre}>
      {open ? t : short}{' '}
      <button type="button" className={styles.linkBtn} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Show less' : 'Show more'}
      </button>
    </span>
  )
}

/* -------------------------------------------------------- Small helpers */

// Open state for an inline add or edit form. When the form closes (saved or
// cancelled) and focus was left on the page body, focus returns to the button
// that opened it, so keyboard users keep their place.
export function useInlineForm() {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    const active = document.activeElement
    if (wasOpen.current && !open && (!active || active === document.body)) triggerRef.current?.focus()
    wasOpen.current = open
  }, [open])
  return { open, setOpen, triggerRef }
}

// Confirm, then delete. Returns true when the record was deleted.
export function useConfirmDelete() {
  const run = useRun()
  return useCallback(
    async (question: string, fn: () => Promise<unknown>, success: string): Promise<boolean> => {
      if (!window.confirm(question)) return false
      const r = await run(fn, success)
      return r.ok
    },
    [run],
  )
}

export function SectionHead({ id, title, count, children }: { id?: string; title: string; count?: number; children?: ReactNode }) {
  return (
    <div className={styles.sectionHead}>
      <h3 id={id}>
        {title}
        {count !== undefined && <span className="muted"> ({count})</span>}
      </h3>
      {children}
    </div>
  )
}
