'use client'

// Import and export page. Export is a plain download of /api/export. Import
// reads a file in the browser, checks its format and size, shows what it
// holds, and sends it to /api/import: a dashboard file (backup or starting
// file) in Merge or Replace mode, a research file (docs/research.md) in
// research mode, which adds developers. The server validates every row again
// and refuses personal contact details; its message is shown as it is.

import { useId, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react'
import { api, ApiError, type ImportResult } from '@/lib/client'
import type { ResearchImportResult } from '@/lib/repo'
import { isResearchFile } from '@/lib/research'
import { formatDate } from './ui'
import styles from './ImportExport.module.css'

const FORMAT = 'cat-outreach-dashboard'

// Server limit on one import request (app/api/import/route.ts). It applies to
// the data sent, not to the file: a backup also carries the change history,
// which is not imported and is not sent.
const MAX_SEND_BYTES = 4_000_000
// Largest file the browser will read at all.
const MAX_FILE_BYTES = 25_000_000

type Mode = 'merge' | 'replace'

const TABLES = [
  { key: 'companies', label: 'Companies' },
  { key: 'people', label: 'People' },
  { key: 'projects', label: 'Projects' },
  { key: 'software', label: 'Software tools' },
  { key: 'sources', label: 'Sources' },
  { key: 'interactions', label: 'Logged contacts' },
] as const

type TableKey = (typeof TABLES)[number]['key']

export interface LoadedFile {
  name: string
  // dashboard: a backup or starting file; research: new developers (docs/research.md).
  kind: 'dashboard' | 'research'
  exportedAt: string | null
  counts: Record<TableKey, number>
  history: number
  sendBytes: number
  data: unknown
}

export type CheckedFile = { ok: true; file: LoadedFile } | { ok: false; error: string }

const mb = (bytes: number) => `${Number((bytes / 1_000_000).toFixed(1))} MB`
const n = (v: number) => v.toLocaleString('en-GB')

const len = (v: unknown) => (Array.isArray(v) ? v.length : 0)

// A research file: a list of developers, or { companies: [...] }, each with a
// "company" name and no dashboard id. The server checks every field again.
function checkResearchFile(parsed: unknown, name: string): CheckedFile {
  const list = (Array.isArray(parsed) ? parsed : (parsed as { companies: unknown[] }).companies) as Record<string, unknown>[]
  const sum = (f: (c: Record<string, unknown>) => number) => list.reduce((a, c) => a + (c && typeof c === 'object' ? f(c) : 0), 0)
  const counts: Record<TableKey, number> = {
    companies: list.length,
    people: sum((c) => len(c.leadership)),
    projects: sum((c) => len(c.completed) + len(c.pipeline)),
    software: sum((c) => len(c.software)),
    sources: sum((c) => len(c.sources)),
    interactions: 0,
  }
  const sendBytes = new TextEncoder().encode(JSON.stringify({ mode: 'research', data: list })).length
  if (sendBytes > MAX_SEND_BYTES) {
    return {
      ok: false,
      error: `${name} holds ${mb(sendBytes)} of data to import; the server accepts up to ${mb(MAX_SEND_BYTES)} in one import. Split it into smaller research files.`,
    }
  }
  return { ok: true, file: { name, kind: 'research', exportedAt: null, counts, history: 0, sendBytes, data: list } }
}

const KINDS = `a backup from this page, a starting file in the same format, or a research file (docs/research.md)`

// Pure check of a file's text: JSON, format, version, lists, and the size of
// the request it would make. Only the tables the server imports are kept.
export function checkDashboardFile(text: string, name: string): CheckedFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: `${name} is not valid JSON. Choose ${KINDS}.` }
  }
  if (isResearchFile(parsed)) return checkResearchFile(parsed, name)
  if (Array.isArray(parsed)) {
    return {
      ok: false,
      error: `${name} is a list, but not of developers: each entry of a research file needs a "company" name. This page imports ${KINDS}.`,
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: `${name} is not a file this page reads. It imports ${KINDS}.` }
  }
  const obj = parsed as Record<string, unknown>
  if (obj.format !== FORMAT) {
    const stated = typeof obj.format === 'string' ? `its format is "${obj.format}"` : 'it states no format'
    return { ok: false, error: `${name} is not a dashboard file: ${stated}. This page imports ${KINDS}.` }
  }
  if (obj.version !== 1) {
    const v = typeof obj.version === 'number' || typeof obj.version === 'string' ? String(obj.version) : 'not stated'
    return { ok: false, error: `${name} is format version ${v}; this page reads version 1 only.` }
  }
  if (!Array.isArray(obj.companies)) {
    return { ok: false, error: `${name} has no list of companies.` }
  }

  const data: Record<string, unknown> = { format: FORMAT, version: 1 }
  const counts = {} as Record<TableKey, number>
  for (const t of TABLES) {
    const rows = obj[t.key]
    if (rows === undefined || rows === null) {
      counts[t.key] = 0
      continue
    }
    if (!Array.isArray(rows)) return { ok: false, error: `In ${name}, "${t.key}" is not a list.` }
    counts[t.key] = rows.length
    data[t.key] = rows
  }

  const sendBytes = new TextEncoder().encode(JSON.stringify({ mode: 'replace', data, confirm: 'REPLACE' })).length
  if (sendBytes > MAX_SEND_BYTES) {
    return {
      ok: false,
      error: `${name} holds ${mb(sendBytes)} of data to import; the server accepts up to ${mb(MAX_SEND_BYTES)} in one import.`,
    }
  }

  return {
    ok: true,
    file: {
      name,
      kind: 'dashboard',
      exportedAt: typeof obj.exported_at === 'string' ? obj.exported_at : null,
      counts,
      history: Array.isArray(obj.activity) ? obj.activity.length : 0,
      sendBytes,
      data,
    },
  }
}

