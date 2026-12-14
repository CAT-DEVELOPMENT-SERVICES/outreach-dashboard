// Small shared pieces. Every view renders evidence the same way: a blank value
// is shown as an explicit "not public" (or other unknown label), never hidden;
// a capacity always travels with its power basis; links open only http(s).

import { hostOf } from '@/lib/derive'
import { stageColour, stageLabel } from '@/lib/stages'

export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null
  const u = url.trim()
  return /^https?:\/\/[^\s]+$/i.test(u) ? u : null
}

export function Value({ v, unknown = 'not public' }: { v: string | null | undefined; unknown?: string }) {
  if (v && v.trim() && !/^not public$/i.test(v.trim())) return <>{v}</>
  return <span className="badge badge-unknown">{unknown}</span>
}

const BASIS_CLASS: Record<string, string> = {
  'IT MW': 'badge-accent',
  'facility MW': 'badge-accent',
  MVA: 'badge-accent',
  'MW (basis not stated)': 'badge-warn',
  'several bases (see note)': 'badge-warn',
}

export function BasisBadge({ basis }: { basis: string }) {
  const b = basis.trim() || 'not public'
  const cls = BASIS_CLASS[b] ?? 'badge-unknown'
  return (
    <span className={`badge ${cls}`} title="Power basis">
      {b}
    </span>
  )
}

export function StageBadge({ stage }: { stage: string }) {
  return (
    <span className="badge" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}>
      <span className="dot" style={{ background: stageColour(stage) }} aria-hidden />
      {stageLabel(stage)}
    </span>
  )
}

export function SourceLink({ url, label, missing = 'no source' }: { url: string | null | undefined; label?: string; missing?: string }) {
  const href = safeHref(url)
  if (!href) return url ? <span className="muted small">{url}</span> : <span className="badge badge-unknown">{missing}</span>
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {label ?? hostOf(href)}
    </a>
  )
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2026-12-14" -> "14 Dec 2026". Leaves anything else as it is.
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`
}

// Relative time for timestamps ("5 min ago", "3 h ago", "2 d ago", then a date).
export function timeAgo(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`
  return formatDate(new Date(t).toISOString().slice(0, 10))
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}
