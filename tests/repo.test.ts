import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@/lib/db'
import {
  HttpError,
  createChild,
  createCompany,
  createInteraction,
  deleteChild,
  deleteInteraction,
  exportData,
  getState,
  getVersion,
  importData,
  sessionKey,
  updateChild,
  updateCompany,
  updateInteraction,
} from '@/lib/repo'
import { ensureSchema } from '@/lib/schema'
import { freshDb, sampleFile } from './helpers'

let db: Db
beforeEach(async () => {
  db = await freshDb()
  await importData(db, sampleFile(), 'merge', 'Tester')
})
afterEach(async () => {
  await db.close()
})

describe('schema', () => {
  it('can be applied twice', async () => {
    await ensureSchema(db)
    const s = await getState(db)
    expect(s.companies).toHaveLength(2)
  })
})

describe('import', () => {
  it('loads every table and maps sheet statuses to stages', async () => {
    const s = await getState(db)
    expect(s.companies.map((c) => [c.id, c.stage])).toEqual([
      ['C001', 'need_to_contact'],
      ['C002', 'contacted'],
    ])
    expect(s.people).toHaveLength(2)
    expect(s.projects).toHaveLength(2)
    expect(s.software).toHaveLength(1)
    expect(s.sources).toHaveLength(1)
    expect(s.people[0].title_checked).toBe(false)
    expect(s.companies[0].next_step_due).toBeNull()
  })

  it('merge refreshes research but keeps the team’s outreach fields', async () => {
    await updateCompany(db, 'C001', { stage: 'in_conversation', owner: 'Sam', notes: 'Warm' }, 'Sam')
    await updateChild(db, 'people', 'P001', { title_checked: true, notes: 'Confirmed on site' }, 'Sam')
    const file = sampleFile()
    file.companies[0].segment = 'Developer and operator'
    file.people[0].title = 'Chief Executive Officer'
    const r = await importData(db, file, 'merge', 'Tester')
    expect(r.counts.companies).toEqual({ inserted: 0, updated: 2 })
    const s = await getState(db)
    const c = s.companies.find((x) => x.id === 'C001')!
    expect(c.segment).toBe('Developer and operator')
    expect([c.stage, c.owner, c.notes]).toEqual(['in_conversation', 'Sam', 'Warm'])
    const p = s.people.find((x) => x.id === 'P001')!
    expect(p.title).toBe('Chief Executive Officer')
    expect([p.title_checked, p.notes]).toEqual([true, 'Confirmed on site'])
  })

  it('refuses personal contact details and names the row', async () => {
    const file = sampleFile()
    file.people[0].title = 'CEO, reach on jane.doe@alpha.example'
    await expect(importData(db, file, 'merge', 'T')).rejects.toThrow(/people P001: title: a personal email address/)
    const file2 = sampleFile()
    ;(file2.people[1] as Record<string, string>).notes = 'mobile 06 12 34 56 78'
    await expect(importData(db, file2, 'merge', 'T')).rejects.toThrow(/phone number/)
  })

  it('refuses rows that point at a company missing from the file', async () => {
    const file = sampleFile()
    file.projects[0].company_id = 'C999'
    await expect(importData(db, file, 'merge', 'T')).rejects.toThrow(/C999/)
  })

  it('refuses a file of another format', async () => {
    await expect(importData(db, { format: 'x', version: 1, companies: [] }, 'merge', 'T')).rejects.toThrow(HttpError)
  })

  it('refuses to replace everything with a file that holds no companies', async () => {
    await expect(importData(db, { format: 'cat-outreach-dashboard', version: 1, companies: [] }, 'replace', 'T')).rejects.toThrow(
      /no companies/,
    )
    expect((await getState(db)).companies.length).toBeGreaterThan(0)
  })

  it('export then replace restores everything, including logged contacts', async () => {
    await createInteraction(db, { company_id: 'C001', person_id: 'P001', date: '2026-12-01', channel: 'Email', direction: 'Outbound', summary: 'Intro' }, 'Sam')
    await updateCompany(db, 'C002', { owner: 'Alex' }, 'Alex')
    const dump = await exportData(db)
    const other = await freshDb()
    try {
      const r = await importData(other, JSON.parse(JSON.stringify(dump)), 'replace', 'Restorer')
      expect(r.counts.interactions.inserted).toBe(1)
      const s = await getState(other)
      expect(s.interactions).toHaveLength(1)
      expect(s.companies.find((c) => c.id === 'C001')!.stage).toBe('contacted')
      expect(s.companies.find((c) => c.id === 'C002')!.owner).toBe('Alex')
      // The sequence continues after restored ids.
      const next = await createInteraction(other, { company_id: 'C002', date: '2026-12-02', channel: 'Phone', direction: 'Inbound' }, 'Sam')
      expect(next.id).toBeGreaterThan(s.interactions[0].id)
    } finally {
      await other.close()
    }
  })
})

