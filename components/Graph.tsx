'use client'

import type { CompanyIndex } from '@/lib/derive'
import type { DashboardState } from '@/lib/types'

export interface GraphProps {
  state: DashboardState
  idx: CompanyIndex
  visibleIds: Set<string>
  selectedId: string | null
  onOpen: (id: string) => void
}

export default function Graph(props: GraphProps) {
  return <div className="empty">Graph: {props.visibleIds.size} companies</div>
}
