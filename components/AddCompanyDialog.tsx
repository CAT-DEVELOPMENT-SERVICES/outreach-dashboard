'use client'

import type { DashboardActions } from '@/lib/client'

export interface AddCompanyDialogProps {
  actions: DashboardActions
  onClose: () => void
  onCreated: (id: string) => void
}

export default function AddCompanyDialog(props: AddCompanyDialogProps) {
  return (
    <div className="dialog-backdrop">
      <div className="card dialog">
        <button className="btn" onClick={props.onClose}>
          Close
        </button>
      </div>
    </div>
  )
}
