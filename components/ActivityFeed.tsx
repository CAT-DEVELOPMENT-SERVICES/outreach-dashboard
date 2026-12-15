'use client'

// Activity view: the team's latest changes (newest first, as the server sends
// them), grouped by local day. Chips filter by kind of change. A company still
// on the board can be opened from its entry; one removed since is named with
// its id, since most summaries do not name it. Relative times refresh each
// minute; an entry newer than the last tick reads "just now".

import { useEffect, useMemo, useState } from 'react'
import { goneDeveloperLabel, removedDevelopers } from '@/lib/derive'
import type { CompanyIndex } from '@/lib/derive'
import type { Activity } from '@/lib/types'
import styles from './ActivityFeed.module.css'
import { formatDate, initials, timeAgo } from './ui'

export interface ActivityFeedProps {
  activity: Activity[]
  idx: CompanyIndex
  onOpen: (id: string) => void
}

type FilterId = 'all' | 'stage' | 'contact' | 'edit' | 'import'

const FILTERS: { id: FilterId; label: string; actions: readonly string[] | null }[] = [
  { id: 'all', label: 'All', actions: null },
  { id: 'stage', label: 'Stage moves', actions: ['stage'] },
  { id: 'contact', label: 'Contacts logged', actions: ['contact'] },
  { id: 'edit', label: 'Edits', actions: ['update', 'create', 'delete'] },
  { id: 'import', label: 'Imports', actions: ['import'] },
]

const pad = (n: number) => String(n).padStart(2, '0')

function localDayOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// Local calendar day of a timestamp, or '' if it cannot be read.
function dayKey(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? '' : localDayOf(new Date(t))
}

function exactTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const d = new Date(t)
  return `${formatDate(localDayOf(d))}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function dayHeading(key: string, now: number): string {
  if (!key) return 'Date not recorded'
  const today = new Date(now)
  if (key === localDayOf(today)) return 'Today'
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (key === localDayOf(yesterday)) return 'Yesterday'
  return formatDate(key)
}

function matches(a: Activity, filter: FilterId): boolean {
  const f = FILTERS.find((x) => x.id === filter)
  return !f?.actions || f.actions.includes(a.action)
}

export default function ActivityFeed(props: ActivityFeedProps) {
  const { activity, idx, onOpen } = props
  const [filter, setFilter] = useState<FilterId>('all')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])

  const counts = useMemo(() => {
    const m = new Map<FilterId, number>()
    for (const f of FILTERS) m.set(f.id, activity.filter((a) => matches(a, f.id)).length)
    return m
  }, [activity])

  const removed = useMemo(() => removedDevelopers(activity), [activity])

  const groups = useMemo(() => {
    const m = new Map<string, Activity[]>()
    for (const a of activity) {
      if (!matches(a, filter)) continue
      const k = dayKey(a.at)
      const list = m.get(k)
      if (list) list.push(a)
      else m.set(k, [a])
    }
    return [...m.entries()]
  }, [activity, filter])

  return (
    <section className={styles.feed} aria-label="Team activity">
      <div className={styles.chips} role="group" aria-label="Filter changes">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={styles.chip}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}{' '}
            <span className={styles.count}>{counts.get(f.id) ?? 0}</span>
          </button>
        ))}
      </div>
      <p className={`muted small ${styles.note}`}>The latest 200 changes by the team. Updates live.</p>

      {groups.length === 0 ? (
        <div className="empty">
          {activity.length === 0 ? 'No changes recorded yet.' : 'No changes of this kind among the latest 200.'}
        </div>
      ) : (
        groups.map(([key, entries]) => (
          <div key={key || 'unknown'} className={styles.day}>
            <h2 className="panel-title">{dayHeading(key, now)}</h2>
            <ul className={`card ${styles.list}`}>
              {entries.map((a) => {
                const company = a.company_id ? idx.byId.get(a.company_id) : undefined
                const gone = goneDeveloperLabel(a, idx, removed)
                return (
                  <li key={a.id} className={styles.entry}>
                    <span className={styles.avatar} aria-hidden>
                      {initials(a.actor)}
                    </span>
                    <div className={styles.text}>
                      <div>
                        <strong>{a.actor}</strong> {a.summary}
                      </div>
                      {company && (
                        <div className={styles.company}>
                          <button
                            type="button"
                            className={styles.link}
                            onClick={() => onOpen(company.id)}
                            title={`Open ${company.name}`}
                          >
                            {company.name}
                          </button>
                        </div>
                      )}
                      {gone && <div className={`${styles.company} ${styles.gone}`}>{gone}</div>}
                    </div>
                    <time className={styles.time} dateTime={a.at} title={exactTime(a.at)}>
                      {timeAgo(a.at, now)}
                    </time>
                  </li>
                )
              })}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}
