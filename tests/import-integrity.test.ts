import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db, TxOptions } from '@/lib/db'
import {
  HttpError,
  createChild,
  createCompany,
  createInteraction,
  deleteChild,
  deleteCompany,
  deleteInteraction,
  exportData,
  getState,
  importData,
  importResearch,
  updateChild,
} from '@/lib/repo'
import { ensureSchema } from '@/lib/schema'
import { freshDb, onPostgres, sampleFile } from './helpers'

// Import and backup integrity (docs/decisions/2026-12-14-import-integrity-follow-up.md):
// Replace erases every person it removes from the history, even one edited
// while it runs; a backup is one snapshot; deleted ids stay deleted on Merge;
// ids are at most 7 digits on import and never overflow; marks are set for
// data written before them; a project's figure moves with its basis. Tests
// marked "two connections" need a Postgres server (TEST_DATABASE_URL).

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

// A database whose transactions stop after (or before) the first query that
// `at` matches, until release() is called. `reached` resolves when one gets
// there; `ran` once any query of it has completed.
function pausing(inner: Db, at: (sql: string) => boolean, when: 'before' | 'after') {
  const reached = gate()
  const release = gate()
  const ran = gate()
  let paused = false
  const wrap = (d: Db): Db => ({
    kind: d.kind,
    async query<T>(text: string, params?: unknown[]) {
      const hit = !paused && at(text)
      if (hit) paused = true
      if (hit && when === 'before') {
        reached.open()
        await release.p
      }
      const rows = await d.query<T>(text, params)
      ran.open()
      if (hit && when === 'after') {
        reached.open()
        await release.p
      }
      return rows
    },
    tx: <T,>(fn: (x: Db) => Promise<T>, opts?: TxOptions) => d.tx((x) => fn(wrap(x)), opts),
    close: () => d.close(),
  })
  return { db: wrap(inner), reached: reached.p, ran: ran.p, release: release.open }
}

const activity = () =>
  db.query<{ id: number; entity: string; summary: string; detail: string | null }>(
    'select id, entity, summary, detail::text as detail from activity order by id',
  )
const mentions = async (text: string) => (await activity()).filter((r) => `${r.summary} ${r.detail ?? ''}`.includes(text))
// Rows whose detail still names a person by id (a deleted contact keeps a copy
// of itself there).
const detailNames = async (pid: string) => (await activity()).filter((r) => (r.detail ?? '').includes(`"${pid}"`))

