'use client'

import type { Software } from '@/lib/types'
import { SourceLink, Value } from '../ui'
import { RecordForm, SectionHead, ShowMore, changedFields, trimAll, useConfirmDelete, useInlineForm, useRun } from './shared'
import type { FieldSpec } from './shared'
import type { TabProps } from './types'
import styles from './drawer.module.css'

const FIELDS: FieldSpec[] = [
  { key: 'tool', label: 'Tool', required: true },
  { key: 'category', label: 'Category', placeholder: 'For example DCIM, BIM, GIS' },
  { key: 'evidence', label: 'Evidence', kind: 'textarea' },
  { key: 'source_url', label: 'Source URL', kind: 'url', wide: true },
]
const EMPTY: Record<string, string> = { tool: '', category: '', evidence: '', source_url: '' }

function softwareValues(s: Software): Record<string, string> {
  return { tool: s.tool, category: s.category, evidence: s.evidence, source_url: s.source_url }
}


export default function SoftwareTab({ company, idx, actions }: TabProps) {
  const run = useRun()
  const { open: adding, setOpen: setAdding, triggerRef: addRef } = useInlineForm()
  const tools = idx.software.get(company.id) ?? []

  return (
    <section className={styles.section} aria-labelledby={`drawer-${company.id}-software`}>
      <SectionHead id={`drawer-${company.id}-software`} title="Software in use" count={tools.length}>
        {!adding && (
          <button ref={addRef} type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
            Add tool
          </button>
        )}
      </SectionHead>

      {adding && (
        <RecordForm
          label="Add tool"
          fields={FIELDS}
          initial={EMPTY}
          submitLabel="Add tool"
          autoFocus
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            const r = await run(
              () => actions.createRecord('software', { company_id: company.id, ...trimAll(v) }),
              `Added ${v.tool.trim()}`,
            )
            if (r.ok) setAdding(false)
            return r.ok
          }}
        />
      )}

      {tools.length === 0 ? (
        <div className="empty">
          <span className="badge badge-unknown">unknown</span> No public evidence of the software this company uses.
        </div>
      ) : (
        <ul className={styles.list}>
          {tools.map((s) => (
            <SoftwareItem key={s.id} item={s} actions={actions} />
          ))}
        </ul>
      )}
    </section>
  )
}

function SoftwareItem({ item: s, actions }: { item: Software; actions: TabProps['actions'] }) {
  const run = useRun()
  const confirmDelete = useConfirmDelete()
  const { open: editing, setOpen: setEditing, triggerRef: editRef } = useInlineForm()

  if (editing) {
    return (
      <li>
        <RecordForm
          label={`Edit ${s.tool}`}
          fields={FIELDS}
          initial={softwareValues(s)}
          submitLabel="Save"
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={async (v, base) => {
            const patch = changedFields(base, v)
            if (!Object.keys(patch).length) {
              setEditing(false)
              return true
            }
            const r = await run(() => actions.updateRecord('software', s.id, trimAll(patch)), 'Tool saved')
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
        <div className={styles.itemTitle}>
          {s.tool}{' '}
          {s.category ? <span className="badge badge-accent">{s.category}</span> : <Value v="" unknown="category not recorded" />}
        </div>
        <div className={styles.itemActions}>
          <button ref={editRef} type="button" className="btn btn-sm" onClick={() => setEditing(true)} aria-label={`Edit ${s.tool}`}>
            Edit
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            aria-label={`Delete ${s.tool}`}
            onClick={() => void confirmDelete(`Delete ${s.tool} from this company?`, () => actions.deleteRecord('software', s.id), `Deleted ${s.tool}`)}
          >
            Delete
          </button>
        </div>
      </div>
      <dl className={`kv ${styles.kvCompact}`}>
        <dt>Evidence</dt>
        <dd>
          <ShowMore text={s.evidence} />
        </dd>
        <dt>Source</dt>
        <dd>
          <SourceLink url={s.source_url} />
        </dd>
      </dl>
    </li>
  )
}
