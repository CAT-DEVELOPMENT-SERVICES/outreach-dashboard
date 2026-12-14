'use client'

// List view: the companies the dashboard passes in (already filtered) as a
// table. Column headers sort it (click again to reverse); the default order is
// by company name. A row, or the company name button in its first cell, opens
// the company. "Download CSV" exports the rows as shown, in the shown order.

import { useMemo, useState } from 'react'
import type { CompanyIndex } from '@/lib/derive'
import { daysSince, isDueSoon, isOverdue, splitList } from '@/lib/derive'
import { STAGES, stageLabel } from '@/lib/stages'
import type { Company } from '@/lib/types'
import styles from './ListView.module.css'
import { formatDate, StageBadge, Value } from './ui'

export interface ListViewProps {
  companies: Company[]
  idx: CompanyIndex
  onOpen: (id: string) => void
  todayIso: string
}

type SortKey = 'name' | 'stage' | 'owner' | 'next_step' | 'due' | 'last_contact' | 'contacts' | 'markets' | 'hq'
type Dir = 'asc' | 'desc'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Company' },
  { key: 'stage', label: 'Stage' },
  { key: 'owner', label: 'Owner' },
  { key: 'next_step', label: 'Next step' },
  { key: 'due', label: 'Due' },
  { key: 'last_contact', label: 'Last contact' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'markets', label: 'Markets' },
  { key: 'hq', label: 'HQ' },
]

const STAGE_ORDER = new Map<string, number>(STAGES.map((s, i) => [s.id, i]))
const collator = new Intl.Collator('en-GB', { sensitivity: 'base', numeric: true })

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

// A part recorded literally as "not public" counts as blank, so a fully unknown
// value shows the "not public" badge instead of plain text.
const isNotPublic = (v: string) => /^not public$/i.test(v.trim())
const known = (v: string) => (isNotPublic(v) ? '' : v.trim())

function hqText(c: Company): string {
  return [known(c.hq_city), known(c.hq_country)].filter(Boolean).join(', ')
}

function marketsText(c: Company): string {
  return splitList(c.markets)
    .filter((m) => !isNotPublic(m))
    .join(', ')
}

// The value a column sorts by. null means blank: blanks always sort last.
function sortValue(c: Company, key: SortKey): string | number | null {
  switch (key) {
    case 'name':
      return c.name
    case 'stage':
      return STAGE_ORDER.get(c.stage) ?? STAGES.length
    case 'owner':
      return c.owner.trim() || null
    case 'next_step':
      return c.next_step.trim() || null
    case 'due':
      return c.next_step_due || null
    case 'last_contact':
      return c.last_contact || null
    case 'contacts':
      return c.contacts_count
    case 'markets':
      return marketsText(c) || null
    case 'hq':
      return hqText(c) || null
  }
}

function compareCompanies(key: SortKey, dir: Dir) {
  const sign = dir === 'asc' ? 1 : -1
  return (a: Company, b: Company): number => {
    const av = sortValue(a, key)
    const bv = sortValue(b, key)
    if (av === null && bv !== null) return 1
    if (bv === null && av !== null) return -1
    if (av !== null && bv !== null && av !== bv) {
      const d = typeof av === 'number' && typeof bv === 'number' ? av - bv : collator.compare(String(av), String(bv))
      if (d !== 0) return d * sign
    }
    return collator.compare(a.name, b.name) || collator.compare(a.id, b.id)
  }
}

function lastContactAgo(dateIso: string | null, todayIso: string): string {
  const n = daysSince(dateIso, todayIso)
  if (n === null || n < 0) return ''
  if (n === 0) return 'today'
  return `${n} d ago`
}

// ---------------------------------------------------------------- CSV

