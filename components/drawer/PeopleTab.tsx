'use client'

import { useState } from 'react'
import { ROLE_GROUPS } from '@/lib/stages'
import type { Person } from '@/lib/types'
import { SourceLink, Value } from '../ui'
import { BlurField, RecordForm, SectionHead, ShowMore, changedFields, trimAll, plural, useConfirmDelete, useInlineForm, useRun } from './shared'
import type { FieldSpec } from './shared'
import type { TabProps } from './types'
import styles from './drawer.module.css'

// Name, title and office only: never an email address, phone number or
// personal profile link.
const ADD_FIELDS: FieldSpec[] = [
  { key: 'name', label: 'Name', required: true },
  { key: 'title', label: 'Title' },
  { key: 'office', label: 'Office', placeholder: 'City or country' },
  { key: 'role_group', label: 'Role group', kind: 'select', options: [{ value: '', label: 'Not set' }, ...ROLE_GROUPS] },
  { key: 'source_url', label: 'Source URL', kind: 'url' },
  { key: 'seen', label: 'Seen', placeholder: 'For example 2026-12' },
]
const EDIT_FIELDS: FieldSpec[] = [
  ...ADD_FIELDS,
  { key: 'evidence', label: 'Evidence', kind: 'textarea' },
  { key: 'notes', label: 'Notes', kind: 'textarea' },
]
const EMPTY_PERSON: Record<string, string> = { name: '', title: '', office: '', role_group: '', source_url: '', seen: '' }

function personValues(p: Person): Record<string, string> {
  return {
    name: p.name,
    title: p.title,
    office: p.office,
    role_group: p.role_group,
    source_url: p.source_url,
    seen: p.seen,
    evidence: p.evidence,
    notes: p.notes,
  }
}

function groupOrder(g: string): number {
  const i = (ROLE_GROUPS as readonly string[]).indexOf(g.trim())
  return i === -1 ? ROLE_GROUPS.length : i
}

