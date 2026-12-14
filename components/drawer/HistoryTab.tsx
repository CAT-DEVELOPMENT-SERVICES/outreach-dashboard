'use client'

import { timeAgo } from '../ui'
import type { TabProps } from './types'
import styles from './drawer.module.css'

export default function HistoryTab({ company, state }: TabProps) {
  const rows = state.activity.filter((a) => a.company_id === company.id)

  return (
    <section className={styles.section} aria-labelledby={`drawer-${company.id}-history`}>
      <h3 id={`drawer-${company.id}-history`}>History</h3>
      <p className={`muted small ${styles.flush}`}>
        Only the latest 200 changes across the whole team are loaded, so older changes to this company may not appear here.
      </p>
      {rows.length === 0 ? (
        <div className="empty">No changes to this company among the latest 200 loaded.</div>
      ) : (
        <ul className={styles.history}>
          {rows.map((a) => (
            <li key={a.id} className={styles.historyItem}>
              <span>
                <strong>{a.actor || 'unknown'}</strong> {a.summary || `${a.action} ${a.entity}`}
              </span>
              <time className={styles.historyWhen} dateTime={a.at} title={a.at}>
                {timeAgo(a.at)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