describe('session key', () => {
  it('is created once at random and then reused', async () => {
    const db = await freshDb()
    try {
      const a = await sessionKey(db)
      expect(a).toMatch(/^[0-9a-f]{64}$/)
      expect(await sessionKey(db)).toBe(a)
      expect((await getState(db)).activity).toHaveLength(0)
    } finally {
      await db.close()
    }
  })
})

describe('companies', () => {
  it('records who moved a company and bumps the version', async () => {
    const v0 = await getVersion(db)
    const c = await updateCompany(db, 'C001', { stage: 'follow_up' }, 'Alex')
    expect(c.stage).toBe('follow_up')
    expect(c.updated_by).toBe('Alex')
    expect(await getVersion(db)).toBeGreaterThan(v0)
    const s = await getState(db)
    expect(s.activity[0]).toMatchObject({ actor: 'Alex', action: 'stage', company_id: 'C001' })
    expect(s.activity[0].summary).toBe('moved from Need to contact to Follow up')
    const kinds = await db.query<{ t: string }>("select jsonb_typeof(detail) as t from activity where action = 'stage'")
    expect(kinds.map((k) => k.t)).toEqual(['object'])
  })

  it('does nothing and logs nothing when the value is unchanged', async () => {
    const v0 = await getVersion(db)
    await updateCompany(db, 'C001', { stage: 'need_to_contact' }, 'Alex')
    expect(await getVersion(db)).toBe(v0)
  })

  it('validates stage, dates and links', async () => {
    await expect(updateCompany(db, 'C001', { stage: 'won' }, 'A')).rejects.toThrow(/stage/)
    await expect(updateCompany(db, 'C001', { next_step_due: '2026-02-30' }, 'A')).rejects.toThrow(/real date/)
    await expect(updateCompany(db, 'C001', { website: 'javascript:alert(1)' }, 'A')).rejects.toThrow(/http/)
    await expect(updateCompany(db, 'C001', { id: 'C009' }, 'A')).rejects.toThrow()
    await expect(updateCompany(db, 'C404', { owner: 'A' }, 'A')).rejects.toMatchObject({ status: 404 })
  })

  it('clears a due date with an empty string', async () => {
    await updateCompany(db, 'C001', { next_step_due: '2026-12-20' }, 'A')
    const c = await updateCompany(db, 'C001', { next_step_due: '' }, 'A')
    expect(c.next_step_due).toBeNull()
  })

  it('allows a switchboard in the contact route but not a personal email', async () => {
    await updateCompany(db, 'C001', { contact_route: 'Web form; press@alpha.example; +44 20 7946 0000' }, 'A')
    await expect(updateCompany(db, 'C001', { contact_route: 'j.smith@alpha.example' }, 'A')).rejects.toThrow(/personal email/)
    await expect(updateCompany(db, 'C001', { notes: 'call +44 20 7946 0000' }, 'A')).rejects.toThrow(/phone/)
  })

  it('creates companies with the next free id and refuses duplicates by name', async () => {
    const c = await createCompany(db, { name: 'Gamma Infra', segment: 'Developer' }, 'A')
    expect(c.id).toBe('C003')
    expect(c.stage).toBe('need_to_contact')
    await expect(createCompany(db, { name: 'gamma infra' }, 'A')).rejects.toMatchObject({ status: 409 })
  })
})