describe('Replace erases people edited while it runs (two connections)', () => {
  // A backup without "Erase Me", a person added after it, and a contact at
  // another developer that a test can hold to stop Replace at its first delete.
  async function setUp() {
    const backup = await exportData(db)
    await createInteraction(db, { company_id: 'C002', date: '2026-12-14', channel: 'Email', direction: 'Outbound' }, 'A')
    const p = await createChild(db, 'people', { company_id: 'C001', name: 'Erase Me' }, 'A')
    return { backup, pid: String(p.id) }
  }

  // Holds the contact at C002, so Replace stops at "delete from interactions".
  async function holdContact() {
    const release = gate()
    const held = gate()
    const holder = db.tx(async (tx) => {
      await tx.query(`select * from interactions where company_id = 'C002' for update`)
      held.open()
      await release.p
    })
    await held.p
    return { release: release.open, holder }
  }

  it.skipIf(!onPostgres)('an edit of a person committed while Replace waits is erased too', async () => {
    const { backup, pid } = await setUp()
    const hold = await holdContact()
    const replace = importData(db, backup, 'replace', 'R')
    await sleep(300)
    await updateChild(db, 'people', pid, { title: 'Director' }, 'T')
    hold.release()
    await hold.holder
    await replace
    expect((await getState(db)).people.some((x) => x.id === pid)).toBe(false)
    expect(await mentions('Erase Me')).toEqual([])
    expect((await activity()).some((r) => r.summary === `edited a person (${pid}): title`)).toBe(true)
  })

  it.skipIf(!onPostgres)('a contact with a person deleted while Replace waits loses its detail', async () => {
    const { backup, pid } = await setUp()
    const contact = await createInteraction(
      db,
      { company_id: 'C001', person_id: pid, date: '2026-12-14', channel: 'Phone', direction: 'Outbound', summary: 'Spoke to Erase Me' },
      'A',
    )
    const hold = await holdContact()
    const replace = importData(db, backup, 'replace', 'R')
    await sleep(300)
    await deleteInteraction(db, contact.id, 'T')
    hold.release()
    await hold.holder
    await replace
    expect(await mentions('Erase Me')).toEqual([])
    expect(await detailNames(pid)).toEqual([])
  })

  it.skipIf(!onPostgres)('an edit of a person still open when Replace reaches the people is erased once it commits', async () => {
    const { backup, pid } = await setUp()
    const edit = pausing(db, (q) => q.startsWith('insert into activity'), 'after')
    const editing = updateChild(edit.db, 'people', pid, { title: 'Director' }, 'T')
    await edit.reached
    const replace = importData(db, backup, 'replace', 'R')
    // Replace waits at the person's row until the edit commits.
    await sleep(400)
    edit.release()
    await editing
    await replace
    expect((await getState(db)).people.some((x) => x.id === pid)).toBe(false)
    expect(await mentions('Erase Me')).toEqual([])
  })

  it.skipIf(!onPostgres)('a contact delete still open when Replace reaches the contacts loses its detail once it commits', async () => {
    const { backup, pid } = await setUp()
    const contact = await createInteraction(
      db,
      { company_id: 'C001', person_id: pid, date: '2026-12-14', channel: 'Phone', direction: 'Outbound', summary: 'Spoke to Erase Me' },
      'A',
    )
    const del = pausing(db, (q) => q.startsWith('insert into activity'), 'after')
    const deleting = deleteInteraction(del.db, contact.id, 'T')
    await del.reached
    const replace = importData(db, backup, 'replace', 'R')
    await sleep(400)
    del.release()
    await deleting
    await replace
    expect(await mentions('Erase Me')).toEqual([])
    expect(await detailNames(pid)).toEqual([])
  })

  it('names nobody it removed, on one connection too', async () => {
    const { backup, pid } = await setUp()
    await updateChild(db, 'people', pid, { title: 'Director' }, 'T')
    await importData(db, backup, 'replace', 'R')
    expect(await mentions('Erase Me')).toEqual([])
    expect(await mentions('Executive One')).toEqual([])
  })
})

describe('a backup is one snapshot', () => {
  it.skipIf(!onPostgres)('a backup taken while a developer and its person are added can be restored (two connections)', async () => {
    const slow = pausing(db, (q) => q.startsWith('select * from people'), 'before')
    const exporting = exportData(slow.db)
    await slow.reached
    await slow.ran
    const c = await createCompany(db, { name: 'Gamma Grid' }, 'A')
    await createChild(db, 'people', { company_id: c.id, name: 'Gamma Lead' }, 'A')
    slow.release()
    const backup = await exporting
    // Neither, or both: here neither, as the snapshot came first.
    expect(backup.companies.some((x) => x.id === c.id)).toBe(false)
    expect(backup.people.some((x) => x.company_id === c.id)).toBe(false)
    await expect(importData(db, backup, 'replace', 'A')).resolves.toMatchObject({ mode: 'replace' })
  })

  it.skipIf(!onPostgres)('the dashboard state never lists a person without their developer (two connections)', async () => {
    const slow = pausing(db, (q) => q.startsWith('select * from people'), 'before')
    const reading = getState(slow.db)
    await slow.reached
    await slow.ran
    const c = await createCompany(db, { name: 'Gamma Grid' }, 'A')
    await createChild(db, 'people', { company_id: c.id, name: 'Gamma Lead' }, 'A')
    slow.release()
    const s = await reading
    const ids = new Set(s.companies.map((x) => x.id))
    expect(s.people.every((p) => ids.has(p.company_id))).toBe(true)
    expect(s.activity.some((a) => a.company_id === c.id)).toBe(false)
    expect((await getState(db)).version).toBeGreaterThan(s.version)
  })

  it('reads in a read-only transaction', async () => {
    await expect(db.tx((tx) => tx.query(`insert into meta(key, value) values ('x', 'y')`), { snapshot: true })).rejects.toThrow(
      /read-only/,
    )
    expect(await db.query(`select 1 from meta where key = 'x'`)).toEqual([])
  })
})

