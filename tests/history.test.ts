import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@/lib/db'
import { deleteContactQuestion } from '@/lib/derive'
import {
  createChild,
  createCompany,
  createInteraction,
  deleteChild,
  deleteInteraction,
  exportData,
  getState,
  getVersion,
  importData,
  updateChild,
  updateCompany,
  updateInteraction,
} from '@/lib/repo'
import { SCHEMA_VERSION, ensureSchema, storedSchemaVersion } from '@/lib/schema'
import type { Interaction } from '@/lib/types'
import { freshDb, onPostgres, sampleFile } from './helpers'

// History of people, a logged contact's follow-on changes to its company, the
// data version and the schema check. Tests marked "two connections" hold one
// transaction open while another runs; they need a Postgres server
// (TEST_DATABASE_URL) because PGlite has a single connection and queues every
// other query behind an open transaction.

let db: Db
beforeEach(async () => {
  db = await freshDb()
  await importData(db, sampleFile(), 'merge', 'Tester')
})
afterEach(async () => {
  await db.close()
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function gate() {
  let open!: () => void
  const p = new Promise<void>((r) => (open = r))
  return { p, open }
}

async function company(id: string) {
  return (await getState(db)).companies.find((c) => c.id === id)!
}

async function activityRows() {
  return db.query<{ id: number; entity: string; entity_id: string; action: string; summary: string; detail: string | null }>(
    'select id, entity, entity_id, action, summary, detail::text as detail from activity order by id',
  )
}

const contact = (extra: Record<string, unknown> = {}) => ({
  company_id: 'C001',
  date: '2026-12-14',
  channel: 'Email',
  direction: 'Outbound',
  ...extra,
})

describe('person history (security-4)', () => {
  it('deleting a person removes their name and every recorded value from the history', async () => {
    await createChild(db, 'people', { company_id: 'C001', name: 'Private Person', title: 'Director' }, 'A')
    await updateChild(db, 'people', 'P003', { title: 'Managing Director', notes: 'lives near the site' }, 'A')
    await updateChild(db, 'people', 'P001', { title: 'CEO' }, 'A')
    const gone = await createInteraction(db, contact({ person_id: 'P003', summary: 'Wrote to Private Person' }), 'A')
    await deleteInteraction(db, gone.id, 'A')
    const kept = await createInteraction(db, contact({ person_id: 'P003', date: '2026-12-15' }), 'A')

    await deleteChild(db, 'people', 'P003', 'B')

    const rows = await activityRows()
    for (const r of rows) {
      for (const text of [r.summary, r.detail ?? '']) {
        expect(text).not.toContain('Private Person')
        expect(text).not.toContain('lives near')
        expect(text).not.toContain('Managing Director')
      }
    }
    const about = rows.filter((r) => r.entity === 'person' && r.entity_id === 'P003')
    expect(about.map((r) => r.summary)).toEqual([
      'added a person (P003)',
      expect.stringMatching(/^edited a person \(P003\): (title, notes|notes, title)$/),
      'removed a person (P003)',
    ])
    expect(about.every((r) => r.detail === null)).toBe(true)
    // The contact deleted earlier named them through its detail.
    const removedContact = rows.find((r) => r.entity === 'interaction' && r.action === 'delete')!
    expect(removedContact.detail).toBeNull()
    expect(removedContact.summary).toBe('removed logged outbound email of 2026-12-14')
    // Another person's history is untouched.
    expect(rows.some((r) => r.summary === 'edited person Executive One: title')).toBe(true)

    const exported = await exportData(db)
    expect(JSON.stringify(exported.activity)).not.toContain('Private Person')
    const s = await getState(db)
    expect(s.activity[0]).toMatchObject({ actor: 'B', action: 'delete', entity: 'person', summary: 'removed a person (P003)' })
    expect(s.interactions.find((i) => i.id === kept.id)!.person_id).toBeNull()
  })

  it('an edit of a person records which fields changed, never their values', async () => {
    await updateChild(db, 'people', 'P001', { title: 'Chief Executive Officer' }, 'A')
    await updateChild(db, 'projects', 'J001', { capacity: '25' }, 'A')
    const rows = await activityRows()
    const person = rows.find((r) => r.entity === 'person')!
    expect(JSON.parse(person.detail!)).toEqual({ fields: ['title'] })
    expect(person.summary).toBe('edited person Executive One: title')
    const project = rows.find((r) => r.entity === 'project')!
    expect(JSON.parse(project.detail!)).toEqual({ capacity: { from: '20', to: '25' } })
  })

  it('Replace redacts the person rows written before it; later rows name people again', async () => {
    await updateChild(db, 'people', 'P001', { title: 'CEO' }, 'A')
    await createChild(db, 'people', { company_id: 'C002', name: 'Private Person' }, 'A')
    const i = await createInteraction(db, contact({ person_id: 'P001' }), 'A')
    await deleteInteraction(db, i.id, 'A')

    await importData(db, await exportData(db), 'replace', 'T')

    const rows = await activityRows()
    const people = rows.filter((r) => r.entity === 'person')
    expect(people.map((r) => r.summary)).toEqual(['edited a person (P001): title', 'added a person (P003)'])
    expect(people.every((r) => r.detail === null)).toBe(true)
    expect(rows.find((r) => r.entity === 'interaction' && r.action === 'delete')!.detail).toBeNull()
    for (const r of rows) expect(`${r.summary} ${r.detail ?? ''}`).not.toMatch(/Private Person|Executive One/)
    // The people themselves are restored, and new history names them.
    expect((await getState(db)).people.map((p) => p.name)).toContain('Private Person')
    await updateChild(db, 'people', 'P003', { title: 'CFO' }, 'A')
    expect((await getState(db)).activity[0].summary).toBe('edited person Private Person: title')
  })

  it('redacts rows written before this rule and keeps their field list through a second pass', async () => {
    await db.query(
      `insert into activity(actor, action, entity, entity_id, company_id, summary, detail)
       values ('A', 'update', 'person', 'P001', 'C001', 'edited person Executive One: title', '{"title":{"from":"Chief Executive","to":"CEO"}}')`,
    )
    await deleteChild(db, 'people', 'P001', 'A')
    const first = (await activityRows()).filter((r) => r.entity_id === 'P001')
    expect(first.map((r) => [r.summary, r.detail])).toEqual([
      ['edited a person (P001): title', null],
      ['removed a person (P001)', null],
    ])
    await importData(db, sampleFile(), 'replace', 'T')
    const second = (await activityRows()).filter((r) => r.entity === 'person' && r.entity_id === 'P001')
    expect(second.map((r) => r.summary)).toEqual(['edited a person (P001): title', 'removed a person (P001)'])
  })
})

describe('next step of a logged contact (ux-3, data-3)', () => {
  it('a contact that gives a next step or a due date sets both on the company', async () => {
    await updateCompany(db, 'C001', { next_step: 'Chase for reply', next_step_due: '2026-12-01' }, 'A')
    await createInteraction(db, contact({ next_step: 'Send the Paris sample' }), 'Sam')
    let c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['Send the Paris sample', null])

    await createInteraction(db, contact({ next_step_due: '2026-12-30' }), 'Sam')
    c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['', '2026-12-30'])

    // A contact with neither leaves the company's next step alone.
    await createInteraction(db, contact({ summary: 'Short call' }), 'Sam')
    c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['', '2026-12-30'])
  })

  it('editing the contact moves the company with it while its next step is still the contact’s', async () => {
    const i = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await updateInteraction(db, i.id, { next_step_due: '2026-12-20' }, 'Kim')
    let c = await company('C001')
    expect([c.stage, c.next_step, c.next_step_due]).toEqual(['contacted', 'Chase', '2026-12-20'])
    const s = await getState(db)
    expect(s.activity[0]).toMatchObject({ actor: 'Kim', entity: 'company', summary: 'edited next step due date (from edited contact)' })
    expect(s.activity[1]).toMatchObject({ entity: 'interaction', action: 'update' })

    await updateInteraction(db, i.id, { next_step: '', next_step_due: null }, 'Kim')
    c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['', null])
  })

  it('editing the contact leaves a next step changed since alone', async () => {
    const i = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await updateCompany(db, 'C001', { next_step: 'Call the CEO' }, 'A')
    const v0 = await getVersion(db)
    await updateInteraction(db, i.id, { next_step_due: '2026-12-20' }, 'Kim')
    const c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['Call the CEO', '2026-12-16'])
    expect(await getVersion(db)).toBe(v0 + 1)
    expect((await getState(db)).activity[0]).toMatchObject({ entity: 'interaction' })
  })

  it('deleting the contact undoes its next step and its move to Contacted', async () => {
    const i = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await deleteInteraction(db, i.id, 'Kim')
    const c = await company('C001')
    expect([c.stage, c.next_step, c.next_step_due, c.contacts_count]).toEqual(['need_to_contact', '', null, 0])
    expect((await getState(db)).activity[0]).toMatchObject({
      actor: 'Kim',
      action: 'stage',
      entity: 'company',
      summary: 'moved from Contacted to Need to contact; edited next step, next step due date (from deleted contact)',
    })
  })

  it('deleting the contact keeps Contacted while another outbound contact is logged, and a next step changed since', async () => {
    const a = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await createInteraction(db, contact({ date: '2026-12-15', channel: 'Phone' }), 'Sam')
    await updateCompany(db, 'C001', { next_step: 'Send the sample', next_step_due: '2026-12-18' }, 'A')
    await deleteInteraction(db, a.id, 'Kim')
    const c = await company('C001')
    expect([c.stage, c.next_step, c.next_step_due, c.contacts_count]).toEqual(['contacted', 'Send the sample', '2026-12-18', 1])
    expect((await getState(db)).activity[0]).toMatchObject({ entity: 'interaction', action: 'delete' })
  })

  it('deleting an inbound contact, or one at a later stage, never moves the stage back', async () => {
    // C002 is in Contacted from the file, with no contact logged.
    const inbound = await createInteraction(db, contact({ company_id: 'C002', direction: 'Inbound' }), 'Sam')
    await deleteInteraction(db, inbound.id, 'Kim')
    expect((await company('C002')).stage).toBe('contacted')

    const out = await createInteraction(db, contact(), 'Sam')
    await updateCompany(db, 'C001', { stage: 'follow_up' }, 'A')
    await deleteInteraction(db, out.id, 'Kim')
    expect((await company('C001')).stage).toBe('follow_up')
  })

  it('changing a contact’s direction moves the stage as logging or deleting it would', async () => {
    const i = await createInteraction(db, contact(), 'Sam')
    await updateInteraction(db, i.id, { direction: 'Inbound' }, 'Kim')
    expect((await company('C001')).stage).toBe('need_to_contact')
    expect((await getState(db)).activity[0].summary).toBe('moved from Contacted to Need to contact (from edited contact)')
    await updateInteraction(db, i.id, { direction: 'Outbound' }, 'Kim')
    expect((await company('C001')).stage).toBe('contacted')
  })

  it('the delete confirmation says what else changes', () => {
    const what = 'contact of 14 Dec 2026 (outbound, Email)'
    const i = { direction: 'Outbound', next_step: 'Chase', next_step_due: '2026-12-16' } as Interaction
    const c = { stage: 'contacted' as const, next_step: 'Chase', next_step_due: '2026-12-16' }
    const inbound = { direction: 'Inbound', next_step: '', next_step_due: null } as Interaction
    const outbound = { ...inbound, direction: 'Outbound' } as Interaction
    expect(deleteContactQuestion(what, i, c, [inbound])).toBe(
      `Delete the ${what}? The company's next step and due date, which this contact set, are cleared. ` +
        'No other outbound contact is logged, so the company goes back to Need to contact. The count of contacts goes down by one.',
    )
    expect(deleteContactQuestion(what, i, { ...c, next_step: 'Other' }, [outbound])).toBe(
      `Delete the ${what}? The count of contacts goes down by one.`,
    )
    expect(deleteContactQuestion(what, { ...i, direction: 'Inbound' }, { ...c, next_step: '' }, [])).toBe(
      `Delete the ${what}? The count of contacts goes down by one.`,
    )
    // Another contact carries the same step and date, so it is not cleared.
    expect(deleteContactQuestion(what, i, c, [{ ...inbound, next_step: 'Chase', next_step_due: '2026-12-16' }])).toBe(
      `Delete the ${what}? No other outbound contact is logged, so the company goes back to Need to contact. ` +
        'The count of contacts goes down by one.',
    )
    // The same step with another date is a different pair.
    expect(deleteContactQuestion(what, i, c, [{ ...outbound, next_step: 'Chase', next_step_due: '2026-12-17' }])).toBe(
      `Delete the ${what}? The company's next step and due date, which this contact set, are cleared. The count of contacts goes down by one.`,
    )
  })

  it('deleting one of two contacts with the same next step keeps it while the other carries it (duplicate)', async () => {
    const a = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    const b = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    // The confirmation the drawer shows says the same as the server does.
    const s = await getState(db)
    const others = s.interactions.filter((x) => x.company_id === 'C001' && x.id !== a.id)
    expect(deleteContactQuestion('contact', a, await company('C001'), others)).toBe(
      'Delete the contact? The count of contacts goes down by one.',
    )
    await deleteInteraction(db, a.id, 'Kim')
    let c = await company('C001')
    expect([c.stage, c.next_step, c.next_step_due, c.contacts_count]).toEqual(['contacted', 'Chase', '2026-12-16', 1])
    expect((await getState(db)).activity[0]).toMatchObject({ entity: 'interaction', action: 'delete' })

    // Once the last contact carrying it goes, the next step is cleared.
    await deleteInteraction(db, b.id, 'Kim')
    c = await company('C001')
    expect([c.stage, c.next_step, c.next_step_due, c.contacts_count]).toEqual(['need_to_contact', '', null, 0])
  })

  it('the same next step from an older and a newer contact: deleting either keeps it', async () => {
    const older = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await createInteraction(db, contact({ date: '2026-12-15', direction: 'Inbound', next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await deleteInteraction(db, older.id, 'Kim')
    const c = await company('C001')
    // The inbound contact still carries the step; no outbound is left, so the
    // stage goes back.
    expect([c.stage, c.next_step, c.next_step_due]).toEqual(['need_to_contact', 'Chase', '2026-12-16'])
  })

  it('editing an earlier contact that carries the same next step as a later one leaves the company alone', async () => {
    const a = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    const b = await createInteraction(db, contact({ next_step: 'Chase', next_step_due: '2026-12-16' }), 'Sam')
    await updateInteraction(db, a.id, { next_step_due: '2026-12-20' }, 'Kim')
    let c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['Chase', '2026-12-16'])
    expect((await getState(db)).activity[0]).toMatchObject({ entity: 'interaction', action: 'update' })

    // The later contact set the pair, so editing it moves the company.
    await updateInteraction(db, b.id, { next_step_due: '2026-12-22' }, 'Kim')
    c = await company('C001')
    expect([c.next_step, c.next_step_due]).toEqual(['Chase', '2026-12-22'])
    expect((await getState(db)).activity[0]).toMatchObject({ entity: 'company', summary: 'edited next step due date (from edited contact)' })
  })
})