describe('child records', () => {
  it('adds, edits and removes a person with activity', async () => {
    const p = await createChild(db, 'people', { company_id: 'C002', name: 'Director Three', title: 'CFO' }, 'A')
    expect(p.id).toBe('P003')
    const e = await updateChild(db, 'people', 'P003', { title: 'Chief Financial Officer' }, 'B')
    expect(e.title).toBe('Chief Financial Officer')
    await deleteChild(db, 'people', 'P003', 'B')
    const s = await getState(db)
    expect(s.people.find((x) => x.id === 'P003')).toBeUndefined()
    expect(s.activity.slice(0, 3).map((a) => a.action)).toEqual(['delete', 'update', 'create'])
  })

  it('will not move a record to another company or accept unknown fields', async () => {
    await expect(updateChild(db, 'people', 'P001', { company_id: 'C002' }, 'A')).rejects.toThrow()
    await expect(createChild(db, 'projects', { company_id: 'C001', name: 'X', email: 'x' }, 'A')).rejects.toThrow()
  })

  it('requires an existing company', async () => {
    await expect(createChild(db, 'software', { company_id: 'C404', tool: 'X' }, 'A')).rejects.toMatchObject({ status: 404 })
  })
})

describe('logged contacts', () => {
  it('first outbound contact moves the company to Contacted and sets the next step', async () => {
    await createInteraction(
      db,
      { company_id: 'C001', person_id: 'P001', date: '2026-12-10', channel: 'Email', direction: 'Outbound', summary: 'Intro note', next_step: 'Chase', next_step_due: '2026-12-17' },
      'Sam',
    )
    const s = await getState(db)
    const c = s.companies.find((x) => x.id === 'C001')!
    expect([c.stage, c.next_step, c.next_step_due]).toEqual(['contacted', 'Chase', '2026-12-17'])
    expect([c.contacts_count, c.outbound_count, c.inbound_count, c.last_contact]).toEqual([1, 1, 0, '2026-12-10'])
    expect(s.activity[0].summary).toMatch(/moved from Need to contact to Contacted.*from logged contact/)
  })

  it('an inbound contact does not change the stage', async () => {
    await createInteraction(db, { company_id: 'C001', date: '2026-12-10', channel: 'Email', direction: 'Inbound' }, 'Sam')
    const s = await getState(db)
    expect(s.companies.find((x) => x.id === 'C001')!.stage).toBe('need_to_contact')
  })

  it('later stages are never moved back', async () => {
    await updateCompany(db, 'C001', { stage: 'client' }, 'A')
    await createInteraction(db, { company_id: 'C001', date: '2026-12-10', channel: 'Phone', direction: 'Outbound' }, 'Sam')
    const s = await getState(db)
    expect(s.companies.find((x) => x.id === 'C001')!.stage).toBe('client')
  })

  it('refuses a person from another company and personal details in the summary', async () => {
    await expect(
      createInteraction(db, { company_id: 'C001', person_id: 'P002', date: '2026-12-10', channel: 'Email', direction: 'Outbound' }, 'A'),
    ).rejects.toThrow(/does not work at/)
    await expect(
      createInteraction(db, { company_id: 'C001', date: '2026-12-10', channel: 'Email', direction: 'Outbound', summary: 'wrote to a.person@alpha.example' }, 'A'),
    ).rejects.toThrow(/personal email/)
    await expect(createInteraction(db, { company_id: 'C001', date: '2026-12-10', channel: 'Fax', direction: 'Outbound' }, 'A')).rejects.toThrow()
  })

  it('edits and deletes a logged contact', async () => {
    const i = await createInteraction(db, { company_id: 'C002', date: '2026-12-10', channel: 'Email', direction: 'Outbound' }, 'A')
    const e = await updateInteraction(db, i.id, { outcome: 'Replied, interested' }, 'B')
    expect(e.outcome).toBe('Replied, interested')
    await deleteInteraction(db, i.id, 'B')
    const s = await getState(db)
    expect(s.interactions).toHaveLength(0)
    expect(s.companies.find((x) => x.id === 'C002')!.contacts_count).toBe(0)
  })

  it('deleting a person keeps their logged contacts', async () => {
    const i = await createInteraction(db, { company_id: 'C001', person_id: 'P001', date: '2026-12-10', channel: 'Email', direction: 'Outbound' }, 'A')
    await deleteChild(db, 'people', 'P001', 'A')
    const s = await getState(db)
    expect(s.interactions.find((x) => x.id === i.id)!.person_id).toBeNull()
  })
})
