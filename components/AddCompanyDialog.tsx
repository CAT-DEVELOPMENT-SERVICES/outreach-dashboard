'use client'

// Add a company by hand. A modal dialog: focus starts on the name field, Tab
// stays inside, Escape or Cancel closes (asking first once anything is typed or
// chosen) and focus returns to where it was.
// Empty fields are not sent. The server checks duplicates and refuses personal
// contact details; its message is shown in the dialog as it comes.

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { DashboardActions } from '@/lib/client'
import { DEFAULT_STAGE, STAGES, type StageId } from '@/lib/stages'
import type { Company } from '@/lib/types'
import styles from './AddCompanyDialog.module.css'

export interface AddCompanyDialogProps {
  actions: DashboardActions
  onClose: () => void
  onCreated: (id: string) => void
}

// Text fields sent only when filled in. Lengths match the server's limits.
const OPTIONAL = ['owner', 'segment', 'markets', 'hq_city', 'hq_country', 'website', 'contact_route', 'fit_notes'] as const
type OptionalField = (typeof OPTIONAL)[number]

type FormState = { name: string; stage: StageId } & Record<OptionalField, string>

const EMPTY: FormState = {
  name: '',
  stage: DEFAULT_STAGE,
  owner: '',
  segment: '',
  markets: '',
  hq_city: '',
  hq_country: '',
  website: '',
  contact_route: '',
  fit_notes: '',
}

const WEBSITE = /^https?:\/\/\S+$/i

// True once any field differs from the empty form.
function formChanged(form: FormState): boolean {
  return (Object.keys(EMPTY) as (keyof FormState)[]).some((k) => form[k] !== EMPTY[k])
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hidden && el.offsetParent !== null)
}