describe('company row lock (data-4), two connections', () => {
  it.skipIf(!onPostgres)('a contact logged while a teammate moves the company never undoes the move', async () => {
    const release = gate()
    const moved = gate()
    const teammate = db.tx(async (tx) => {
      await updateCompany(tx, 'C001', { stage: 'meeting_booked' }, 'Bea')
      moved.open()
      await release.p
    })
    try {
      await moved.p
      const logging = createInteraction(db, contact(), 'Al')
      await sleep(250)
      release.open()
      await Promise.all([teammate, logging])
    } finally {
      release.open()
    }
    expect((await company('C001')).stage).toBe('meeting_booked')
    expect((await getState(db)).activity.some((a) => a.summary.includes('from logged contact'))).toBe(false)
  })

  it.skipIf(!onPostgres)('a contact deleted while a teammate moves the company never moves it back', async () => {
    const i = await createInteraction(db, contact(), 'Al')
    const release = gate()
    const moved = gate()
    const teammate = db.tx(async (tx) => {
      await updateCompany(tx, 'C001', { stage: 'meeting_booked' }, 'Bea')
      moved.open()
      await release.p
    })
    try {
      await moved.p
      const deleting = deleteInteraction(db, i.id, 'Al')
      await sleep(250)
      release.open()
      await Promise.all([teammate, deleting])
    } finally {
      release.open()
    }
    expect((await company('C001')).stage).toBe('meeting_booked')
  })
})

