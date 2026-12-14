import { describe, expect, it } from 'vitest'
import { indexState } from '@/lib/derive'
import { buildGraph, carryPositions, companyVal, graphSignature, HUB_ID, HUB_LABEL, type GraphOptions } from '@/lib/graph'
import { stageColour } from '@/lib/stages'
import type { Company, DashboardState, Interaction, Person, Software } from '@/lib/types'

// Synthetic data only: invented companies and people.
const companyBase: Omit<Company, 'id' | 'name' | 'stage'> = {
  owner: '', next_step: '', next_step_due: null, segment: '', markets: '', hq_city: '', hq_country: '', legal_entity: '', ownership: '',
  european_offices: '', website: '', contact_route: '', fit_notes: '', research_gaps: '', researched_on: '', notes: '',
  created_at: '', updated_at: '', updated_by: '', contacts_count: 0, outbound_count: 0, inbound_count: 0, last_contact: null,
}
const person = (id: string, company_id: string, name: string, title: string): Person => ({
  id, company_id, name, title, office: '', role_group: '', evidence: '', source_url: '', seen: '', title_checked: false, notes: '',
  updated_at: '', updated_by: '',
})
const tool = (id: string, company_id: string, name: string): Software => ({
  id, company_id, tool: name, category: '', evidence: '', source_url: '', updated_at: '', updated_by: '',
})
const contact = (id: number, company_id: string, person_id: string | null): Interaction => ({
  id, company_id, person_id, date: '2026-12-01', channel: 'Email', direction: 'Outbound', summary: '', outcome: '', next_step: '',
  next_step_due: null, logged_by: 'Test', created_at: '', updated_at: '',
})

const state: DashboardState = {
  version: 1,
  companies: [
    { ...companyBase, id: 'C002', name: 'Beta Data', stage: 'contacted', markets: 'Paris; Frankfurt', contacts_count: 3 },
    { ...companyBase, id: 'C001', name: 'Alpha Hosting', stage: 'need_to_contact', markets: 'paris, London' },
    { ...companyBase, id: 'C003', name: 'Gamma Campus', stage: 'in_conversation', markets: 'Madrid', contacts_count: 1 },
  ],
  people: [
    person('P001', 'C002', 'Ana Example', 'Chief Executive'),
    person('P002', 'C002', 'Ben Example', 'Head of Development'),
    person('P003', 'C001', 'Cleo Example', ''),
    person('P004', 'C003', 'Dan Example', 'Country Manager'),
  ],
  projects: [],
  software: [
    tool('S001', 'C001', 'Procore'),
    tool('S002', 'C002', ' procore '),
    tool('S003', 'C002', 'Autodesk Construction Cloud'),
    tool('S004', 'C003', '   '),
  ],
  sources: [],
  interactions: [contact(1, 'C002', 'P001'), contact(2, 'C002', 'P001'), contact(3, 'C002', null), contact(4, 'C003', 'P004')],
  activity: [],
}
const idx = indexState(state)
const all = new Set(state.companies.map((c) => c.id))
const noLayers = { people: false, markets: false, software: false }

function build(over: Partial<GraphOptions> = {}) {
  return buildGraph(state, idx, { visibleIds: all, layers: noLayers, contactedOnly: false, ...over })
}

function node(g: ReturnType<typeof build>, id: string) {
  return g.nodes.find((n) => n.id === id)
}

