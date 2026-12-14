import { isOverdue } from '@/lib/derive'
import type { DashboardState } from '@/lib/types'

const IN_PLAY = new Set(['contacted', 'follow_up', 'in_conversation', 'meeting_booked', 'pilot'])

function weekAgo(todayIso: string): string {
  const d = new Date(`${todayIso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 6)
  return d.toISOString().slice(0, 10)
}

export default function StatsBar({ state, todayIso }: { state: DashboardState; todayIso: string }) {
  const c = state.companies
  const since = weekAgo(todayIso)
  const stats = [
    { label: 'Developers', value: c.length },
    { label: 'Need to contact', value: c.filter((x) => x.stage === 'need_to_contact').length },
    { label: 'In play', value: c.filter((x) => IN_PLAY.has(x.stage)).length, hint: 'Contacted to pilot' },
    { label: 'Contacts logged', value: state.interactions.length },
    { label: 'Contacts, last 7 days', value: state.interactions.filter((i) => i.date >= since && i.date <= todayIso).length },
    { label: 'Overdue next steps', value: c.filter((x) => isOverdue(x, todayIso)).length, warn: true },
    { label: 'Clients', value: c.filter((x) => x.stage === 'client').length },
  ]
  return (
    <section className="stats" aria-label="Summary">
      {stats.map((s) => (
        <div key={s.label} className="card stat" title={s.hint}>
          <div className="stat-value" style={s.warn && s.value > 0 ? { color: 'var(--danger)' } : undefined}>
            {s.value}
          </div>
          <div className="stat-label">{s.label}</div>
        </div>
      ))}
    </section>
  )
}