describe('deleted ids stay deleted on import', () => {
  it('a deleted person is not added back by Merge of the starting file', async () => {
    await deleteChild(db, 'people', 'P001', 'A')
    const res = await importData(db, sampleFile(), 'merge', 'A')
    expect((await getState(db)).people.map((p) => p.id)).toEqual(['P002'])
    expect(res.counts.people).toEqual({ inserted: 0, updated: 0, unchanged: 1 })
    expect(res.skipped).toContain('1 person deleted here earlier (P001): Merge does not add it back')
    // The report names the person by id only, here and in the history.
    expect(await mentions('Executive One')).toEqual([])
  })

  it('a deleted person is not added back under a new id, by Merge or by a research file', async () => {
    await deleteChild(db, 'people', 'P001', 'A')
    const f = sampleFile()
    f.people.push({ id: 'P050', company_id: 'C001', name: 'EXECUTIVE  one' } as never, { id: 'P051', company_id: 'C001', name: 'Someone Else' } as never)
    const res = await importData(db, f, 'merge', 'A')
    expect(res.skipped).toContain('2 people deleted here earlier (P001, P050): Merge does not add them back')
    expect((await getState(db)).people.map((p) => p.id).sort()).toEqual(['P002', 'P051'])
    const r = await importResearch(
      db,
      [{ company: 'Alpha Data Centres', leadership: [{ name: 'Executive One', title: 'CEO' }, { name: 'New Director', title: 'Director' }] }],
      'A',
    )
    expect(r.skipped_deleted).toBe(1)
    expect(r.added.people).toBe(1)
    const names = (await getState(db)).people.map((p) => p.name)
    expect(names).not.toContain('Executive One')
    expect(names).toContain('New Director')
  })

  it('a person of the same name at another developer is still added', async () => {
    await deleteChild(db, 'people', 'P001', 'A')
    const r = await importResearch(db, [{ company: 'Beta Campus', leadership: [{ name: 'Executive One', title: 'CEO' }] }], 'A')
    expect(r.skipped_deleted).toBe(0)
    expect(r.added.people).toBe(1)
  })

  it('keeps no name of a deleted person', async () => {
    await deleteChild(db, 'people', 'P001', 'A')
    const rows = await db.query<{ row: string }>(`select row_to_json(r)::text as row from removed_ids r`)
    expect(rows).toHaveLength(1)
    expect(rows[0].row).toMatch(/"id":"P001","company_id":"C001","person_key":"[0-9a-f]{64}"/)
    expect(rows[0].row.toLowerCase()).not.toMatch(/executive/)
  })

  it('a removed developer and everything under it is not added back by Merge', async () => {
    await deleteCompany(db, 'C002', { confirm: 'Beta Campus' }, 'A')
    const res = await importData(db, sampleFile(), 'merge', 'A')
    const s = await getState(db)
    expect(s.companies.map((c) => c.id)).toEqual(['C001'])
    expect(s.people.map((p) => p.id)).toEqual(['P001'])
    expect(res.counts.companies).toEqual({ inserted: 0, updated: 0, unchanged: 1 })
    expect(res.skipped).toContain('1 developer removed here earlier, with 1 row under it in the file (C002 Beta Campus): Merge does not add them back')
  })

  it('a deleted project is not added back by Merge', async () => {
    await deleteChild(db, 'projects', 'J002', 'A')
    const res = await importData(db, sampleFile(), 'merge', 'A')
    expect((await getState(db)).projects.map((p) => p.id)).toEqual(['J001'])
    expect(res.skipped).toContain('1 project deleted here earlier (J002): Merge does not add it back')
  })

  it('Replace restores what its file holds, and Merge then treats it as any other row', async () => {
    const backup = await exportData(db)
    await deleteChild(db, 'people', 'P001', 'A')
    await deleteCompany(db, 'C002', { confirm: 'Beta Campus' }, 'A')
    await importData(db, backup, 'replace', 'A')
    expect((await getState(db)).people.map((p) => p.id)).toEqual(['P001', 'P002'])
    expect(await db.query(`select id from removed_ids`)).toEqual([])
    const res = await importData(db, sampleFile(), 'merge', 'A')
    expect(res.skipped).toEqual([])
    expect(res.counts.people).toEqual({ inserted: 0, updated: 0, unchanged: 2 })
  })
})

