'use client'

import { hostOf } from '@/lib/derive'
import type { Source } from '@/lib/types'
import { SourceLink, Value } from '../ui'
import { RecordForm, SectionHead, changedFields, trimAll, useConfirmDelete, useInlineForm, useRun } from './shared'
import type { FieldSpec } from './shared'
import type { TabProps } from './types'
import styles from './drawer.module.css'

const FIELDS: FieldSpec[] = [
  { key: 'title', label: 'Title', wide: true },
  { key: 'publisher', label: 'Publisher' },
  { key: 'date', label: 'Date', placeholder: 'For example 2026-11-30' },
  { key: 'type', label: 'Type', placeholder: 'For example annual report' },
  { key: 'url', label: 'URL', kind: 'url' },
]
const EMPTY: Record<string, string> = { title: '', publisher: '', date: '', type: '', url: '' }

function sourceValues(s: Source): Record<string, string> {
  return { title: s.title, publisher: s.publisher, date: s.date, type: s.type, url: s.url }
}


const needTitleOrUrl = (v: Record<string, string>) => (v.title.trim() || v.url.trim() ? null : 'Give a title or a URL.')

export default function SourcesTab({ company, idx, actions }: TabProps) {
  const run = useRun()
  const { open: adding, setOpen: setAdding, triggerRef: addRef } = useInlineForm()
  const sources = idx.sources.get(company.id) ?? []

  return (
    <section className={styles.section} aria-labelledby={`drawer-${company.id}-sources`}>
      <SectionHead id={`drawer-${company.id}-sources`} title="Sources" count={sources.length}>
        {!adding && (
          <button ref={addRef} type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
            Add source
          </button>
        )}
      </SectionHead>

      {adding && (
        <RecordForm
          label="Add source"
          fields={FIELDS}
          initial={EMPTY}
          submitLabel="Add source"
          autoFocus
          validate={needTitleOrUrl}
          note="Give a title or a URL, or both."
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            const r = await run(() => actions.createRecord('sources', { company_id: company.id, ...trimAll(v) }), 'Source added')
            if (r.ok) setAdding(false)
            return r.ok
          }}
        />
      )}

      {sources.length === 0 ? (
        <div className="empty">No sources recorded for this company.</div>
      ) : (
        <ul className={styles.list}>
          {sources.map((s) => (
            <SourceItem key={s.id} item={s} actions={actions} />
          ))}
        </ul>
      )}
    </section>
  )
}

function SourceItem({ item: s, actions }: { item: Source; actions: TabProps['actions'] }) {
  const run = useRun()
  const confirmDelete = useConfirmDelete()
  const { open: editing, setOpen: setEditing, triggerRef: editRef } = useInlineForm()
  const label = s.title || (s.url ? hostOf(s.url) : s.id)

  if (editing) {
    return (
      <li>
        <RecordForm
          label={`Edit source ${label}`}
          fields={FIELDS}
          initial={sourceValues(s)}
          submitLabel="Save"
          autoFocus
          validate={needTitleOrUrl}
          onCancel={() => setEditing(false)}
          onSubmit={async (v, base) => {
            const patch = changedFields(base, v)
            if (!Object.keys(patch).length) {
              setEditing(false)
              return true
            }
            const r = await run(() => actions.updateRecord('sources', s.id, trimAll(patch)), 'Source saved')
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
        <div className={styles.itemTitle}>{s.title || <Value v="" unknown="untitled" />}</div>
        <div className={styles.itemActions}>
          <button ref={editRef} type="button" className="btn btn-sm" onClick={() => setEditing(true)} aria-label={`Edit source ${label}`}>
            Edit
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            aria-label={`Delete source ${label}`}
            onClick={() => void confirmDelete(`Delete the source ${label}?`, () => actions.deleteRecord('sources', s.id), 'Source deleted')}
          >
            Delete
          </button>
        </div>
      </div>
      <dl className={`kv ${styles.kvCompact}`}>
        <dt>Publisher</dt>
        <dd>
          <Value v={s.publisher} unknown="not recorded" />
        </dd>
        <dt>Date</dt>
        <dd>
          <Value v={s.date} unknown="not recorded" />
        </dd>
        <dt>Type</dt>
        <dd>
          <Value v={s.type} unknown="not recorded" />
        </dd>
        <dt>Link</dt>
        <dd>
          <SourceLink url={s.url} missing="no link" />
        </dd>
      </dl>
    </li>
  )
}
