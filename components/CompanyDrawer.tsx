'use client'

import type { DashboardActions } from '@/lib/client'
import type { CompanyIndex } from '@/lib/derive'
import type { Company, DashboardState } from '@/lib/types'

export interface CompanyDrawerProps {
  company: Company
  state: DashboardState
  idx: CompanyIndex
  actions: DashboardActions
  user: string
  todayIso: string
  onClose: () => void
}

export default function CompanyDrawer(props: CompanyDrawerProps) {
  return (
    <aside className="drawer" aria-label={props.company.name}>
      <div className="drawer-body">
        <button className="btn" onClick={props.onClose}>
          Close
        </button>
        <h2>{props.company.name}</h2>
      </div>
    </aside>
  )
}