describe('id numbers', () => {
  const refused = async (f: unknown) => {
    const e = await importData(db, f, 'merge', 'A').catch((x: unknown) => x)
    expect(e).toBeInstanceOf(HttpError)
    return e as HttpError
  }

  it('an id of more than 7 digits is refused with the row named, and nothing changes', async () => {
    const f = sampleFile()
    f.companies.push({ id: 'C2147483646', name: 'Typo Id Ltd', status: 'Not contacted', segment: '', markets: '' } as never)
    const e = await refused(f)
    expect(e.status).toBe(400)
    expect(e.message).toContain('companies.2.id: "C2147483646" is not an id: use C and 3 to 7 digits, such as C012')
    const g = sampleFile()
    g.people.push({ id: 'P99999999999', company_id: 'C001', name: 'Big Id' } as never)
    const e2 = await refused(g)
    expect(e2.status).toBe(400)
    expect(e2.message).toContain('"P99999999999" is not an id')
    expect((await createCompany(db, { name: 'Brand New Dev' }, 'A')).id).toBe('C003')
  })

  it('a logged contact id beyond 9 digits is refused, not a server error', async () => {
    const backup = await exportData(db)
    const f = { ...backup, interactions: [{ id: 3_000_000_000, company_id: 'C001', person_id: null, date: '2026-12-14', channel: 'Email', direction: 'Outbound' }] }
    const e = await importData(db, f, 'replace', 'A').catch((x: unknown) => x)
    expect(e).toBeInstanceOf(HttpError)
    expect((e as HttpError).status).toBe(400)
    expect((e as HttpError).message).toContain('interactions.0.id: 3000000000 is not a logged contact id')
  })

  it('a 7-digit id works, and ids after it keep counting without overflow', async () => {
    const f = sampleFile()
    f.companies.push({ id: 'C9999999', name: 'Top Id Ltd' } as never)
    await importData(db, f, 'merge', 'A')
    expect((await createCompany(db, { name: 'Brand New Dev' }, 'A')).id).toBe('C10000000')
    await deleteCompany(db, 'C9999999', { confirm: 'Top Id Ltd' }, 'A')
    expect((await createCompany(db, { name: 'Another Dev' }, 'A')).id).toBe('C10000001')
    const r = await importResearch(db, [{ company: 'Research Dev' }], 'A')
    expect(r.companies.created).toEqual(['C10000002'])
  })

  it('an id beyond the int range already stored does not stop new ids', async () => {
    // As an import before the 7-digit limit could have left it.
    await db.query(`insert into companies(id, name) values ('C99999999999', 'Old Typo')`)
    expect((await createCompany(db, { name: 'Brand New Dev' }, 'A')).id).toBe('C100000000000')
    expect((await createChild(db, 'people', { company_id: 'C001', name: 'Third Person' }, 'A')).id).toBe('P003')
  })
})