export default function AddCompanyDialog(props: AddCompanyDialogProps) {
  const { actions, onClose, onCreated } = props
  const uid = useId()
  const fid = (name: string) => `${uid}-${name}`
  const dialogRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const websiteRef = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<FormState>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; website?: string }>({})

  // Escape and Cancel close, after asking when the form holds input.
  function requestClose() {
    if (formChanged(form) && !window.confirm('This form has unsaved input. Close and discard it?')) return
    onClose()
  }
  const closeRef = useRef(requestClose)
  useEffect(() => {
    closeRef.current = requestClose
  })

  // Focus goes to the name field on open and back to where it was on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    nameRef.current?.focus()
    return () => {
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  // Escape closes; Tab and Shift+Tab stay inside. Listening in the capture
  // phase lets this dialog, which sits above the company drawer, act first.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const root = dialogRef.current
      if (!root) return
      const target = e.target instanceof Node ? e.target : null
      if (target && !root.contains(target) && target !== document.body) return
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        e.preventDefault()
        e.stopPropagation()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables(root)
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || !root.contains(active)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    if (key === 'name' || key === 'website') {
      const k = key as 'name' | 'website'
      setFieldErrors((fe) => (fe[k] ? { ...fe, [k]: undefined } : fe))
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    const name = form.name.trim()
    const website = form.website.trim()
    const errs: { name?: string; website?: string } = {}
    if (!name) errs.name = 'Enter the company name.'
    if (website && !WEBSITE.test(website)) errs.website = 'The website must start with http:// or https://.'
    setFieldErrors(errs)
    setError('')
    if (errs.name) {
      nameRef.current?.focus()
      return
    }
    if (errs.website) {
      websiteRef.current?.focus()
      return
    }

    const input: Partial<Company> & { name: string } = { name, stage: form.stage }
    for (const key of OPTIONAL) {
      const v = form[key].trim()
      if (v) input[key] = v
    }

    setSaving(true)
    try {
      const company = await actions.createCompany(input)
      onCreated(company.id)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not add the company. Try again.')
      setSaving(false)
    }
  }

  const describedBy = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(' ') || undefined

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => {
        // A click on the backdrop keeps focus inside the dialog.
        if (e.target === e.currentTarget) e.preventDefault()
      }}
    >
      <div
        ref={dialogRef}
        className="card dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={fid('title')}
        aria-describedby={fid('intro')}
      >
        <form className={styles.form} onSubmit={submit} noValidate>
          <div className="stack-sm">
            <h2 id={fid('title')}>Add developer</h2>
            <p id={fid('intro')} className={styles.hint}>
              A developer company and its organisation contact route. Personal contact details are not stored.
            </p>
          </div>

          <div className="field">
            <label htmlFor={fid('name')}>
              Name <span className={styles.required}>(required)</span>
            </label>
            <input
              ref={nameRef}
              id={fid('name')}
              className={`input${fieldErrors.name ? ` ${styles.invalid}` : ''}`}
              value={form.name}
              onChange={(e) => update('name', e.target.value)}
              maxLength={300}
              required
              aria-required="true"
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={describedBy(fieldErrors.name && fid('name-error'))}
              autoComplete="off"
            />
            {fieldErrors.name && (
              <p id={fid('name-error')} className={`form-error ${styles.fieldError}`}>
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor={fid('stage')}>Stage</label>
              <select
                id={fid('stage')}
                className="select"
                value={form.stage}
                onChange={(e) => update('stage', e.target.value as StageId)}
              >
                {STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={fid('owner')}>Owner</label>
              <input
                id={fid('owner')}
                className="input"
                value={form.owner}
                onChange={(e) => update('owner', e.target.value)}
                maxLength={300}
                autoComplete="off"
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor={fid('segment')}>Segment</label>
            <input
              id={fid('segment')}
              className="input"
              value={form.segment}
              onChange={(e) => update('segment', e.target.value)}
              maxLength={300}
              autoComplete="off"
            />
          </div>

          <div className="field">
            <label htmlFor={fid('markets')}>Markets</label>
            <input
              id={fid('markets')}
              className="input"
              value={form.markets}
              onChange={(e) => update('markets', e.target.value)}
              maxLength={1000}
              aria-describedby={fid('markets-hint')}
              autoComplete="off"
            />
            <p id={fid('markets-hint')} className={styles.hint}>
              Separate with semicolons, for example: Paris; Frankfurt; London.
            </p>
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor={fid('hq_city')}>HQ city</label>
              <input
                id={fid('hq_city')}
                className="input"
                value={form.hq_city}
                onChange={(e) => update('hq_city', e.target.value)}
                maxLength={300}
                autoComplete="off"
              />
            </div>
            <div className="field">
              <label htmlFor={fid('hq_country')}>HQ country</label>
              <input
                id={fid('hq_country')}
                className="input"
                value={form.hq_country}
                onChange={(e) => update('hq_country', e.target.value)}
                maxLength={300}
                autoComplete="off"
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor={fid('website')}>Website</label>
            <input
              ref={websiteRef}
              id={fid('website')}
              className={`input${fieldErrors.website ? ` ${styles.invalid}` : ''}`}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={form.website}
              onChange={(e) => update('website', e.target.value)}
              maxLength={2000}
              aria-invalid={fieldErrors.website ? true : undefined}
              aria-describedby={describedBy(fieldErrors.website ? fid('website-error') : fid('website-hint'))}
              autoComplete="off"
            />
            {fieldErrors.website ? (
              <p id={fid('website-error')} className={`form-error ${styles.fieldError}`}>
                {fieldErrors.website}
              </p>
            ) : (
              <p id={fid('website-hint')} className={styles.hint}>
                Starts with http:// or https://.
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor={fid('contact_route')}>Contact route</label>
            <input
              id={fid('contact_route')}
              className="input"
              value={form.contact_route}
              onChange={(e) => update('contact_route', e.target.value)}
              maxLength={1000}
              aria-describedby={fid('contact_route-hint')}
              autoComplete="off"
            />
            <p id={fid('contact_route-hint')} className={styles.hint}>
              Organisation mailbox, web form or switchboard only.
            </p>
          </div>

          <div className="field">
            <label htmlFor={fid('fit_notes')}>Fit notes</label>
            <textarea
              id={fid('fit_notes')}
              className="textarea"
              value={form.fit_notes}
              onChange={(e) => update('fit_notes', e.target.value)}
              maxLength={5000}
              rows={3}
            />
          </div>

          {error && (
            <p className={`form-error ${styles.fieldError}`} role="alert">
              {error}
            </p>
          )}

          <div className={styles.actions}>
            <button type="button" className="btn" onClick={requestClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Adding...' : 'Add developer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
