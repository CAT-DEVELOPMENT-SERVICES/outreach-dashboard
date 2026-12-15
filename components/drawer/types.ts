import type { DashboardActions } from '@/lib/client'
import type { CompanyIndex } from '@/lib/derive'
import type { Company, DashboardState } from '@/lib/types'

// What every drawer tab receives.
export interface TabProps {
  company: Company
  state: DashboardState
  idx: CompanyIndex
  actions: DashboardActions
  user: string
  todayIso: string
  // Closes the drawer once its company has been removed.
  onRemoved: () => void
}
