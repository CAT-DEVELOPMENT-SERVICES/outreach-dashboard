'use client'

import type { CompanyIndex } from '@/lib/derive'
import type { Company } from '@/lib/types'

export interface ListViewProps {
  companies: Company[]
  idx: CompanyIndex
  onOpen: (id: string) => void
  todayIso: string
}

export default function ListView(props: ListViewProps) {
  return <div className="empty">List: {props.companies.length} companies</div>
}
