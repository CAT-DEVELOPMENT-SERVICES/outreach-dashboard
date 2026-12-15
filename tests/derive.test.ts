import { describe, expect, it } from 'vitest'
import {
  basisLabel,
  capacityText,
  daysSince,
  goneDeveloperLabel,
  indexState,
  isDueSoon,
  isOverdue,
  matchesSearch,
  removalSummary,
  removedDevelopers,
  removedNotice,
  splitList,
} from '@/lib/derive'
import type { Activity, DashboardState } from '@/lib/types'

const base = {
  owner: '', next_step: '', next_step_due: null, segment: '', markets: '', hq_city: '', hq_country: '', legal_entity: '', ownership: '',
  european_offices: '', website: '', contact_route: '', fit_notes: '', research_gaps: '', researched_on: '', notes: '',
  created_at: '', updated_at: '', updated_by: '', contacts_count: 0, outbound_count: 0, inbound_count: 0, last_contact: null,
}

const state: DashboardState = {
  version: 1,
  companies: [
    { ...base, id: 'C001', name: 'Thésée DataCenter', stage: 'need_to_contact', markets: 'Paris; Thames Valley' },
    { ...base, id: 'C002', name: 'Beta', stage: 'contacted' },
  ],
  people: [{ id: 'P001', company_id: 'C002', name: 'Anna Kristín', title: 'Chief Development Officer', office: '', role_group: '', evidence: '', source_url: '', seen: '', title_checked: false, notes: '', updated_at: '', updated_by: '' }],
  projects: [],
  software: [{ id: 'S001', company_id: 'C002', tool: 'Procore', category: '', evidence: '', source_url: '', updated_at: '', updated_by: '' }],
  sources: [],
  interactions: [],
  activity: [],
}

describe('derive', () => {
  it('splits market lists', () => {
    expect(splitList('Paris; Thames Valley, Vienna')).toEqual(['Paris', 'Thames Valley', 'Vienna'])
    expect(splitList('')).toEqual([])
  })

  it('searches across people and tools, ignoring accents and case', () => {
    const idx = indexState(state)
    const [thesee, beta] = state.companies
    expect(matchesSearch(thesee, idx, 'these')).toBe(true)
    expect(matchesSearch(beta, idx, 'kristin development')).toBe(true)
    expect(matchesSearch(beta, idx, 'procore')).toBe(true)
    expect(matchesSearch(thesee, idx, 'procore')).toBe(false)
    expect(matchesSearch(thesee, idx, '  ')).toBe(true)
  })

  it('works out overdue, due soon and days since', () => {
    expect(isOverdue({ next_step_due: '2026-12-13' }, '2026-12-14')).toBe(true)
    expect(isOverdue({ next_step_due: '2026-12-14' }, '2026-12-14')).toBe(false)
    expect(isOverdue({ next_step_due: null }, '2026-12-14')).toBe(false)
    expect(isDueSoon({ next_step_due: '2026-12-21' }, '2026-12-14')).toBe(true)
    expect(isDueSoon({ next_step_due: '2026-12-22' }, '2026-12-14')).toBe(false)
    expect(daysSince('2026-12-01', '2026-12-14')).toBe(13)
    expect(daysSince(null, '2026-12-14')).toBeNull()
  })

  it('never shows a capacity without its basis', () => {
    expect(capacityText({ capacity: '12', power_basis: 'IT MW' })).toBe('12 MW')
    expect(capacityText({ capacity: '', power_basis: 'IT MW' })).toBe('not public')
    expect(capacityText({ capacity: 'not public', power_basis: 'not public' })).toBe('not public')
    expect(capacityText({ capacity: '520 MW electrical capacity', power_basis: 'MW (basis not stated)' })).toBe('520 MW electrical capacity')
    expect(basisLabel({ power_basis: '' })).toBe('not public')
    expect(basisLabel({ power_basis: 'MVA' })).toBe('MVA')
  })
})

describe('removed developers (rev-2, rev-3)', () => {
  let n = 0
  const row = (a: Partial<Activity>): Activity => ({
    id: ++n,
    at: '2026-12-14T10:00:00Z',
    actor: 'Bo Teammate',
    action: 'update',
    entity: 'company',
    entity_id: 'C012',
    company_id: 'C012',
    summary: 'edited owner',
    ...a,
  })
  // Newest first, as the server sends them.
  const removal = row({ action: 'delete', summary: `${removalSummary('Gamma (Paris) Edge', 'C012')} with 1 person and 2 logged contacts` })
  const feed = [
    removal,
    row({ action: 'create', entity: 'project', entity_id: 'J004', summary: 'added project PAR1' }),
    row({ action: 'stage', summary: 'moved from Need to contact to Contacted' }),
    row({ company_id: 'C003', entity_id: 'C003', summary: 'edited name' }),
    row({ action: 'import', entity: 'file', entity_id: '', company_id: null, summary: 'replaced the dashboard' }),
    row({ entity_id: 'C001', company_id: 'C001' }),
  ]
  const idx = indexState(state)

  it('reads the name back from the removal row, even with brackets in it', () => {
    expect(removal.summary).toBe('removed Gamma (Paris) Edge (C012) with 1 person and 2 logged contacts')
    expect(removedDevelopers(feed)).toEqual(new Map([['C012', 'Gamma (Paris) Edge']]))
    expect(removedDevelopers([row({ action: 'delete', summary: 'removed Odd' })])).toEqual(new Map())
  })

  it('names a removed developer on its earlier rows, its id alone when no removal row is in the feed', () => {
    const removed = removedDevelopers(feed)
    expect(feed.map((a) => goneDeveloperLabel(a, idx, removed))).toEqual([
      // The removal row names it in its summary.
      null,
      'Gamma (Paris) Edge (C012), removed',
      'Gamma (Paris) Edge (C012), removed',
      // Gone in a Replace: no removal row.
      'C003, no longer on the board',
      // About no developer, and about one still on the board.
      null,
      null,
    ])
  })

  it('says who removed the open developer and that its drawer closed', () => {
    expect(removedNotice('Gamma Edge', 'C012', feed, 'Al Me')).toBe('Gamma Edge was removed by Bo Teammate, so its drawer closed.')
    expect(removedNotice('Gamma Edge', 'C012', feed, 'Bo Teammate')).toBe('Gamma Edge was removed in another window, so its drawer closed.')
    expect(removedNotice('Gamma Edge', 'C012', feed, '')).toBe('Gamma Edge was removed by Bo Teammate, so its drawer closed.')
    expect(removedNotice('Delta', 'C003', feed, 'Al Me')).toBe('Delta is no longer on the board, so its drawer closed.')
  })
})