describe('person delete and Replace (R2)', () => {
  it('a person delete takes the people lock, which every import holds, before it touches a row', async () => {
    const log: string[] = []
    await deleteChild(recording(db, log), 'people', 'P001', 'A')
    const first = log.findIndex((q) => /^select pg_advisory_xact_lock/.test(q))
    const del = log.findIndex((q) => /^delete from people/.test(q))
    expect(first).toBeGreaterThanOrEqual(0)
    expect(first).toBeLessThan(del)
    // Other deletes take no table lock.
    const other: string[] = []
    await deleteChild(recording(db, other), 'projects', 'J001', 'A')
    expect(other.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(false)
  })

  it.skipIf(!onPostgres)('a person deleted while a Replace restore runs waits for it instead of deadlocking, two connections', async () => {
    // A contact at another company is first in the table, so Replace stops
    // at it after it has redacted the person rows of the history.
    await createInteraction(db, contact({ company_id: 'C002' }), 'A')
    const p = await createChild(db, 'people', { company_id: 'C001', name: 'Erase Me' }, 'A')
    await updateChild(db, 'people', String(p.id), { title: 'Director' }, 'A')
    await createInteraction(db, contact({ person_id: String(p.id) }), 'A')
    const backup = await exportData(db)
    const release = gate()
    const held = gate()
    const holder = db.tx(async (tx) => {
      await tx.query(`select * from interactions where company_id = 'C002' for update`)
      held.open()
      await release.p
    })
    const results: Record<string, string> = {}
    const outcome = (key: string) => [
      () => (results[key] = 'ok'),
      (e: { code?: string; message?: string }) => (results[key] = `failed ${e.code ?? ''} ${e.message ?? ''}`),
    ] as const
    try {
      await held.p
      const replace = importData(db, backup, 'replace', 'R').then(...outcome('replace'))
      await sleep(400)
      const del = deleteChild(db, 'people', String(p.id), 'D').then(...outcome('del'))
      await sleep(400)
      release.open()
      await holder
      await Promise.all([replace, del])
    } finally {
      release.open()
    }
    expect(results).toEqual({ replace: 'ok', del: 'ok' })
    // The delete ran after the restore: the person is gone and named nowhere.
    const s = await getState(db)
    expect(s.people.some((x) => x.id === p.id)).toBe(false)
    for (const r of await activityRows()) expect(`${r.summary} ${r.detail ?? ''}`).not.toContain('Erase Me')
  })
})

describe('data version (data-6)', () => {
  it('is a counter in meta that each write transaction moves on once', async () => {
    await db.query(`update meta set value = '1000' where key = 'data_version'`)
    expect(await getVersion(db)).toBe(1000)
    await updateCompany(db, 'C001', { owner: 'A' }, 'A')
    expect(await getVersion(db)).toBe(1001)
    // Two activity rows, one transaction.
    await createInteraction(db, contact({ next_step: 'Chase' }), 'A')
    expect(await getVersion(db)).toBe(1002)
    // A refused write and a write that changes nothing leave it alone.
    await expect(createCompany(db, { name: 'Alpha Data Centres' }, 'A')).rejects.toMatchObject({ status: 409 })
    await updateCompany(db, 'C001', { owner: 'A' }, 'A')
    expect(await getVersion(db)).toBe(1002)
    expect((await getState(db)).version).toBe(1002)
  })

  it('never falls below the highest activity id, the version before the counter', async () => {
    const maxId = async () => (await db.query<{ m: number }>('select max(id)::int as m from activity'))[0].m
    await db.query(`delete from meta where key = 'data_version'`)
    expect(await getVersion(db)).toBe(await maxId())
    await updateCompany(db, 'C001', { owner: 'A' }, 'A')
    expect(await getVersion(db)).toBe(await maxId())
    await db.query(`update meta set value = '0' where key = 'data_version'`)
    await updateCompany(db, 'C001', { owner: 'B' }, 'A')
    expect(await getVersion(db)).toBe(await maxId())
  })

  it.skipIf(!onPostgres)('follows commit order, two connections: a write that commits later always shows a higher version', async () => {
    const release = gate()
    const written = gate()
    // T1 writes and stays open; T2 starts after it and must commit after it.
    const t1 = db.tx(async (tx) => {
      await updateCompany(tx, 'C002', { owner: 'Ann' }, 'Ann')
      written.open()
      await release.p
    })
    let t2Done = false
    let mid!: Awaited<ReturnType<typeof getState>>
    try {
      await written.p
      const t2 = updateCompany(db, 'C001', { owner: 'Bob' }, 'Bob').then(() => {
        t2Done = true
      })
      await sleep(300)
      expect(t2Done).toBe(false)
      // A client loading now holds neither change, and the version says so.
      mid = await getState(db)
      expect(mid.companies.map((c) => c.owner)).toEqual(['', ''])
      release.open()
      await Promise.all([t1, t2])
    } finally {
      release.open()
    }
    expect(await getVersion(db)).toBeGreaterThan(mid.version)
    const end = await getState(db)
    expect(end.companies.map((c) => [c.id, c.owner])).toEqual([
      ['C001', 'Bob'],
      ['C002', 'Ann'],
    ])
    expect(end.version).toBe(await getVersion(db))
  })
})

// Records every statement, and can fail chosen ones.
function recording(inner: Db, log: string[], fail?: (sql: string) => unknown): Db {
  const wrap = (d: Db): Db => ({
    kind: d.kind,
    async query<T>(text: string, params?: unknown[]) {
      log.push(text)
      const err = fail?.(text)
      if (err) throw err
      return d.query<T>(text, params)
    },
    tx: <T,>(fn: (x: Db) => Promise<T>) => d.tx((x) => fn(wrap(x))),
    close: () => d.close(),
  })
  return wrap(inner)
}

const DDL = /\b(create|alter|drop)\b/i
const attempts = (log: string[]) => log.filter((q) => q.includes('pg_advisory_xact_lock(724501)')).length
// Fails the first DDL statement of each attempt with the given codes, in turn.
const failWith = (codes: string[]) => {
  let n = 0
  return (q: string) =>
    /^create table if not exists meta/i.test(q) && n < codes.length ? Object.assign(new Error('simulated'), { code: codes[n++] }) : undefined
}

describe('schema check (data-7)', () => {
  it('runs no DDL when the stored schema version is current', async () => {
    const log: string[] = []
    await ensureSchema(recording(db, log))
    expect(log.some((q) => DDL.test(q) || /\b(insert|update)\b/i.test(q))).toBe(false)
    expect(log.length).toBeLessThanOrEqual(2)
  })

  it('creates everything on a new database that has no meta table yet', async () => {
    const empty = await freshDb({ schema: false })
    try {
      expect(await storedSchemaVersion(empty)).toBeNull()
      await ensureSchema(empty)
      expect(await storedSchemaVersion(empty)).toBe(SCHEMA_VERSION)
      expect(await getVersion(empty)).toBe(0)
      await importData(empty, sampleFile(), 'merge', 'T')
      expect(await getVersion(empty)).toBeGreaterThan(0)
    } finally {
      await empty.close()
    }
  })

  it('upgrades an older schema once and starts the data version at the highest activity id', async () => {
    await updateCompany(db, 'C001', { owner: 'A' }, 'A')
    await db.query(`update meta set value = '1' where key = 'schema_version'`)
    await db.query(`delete from meta where key = 'data_version'`)
    const [{ m }] = await db.query<{ m: number }>('select max(id)::int as m from activity')
    const log: string[] = []
    await ensureSchema(recording(db, log))
    expect(log.some((q) => /^create table if not exists companies/i.test(q))).toBe(true)
    expect(await storedSchemaVersion(db)).toBe(SCHEMA_VERSION)
    expect((await db.query<{ value: string }>(`select value from meta where key = 'data_version'`))[0].value).toBe(String(m))
    const again: string[] = []
    await ensureSchema(recording(db, again))
    expect(again.some((q) => DDL.test(q))).toBe(false)
  })

  it('runs no DDL and keeps the version when the stored schema is newer than the code (R3)', async () => {
    const ahead = String(Number(SCHEMA_VERSION) + 1)
    await db.query(`update meta set value = $1 where key = 'schema_version'`, [ahead])
    const log: string[] = []
    await ensureSchema(recording(db, log))
    expect(log.some((q) => DDL.test(q) || /\b(insert|update)\b/i.test(q))).toBe(false)
    expect(attempts(log)).toBe(0)
    expect(await storedSchemaVersion(db)).toBe(ahead)
    // Two digits compare as numbers, not as text ('10' is newer than '2').
    await db.query(`update meta set value = '10' where key = 'schema_version'`)
    const ten: string[] = []
    await ensureSchema(recording(db, ten))
    expect(ten.some((q) => DDL.test(q))).toBe(false)
    expect(await storedSchemaVersion(db)).toBe('10')
  })

  it('a cold start that finds a newer version once it holds the schema lock runs no DDL (R3)', async () => {
    // The first read, outside the lock, still sees an old version; by the time
    // the lock is held a newer build has upgraded the database.
    const ahead = String(Number(SCHEMA_VERSION) + 1)
    await db.query(`update meta set value = $1 where key = 'schema_version'`, [ahead])
    const log: string[] = []
    const inner = recording(db, log)
    const stale: Db = {
      ...inner,
      query: <T,>(text: string, params?: unknown[]) =>
        /^select value from meta where key = 'schema_version'/.test(text)
          ? Promise.resolve([{ value: '1' }] as T[])
          : inner.query<T>(text, params),
    }
    await ensureSchema(stale)
    expect(attempts(log)).toBe(1)
    expect(log.some((q) => DDL.test(q))).toBe(false)
    expect(await storedSchemaVersion(db)).toBe(ahead)
  })

  it('treats a stored version that is not a whole number as out of date', async () => {
    await db.query(`update meta set value = 'x' where key = 'schema_version'`)
    await ensureSchema(db)
    expect(await storedSchemaVersion(db)).toBe(SCHEMA_VERSION)
  })

  it('retries the DDL once after a deadlock or a lock timeout, then gives up', async () => {
    await db.query(`update meta set value = '1' where key = 'schema_version'`)
    const once: string[] = []
    await ensureSchema(recording(db, once, failWith(['40P01'])))
    expect(attempts(once)).toBe(2)
    expect(await storedSchemaVersion(db)).toBe(SCHEMA_VERSION)

    await db.query(`update meta set value = '1' where key = 'schema_version'`)
    const twice: string[] = []
    await expect(ensureSchema(recording(db, twice, failWith(['55P03', '55P03'])))).rejects.toMatchObject({ code: '55P03' })
    expect(attempts(twice)).toBe(2)
    expect(await storedSchemaVersion(db)).toBe('1')

    const other: string[] = []
    await expect(ensureSchema(recording(db, other, failWith(['42501'])))).rejects.toMatchObject({ code: '42501' })
    expect(attempts(other)).toBe(1)
  })

  it.skipIf(!onPostgres)('a cold start does not queue behind an open write, two connections', async () => {
    const release = gate()
    const holding = gate()
    // Mirrors the start of a Replace import, left open.
    const writer = db.tx(async (tx) => {
      await tx.query(`insert into people (id, company_id, name) values ('P900', 'C001', 'Held Open')`)
      await tx.query('delete from interactions')
      holding.open()
      await release.p
    })
    try {
      await holding.p
      let t0 = Date.now()
      await ensureSchema(db)
      expect(Date.now() - t0).toBeLessThan(1000)

      // When DDL must run, it gives up after the lock timeout instead of
      // waiting for the writer.
      await db.query(`update meta set value = '1' where key = 'schema_version'`)
      t0 = Date.now()
      await expect(ensureSchema(db, { lockTimeout: '200ms' })).rejects.toMatchObject({ code: '55P03' })
      expect(Date.now() - t0).toBeLessThan(3000)
    } finally {
      release.open()
      await writer
    }
    await ensureSchema(db)
    expect(await storedSchemaVersion(db)).toBe(SCHEMA_VERSION)
  })
})
