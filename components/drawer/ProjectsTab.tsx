'use client'

import { basisLabel, capacityText } from '@/lib/derive'
import { POWER_BASES, PROJECT_TYPES } from '@/lib/stages'
import type { Project } from '@/lib/types'
import { BasisBadge, SourceLink, Value } from '../ui'
import { RecordForm, SectionHead, ShowMore, changedFields, trimAll, useConfirmDelete, useInlineForm, useRun } from './shared'
import type { FieldSpec } from './shared'
import type { TabProps } from './types'
import styles from './drawer.module.css'

const FIELDS: FieldSpec[] = [
  { key: 'type', label: 'Type', kind: 'select', options: PROJECT_TYPES },
  { key: 'name', label: 'Name', required: true },
  { key: 'city', label: 'City' },
  { key: 'country', label: 'Country' },
  { key: 'capacity', label: 'Capacity', placeholder: 'For example 48' },
  { key: 'power_basis', label: 'Power basis', kind: 'select', options: POWER_BASES, required: true },
  { key: 'basis_as_stated', label: 'Basis as stated', placeholder: 'Wording in the source', wide: true },
  { key: 'status', label: 'Status' },
  { key: 'year', label: 'Year / expected' },
  { key: 'evidence', label: 'Evidence', kind: 'textarea' },
  { key: 'source_url', label: 'Source URL', kind: 'url', wide: true },
]
const KEYS = FIELDS.map((f) => f.key) as (keyof Project)[]
const EMPTY: Record<string, string> = {
  ...Object.fromEntries(KEYS.map((k) => [k, ''])),
  type: 'Pipeline',
  power_basis: 'not public',
}

// A blank stored basis is shown as "not public" everywhere, so the edit form
// starts from that value too rather than an empty required select.
function projectValues(p: Project): Record<string, string> {
  return { ...Object.fromEntries(KEYS.map((k) => [k, String(p[k] ?? '')])), power_basis: basisLabel(p) }
}


export default function ProjectsTab({ company, idx, actions }: TabProps) {
  const run = useRun()
  const { open: adding, setOpen: setAdding, triggerRef: addRef } = useInlineForm()
  const projects = idx.projects.get(company.id) ?? []
  const pipeline = projects.filter((p) => p.type === 'Pipeline')
  const completed = projects.filter((p) => p.type === 'Completed')
  const other = projects.filter((p) => p.type !== 'Pipeline' && p.type !== 'Completed')

  return (
    <div className="stack">
      <div className={styles.sectionHead}>
        <span className="muted small">
          Capacity is shown as recorded, with its power basis.
        </span>
        {!adding && (
          <button ref={addRef} type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
            Add project
          </button>
        )}
      </div>

      {adding && (
        <RecordForm
          label="Add project"
          fields={FIELDS}
          initial={EMPTY}
          submitLabel="Add project"
          autoFocus
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            const r = await run(
              () => actions.createRecord('projects', { company_id: company.id, ...trimAll(v) }),
              `Added ${v.name.trim()}`,
            )
            if (r.ok) setAdding(false)
            return r.ok
          }}
        />
      )}

      <ProjectSection id={`drawer-${company.id}-pipeline`} title="In progress and pipeline" list={pipeline} empty="No pipeline projects recorded." actions={actions} />
      <ProjectSection id={`drawer-${company.id}-completed`} title="Completed" list={completed} empty="No completed projects recorded." actions={actions} />
      {other.length > 0 && <ProjectSection id={`drawer-${company.id}-other`} title="Other" list={other} empty="" actions={actions} />}
    </div>
  )
}

function ProjectSection({
  id,
  title,
  list,
  empty,
  actions,
}: {
  id: string
  title: string
  list: Project[]
  empty: string
  actions: TabProps['actions']
}) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <SectionHead id={id} title={title} count={list.length} />
      {list.length === 0 ? (
        <div className="empty">{empty}</div>
      ) : (
        <ul className={styles.list}>
          {list.map((p) => (
            <ProjectItem key={p.id} project={p} actions={actions} />
          ))}
        </ul>
      )}
    </section>
  )
}

function ProjectItem({ project: p, actions }: { project: Project; actions: TabProps['actions'] }) {
  const run = useRun()
  const confirmDelete = useConfirmDelete()
  const { open: editing, setOpen: setEditing, triggerRef: editRef } = useInlineForm()
  const label = p.name || p.id

  if (editing) {
    return (
      <li>
        <RecordForm
          label={`Edit ${label}`}
          fields={FIELDS}
          initial={projectValues(p)}
          submitLabel="Save"
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={async (v, base) => {
            const patch = changedFields(base, v)
            if (!Object.keys(patch).length) {
              setEditing(false)
              return true
            }
            const r = await run(() => actions.updateRecord('projects', p.id, trimAll(patch)), 'Project saved')
            if (r.ok) setEditing(false)
            return r.ok
          }}
        />
      </li>
    )
  }

  const place = [p.city, p.country].map((s) => s.trim()).filter(Boolean).join(', ')

  return (
    <li className={styles.item}>
      <div className={styles.itemHead}>
        <div className={styles.itemTitle}>{p.name || <Value v="" unknown="name not recorded" />}</div>
        <div className={styles.itemActions}>
          <button ref={editRef} type="button" className="btn btn-sm" onClick={() => setEditing(true)} aria-label={`Edit ${label}`}>
            Edit
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            aria-label={`Delete ${label}`}
            onClick={() => void confirmDelete(`Delete the project ${label}?`, () => actions.deleteRecord('projects', p.id), `Deleted ${label}`)}
          >
            Delete
          </button>
        </div>
      </div>
      <dl className={`kv ${styles.kvCompact}`}>
        <dt>Location</dt>
        <dd>
          <Value v={place} unknown="location not public" />
        </dd>
        <dt>Capacity</dt>
        <dd>
          <span className="row-wrap">
            <Value v={capacityText(p)} />
            <BasisBadge basis={p.power_basis} />
          </span>
          {p.basis_as_stated && <div className="muted xs">As stated: {p.basis_as_stated}</div>}
        </dd>
        <dt>Status</dt>
        <dd>
          <Value v={p.status} />
        </dd>
        <dt>Year / expected</dt>
        <dd>
          <Value v={p.year} />
        </dd>
        <dt>Evidence</dt>
        <dd>
          <ShowMore text={p.evidence} />
        </dd>
        <dt>Source</dt>
        <dd>
          <SourceLink url={p.source_url} />
        </dd>
      </dl>
    </li>
  )
}