describe('buildGraph', () => {
  it('has one hub node for Cat Development', () => {
    const g = build()
    const hubs = g.nodes.filter((n) => n.kind === 'hub')
    expect(hubs).toHaveLength(1)
    expect(hubs[0].id).toBe(HUB_ID)
    expect(hubs[0].label).toBe(HUB_LABEL)
    expect(hubs[0].contacts).toBe(4)
  })

  it('shows only visible companies, coloured by stage and sized by contacts', () => {
    const g = build({ visibleIds: new Set(['C001', 'C002']) })
    const companies = g.nodes.filter((n) => n.kind === 'company')
    expect(companies.map((n) => n.id)).toEqual(['company:C001', 'company:C002'])
    const beta = node(g, 'company:C002')!
    expect(beta).toMatchObject({ label: 'Beta Data', companyId: 'C002', stage: 'contacted', contacts: 3 })
    expect(beta.color).toBe(stageColour('contacted'))
    expect(beta.val).toBeCloseTo(3 + 3 * Math.sqrt(3))
    expect(node(g, 'company:C001')!.val).toBe(companyVal(0))
    expect(node(g, 'company:C003')).toBeUndefined()
  })

  it('links the hub to contacted companies only, with the contact count as value', () => {
    const g = build()
    const contacts = g.links.filter((l) => l.kind === 'contact')
    expect(contacts).toEqual([
      { source: HUB_ID, target: 'company:C002', kind: 'contact', value: 3 },
      { source: HUB_ID, target: 'company:C003', kind: 'contact', value: 1 },
    ])
    expect(g.links.some((l) => l.target === 'company:C001' || l.source === 'company:C001')).toBe(false)
  })

  it('keeps only contacted companies when contactedOnly is set', () => {
    const g = build({ contactedOnly: true })
    expect(g.nodes.filter((n) => n.kind === 'company').map((n) => n.id)).toEqual(['company:C002', 'company:C003'])
  })

  it('adds layers only when switched on', () => {
    const plain = build()
    expect(plain.nodes.map((n) => n.kind).sort()).toEqual(['company', 'company', 'company', 'hub'])

    const withPeople = build({ layers: { ...noLayers, people: true } })
    const people = withPeople.nodes.filter((n) => n.kind === 'person')
    expect(people.map((n) => n.id)).toEqual(['person:P001', 'person:P002', 'person:P003', 'person:P004'])
    expect(node(withPeople, 'person:P001')).toMatchObject({ companyId: 'C002', contacts: 2 })
    expect(withPeople.links).toContainEqual({ source: 'person:P001', target: 'company:C002', kind: 'works_at', value: 1 })
    expect(withPeople.links).toContainEqual({ source: HUB_ID, target: 'person:P001', kind: 'contact', value: 2 })
    expect(withPeople.links).toContainEqual({ source: HUB_ID, target: 'person:P004', kind: 'contact', value: 1 })
    // People never contacted have no hub link.
    expect(withPeople.links.some((l) => l.source === HUB_ID && l.target === 'person:P002')).toBe(false)
    expect(withPeople.nodes.some((n) => n.kind === 'market' || n.kind === 'software')).toBe(false)

    const withSoftware = build({ layers: { ...noLayers, software: true } })
    expect(withSoftware.nodes.filter((n) => n.kind === 'software').map((n) => n.id)).toEqual([
      'software:autodesk construction cloud',
      'software:procore',
    ])
    expect(withSoftware.links.filter((l) => l.target === 'software:procore').map((l) => l.source)).toEqual([
      'company:C001',
      'company:C002',
    ])
    expect(withSoftware.nodes.some((n) => n.kind === 'person' || n.kind === 'market')).toBe(false)
  })

  it('makes a shared market one node with a link from each company', () => {
    const g = build({ layers: { ...noLayers, markets: true } })
    const paris = g.nodes.filter((n) => n.id === 'market:paris')
    expect(paris).toHaveLength(1)
    expect(paris[0]).toMatchObject({ kind: 'market', label: 'paris', contacts: 3 })
    expect(g.links.filter((l) => l.target === 'market:paris')).toEqual([
      { source: 'company:C001', target: 'market:paris', kind: 'market', value: 1 },
      { source: 'company:C002', target: 'market:paris', kind: 'market', value: 1 },
    ])
    expect(g.nodes.filter((n) => n.kind === 'market').map((n) => n.id)).toEqual([
      'market:frankfurt',
      'market:london',
      'market:madrid',
      'market:paris',
    ])
  })

  it('emits no market, tool or person node without a link', () => {
    const g = build({ visibleIds: new Set(['C002', 'C003']), layers: { people: true, markets: true, software: true } })
    const linked = new Set(g.links.flatMap((l) => [l.source, l.target]))
    for (const n of g.nodes) {
      if (n.kind === 'market' || n.kind === 'software' || n.kind === 'person') expect(linked.has(n.id), n.id).toBe(true)
    }
    // Hidden company C001 brings neither its market (London) nor its person.
    expect(node(g, 'market:london')).toBeUndefined()
    expect(node(g, 'person:P003')).toBeUndefined()
    // A blank tool name makes no node.
    expect(g.nodes.some((n) => n.id === 'software:')).toBe(false)
  })

  it('only links nodes that exist, and never duplicates a node', () => {
    for (const contactedOnly of [false, true]) {
      const g = build({ contactedOnly, layers: { people: true, markets: true, software: true } })
      const ids = g.nodes.map((n) => n.id)
      expect(new Set(ids).size).toBe(ids.length)
      const set = new Set(ids)
      for (const l of g.links) {
        expect(set.has(l.source), l.source).toBe(true)
        expect(set.has(l.target), l.target).toBe(true)
      }
    }
  })

  it('is deterministic and sorted by id', () => {
    const opts = { layers: { people: true, markets: true, software: true } }
    const a = build(opts)
    const b = buildGraph({ ...state, companies: [...state.companies].reverse() }, idx, {
      visibleIds: all,
      contactedOnly: false,
      ...opts,
    })
    expect(b).toEqual(a)
    const ids = a.nodes.map((n) => n.id)
    expect(ids).toEqual([...ids].sort())
  })

  it('handles an empty selection with the hub alone', () => {
    const g = build({ visibleIds: new Set() })
    expect(g.nodes.map((n) => n.id)).toEqual([HUB_ID])
    expect(g.links).toEqual([])
  })
})

