'use client'

import type { CompanyIndex } from '@/lib/derive'
import type { Activity } from '@/lib/types'

export interface ActivityFeedProps {
  activity: Activity[]
  idx: CompanyIndex
  onOpen: (id: string) => void
}

export default function ActivityFeed(props: ActivityFeedProps) {
  return <div className="empty">Activity: {props.activity.length} entries</div>
}