// Every cell is quoted and embedded quotes doubled. A cell that a spreadsheet
// would read as a formula (starting with =, +, -, @, tab or carriage return)
// gets a leading single quote so it stays text. Exported for tests.
export function csvCell(value: string | number): string {
  let s = String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

const CSV_HEADER = [
  'Company',
  'ID',
  'Stage',
  'Owner',
  'Next step',
  'Due',
  'Overdue',
  'Last contact',
  'Contacts',
  'Outbound',
  'Inbound',
  'Markets',
  'HQ',
]

export function companiesCsv(companies: Company[], todayIso: string): string {
  const rows: (string | number)[][] = [CSV_HEADER]
  for (const c of companies) {
    rows.push([
      c.name,
      c.id,
      stageLabel(c.stage),
      c.owner.trim() || 'Unassigned',
      c.next_step.trim(),
      c.next_step_due ?? '',
      isOverdue(c, todayIso) ? 'Overdue' : '',
      c.last_contact ?? 'Never',
      c.contacts_count,
      c.outbound_count,
      c.inbound_count,
      marketsText(c) || 'not public',
      hqText(c) || 'not public',
    ])
  }
  return toCsv(rows)
}

function downloadText(filename: string, text: string, type: string) {
  // The byte order mark lets spreadsheet programs read accented names as UTF-8.
  const blob = new Blob(['\uFEFF', text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---------------------------------------------------------------- view

export default function ListView(props: ListViewProps) {
  const { companies, onOpen, todayIso } = props
  const [sort, setSort] = useState<{ key: SortKey; dir: Dir }>({ key: 'name', dir: 'asc' })

  const rows = useMemo(() => [...companies].sort(compareCompanies(sort.key, sort.dir)), [companies, sort])

  function sortBy(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  }

  function exportCsv() {
    downloadText(`outreach-companies-${todayIso}.csv`, companiesCsv(rows, todayIso), 'text/csv;charset=utf-8')
  }

  const label = COLUMNS.find((c) => c.key === sort.key)?.label ?? ''
  const sortLabel = label === 'HQ' ? label : label.toLowerCase()

  return (
    <section className={styles.wrap} aria-label="Company list">
      <div className={styles.bar}>
        <span className="muted small">
          {rows.length} {rows.length === 1 ? 'company' : 'companies'}, sorted by {sortLabel} (
          {sort.dir === 'asc' ? 'ascending' : 'descending'})
        </span>
        <div className="spacer" />
        <button type="button" className="btn btn-sm" onClick={exportCsv} disabled={rows.length === 0}>
          Download CSV
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="empty">No companies match the filters.</div>
      ) : (
        <div className={cx('card', styles.scroll)}>
          <table className={cx('table', styles.table)}>
            <caption className="sr-only">
              Companies, sorted by {sortLabel}, {sort.dir === 'asc' ? 'ascending' : 'descending'}. Column
              headers change the order.
            </caption>
            <thead>
              <tr>
                {COLUMNS.map((col) => {
                  const active = sort.key === col.key
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button
                        type="button"
                        className={cx(styles.sortBtn, active && styles.sortActive)}
                        onClick={() => sortBy(col.key)}
                      >
                        {col.label}
                        {active && (
                          <span className={styles.arrow} aria-hidden>
                            {sort.dir === 'asc' ? '▲' : '▼'}
                          </span>
                        )}
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <Row key={c.id} c={c} todayIso={todayIso} onOpen={onOpen} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Row({ c, todayIso, onOpen }: { c: Company; todayIso: string; onOpen: (id: string) => void }) {
  const overdue = isOverdue(c, todayIso)
  const soon = !overdue && isDueSoon(c, todayIso)
  const ago = lastContactAgo(c.last_contact, todayIso)
  const markets = marketsText(c)
  const hq = hqText(c)

  return (
    <tr className={styles.row} onClick={() => onOpen(c.id)}>
      <td className={styles.company}>
        <button
          type="button"
          className={styles.nameBtn}
          onClick={(e) => {
            e.stopPropagation()
            onOpen(c.id)
          }}
        >
          {c.name}
        </button>
        <span className="muted xs mono">{c.id}</span>
      </td>
      <td className={styles.nowrap}>
        <StageBadge stage={c.stage} />
      </td>
      <td className={styles.nowrap}>{c.owner.trim() ? c.owner : <span className="muted">Unassigned</span>}</td>
      <td className={styles.nextStep}>{c.next_step.trim() ? c.next_step : <span className="muted">None</span>}</td>
      <td className={styles.nowrap}>
        {c.next_step_due ? (
          <span className={styles.cellStack}>
            <span className={cx(overdue && styles.overdue, soon && styles.soon)}>{formatDate(c.next_step_due)}</span>
            {overdue && <span className="badge badge-danger">Overdue</span>}
            {soon && <span className="badge badge-warn">Due soon</span>}
          </span>
        ) : (
          <span className="muted">None</span>
        )}
      </td>
      <td className={styles.nowrap}>
        {c.last_contact ? (
          <span className={styles.cellStack}>
            <span>{formatDate(c.last_contact)}</span>
            {ago && <span className="muted xs">{ago}</span>}
          </span>
        ) : (
          <span className="muted">Never</span>
        )}
      </td>
      <td className={styles.nowrap}>
        <span className={styles.cellStack}>
          <span className={styles.num}>{c.contacts_count}</span>
          <span className="muted xs">
            {c.outbound_count} out / {c.inbound_count} in
          </span>
        </span>
      </td>
      <td className={styles.markets}>
        <Value v={markets} />
      </td>
      <td>
        <Value v={hq} />
      </td>
    </tr>
  )
}