function resultRows(r: ImportResult): { key: string; label: string; inserted: number; updated: number; unchanged: number }[] {
  const counts = r.counts ?? {}
  const known = TABLES.filter((t) => counts[t.key]).map((t) => ({ key: t.key, label: t.label, ...counts[t.key] }))
  const other = Object.keys(counts)
    .filter((k) => !TABLES.some((t) => t.key === k))
    .map((k) => ({ key: k, label: k, ...counts[k] }))
  return [...known, ...other]
}

const MODES: { id: Mode; title: string; desc: string }[] = [
  {
    id: 'merge',
    title: 'Merge research (recommended)',
    desc: 'Adds the rows the dashboard lacks and updates research fields the file gives a value for. A blank or missing value never clears one here; website and contact route are only filled where empty. A project\'s capacity, power basis, status, year and evidence are updated together or not at all. Rows deleted here are not added back. Keeps every stage, owner, next step, note, title check and logged contact. If an id in the file belongs to a different company or person here, nothing is imported. Logged contacts in the file are not imported.',
  },
  {
    id: 'replace',
    title: 'Replace everything (restore a backup)',
    desc: 'Deletes all current companies, people, projects, tools, sources and logged contacts, then loads the file exactly. Use only to restore a backup.',
  },
]

export default function ImportExport() {
  const uid = useId()
  const id = (s: string) => `${uid}-${s}`

  const [file, setFile] = useState<LoadedFile | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [mode, setMode] = useState<Mode>('merge')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [added, setAdded] = useState<ResearchImportResult | null>(null)
  const readSeq = useRef(0)

  // Forgets the loaded file and cancels any read still running. A later read
  // result is ignored because its sequence number is no longer current.
  function clearFile() {
    readSeq.current += 1
    setFile(null)
    setFileError(null)
    setReading(false)
    setError(null)
    setResult(null)
    setAdded(null)
    setConfirm('')
  }

  // Clearing the input before the picker opens makes choosing the same file
  // again (for example after fixing it) fire a change and be read afresh,
  // instead of importing the content read the first time.
  function onFileClick(e: MouseEvent<HTMLInputElement>) {
    e.currentTarget.value = ''
    clearFile()
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0] ?? null
    clearFile()
    const seq = readSeq.current
    if (!chosen) return
    if (chosen.size > MAX_FILE_BYTES) {
      setFileError(`${chosen.name} is ${mb(chosen.size)}, too large to be a dashboard file. The server accepts up to ${mb(MAX_SEND_BYTES)} of data in one import.`)
      return
    }
    setReading(true)
    try {
      const text = await chosen.text()
      if (seq !== readSeq.current) return
      const checked = checkDashboardFile(text, chosen.name)
      if (checked.ok) setFile(checked.file)
      else setFileError(checked.error)
    } catch {
      if (seq === readSeq.current) setFileError(`${chosen.name} could not be read. Choose it again.`)
    } finally {
      if (seq === readSeq.current) setReading(false)
    }
  }

  function chooseMode(m: Mode) {
    setMode(m)
    setError(null)
    if (m !== 'replace') setConfirm('')
  }

  const research = file?.kind === 'research'
  const confirmed = research || mode === 'merge' || confirm === 'REPLACE'
  // Replacing everything with a file that holds no companies would empty the dashboard.
  const emptyReplace = !research && mode === 'replace' && file !== null && file.counts.companies === 0
  const canSubmit = Boolean(file) && !busy && !reading && confirmed && !emptyReplace

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!file || !canSubmit) return
    setBusy(true)
    setError(null)
    setResult(null)
    setAdded(null)
    try {
      if (file.kind === 'research') {
        setAdded(await api<ResearchImportResult>('POST', '/api/import', { mode: 'research', data: file.data }))
      } else {
        const res = await api<ImportResult>('POST', '/api/import', {
          mode,
          data: file.data,
          confirm: mode === 'replace' ? confirm : undefined,
        })
        setResult(res)
      }
      setConfirm('')
    } catch (err) {
      // A server answer comes back as ApiError with the server's own message.
      // Anything else (a network failure) means no answer arrived, so whether
      // the import ran is unknown; say so rather than claim nothing changed.
      setError(
        err instanceof ApiError
          ? err.message
          : 'No answer from the server, so it is not known whether the import ran. Open the dashboard to check before trying again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const rows = result ? resultRows(result) : []
  const skipped = result?.skipped ?? []

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            C
          </span>
          <span>Outreach</span>
        </div>
        <div className="spacer" />
        <a className="btn" href="/">
          Back to dashboard
        </a>
      </header>

      <main className={styles.column}>
        <h1>Import and export</h1>

        <section className={`card ${styles.section}`} aria-labelledby={id('export')}>
          <h2 id={id('export')}>Export a backup</h2>
          <p className={styles.lead}>
            One JSON file with every company, person, project, tool, source, logged contact and the change history.
          </p>
          <p className={styles.warning}>
            <span className={styles.warningLabel}>Restricted file</span>
            The file names senior people at prospect companies. Keep it in the company&apos;s restricted Drive; never put it in a
            repository, an email to outsiders or a public folder.
          </p>
          <div className={styles.actions}>
            <a className="btn btn-primary" href="/api/export">
              Download full backup (JSON)
            </a>
          </div>
        </section>

        <section className={`card ${styles.section}`} aria-labelledby={id('import')}>
          <h2 id={id('import')}>Import a file</h2>
          <form className="stack" onSubmit={onSubmit} noValidate>
            <div>
              <label className={styles.fieldLabel} htmlFor={id('file')}>
                File to import (JSON)
              </label>
              <input
                id={id('file')}
                className={styles.fileInput}
                type="file"
                accept="application/json,.json"
                onClick={onFileClick}
                onChange={onFile}
                disabled={busy}
                aria-describedby={id('file-hint')}
              />
              <p id={id('file-hint')} className={`muted small ${styles.hint}`}>
                A backup from this page, the starting file, or a research file of new developers (format in docs/research.md). Up to{' '}
                {mb(MAX_SEND_BYTES)} of data; the change history in a backup is not counted.
              </p>
            </div>

            {reading && (
              <p className={styles.status} role="status">
                Reading the file...
              </p>
            )}
            {fileError && (
              <p className="form-error" role="alert">
                {fileError}
              </p>
            )}

            {file && (
              <div className={styles.preview}>
                <p className="small">
                  <span className="muted">{research ? 'Research file ' : 'File '}</span>
                  <strong className="mono">{file.name}</strong>
                  {file.exportedAt && <span className="muted">, exported {formatDate(file.exportedAt)}</span>}
                </p>
                <table className={`table ${styles.compact}`}>
                  <caption className="sr-only">Rows in the file</caption>
                  <thead>
                    <tr>
                      <th scope="col">Table</th>
                      <th scope="col" className={styles.num}>
                        Rows in file
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {TABLES.filter((t) => !(research && t.key === 'interactions')).map((t) => (
                      <tr key={t.key}>
                        <th scope="row">{research && t.key === 'companies' ? 'Developers' : t.label}</th>
                        <td className={styles.num}>{n(file.counts[t.key])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {file.history > 0 && (
                  <p className="muted small">
                    The file also holds {n(file.history)} change history entries. They are not imported; the dashboard keeps its own
                    history.
                  </p>
                )}
              </div>
            )}

            {research ? (
              <p className={`small ${styles.hint}`}>
                <strong>Add developers.</strong> Each developer not yet on the dashboard is added under Need to contact. A developer
                already here (same name or website) keeps its stage, owner, notes and contact log; only the people, projects, tools and
                sources it lacks are added. Nothing is deleted.
              </p>
            ) : (
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Mode</legend>
              {MODES.map((m) => {
                const selected = mode === m.id
                const cls = [styles.option, selected ? styles.optionSelected : '', m.id === 'replace' ? styles.optionDanger : '']
                  .filter(Boolean)
                  .join(' ')
                return (
                  <label key={m.id} className={cls}>
                    <input
                      type="radio"
                      name={id('mode')}
                      value={m.id}
                      checked={selected}
                      onChange={() => chooseMode(m.id)}
                      disabled={busy}
                      aria-labelledby={id(`mode-${m.id}`)}
                      aria-describedby={id(`mode-${m.id}-desc`)}
                    />
                    <span className={styles.optionText}>
                      <span id={id(`mode-${m.id}`)} className={styles.optionTitle}>
                        {m.title}
                      </span>
                      <span id={id(`mode-${m.id}-desc`)} className={styles.optionDesc}>
                        {m.desc}
                      </span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
            )}

            {!research && mode === 'replace' && (
              <div className={styles.confirm}>
                <label className={styles.fieldLabel} htmlFor={id('confirm')}>
                  Type REPLACE to confirm
                </label>
                <input
                  id={id('confirm')}
                  className={`input ${styles.confirmInput}`}
                  type="text"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  disabled={busy}
                />
              </div>
            )}

            <div className={styles.actions}>
              <button
                type="submit"
                className={!research && mode === 'replace' ? 'btn btn-danger' : 'btn btn-primary'}
                disabled={!canSubmit}
              >
                {busy
                  ? 'Importing...'
                  : research
                    ? 'Add developers'
                    : mode === 'replace'
                      ? 'Import and replace everything'
                      : 'Import and merge'}
              </button>
              {!file && !reading && <span className="muted small">Choose a file first.</span>}
              {emptyReplace && <span className="muted small">This file holds no companies, so it cannot replace the data.</span>}
              {file && !emptyReplace && !confirmed && <span className="muted small">Type REPLACE above to enable.</span>}
            </div>
          </form>

          <div className={styles.live} aria-live="polite">
            {busy && <p className={styles.status}>Importing...</p>}
            {added && (
              <div className={styles.result}>
                <h3>Import finished: developers added</h3>
                <table className={`table ${styles.compact}`}>
                  <caption className="sr-only">What the research file added</caption>
                  <tbody>
                    <tr>
                      <th scope="row">New developers</th>
                      <td className={styles.num}>{n(added.companies.created.length)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Already on the dashboard</th>
                      <td className={styles.num}>{n(added.companies.matched.length)}</td>
                    </tr>
                    <tr>
                      <th scope="row">People added</th>
                      <td className={styles.num}>{n(added.added.people)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Projects added</th>
                      <td className={styles.num}>{n(added.added.projects)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Software tools added</th>
                      <td className={styles.num}>{n(added.added.software)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Sources added</th>
                      <td className={styles.num}>{n(added.added.sources)}</td>
                    </tr>
                  </tbody>
                </table>
                {(added.skipped_duplicates > 0 || added.skipped_unnamed > 0 || added.skipped_deleted > 0) && (
                  <p className="muted small">
                    Not added: {n(added.skipped_duplicates)} already present
                    {added.skipped_unnamed > 0 ? `, ${n(added.skipped_unnamed)} with no name or title` : ''}
                    {added.skipped_deleted > 0
                      ? `, ${n(added.skipped_deleted)} ${added.skipped_deleted === 1 ? 'person' : 'people'} deleted here earlier`
                      : ''}
                    .
                  </p>
                )}
                <div className={styles.actions}>
                  <a className="btn btn-primary" href="/">
                    Open the dashboard
                  </a>
                </div>
              </div>
            )}
            {result && (
              <div className={styles.result}>
                <h3>Import finished: {result.mode === 'replace' ? 'all data replaced from the file' : 'research merged'}</h3>
                {rows.length > 0 ? (
                  <table className={`table ${styles.compact}`}>
                    <caption className="sr-only">Rows inserted, updated and left unchanged per table</caption>
                    <thead>
                      <tr>
                        <th scope="col">Table</th>
                        <th scope="col" className={styles.num}>
                          Inserted
                        </th>
                        <th scope="col" className={styles.num}>
                          Updated
                        </th>
                        {result.mode === 'merge' && (
                          <th scope="col" className={styles.num}>
                            Unchanged
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.key}>
                          <th scope="row">{r.label}</th>
                          <td className={styles.num}>{n(r.inserted)}</td>
                          <td className={styles.num}>{n(r.updated)}</td>
                          {result.mode === 'merge' && <td className={styles.num}>{n(r.unchanged ?? 0)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="small">No rows were inserted or updated.</p>
                )}
                {skipped.length > 0 && (
                  <div className="stack-sm">
                    <p className="small">
                      <strong>Skipped</strong>
                    </p>
                    <ul className={styles.skipped}>
                      {skipped.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className={styles.actions}>
                  <a className="btn btn-primary" href="/">
                    Open the dashboard
                  </a>
                </div>
              </div>
            )}
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </section>

        <section className={`card ${styles.section}`} aria-labelledby={id('source')}>
          <h2 id={id('source')}>Where the data comes from</h2>
          <p className="muted small">
            The first load is the starting file: the research tracker (Google Sheet) plus the developers found in Cat Development&apos;s
            market model. After that, this dashboard is the record of outreach and the sheet is a research snapshot. To add one
            developer, use Add developer on the dashboard; to add several, import a research file (format in docs/research.md).
          </p>
        </section>
      </main>
    </div>
  )
}
