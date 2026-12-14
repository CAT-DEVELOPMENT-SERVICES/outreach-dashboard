'use client'

import type { CompanyIndex } from '@/lib/derive'
import type { StageId } from '@/lib/stages'
import type { Company } from '@/lib/types'

export interface BoardProps {
  companies: Company[]
  idx: CompanyIndex
  onOpen: (id: string) => void
  onMove: (id: string, stage: StageId) => void
  todayIso: string
}

export default function Board(props: BoardProps) {
  return <div className="empty">Board: {props.companies.length} companies</div>
}
