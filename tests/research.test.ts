import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@/lib/db'
import { getState, importData, importResearch } from '@/lib/repo'
import { isResearchFile, normaliseBasis, roleGroup } from '@/lib/research'
import { freshDb, sampleFile } from './helpers'

let db: Db
beforeEach(async () => {
  db = await freshDb()
  await importData(db, sampleFile(), 'merge', 'Tester')
})
afterEach(async () => {
  await db.close()
})

const newDeveloper = {
  key: 'op:x',
  company: 'Delta Hyperscale',
  legal_or_parent: 'Delta Hyperscale Holdings SAS',
  segment: 'wholesale-hyperscale developer',
  hq_city: 'Lyon',
  hq_country: 'France',
  website: 'https://delta.example',
  fit_notes: 'Fictional.',
  markets: 'Paris',
  leadership: [
    { name: 'Test Leader A', title: 'Chief Executive Officer', office: 'Lyon', source_url: 'https://delta.example/team', source_type: 'company site', seen: '2026-12-14' },
    { name: 'Test Leader B', title: 'Directeur du Développement', office: 'Paris', source_url: 'https://delta.example/team', source_type: 'company site', seen: '2026-12-14' },
  ],
  completed: [{ project: 'DLT1', city: 'Lyon', country: 'France', capacity: '8', basis: 'IT MW', year: '2022', source_url: 'https://delta.example/dlt1' }],
  pipeline: [
    { project: 'DLT2', city: 'Paris', country: 'France', capacity: '120', basis: '120 MW grid connection', status: 'permit filed', expected: '2029', source_url: 'https://delta.example/dlt2', source_type: 'press' },
  ],
  software: [{ tool: 'Example BIM', category: 'BIM', evidence: 'Job advert', source_url: 'https://delta.example/jobs' }],
  sources: [{ url: 'https://delta.example/team', title: 'Team', publisher: 'Delta', date: '', type: 'company site' }],
  gaps: 'Ownership not public.',
}

