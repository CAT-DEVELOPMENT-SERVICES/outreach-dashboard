'use client'

import { deleteContactQuestion } from '@/lib/derive'
import { CHANNELS, DIRECTIONS, stageLabel } from '@/lib/stages'
import type { Company, Interaction, Person } from '@/lib/types'
import { Value, formatDate, timeAgo } from '../ui'
import { RecordForm, SectionHead, ShowMore, changedFields, plural, trimAll, useConfirmDelete, useInlineForm, useRun } from './shared'
import type { FieldSpec } from './shared'
import type { TabProps } from './types'
import styles from './drawer.module.css'

const NO_PERSON = 'Organisation / not a named person'

function contactFields(people: Person[]): FieldSpec[] {
  return [
    { key: 'date', label: 'Date', kind: 'date', required: true },
    { key: 'channel', label: 'Channel', kind: 'select', options: CHANNELS, required: true },
    { key: 'direction', label: 'Direction', kind: 'select', options: DIRECTIONS, required: true },
    {
      key: 'person_id',
      label: 'Person',
      kind: 'select',
      options: [{ value: '', label: NO_PERSON }, ...people.map((p) => ({ value: p.id, label: p.title ? `${p.name}, ${p.title}` : p.name }))],
    },
    { key: 'summary', label: 'Summary', kind: 'textarea' },
    { key: 'outcome', label: 'Outcome', wide: true },
    { key: 'next_step', label: 'Next step' },
    { key: 'next_step_due', label: 'Next step due', kind: 'date' },
  ]
}

function contactValues(i: Interaction): Record<string, string> {
  return {
    date: i.date,
    channel: i.channel,
    direction: i.direction,
    person_id: i.person_id ?? '',
    summary: i.summary,
    outcome: i.outcome,
    next_step: i.next_step,
    next_step_due: i.next_step_due ?? '',
  }
}

// Form strings to the API: no person and no due date are null.
function toApi(v: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = trimAll(v)
  if ('person_id' in out) out.person_id = out.person_id || null
  if ('next_step_due' in out) out.next_step_due = out.next_step_due || null
  return out
}

