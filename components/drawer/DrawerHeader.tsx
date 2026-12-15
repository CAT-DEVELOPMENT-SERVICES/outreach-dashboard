'use client'

import type { Ref } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import type { DashboardActions } from '@/lib/client'
import { STAGES, stageColour } from '@/lib/stages'
import type { StageId } from '@/lib/stages'
import type { Company } from '@/lib/types'
import { SourceLink } from '../ui'
import { BlurField, useRun } from './shared'
import { stageChoice } from './stageChoice'
import styles from './drawer.module.css'

interface Props {
  company: Company
  actions: DashboardActions
  user: string
  headingId: string
  headingRef: Ref<HTMLHeadingElement>
  onClose: () => void
}

export default function DrawerHeader({ company, actions, user, headingId, headingRef, onClose }: Props) {
  const run = useRun()
  const stageId = useId()
  const stage = useStageChoice(company, (next) => void run(() => actions.updateCompany(company.id, { stage: next })))

  return (
    <>
      <div className={styles.headRow}>
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className={styles.title}>
          {company.name}
        </h2>
        <button type="button" className="btn btn-sm" onClick={onClose} aria-label={`Close ${company.name}`}>
          Close
        </button>
      </div>
      <div className={styles.meta}>
        <span className="mono muted" title="Company id">
          {company.id}
        </span>
        <SourceLink url={company.website} missing="website not public" />
      </div>
      <div className={styles.controls}>
        <div className="field">
          <label htmlFor={stageId}>Stage</label>
          <div className={styles.stageWrap}>
            <span className="dot" style={{ background: stageColour(stage.value) }} aria-hidden />
            <select
              id={stageId}
              className="select"
              value={stage.value}
              onPointerDown={stage.choice.pointer}
              onKeyDown={stage.choice.key}
              onChange={(e) => stage.choice.change(e.target.value as StageId)}
              onBlur={stage.choice.flush}
            >
              {STAGES.map((s) => (
                <option key={s.id} value={s.id} title={s.hint}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className={styles.ownerRow}>
          <BlurField
            label="Owner"
            value={company.owner}
            placeholder="Unassigned"
            onSave={(owner) => run(() => actions.updateCompany(company.id, { owner }))}
          />
          <button
            type="button"
            className="btn"
            disabled={!user || company.owner === user}
            title={user ? `Set the owner to ${user}` : 'Your name is not loaded yet'}
            onClick={() => void run(() => actions.updateCompany(company.id, { owner: user }), `Assigned to ${user}`)}
          >
            Assign to me
          </button>
        </div>
      </div>
    </>
  )
}

// Holds a keyboard choice of stage until it is final (stageChoice.ts).
function useStageChoice(company: Company, save: (stage: StageId) => void) {
  const [pending, setPending] = useState<StageId | null>(null)
  const latest = useRef({ stage: company.stage, save })
  useEffect(() => {
    latest.current = { stage: company.stage, save }
  })
  const [choice] = useState(() =>
    stageChoice<StageId>({ stored: () => latest.current.stage, save: (next) => latest.current.save(next), show: setPending }),
  )
  // A choice still waiting when the drawer closes is saved, not lost.
  useEffect(() => () => choice.flush(), [choice])
  return { value: (pending ?? company.stage) as StageId, choice }
}