describe('research files', () => {
  it('recognises the research format and not a dashboard file', () => {
    expect(isResearchFile([newDeveloper])).toBe(true)
    expect(isResearchFile({ companies: [newDeveloper] })).toBe(true)
    expect(isResearchFile(sampleFile())).toBe(false)
  })

  it('adds a new developer with fresh ids, role groups and normalised bases', async () => {
    const r = await importResearch(db, [newDeveloper], 'Researcher')
    expect(r.companies.created).toEqual(['C003'])
    expect(r.added).toEqual({ people: 2, projects: 2, software: 1, sources: 1 })
    const s = await getState(db)
    const c = s.companies.find((x) => x.id === 'C003')!
    expect([c.name, c.stage, c.legal_entity, c.research_gaps, c.researched_on]).toEqual([
      'Delta Hyperscale',
      'need_to_contact',
      'Delta Hyperscale Holdings SAS',
      'Ownership not public.',
      '2026-12-14',
    ])
    const people = s.people.filter((p) => p.company_id === 'C003')
    expect(people.map((p) => [p.id, p.role_group])).toEqual([
      ['P003', 'Executive'],
      ['P004', 'Development, land and construction'],
    ])
    const projects = s.projects.filter((p) => p.company_id === 'C003')
    expect(projects.map((p) => [p.id, p.type, p.power_basis, p.basis_as_stated, p.status, p.year])).toEqual([
      ['J003', 'Completed', 'IT MW', '', 'operating', '2022'],
      ['J004', 'Pipeline', 'facility MW', '120 MW grid connection', 'permit filed', '2029'],
    ])
  })

  it('matches a known company by name or website and adds only what is missing', async () => {
    await importResearch(db, [newDeveloper], 'Researcher')
    const again = {
      ...newDeveloper,
      company: 'DELTA HYPERSCALE SAS',
      leadership: [...newDeveloper.leadership, { name: 'Test Leader C', title: 'CFO', office: 'Lyon', source_url: 'https://delta.example/team' }],
    }
    const r = await importResearch(db, [again], 'Researcher')
    expect(r.companies).toEqual({ created: [], matched: ['C003'] })
    expect(r.added.people).toBe(1)
    expect(r.skipped_duplicates).toBeGreaterThanOrEqual(6)
    const byHost = await importResearch(db, [{ ...newDeveloper, company: 'Renamed Delta', website: 'https://www.delta.example/fr' }], 'R')
    expect(byHost.companies.matched).toEqual(['C003'])
  })

  it('adds a source without a link once, however often the file is imported', async () => {
    const file = [
      {
        ...newDeveloper,
        sources: [
          { title: 'Annual report (PDF, no link)', publisher: 'Delta' },
          { url: 'https://delta.example/team', title: 'Team', publisher: 'Delta' },
        ],
      },
    ]
    for (let i = 0; i < 3; i++) await importResearch(db, file, 'Researcher')
    const again = await importResearch(
      db,
      [{ ...newDeveloper, sources: [{ title: 'ANNUAL REPORT (pdf, no link)', publisher: 'delta' }, { title: 'Annual report (PDF, no link)', publisher: 'Delta Group' }] }],
      'Researcher',
    )
    // Same title and publisher: already there. Another publisher: a different source.
    expect(again.added.sources).toBe(1)
    const sources = (await getState(db)).sources.filter((x) => x.company_id === 'C003')
    expect(sources.map((x) => [x.title, x.publisher, x.url])).toEqual([
      ['Annual report (PDF, no link)', 'Delta', ''],
      ['Team', 'Delta', 'https://delta.example/team'],
      ['Annual report (PDF, no link)', 'Delta Group', ''],
    ])
  })

  it('reports rows with no name instead of adding or hiding them', async () => {
    const r = await importResearch(
      db,
      [{ ...newDeveloper, leadership: [{ name: '', title: 'CEO' }], completed: [{ project: '', city: 'Lyon' }], software: [], sources: [{ url: '', title: '' }] }],
      'Researcher',
    )
    expect(r.added.people).toBe(0)
    expect(r.added.projects).toBe(1)
    expect(r.skipped_unnamed).toBe(3)
    expect(r.skipped_duplicates).toBe(0)
  })

  it('keeps the team’s stage and notes on a known company', async () => {
    await importResearch(db, [{ ...newDeveloper, company: 'Alpha Data Centres', website: '' }], 'Researcher')
    const s = await getState(db)
    expect(s.companies.find((c) => c.id === 'C001')!.stage).toBe('need_to_contact')
    expect(s.companies).toHaveLength(2)
  })

  it('refuses personal contact details anywhere in the file', async () => {
    const bad = { ...newDeveloper, leadership: [{ name: 'Test Leader A', title: 'CEO', office: 'Lyon, mobile +33 6 12 34 56 78' }] }
    await expect(importResearch(db, [bad], 'R')).rejects.toThrow(/Delta Hyperscale people: office: a phone number/)
    const s = await getState(db)
    expect(s.companies).toHaveLength(2)
  })

  it('normalises power bases and role groups', () => {
    expect(normaliseBasis('IT MW')).toBe('IT MW')
    expect(normaliseBasis('')).toBe('not public')
    expect(normaliseBasis('MW')).toBe('MW (basis not stated)')
    expect(normaliseBasis('20 MVA')).toBe('MVA')
    expect(normaliseBasis('IT MW (Artelia); MW (basis not stated) (DCD)')).toBe('several bases (see note)')
    expect(roleGroup('Geschäftsführer')).toBe('Executive')
    expect(roleGroup('Managing Director, nLighten France')).toBe('Regional and country leadership')
    expect(roleGroup('SVP, Site Selection & Acquisitions')).toBe('Development, land and construction')
    expect(roleGroup('Directeur financier')).toBe('Executive')
    expect(roleGroup('Prokurist')).toBe('Board and other directors')
    expect(roleGroup('Operations')).toBe('Other')
  })
})
