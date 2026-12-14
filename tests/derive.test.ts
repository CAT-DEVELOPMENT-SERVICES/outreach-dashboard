import { describe, expect, it } from 'vitest'
import { basisLabel, capacityText, daysSince, indexState, isDueSoon, isOverdue, matchesSearch, splitList } from '@/lib/derive'
import type { DashboardState } from '@/lib/types'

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