describe('graphSignature', () => {
  it('is stable for unchanged data and changes with counts or stages', () => {
    const a = build()
    expect(graphSignature(build())).toBe(graphSignature(a))
    const more = {
      ...state,
      companies: state.companies.map((c) => (c.id === 'C002' ? { ...c, contacts_count: 4 } : c)),
    }
    expect(graphSignature(buildGraph(more, idx, { visibleIds: all, layers: noLayers, contactedOnly: false }))).not.toBe(
      graphSignature(a),
    )
    const moved = {
      ...state,
      companies: state.companies.map((c) => (c.id === 'C001' ? { ...c, stage: 'contacted' as const } : c)),
    }
    expect(graphSignature(buildGraph(moved, idx, { visibleIds: all, layers: noLayers, contactedOnly: false }))).not.toBe(
      graphSignature(a),
    )
  })

  it('ignores fields the graph does not draw', () => {
    const edited = { ...state, companies: state.companies.map((c) => ({ ...c, notes: 'changed', updated_at: 'later' })) }
    expect(graphSignature(buildGraph(edited, idx, { visibleIds: all, layers: noLayers, contactedOnly: false }))).toBe(
      graphSignature(build()),
    )
  })
})

describe('carryPositions', () => {
  it('keeps positions of nodes with the same id and returns new objects', () => {
    const prev = [{ id: 'a', x: 10, y: 20, vx: 1, vy: -1 }]
    const next = [{ id: 'a', label: 'A' }]
    const out = carryPositions(next, prev)
    expect(out[0]).toEqual({ id: 'a', label: 'A', x: 10, y: 20, vx: 1, vy: -1 })
    expect(out[0]).not.toBe(next[0])
    expect(next[0]).toEqual({ id: 'a', label: 'A' })
  })

  it('starts a new node beside a placed neighbour, preferring it to the hub', () => {
    const prev = [
      { id: HUB_ID, x: 0, y: 0, fx: 0, fy: 0 },
      { id: 'company:C1', x: 100, y: 50 },
    ]
    const next = [{ id: HUB_ID }, { id: 'company:C1' }, { id: 'person:P1' }, { id: 'company:C9' }]
    const links = [
      { source: HUB_ID, target: 'person:P1' },
      { source: 'person:P1', target: 'company:C1' },
    ]
    const out = carryPositions(next, prev, links)
    const p = out.find((n) => n.id === 'person:P1')!
    expect(Math.hypot((p.x ?? 0) - 100, (p.y ?? 0) - 50)).toBeCloseTo(12)
    // An unlinked new node is left for the simulation to place.
    const lone = out.find((n) => n.id === 'company:C9')!
    expect(lone.x).toBeUndefined()
    expect(out.find((n) => n.id === HUB_ID)).toMatchObject({ x: 0, y: 0, fx: 0, fy: 0 })
  })

  it('handles no previous graph', () => {
    expect(carryPositions([{ id: 'a' }], null)).toEqual([{ id: 'a' }])
  })
})