describe('id marks for data written before them', () => {
  // As an older build left the data: rows, no marks, schema version 3.
  async function olderBuild() {
    await db.query(`delete from meta where key like 'next_id:%'`)
    await db.query(`update meta set value = '3' where key = 'schema_version'`)
  }

  it('the schema step sets every mark from the stored ids', async () => {
    await olderBuild()
    await ensureSchema(db)
    const marks = await db.query<{ key: string; value: string }>(`select key, value from meta where key like 'next_id:%' order by key`)
    expect(marks).toEqual([
      { key: 'next_id:companies', value: '3' },
      { key: 'next_id:people', value: '3' },
      { key: 'next_id:projects', value: '3' },
      { key: 'next_id:software', value: '2' },
      { key: 'next_id:sources', value: '2' },
    ])
  })

  it('a top id deleted before anything new is added is not given out again', async () => {
    await olderBuild()
    await ensureSchema(db)
    await deleteCompany(db, 'C002', { confirm: 'Beta Campus' }, 'A')
    const c = await createCompany(db, { name: 'Unrelated New Dev' }, 'A')
    expect(c.id).toBe('C003')
    const s = await getState(db)
    expect(s.activity.filter((a) => a.company_id === c.id).map((a) => a.summary)).toEqual(['added Unrelated New Dev'])
  })

  it('never lowers a mark that is already higher', async () => {
    await createCompany(db, { name: 'Third Dev' }, 'A')
    await deleteCompany(db, 'C003', { confirm: 'Third Dev' }, 'A')
    await db.query(`update meta set value = '3' where key = 'schema_version'`)
    await ensureSchema(db)
    expect(await db.query(`select value from meta where key = 'next_id:companies'`)).toEqual([{ value: '4' }])
  })
})

describe("Merge keeps a project's figure with its basis", () => {
  beforeEach(async () => {
    await updateChild(db, 'projects', 'J001', { evidence: 'Annual report', source_url: 'https://alpha.example/ar' }, 'A')
  })
  const j001 = async () => {
    const j = (await getState(db)).projects.find((p) => p.id === 'J001')!
    const { capacity, power_basis, basis_as_stated, status, year, evidence, source_url } = j
    return { capacity, power_basis, basis_as_stated, status, year, evidence, source_url }
  }

  it('a new capacity with a blank basis is written with its own basis, not public, and its own evidence', async () => {
    const f = sampleFile()
    f.projects[0] = { ...f.projects[0], capacity: '45', power_basis: '' }
    await importData(db, f, 'merge', 'A')
    expect(await j001()).toEqual({
      capacity: '45',
      power_basis: 'not public',
      basis_as_stated: '',
      status: 'operational',
      year: '2021',
      evidence: '',
      source_url: '',
    })
  })

  it('a new basis with a blank capacity does not relabel the old figure', async () => {
    const f = sampleFile()
    f.projects[0] = { ...f.projects[0], capacity: '', power_basis: 'MVA' }
    await importData(db, f, 'merge', 'A')
    expect(await j001()).toMatchObject({ capacity: '', power_basis: 'MVA', evidence: '' })
  })

  it('a row that gives no figure field leaves the figure alone, and other fields still merge', async () => {
    const f = sampleFile()
    const { capacity, power_basis, status, year, ...rest } = f.projects[0]
    void capacity
    void power_basis
    void status
    void year
    f.projects[0] = { ...rest, city: 'Saint-Denis' } as never
    const res = await importData(db, f, 'merge', 'A')
    expect(await j001()).toEqual({
      capacity: '20',
      power_basis: 'IT MW',
      basis_as_stated: '',
      status: 'operational',
      year: '2021',
      evidence: 'Annual report',
      source_url: 'https://alpha.example/ar',
    })
    expect((await getState(db)).projects.find((p) => p.id === 'J001')?.city).toBe('Saint-Denis')
    expect(res.counts.projects).toEqual({ inserted: 0, updated: 1, unchanged: 1 })
  })

  it('the same figure from the file with its evidence changes nothing', async () => {
    const f = sampleFile()
    f.projects[0] = { ...f.projects[0], evidence: 'Annual report', source_url: 'https://alpha.example/ar' } as never
    const res = await importData(db, f, 'merge', 'A')
    expect(res.counts.projects).toEqual({ inserted: 0, updated: 0, unchanged: 2 })
  })
})
