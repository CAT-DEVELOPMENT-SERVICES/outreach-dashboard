'use client'

import { useId, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { DashboardActions } from '@/lib/client'
import { daysSince, isDueSoon, isOverdue, splitList } from '@/lib/derive'
import type { CompanyIndex } from '@/lib/derive'
import type { Company } from '@/lib/types'
import { Value, formatDate, timeAgo } from '../ui'
import { BlurField, RecordForm, changedFields, plural, relativeDays, useInlineForm, useRun } from './shared'
import type { FieldSpec } from './shared'
import type { TabProps } from './types'
import styles from './drawer.module.css'

type ResearchKey =
  | 'segment'
  | 'markets'
  | 'hq_city'
  | 'hq_country'
  | 'legal_entity'
  | 'ownership'
  | 'european_offices'
  | 'fit_notes'
  | 'research_gaps'
  | 'researched_on'

const RESEARCH: (FieldSpec & { key: ResearchKey })[] = [
  { key: 'segment', label: 'Segment' },
  { key: 'markets', label: 'Markets', placeholder: 'Separate with semicolons', wide: true },
  { key: 'hq_city', label: 'HQ city' },
  { key: 'hq_country', label: 'HQ country' },
  { key: 'legal_entity', label: 'Legal entity / parent', kind: 'textarea' },
  { key: 'ownership', label: 'Ownership', kind: 'textarea' },
  { key: 'european_offices', label: 'European offices', kind: 'textarea' },
  { key: 'fit_notes', label: 'Fit notes (evidenced)', kind: 'textarea' },
  { key: 'research_gaps', label: 'Research gaps', kind: 'textarea' },
  { key: 'researched_on', label: 'Researched on', placeholder: 'YYYY-MM-DD' },
]

// The edit form also corrects the name. The server refuses a name another
// developer on the board already has, as Add developer does.
const EDIT: FieldSpec[] = [{ key: 'name', label: 'Name', required: true, wide: true }, ...RESEARCH]

function researchValues(c: Company): Record<string, string> {
  const v: Record<string, string> = { name: c.name }
  for (const f of RESEARCH) v[f.key] = c[f.key] ?? ''
  return v
}

export default function OverviewTab({ company, idx, actions, todayIso, onRemoved }: TabProps) {
  const run = useRun()
  const { open: editing, setOpen: setEditing, triggerRef: editRef } = useInlineForm()
  const overdue = isOverdue(company, todayIso)
  const dueSoon = isDueSoon(company, todayIso)
  const dueIn = daysSince(company.next_step_due, todayIso)
  const lastAgo = daysSince(company.last_contact, todayIso)

  const save = (patch: Partial<Company>) => run(() => actions.updateCompany(company.id, patch))

  return (
    <div className="stack">
      <section className="card" aria-labelledby={`drawer-${company.id}-outreach`}>
        <div className={styles.cardPad}>
          <div className={styles.cardHead}>
            <h3 id={`drawer-${company.id}-outreach`}>Outreach</h3>
            {overdue && dueIn !== null ? (
              <span className="badge badge-danger">Overdue by {plural(dueIn, 'day')}</span>
            ) : dueSoon && dueIn !== null ? (
              <span className="badge badge-warn">Due {relativeDays(dueIn)}</span>
            ) : null}
          </div>
          <div className="stack">
            <BlurField label="Next step" value={company.next_step} placeholder="No next step set" onSave={(next_step) => save({ next_step })} />
            <BlurField
              label="Next step due"
              type="date"
              value={company.next_step_due ?? ''}
              inputClassName={overdue ? styles.inputOverdue : undefined}
              hint={
                overdue ? (
                  <span className={styles.overdueText}>Overdue: was due {formatDate(company.next_step_due)}</span>
                ) : (
                  'Clear the date to remove it.'
                )
              }
              onSave={(next_step_due) => save({ next_step_due })}
            />
            <BlurField label="Notes" multiline rows={4} value={company.notes} onSave={(notes) => save({ notes })} />
          </div>
        </div>
      </section>

      <div className={styles.summary}>
        <strong>{plural(company.contacts_count ?? 0, 'contact')} logged</strong> ({company.outbound_count ?? 0} out,{' '}
        {company.inbound_count ?? 0} in).
        {' '}Last contact:{' '}
        {company.last_contact ? (
          <>
            {formatDate(company.last_contact)} ({relativeDays(lastAgo)})
          </>
        ) : (
          <Value v="" unknown="none logged" />
        )}
        . Last edited by {company.updated_by || <Value v="" unknown="unknown" />}{' '}
        <span title={company.updated_at}>{timeAgo(company.updated_at)}</span>.
      </div>

      <section className="card" aria-labelledby={`drawer-${company.id}-research`}>
        <div className={styles.cardPad}>
          <div className={styles.cardHead}>
            <h3 id={`drawer-${company.id}-research`}>Research</h3>
            {!editing && (
              <button ref={editRef} type="button" className="btn btn-sm" onClick={() => setEditing(true)} aria-label="Edit name and research">
                Edit
              </button>
            )}
          </div>
          {editing ? (
            <RecordForm
              label="Edit name and research"
              fields={EDIT}
              initial={researchValues(company)}
              submitLabel="Save"
              autoFocus
              onCancel={() => setEditing(false)}
              onSubmit={async (values, base) => {
                const patch = changedFields(base, values)
                if (!Object.keys(patch).length) {
                  setEditing(false)
                  return true
                }
                const r = await run(
                  () => actions.updateCompany(company.id, patch as Partial<Company>),
                  'name' in patch ? 'Name and research saved' : 'Research saved',
                )
                if (r.ok) setEditing(false)
                return r.ok
              }}
            />
          ) : (
            <dl className={`kv ${styles.kvStack}`}>
              {RESEARCH.map((f) => (
                <ResearchRow key={f.key} label={f.label} field={f.key} value={company[f.key]} />
              ))}
            </dl>
          )}
        </div>
      </section>

      <RemoveDeveloper company={company} idx={idx} actions={actions} onRemoved={onRemoved} />
    </div>
  )
}

// Removing a developer deletes everything under it, so the name must be typed
// again; the server checks it too.
function RemoveDeveloper({
  company,
  idx,
  actions,
  onRemoved,
}: {
  company: Company
  idx: CompanyIndex
  actions: DashboardActions
  onRemoved: () => void
}) {
  const run = useRun()
  const inputId = useId()
  const { open, setOpen, triggerRef } = useInlineForm()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const name = company.name.trim()
  const matches = typed.trim() === name
  const under = [
    plural(idx.people.get(company.id)?.length ?? 0, 'person', 'people'),
    plural(idx.projects.get(company.id)?.length ?? 0, 'project'),
    plural(idx.software.get(company.id)?.length ?? 0, 'software tool'),
    plural(idx.sources.get(company.id)?.length ?? 0, 'source'),
    plural(idx.interactions.get(company.id)?.length ?? 0, 'logged contact'),
  ]

  function cancel() {
    setTyped('')
    setOpen(false)
  }

  async function remove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!matches || busy) return
    setBusy(true)
    const r = await run(() => actions.deleteCompany(company.id, typed.trim()), `Removed ${name}`)
    if (r.ok) onRemoved()
    else setBusy(false)
  }

  return (
    <section className={`card ${styles.dangerCard}`} aria-labelledby={`drawer-${company.id}-remove`}>
      <div className={styles.cardPad}>
        <div className={styles.cardHead}>
          <h3 id={`drawer-${company.id}-remove`}>Remove from the board</h3>
          {!open && (
            <button ref={triggerRef} type="button" className="btn btn-sm btn-danger" onClick={() => setOpen(true)}>
              Remove developer
            </button>
          )}
        </div>
        {open ? (
          <form className={styles.formCard} aria-label="Remove developer" onSubmit={remove} noValidate>
            <p className={`small ${styles.flush}`}>
              This deletes {name} and everything under it: {under.slice(0, -1).join(', ')} and {under[under.length - 1]}. Its people are also
              removed from the history. The activity log keeps one entry naming {name}. A Merge import does not add it back. Backups downloaded earlier still hold it.
            </p>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor={inputId}>Type {name} to confirm</label>
              <input
                id={inputId}
                className="input"
                value={typed}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
            <div className={styles.formActions}>
              <button type="submit" className="btn btn-danger" disabled={!matches || busy}>
                {busy ? 'Removing...' : 'Remove developer'}
              </button>
              <button type="button" className="btn" onClick={cancel} disabled={busy}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p className={`muted small ${styles.flush}`}>Deletes this developer and everything recorded under it.</p>
        )}
      </div>
    </section>
  )
}

function ResearchRow({ label, field, value }: { label: string; field: ResearchKey; value: string }) {
  let body: ReactNode
  if (field === 'markets') {
    const list = splitList(value ?? '')
    body = list.length ? (
      <span className="row-wrap">
        {list.map((m, i) => (
          <span key={`${i}-${m}`} className="badge badge-accent">
            {m}
          </span>
        ))}
      </span>
    ) : (
      <Value v="" />
    )
  } else {
    body = value && value.trim() && !/^not public$/i.test(value.trim()) ? <span className={styles.pre}>{value}</span> : <Value v={value} />
  }
  return (
    <>
      <dt>{label}</dt>
      <dd>{body}</dd>
    </>
  )
}