export default function PeopleTab({ company, idx, actions }: TabProps) {
  const run = useRun()
  const { open: adding, setOpen: setAdding, triggerRef: addRef } = useInlineForm()
  const people = idx.people.get(company.id) ?? []
  const interactions = idx.interactions.get(company.id) ?? []

  const contactsByPerson = new Map<string, number>()
  for (const i of interactions) {
    if (i.person_id) contactsByPerson.set(i.person_id, (contactsByPerson.get(i.person_id) ?? 0) + 1)
  }

  // Groups in ROLE_GROUPS order; anything else after them.
  const groups = new Map<string, Person[]>()
  for (const p of [...people].sort((a, b) => groupOrder(a.role_group) - groupOrder(b.role_group))) {
    const key = p.role_group.trim()
    const list = groups.get(key)
    if (list) list.push(p)
    else groups.set(key, [p])
  }

  return (
    <div>
      <section className={styles.section} aria-labelledby={`drawer-${company.id}-reach`}>
        <h3 id={`drawer-${company.id}-reach`}>How to reach the organisation</h3>
        <div className="row-wrap small">
          <span className="muted">Website:</span>
          <SourceLink url={company.website} missing="website not public" />
        </div>
        <BlurField
          label="Website"
          type="url"
          value={company.website}
          placeholder="https://"
          onSave={(website) => run(() => actions.updateCompany(company.id, { website }))}
        />
        <BlurField
          label="Contact route"
          multiline
          value={company.contact_route}
          placeholder="Organisation mailbox, web form or switchboard"
          onSave={(contact_route) => run(() => actions.updateCompany(company.id, { contact_route }))}
        />
        <p className={`muted small ${styles.flush}`}>
          Organisation mailboxes, web forms and switchboards only. Personal email addresses and phone numbers are not stored.
        </p>
      </section>

      <section className={styles.section} aria-labelledby={`drawer-${company.id}-people`}>
        <SectionHead id={`drawer-${company.id}-people`} title="People" count={people.length}>
          {!adding && (
            <button ref={addRef} type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
              Add person
            </button>
          )}
        </SectionHead>

        {adding && (
          <RecordForm
            label="Add person"
            fields={ADD_FIELDS}
            initial={EMPTY_PERSON}
            submitLabel="Add person"
            autoFocus
            note="Professional role only. Personal email addresses, phone numbers and profile links are not stored."
            onCancel={() => setAdding(false)}
            onSubmit={async (v) => {
              const r = await run(
                () => actions.createRecord('people', { company_id: company.id, ...trimAll(v) }),
                `Added ${v.name.trim()}`,
              )
              if (r.ok) setAdding(false)
              return r.ok
            }}
          />
        )}

        {people.length === 0 ? (
          <div className="empty">
            <span className="badge badge-unknown">unknown</span> No named people recorded for this company.
          </div>
        ) : (
          [...groups.entries()].map(([group, list]) => (
            <div key={group || '__none'} className="stack-sm">
              <h4 className={`panel-title ${styles.groupTitle}`}>
                {group || 'No role group'} ({list.length})
              </h4>
              <ul className={styles.list}>
                {list.map((p) => (
                  <PersonItem key={p.id} person={p} contacts={contactsByPerson.get(p.id) ?? 0} actions={actions} />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  )
}


function PersonItem({ person: p, contacts, actions }: { person: Person; contacts: number; actions: TabProps['actions'] }) {
  const run = useRun()
  const confirmDelete = useConfirmDelete()
  const { open: editing, setOpen: setEditing, triggerRef: editRef } = useInlineForm()
  // The checkbox shows the new value until the refreshed record arrives.
  const [pending, setPending] = useState<boolean | null>(null)
  const [seenChecked, setSeenChecked] = useState(p.title_checked)
  if (seenChecked !== p.title_checked) {
    setSeenChecked(p.title_checked)
    setPending(null)
  }
  const checked = pending ?? p.title_checked

  async function toggle(next: boolean) {
    setPending(next)
    const r = await run(() => actions.updateRecord('people', p.id, { title_checked: next }))
    if (!r.ok) setPending(null)
  }

  if (editing) {
    return (
      <li>
        <RecordForm
          label={`Edit ${p.name}`}
          fields={EDIT_FIELDS}
          initial={personValues(p)}
          submitLabel="Save"
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={async (v, base) => {
            const patch = changedFields(base, v)
            if (!Object.keys(patch).length) {
              setEditing(false)
              return true
            }
            const r = await run(() => actions.updateRecord('people', p.id, trimAll(patch)), 'Person saved')
            if (r.ok) setEditing(false)
            return r.ok
          }}
        />
      </li>
    )
  }

  return (
    <li className={styles.item}>
      <div className={styles.itemHead}>
        <div className={styles.itemTitle}>{p.name}</div>
        <div className={styles.itemActions}>
          <button ref={editRef} type="button" className="btn btn-sm" onClick={() => setEditing(true)} aria-label={`Edit ${p.name}`}>
            Edit
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            aria-label={`Delete ${p.name}`}
            onClick={() =>
              void confirmDelete(
                `Delete ${p.name}? Contacts already logged with this person are kept, without the name. Their name is also removed from the history. Imports do not add them back.`,
                () => actions.deleteRecord('people', p.id),
                `Deleted ${p.name}`,
              )
            }
          >
            Delete
          </button>
        </div>
      </div>
      <div className={styles.itemBody}>
        <div>
          <Value v={p.title} unknown="title not public" />
        </div>
        <div className="row-wrap">
          <span className="muted">Office:</span> <Value v={p.office} unknown="not public" />
          {p.role_group ? <span className="badge badge-accent">{p.role_group}</span> : <span className="badge badge-unknown">no role group</span>}
        </div>
        <div className="row-wrap">
          <span className="muted">Source:</span> <SourceLink url={p.source_url} />
          {p.seen ? <span className="muted">seen {p.seen}</span> : <span className="badge badge-unknown">seen date not recorded</span>}
        </div>
        {(p.evidence || p.notes) && (
          <div>
            {p.evidence && (
              <div>
                <span className="muted">Evidence: </span>
                <ShowMore text={p.evidence} />
              </div>
            )}
            {p.notes && (
              <div>
                <span className="muted">Notes: </span>
                <ShowMore text={p.notes} />
              </div>
            )}
          </div>
        )}
        <div className="row-wrap">
          <span className={contacts ? undefined : 'muted'}>
            {contacts ? `${plural(contacts, 'contact')} logged with this person` : 'No contacts logged with this person'}
          </span>
          <span className="spacer" />
          <label className={styles.checkRow}>
            <input type="checkbox" checked={checked} onChange={(e) => void toggle(e.target.checked)} />
            <span className="sr-only">{p.name}: </span>
            Title re-checked
          </label>
        </div>
      </div>
    </li>
  )
}