export default function OutreachTab({ company, idx, actions, todayIso }: TabProps) {
  const run = useRun()
  const people = idx.people.get(company.id) ?? []
  const entries = idx.interactions.get(company.id) ?? []
  const fields = contactFields(people)
  const out = entries.filter((i) => i.direction === 'Outbound').length
  const inn = entries.filter((i) => i.direction === 'Inbound').length

  const initial: Record<string, string> = {
    date: todayIso,
    channel: CHANNELS[0],
    direction: 'Outbound',
    person_id: '',
    summary: '',
    outcome: '',
    next_step: '',
    next_step_due: '',
  }

  return (
    <div>
      <section className={styles.section} aria-labelledby={`drawer-${company.id}-log`}>
        <h3 id={`drawer-${company.id}-log`}>Log a contact</h3>
        <p className={`muted small ${styles.flush}`}>
          Logging the first outbound contact moves the company from {stageLabel('need_to_contact')} to {stageLabel('contacted')}. A next
          step or due date entered here replaces the company&apos;s next step and due date, both together. Editing the latest contact that
          set them changes them too; deleting a contact clears them unless another contact carries the same step and date. A next step
          changed since is left alone.
        </p>
        <RecordForm
          label="Log a contact"
          fields={fields}
          initial={initial}
          submitLabel="Log contact"
          resetOnSuccess
          note="Logging only. Nothing is sent from here."
          onSubmit={async (v) => {
            const r = await run(
              () => actions.logContact({ company_id: company.id, ...toApi(v) }),
              `Contact logged (${v.direction.toLowerCase()}, ${v.channel})`,
            )
            return r.ok
          }}
        />
      </section>

      <section className={styles.section} aria-labelledby={`drawer-${company.id}-timeline`}>
        <SectionHead id={`drawer-${company.id}-timeline`} title="Timeline" />
        <p className={`small ${styles.flush}`}>
          {entries.length === 0 ? (
            <span className="muted">No contacts logged yet.</span>
          ) : (
            <>
              <strong>{plural(entries.length, 'contact')} logged</strong>: {out} out, {inn} in
            </>
          )}
        </p>
        {entries.length > 0 && (
          <ol className={styles.timeline}>
            {entries.map((i) => (
              <ContactEntry
                key={i.id}
                entry={i}
                company={company}
                others={entries.filter((e) => e.id !== i.id)}
                fields={fields}
                person={i.person_id ? idx.personById.get(i.person_id) : undefined}
                actions={actions}
              />
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

function ContactEntry({
  entry: i,
  company,
  others,
  fields,
  person,
  actions,
}: {
  entry: Interaction
  company: Company
  others: Interaction[]
  fields: FieldSpec[]
  person: Person | undefined
  actions: TabProps['actions']
}) {
  const run = useRun()
  const confirmDelete = useConfirmDelete()
  const { open: editing, setOpen: setEditing, triggerRef: editRef } = useInlineForm()
  const what = `contact of ${formatDate(i.date)} (${i.direction.toLowerCase()}, ${i.channel})`

  if (editing) {
    return (
      <li>
        <RecordForm
          label={`Edit the ${what}`}
          fields={fields}
          initial={contactValues(i)}
          submitLabel="Save"
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={async (v, base) => {
            const patch = changedFields(base, v)
            if (!Object.keys(patch).length) {
              setEditing(false)
              return true
            }
            const r = await run(() => actions.updateContact(i.id, toApi(patch)), 'Contact saved')
            if (r.ok) setEditing(false)
            return r.ok
          }}
        />
      </li>
    )
  }

  const isOut = i.direction === 'Outbound'
  return (
    <li className={`${styles.entry} ${isOut ? styles.entryOut : i.direction === 'Inbound' ? styles.entryIn : ''}`}>
      <div className={styles.itemHead}>
        <div className="row-wrap">
          <strong>{formatDate(i.date)}</strong>
          <span className={`badge ${isOut ? 'badge-accent' : 'badge-ok'}`}>{i.direction}</span>
          <span className="small">{i.channel}</span>
        </div>
        <div className={styles.itemActions}>
          <button ref={editRef} type="button" className="btn btn-sm" onClick={() => setEditing(true)} aria-label={`Edit the ${what}`}>
            Edit
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            aria-label={`Delete the ${what}`}
            onClick={() =>
              void confirmDelete(deleteContactQuestion(what, i, company, others), () => actions.deleteContact(i.id), 'Contact deleted')
            }
          >
            Delete
          </button>
        </div>
      </div>
      <div className={styles.itemBody}>
        <div>
          {person ? (
            <>
              <strong>{person.name}</strong>
              {person.title && <span className="muted">, {person.title}</span>}
            </>
          ) : i.person_id ? (
            <Value v="" unknown="person no longer listed" />
          ) : (
            <span className="muted">Organisation</span>
          )}
        </div>
        {i.summary ? (
          <div>
            <ShowMore text={i.summary} limit={320} />
          </div>
        ) : (
          <div>
            <Value v="" unknown="no summary" />
          </div>
        )}
        {i.outcome && (
          <div>
            <span className="muted">Outcome: </span>
            {i.outcome}
          </div>
        )}
        {(i.next_step || i.next_step_due) && (
          <div>
            <span className="muted">Next step: </span>
            {i.next_step || <Value v="" unknown="not set" />}
            {i.next_step_due && <span className="muted"> (due {formatDate(i.next_step_due)})</span>}
          </div>
        )}
        <div className="muted xs">
          Logged by {i.logged_by || 'unknown'}
          {i.created_at && <span title={i.created_at}>, {timeAgo(i.created_at)}</span>}
        </div>
      </div>
    </li>
  )
}
