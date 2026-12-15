import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@/lib/db'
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
  getVersion,
  importData,
  importResearch,
  sessionKey,
  updateChild,
  updateCompany,
  updateInteraction,
} from '@/lib/repo'
import { ensureSchema } from '@/lib/schema'
import { freshDb, onPostgres, recording, sampleFile } from './helpers'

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
    expect(r.counts.companies).toEqual({ inserted: 0, updated: 1, unchanged: 1 })
    expect(r.counts.people).toEqual({ inserted: 0, updated: 1, unchanged: 1 })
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

  it('refuses a person whose contact details are disguised or in a Sales Navigator link', async () => {
    const person = { company_id: 'C001', name: 'Disguised Person' }
    // Non-breaking hyphens (U+2011) and a zero-width space (U+200B) read as typed.
    await expect(
      createChild(db, 'people', { ...person, title: 'Mobile +33 6\u201112\u201134\u201156\u201178' }, 'A'),
    ).rejects.toThrow(/title: a phone number/)
    await expect(createChild(db, 'people', { ...person, evidence: 'jane.doe\u200B@example.com' }, 'A')).rejects.toThrow(
      /evidence: a personal email address/,
    )
    await expect(
      createChild(db, 'people', { ...person, source_url: 'https://www.linkedin.com/sales/lead/ACwAAA1BcDe,NAME_SEARCH,xyz' }, 'A'),
    ).rejects.toThrow(/source_url: a personal profile link/)
    await expect(
      createChild(db, 'people', { ...person, evidence: 'https://api.whatsapp.com/send?phone=33612345678' }, 'A'),
    ).rejects.toThrow(/evidence: a personal profile link/)
    await expect(createChild(db, 'people', { ...person, evidence: 'Tel: 2125550199' }, 'A')).rejects.toThrow(/evidence: a phone number/)
    await expect(createChild(db, 'people', { ...person, evidence: 'max.mustermann(at)firma(punkt)de' }, 'A')).rejects.toThrow(
      /evidence: a personal email address/,
    )
    const rows = await db.query<{ n: number }>("select count(*)::int as n from people where name = 'Disguised Person'")
    expect(rows[0].n).toBe(0)
  })

  it('creates companies with the next free id and refuses duplicates by name', async () => {
    const c = await createCompany(db, { name: 'Gamma Infra', segment: 'Developer' }, 'A')
    expect(c.id).toBe('C003')
    expect(c.stage).toBe('need_to_contact')
    await expect(createCompany(db, { name: 'gamma infra' }, 'A')).rejects.toMatchObject({ status: 409 })
  })

  it('refuses the same developer under a legal suffix or another website path, naming the one on the board', async () => {
    const d = await createCompany(db, { name: 'DATA4 Group' }, 'A')
    expect(d.id).toBe('C003')
    await expect(createCompany(db, { name: 'Data4' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'Data4 is already on the board as DATA4 Group (C003).',
    })
    await expect(createCompany(db, { name: 'data4 group' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'data4 group is already on the board (C003).',
    })
    await expect(createCompany(db, { name: 'Alpha France', website: 'https://www.alpha.example/fr' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'alpha.example is the website of Alpha Data Centres (C001), already on the board.',
    })
    // A research file for the same developer then matches the one block.
    const r = await importResearch(db, [{ company: 'Data4 SAS', leadership: [{ name: 'Test Leader D', title: 'CEO' }] }], 'R')
    expect(r.companies).toEqual({ created: [], matched: ['C003'] })
    expect((await getState(db)).companies).toHaveLength(3)
  })

  it('refuses a website edit to the host of another developer, as Add developer does', async () => {
    const other = await createCompany(db, { name: 'Other Co' }, 'A')
    await expect(updateCompany(db, other.id, { website: 'https://www.alpha.example/x' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'alpha.example is the website of Alpha Data Centres (C001), already on the board.',
    })
    expect((await getState(db)).companies.find((x) => x.id === other.id)!.website).toBe('')
    const c = await updateCompany(db, other.id, { website: 'https://other.example' }, 'A')
    expect(c.website).toBe('https://other.example')
    // Another page on a developer's own host is fine.
    const a = await updateCompany(db, 'C001', { website: 'https://www.alpha.example/en' }, 'A')
    expect(a.website).toBe('https://www.alpha.example/en')
  })

  it('treats Greek and Cyrillic names like Latin ones: case and accents ignored, never empty', async () => {
    const greek = await createCompany(db, { name: 'Δέλτα Ενέργεια' }, 'A')
    expect(greek.id).toBe('C003')
    await expect(createCompany(db, { name: 'ΔΕΛΤΑ ΕΝΕΡΓΕΙΑ' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'ΔΕΛΤΑ ΕΝΕΡΓΕΙΑ is already on the board as Δέλτα Ενέργεια (C003).',
    })
    await expect(createCompany(db, { name: 'Δέλτα Ενέργεια' }, 'A')).rejects.toMatchObject({ status: 409 })
    await expect(updateCompany(db, 'C002', { name: 'δέλτα ενέργεια' }, 'A')).rejects.toMatchObject({ status: 409 })
    const cyrillic = await createCompany(db, { name: 'Северный Дата-центр' }, 'A')
    expect(cyrillic.id).toBe('C004')
    await expect(createCompany(db, { name: 'СЕВЕРНЫЙ ДАТА ЦЕНТР' }, 'A')).rejects.toMatchObject({ status: 409 })
    // A different Greek name is a different developer.
    expect((await createCompany(db, { name: 'Άλφα Ενέργεια' }, 'A')).id).toBe('C005')
  })

  it('refuses a rename to the name of another developer on the board', async () => {
    await expect(updateCompany(db, 'C002', { name: 'Alpha Data Centres Ltd' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'Alpha Data Centres Ltd is already on the board as Alpha Data Centres (C001).',
    })
    const c = await updateCompany(db, 'C002', { name: 'Beta Campus SAS' }, 'A')
    expect(c.name).toBe('Beta Campus SAS')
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

// The research rows a refreshed sheet file would carry: the sample file plus
// the extra rows given.
function fileWith(extra: { companies?: Record<string, unknown>[]; people?: Record<string, unknown>[] }) {
  const f = sampleFile()
  return {
    ...f,
    companies: [...f.companies, ...(extra.companies ?? [])] as Record<string, unknown>[],
    people: [...f.people, ...(extra.people ?? [])] as Record<string, unknown>[],
  }
}

describe('merge import integrity', () => {
  it('refuses a file whose ids belong to a developer and person added in the app, and changes nothing', async () => {
    const gamma = await createCompany(db, { name: 'Gamma Manual' }, 'A')
    expect(gamma.id).toBe('C003')
    await updateCompany(db, 'C003', { stage: 'meeting_booked', owner: 'B', notes: 'Met at event' }, 'B')
    const boss = await createChild(db, 'people', { company_id: 'C003', name: 'Gamma Boss', title: 'CEO' }, 'B')
    expect(boss.id).toBe('P003')
    await createInteraction(db, { company_id: 'C003', person_id: 'P003', date: '2026-12-10', channel: 'Email', direction: 'Outbound' }, 'B')
    const v0 = await getVersion(db)

    const file = fileWith({
      companies: [{ id: 'C003', name: 'Delta From Sheet', status: 'Not contacted', segment: 'Hyperscale' }],
      people: [{ id: 'P003', company_id: 'C001', name: 'Alpha Person Two', title: 'CFO' }],
    })
    file.companies[0].segment = 'Changed in the same file'
    const err = await importData(db, file, 'merge', 'Tester').catch((e) => e)
    expect(err).toBeInstanceOf(HttpError)
    expect(err.status).toBe(409)
    expect(err.message).toContain('nothing was changed: 2 ids in the file already belong to a different record here')
    expect(err.message).toContain('C003 is "Gamma Manual" here but "Delta From Sheet" in the file')
    expect(err.message).toContain('P003 is "Gamma Boss" at C003 here but "Alpha Person Two" at C001 in the file')

    expect(await getVersion(db)).toBe(v0)
    const s = await getState(db)
    const c = s.companies.find((x) => x.id === 'C003')!
    expect([c.name, c.stage, c.owner, c.notes, c.segment, c.contacts_count]).toEqual(['Gamma Manual', 'meeting_booked', 'B', 'Met at event', '', 1])
    expect(s.companies.find((x) => x.id === 'C001')!.segment).toBe('Developer')
    const p = s.people.find((x) => x.id === 'P003')!
    expect([p.name, p.company_id]).toEqual(['Gamma Boss', 'C003'])
    expect(s.interactions[0]).toMatchObject({ company_id: 'C003', person_id: 'P003' })
  })

  it('never moves a child row to another company', async () => {
    const file = sampleFile()
    file.people[1].company_id = 'C001'
    await expect(importData(db, file, 'merge', 'T')).rejects.toThrow(
      'P002 is "Executive Two" at C002 here but "Executive Two" at C001 in the file',
    )
    expect((await getState(db)).people.find((x) => x.id === 'P002')!.company_id).toBe('C002')
  })

  it('accepts the same developer under another spelling or another website, and never renames it', async () => {
    const file = sampleFile()
    file.companies[0].name = 'ALPHA DATA CENTRES SAS'
    file.companies[1].name = 'Béta Campus Group'
    ;(file.companies[1] as Record<string, unknown>).website = 'https://beta-old.example'
    file.people[0].name = 'executive one'
    file.people[0].title = 'Chief Executive Officer'
    await updateCompany(db, 'C002', { website: 'https://www.beta.example/en' }, 'A')
    const r = await importData(db, file, 'merge', 'T')
    expect(r.counts.people).toEqual({ inserted: 0, updated: 1, unchanged: 1 })
    const s = await getState(db)
    expect(s.companies.map((c) => [c.id, c.name, c.website])).toEqual([
      ['C001', 'Alpha Data Centres', 'https://alpha.example'],
      ['C002', 'Beta Campus', 'https://www.beta.example/en'],
    ])
    const p = s.people.find((x) => x.id === 'P001')!
    expect([p.name, p.title]).toEqual(['Executive One', 'Chief Executive Officer'])
  })

  it('refuses an id whose developer shares only the website host, such as a sister company', async () => {
    const gamma = await createCompany(db, { name: 'Gamma Manual', website: 'https://group.example/gamma' }, 'A')
    expect(gamma.id).toBe('C003')
    await updateCompany(db, 'C003', { segment: 'Colocation', fit_notes: 'Gamma notes' }, 'A')
    const v0 = await getVersion(db)
    const file = fileWith({
      companies: [{ id: 'C003', name: 'Delta Sister', website: 'https://www.group.example/delta', segment: 'Hyperscale', fit_notes: 'Delta notes' }],
    })
    await expect(importData(db, file, 'merge', 'T')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('1 id in the file already belongs to a different record here. C003 is "Gamma Manual" here but "Delta Sister" in the file.'),
    })
    expect(await getVersion(db)).toBe(v0)
    const c = (await getState(db)).companies.find((x) => x.id === 'C003')!
    expect([c.name, c.segment, c.fit_notes, c.website]).toEqual(['Gamma Manual', 'Colocation', 'Gamma notes', 'https://group.example/gamma'])
  })

  it('matches projects, tools and sources by company and name, tool, link or title', async () => {
    const renamed = sampleFile()
    renamed.projects[0].name = 'LON9'
    renamed.software[0].tool = 'Other DCIM'
    renamed.sources[0].url = 'https://alpha.example/other'
    renamed.sources[0].title = 'Press release'
    await expect(importData(db, renamed, 'merge', 'T')).rejects.toThrow(
      /3 ids .*J001 is "PAR1" at C001 here but "LON9" at C001 in the file; S001 is "Schneider EcoStruxure" at C001 here but "Other DCIM" at C001 in the file; R001 is "Annual report 2025" at C001 here but "Press release" at C001 in the file/,
    )
    // A source without a link in the file is the same source when its title matches.
    const noLink = sampleFile()
    noLink.sources[0].url = ''
    noLink.sources[0].title = 'ANNUAL REPORT 2025'
    noLink.sources[0].publisher = 'Alpha Group'
    const r = await importData(db, noLink, 'merge', 'T')
    expect(r.counts.sources).toEqual({ inserted: 0, updated: 1, unchanged: 0 })
    const src = (await getState(db)).sources[0]
    expect([src.title, src.url, src.publisher]).toEqual(['Annual report 2025', 'https://alpha.example/ar', 'Alpha Group'])
  })

  it('keeps matching a source after the team corrects its link or its title', async () => {
    await updateChild(db, 'sources', 'R001', { url: 'https://alpha.example/ar-2025.pdf' }, 'A')
    let r = await importData(db, sampleFile(), 'merge', 'T')
    expect(r.counts.sources).toEqual({ inserted: 0, updated: 0, unchanged: 1 })
    let src = (await getState(db)).sources.find((x) => x.id === 'R001')!
    expect([src.title, src.url]).toEqual(['Annual report 2025', 'https://alpha.example/ar-2025.pdf'])
    await updateChild(db, 'sources', 'R001', { url: 'https://alpha.example/ar', title: 'Alpha annual report 2025' }, 'A')
    r = await importData(db, sampleFile(), 'merge', 'T')
    expect(r.counts.sources).toEqual({ inserted: 0, updated: 0, unchanged: 1 })
    src = (await getState(db)).sources.find((x) => x.id === 'R001')!
    expect([src.title, src.url]).toEqual(['Alpha annual report 2025', 'https://alpha.example/ar'])
  })

  it('refuses the whole file after the team renames a person, and says what differs', async () => {
    await updateChild(db, 'people', 'P002', { name: 'Executive Too' }, 'A')
    const v0 = await getVersion(db)
    const file = sampleFile()
    file.companies[1].segment = 'Changed in the same file'
    await expect(importData(db, file, 'merge', 'T')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('P002 is "Executive Too" at C002 here but "Executive Two" at C002 in the file'),
    })
    expect(await getVersion(db)).toBe(v0)
    expect((await getState(db)).companies.find((x) => x.id === 'C002')!.segment).toBe('Hyperscale')
  })

  it('shows the fields that differ when both sides of a conflict read the same', async () => {
    const link = 'https://alpha.example/ar-2025.pdf'
    const src = await createChild(db, 'sources', { company_id: 'C001', url: link }, 'A')
    expect(src.id).toBe('R002')
    const file = sampleFile()
    ;(file.sources as Record<string, unknown>[]).push({ id: 'R002', company_id: 'C001', title: link, url: '' })
    await expect(importData(db, file, 'merge', 'T')).rejects.toThrow(
      `R002 is "${link}" at C001 (title "none", link "${link}") here but "${link}" at C001 (title "${link}", link "none") in the file`,
    )
  })

  it('lists at most ten conflicts and says how many more', async () => {
    const many = (prefix: string) =>
      fileWith({ people: Array.from({ length: 12 }, (_, i) => ({ id: `P1${String(i).padStart(2, '0')}`, company_id: 'C001', name: `${prefix} ${i}` })) })
    await importData(db, many('Stored Person'), 'merge', 'T')
    const err = await importData(db, many('Other Person'), 'merge', 'T').catch((e) => e)
    expect(err.status).toBe(409)
    expect(err.message).toContain('12 ids in the file already belong')
    expect(err.message).toContain('P109 is "Stored Person 9" at C001 here but "Other Person 9" at C001 in the file (and 2 more).')
    expect(err.message).not.toContain('P110')
  })

  it('never blanks a field the file omits or leaves empty', async () => {
    await updateCompany(db, 'C002', { contact_route: 'info@beta.example via web form', fit_notes: 'Good fit' }, 'A')
    await updateChild(db, 'people', 'P001', { evidence: 'Company site' }, 'A')
    // The sample file has no contact route or fit notes for C002 and no evidence for P001.
    const same = await importData(db, sampleFile(), 'merge', 'T')
    expect(same.counts.companies).toEqual({ inserted: 0, updated: 0, unchanged: 2 })
    expect(same.counts.people).toEqual({ inserted: 0, updated: 0, unchanged: 2 })
    // A row that lacks a key, or gives it as blank, keeps what is here.
    const thin = sampleFile()
    delete (thin.people[0] as Record<string, unknown>).office
    ;(thin.companies[1] as Record<string, unknown>).fit_notes = ''
    ;(thin.companies[1] as Record<string, unknown>).markets = null
    await importData(db, thin, 'merge', 'T')
    const s = await getState(db)
    const c = s.companies.find((x) => x.id === 'C002')!
    expect([c.contact_route, c.fit_notes, c.markets]).toEqual(['info@beta.example via web form', 'Good fit', 'Frankfurt'])
    const p = s.people.find((x) => x.id === 'P001')!
    expect([p.office, p.evidence]).toEqual(['Paris', 'Company site'])
  })

  it('fills website and contact route only where they are empty, and updates other research fields', async () => {
    const first = sampleFile()
    Object.assign(first.companies[1], { website: 'https://beta.example', contact_route: 'Web form', fit_notes: 'From the sheet' })
    const r = await importData(db, first, 'merge', 'T')
    expect(r.counts.companies).toEqual({ inserted: 0, updated: 1, unchanged: 1 })
    let c = (await getState(db)).companies.find((x) => x.id === 'C002')!
    expect([c.website, c.contact_route, c.fit_notes]).toEqual(['https://beta.example', 'Web form', 'From the sheet'])

    await updateCompany(db, 'C002', { website: 'https://beta-campus.example', contact_route: 'press@beta.example' }, 'A')
    const later = sampleFile()
    Object.assign(later.companies[1], { website: 'https://beta.example', contact_route: 'Web form', fit_notes: 'Refreshed' })
    await importData(db, later, 'merge', 'T')
    c = (await getState(db)).companies.find((x) => x.id === 'C002')!
    expect([c.website, c.contact_route, c.fit_notes]).toEqual(['https://beta-campus.example', 'press@beta.example', 'Refreshed'])
  })
})

describe('ids', () => {
  it('never gives out an id again after a delete', async () => {
    const a = await createChild(db, 'people', { company_id: 'C001', name: 'Temp Person' }, 'A')
    expect(a.id).toBe('P003')
    await deleteChild(db, 'people', 'P003', 'A')
    const b = await createChild(db, 'people', { company_id: 'C001', name: 'Next Person' }, 'A')
    expect(b.id).toBe('P004')
  })

  it('moves past ids written by an import, even once they are deleted', async () => {
    await importData(db, fileWith({ people: [{ id: 'P050', company_id: 'C001', name: 'Imported Person' }] }), 'merge', 'T')
    await deleteChild(db, 'people', 'P050', 'A')
    const p = await createChild(db, 'people', { company_id: 'C001', name: 'Next Person' }, 'A')
    expect(p.id).toBe('P051')
  })

  it('keeps ids given out before a restore', async () => {
    const backup = await exportData(db)
    await createCompany(db, { name: 'Gamma After Backup' }, 'A')
    await importData(db, JSON.parse(JSON.stringify(backup)), 'replace', 'Restorer')
    const c = await createCompany(db, { name: 'Delta After Restore' }, 'A')
    expect(c.id).toBe('C004')
  })

  it('an import with explicit ids and Add developer at the same time never collide', async () => {
    const results = await Promise.allSettled([
      createCompany(db, { name: 'Zeta Manual' }, 'A'),
      importData(db, fileWith({ companies: [{ id: 'C003', name: 'Eta From File' }] }), 'merge', 'T'),
    ])
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 409 })
    const ids = (await getState(db)).companies.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true)
  })
})

describe('rename and remove a developer (ux-6)', () => {
  const activity = () =>
    db.query<{ id: number; action: string; entity: string; entity_id: string; company_id: string | null; summary: string; detail: string | null }>(
      'select id, action, entity, entity_id, company_id, summary, detail::text as detail from activity order by id',
    )

  it('renames a developer with the duplicate rule of Add developer, and records the old and the new name', async () => {
    const c = await updateCompany(db, 'C002', { name: 'Beta Campus Europe' }, 'A')
    expect(c.name).toBe('Beta Campus Europe')
    const last = (await activity()).at(-1)!
    expect(last.summary).toBe('edited name')
    expect(JSON.parse(last.detail!)).toEqual({ name: { from: 'Beta Campus', to: 'Beta Campus Europe' } })

    await expect(updateCompany(db, 'C002', { name: 'alpha data centres' }, 'A')).rejects.toMatchObject({
      status: 409,
      message: 'alpha data centres is already on the board (C001).',
    })
    await expect(updateCompany(db, 'C002', { name: '  ' }, 'A')).rejects.toMatchObject({ status: 400 })
    expect((await getState(db)).companies.find((x) => x.id === 'C002')?.name).toBe('Beta Campus Europe')
  })

  it('removes a developer with everything under it, erases its people from the history and records one activity row', async () => {
    await createChild(db, 'people', { company_id: 'C001', name: 'Private Person Three', title: 'Director' }, 'A')
    await updateChild(db, 'people', 'P001', { title: 'Chief Executive Officer' }, 'A')
    await updateChild(db, 'people', 'P002', { title: 'Head of Development and Land' }, 'A')
    const gone = await createInteraction(
      db,
      { company_id: 'C001', person_id: 'P003', date: '2026-12-14', channel: 'Email', direction: 'Outbound', summary: 'Wrote to Private Person Three' },
      'A',
    )
    await deleteInteraction(db, gone.id, 'A')
    await createInteraction(db, { company_id: 'C001', person_id: 'P001', date: '2026-12-14', channel: 'Email', direction: 'Outbound' }, 'A')
    await createInteraction(db, { company_id: 'C001', date: '2026-12-15', channel: 'Phone', direction: 'Inbound' }, 'A')
    const before = await activity()
    const version = await getVersion(db)

    await deleteCompany(db, 'C001', { confirm: 'Alpha Data Centres' }, 'B')

    const s = await getState(db)
    expect(s.companies.map((c) => c.id)).toEqual(['C002'])
    for (const rows of [s.people, s.projects, s.software, s.sources, s.interactions]) {
      expect(rows.filter((r) => r.company_id === 'C001')).toEqual([])
    }
    expect(s.people.map((p) => p.id)).toEqual(['P002'])
    expect(await getVersion(db)).toBeGreaterThan(version)

    const after = await activity()
    expect(after.length).toBe(before.length + 1)
    const row = after.at(-1)!
    expect(row).toMatchObject({
      action: 'delete',
      entity: 'company',
      entity_id: 'C001',
      company_id: 'C001',
      summary: 'removed Alpha Data Centres (C001) with 2 people, 2 projects, 1 tool, 1 source and 2 logged contacts',
    })
    expect(JSON.parse(row.detail!)).toEqual({ people: 2, projects: 2, software: 1, sources: 1, contacts: 2 })
    // Its people are named by id only; a person of another developer keeps their name.
    for (const r of after) {
      for (const text of [r.summary, r.detail ?? '']) {
        expect(text).not.toContain('Executive One')
        expect(text).not.toContain('Private Person Three')
      }
    }
    expect(after.some((r) => r.summary === 'edited a person (P001): title')).toBe(true)
    expect(after.some((r) => r.summary === 'added a person (P003)')).toBe(true)
    expect(after.some((r) => r.summary === 'edited person Executive Two: title')).toBe(true)
  })

  it('refuses a removal without the exact name or of an unknown developer, and changes nothing', async () => {
    const before = await activity()
    for (const confirm of ['alpha data centres', 'Alpha', '']) {
      await expect(deleteCompany(db, 'C001', { confirm }, 'B')).rejects.toMatchObject({
        status: 400,
        message: 'To remove Alpha Data Centres, type its name exactly as shown.',
      })
    }
    await expect(deleteCompany(db, 'C001', {}, 'B')).rejects.toMatchObject({ status: 400 })
    await expect(deleteCompany(db, 'C001', { confirm: 'Alpha Data Centres', also: 'x' }, 'B')).rejects.toMatchObject({ status: 400 })
    await expect(deleteCompany(db, 'C404', { confirm: 'Anything' }, 'B')).rejects.toMatchObject({ status: 404 })
    const s = await getState(db)
    expect(s.companies.map((c) => c.id)).toEqual(['C001', 'C002'])
    expect(s.projects.length).toBe(2)
    expect((await activity()).length).toBe(before.length)
  })

  it('accepts the name with surrounding spaces and never gives the removed id out again', async () => {
    await deleteCompany(db, 'C002', { confirm: '  Beta Campus ' }, 'B')
    const c = await createCompany(db, { name: 'Beta Campus' }, 'A')
    expect(c.id).toBe('C003')
  })

  it('locks the developer\'s logged contacts before its row, as the contact routes do (rev-1)', async () => {
    await createInteraction(db, { company_id: 'C001', date: '2026-12-14', channel: 'Email', direction: 'Outbound' }, 'A')
    const log: string[] = []
    await deleteCompany(recording(db, log), 'C001', { confirm: 'Alpha Data Centres' }, 'B')
    const contacts = log.findIndex((q) => /from interactions where company_id = \$1 order by id for update/.test(q))
    const row = log.findIndex((q) => /from companies where id = \$1 for update/.test(q))
    const lastTableLock = log.findLastIndex((q) => q.startsWith('select pg_advisory_xact_lock'))
    expect(contacts).toBeGreaterThan(lastTableLock)
    expect(row).toBeGreaterThan(contacts)
    // The contact routes: the contact first, then its developer.
    const i = await createInteraction(db, { company_id: 'C002', date: '2026-12-14', channel: 'Email', direction: 'Outbound' }, 'A')
    for (const run of [
      (d: Db) => updateInteraction(d, i.id, { summary: 'Edited' }, 'A'),
      (d: Db) => deleteInteraction(d, i.id, 'A'),
    ]) {
      const route: string[] = []
      await run(recording(db, route))
      const contact = route.findIndex((q) => /interactions where id = \$1/.test(q))
      expect(contact).toBeGreaterThanOrEqual(0)
      expect(route.findIndex((q) => /from companies where id = \$1 for update/.test(q))).toBeGreaterThan(contact)
    }
  })

  // Two connections: one transaction waits while another runs, so these need a
  // Postgres server (TEST_DATABASE_URL); PGlite queues every query behind an
  // open transaction. A third transaction holds the developer's row for a
  // moment, as a contact being logged does, so the removal and an edit or
  // delete of one of its contacts are both waiting when it ends (rev-1).
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const settle = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { status?: number; code?: string }) => `failed ${e.status ?? e.code ?? ''}`,
    )
  async function race(first: 'removal' | 'contact', kind: 'update' | 'delete') {
    const i = await createInteraction(db, { company_id: 'C001', date: '2026-12-14', channel: 'Email', direction: 'Outbound' }, 'A')
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let held!: () => void
    const holding = new Promise<void>((r) => (held = r))
    const holder = db.tx(async (tx) => {
      await tx.query(`select 1 from companies where id = 'C001' for update`)
      held()
      await gate
    })
    try {
      await holding
      const removal = () => settle(deleteCompany(db, 'C001', { confirm: 'Alpha Data Centres' }, 'B'))
      const contact = () => settle(kind === 'update' ? updateInteraction(db, i.id, { summary: 'Edited' }, 'A') : deleteInteraction(db, i.id, 'A'))
      const a = first === 'removal' ? removal() : contact()
      await sleep(300)
      const b = first === 'removal' ? contact() : removal()
      await sleep(300)
      release()
      await holder
      const [x, y] = await Promise.all([a, b])
      return first === 'removal' ? { removal: x, contact: y } : { removal: y, contact: x }
    } finally {
      release()
    }
  }

  for (const kind of ['update', 'delete'] as const) {
    it.skipIf(!onPostgres)(`a removal waiting for the developer, then a contact ${kind}, queue instead of deadlocking, two connections`, async () => {
      // The removal holds the developer's contacts before its row, so the
      // contact route waits for it and then finds its contact gone.
      expect(await race('removal', kind)).toEqual({ removal: 'ok', contact: 'failed 404' })
      expect((await getState(db)).companies.map((c) => c.id)).toEqual(['C002'])
    })

    it.skipIf(!onPostgres)(`a contact ${kind} waiting for the developer, then a removal, both succeed, two connections`, async () => {
      expect(await race('contact', kind)).toEqual({ removal: 'ok', contact: 'ok' })
      const s = await getState(db)
      expect(s.companies.map((c) => c.id)).toEqual(['C002'])
      expect(s.interactions).toEqual([])
    })
  }
})
