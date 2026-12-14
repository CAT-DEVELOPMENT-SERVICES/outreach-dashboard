// Knowledge graph data for the Graph view: Cat Development at the centre, the
// developers around it, a line to every company (and person) we have contacted,
// drawn thicker for more contacts. Pure, no React, so it is unit-tested.

import { splitList, type CompanyIndex } from './derive'
import { stageColour } from './stages'
import type { Company, DashboardState } from './types'

export interface GraphNode {
  id: string
  kind: 'hub' | 'company' | 'person' | 'market' | 'software'
  label: string
  companyId?: string
  stage?: string
  color: string
  val: number
  // Contacts logged: per company or person; for the hub, markets and tools the
  // total over the companies shown that they link to.
  contacts: number
}

export interface GraphLink {
  source: string
  target: string
  kind: 'contact' | 'works_at' | 'market' | 'uses'
  value: number
}

export interface GraphOptions {
  visibleIds: Set<string>
  layers: { people: boolean; markets: boolean; software: boolean }
  contactedOnly: boolean
}

export interface GraphData {
  nodes: GraphNode[]
  links: GraphLink[]
}

export const HUB_ID = 'hub'
export const HUB_LABEL = 'Cat Development'

// Colours of the node kinds that have no stage. Companies take their stage colour
// from lib/stages. The view draws on a dark navy canvas, so these are light.
export const KIND_COLOURS = {
  hub: '#2563eb',
  person: '#94a3b8',
  market: '#2dd4bf',
  software: '#a78bfa',
} as const

// Node sizes (force-graph "val": the radius grows with its square root).
export const HUB_VAL = 16
export const PERSON_VAL = 1
export const MARKET_VAL = 2
export const SOFTWARE_VAL = 1.5

export function companyVal(contacts: number): number {
  return 3 + 3 * Math.sqrt(Math.max(0, contacts))
}

function contactsOf(c: Pick<Company, 'contacts_count'>): number {
  const n = Number(c.contacts_count)
  return Number.isFinite(n) && n > 0 ? n : 0
}

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function linkKey(l: GraphLink): string {
  return `${l.source}\u0000${l.target}\u0000${l.kind}`
}

export function buildGraph(state: DashboardState, idx: CompanyIndex, opts: GraphOptions): GraphData {
  const nodes = new Map<string, GraphNode>()
  const links: GraphLink[] = []

  const companies = state.companies
    .filter((c) => opts.visibleIds.has(c.id))
    .filter((c) => !opts.contactedOnly || contactsOf(c) > 0)
    .sort(byId)

  let total = 0
  for (const c of companies) {
    const contacts = contactsOf(c)
    total += contacts
    const id = `company:${c.id}`
    nodes.set(id, {
      id,
      kind: 'company',
      label: c.name,
      companyId: c.id,
      stage: c.stage,
      color: stageColour(c.stage),
      val: companyVal(contacts),
      contacts,
    })
    if (contacts > 0) links.push({ source: HUB_ID, target: id, kind: 'contact', value: contacts })
  }

  if (opts.layers.people) {
    const byPerson = new Map<string, number>()
    for (const i of state.interactions) {
      if (i.person_id) byPerson.set(i.person_id, (byPerson.get(i.person_id) ?? 0) + 1)
    }
    for (const c of companies) {
      const companyNode = `company:${c.id}`
      for (const p of [...(idx.people.get(c.id) ?? [])].sort(byId)) {
        const id = `person:${p.id}`
        const contacts = byPerson.get(p.id) ?? 0
        nodes.set(id, {
          id,
          kind: 'person',
          label: p.name,
          companyId: c.id,
          color: KIND_COLOURS.person,
          val: PERSON_VAL,
          contacts,
        })
        links.push({ source: id, target: companyNode, kind: 'works_at', value: 1 })
        if (contacts > 0) links.push({ source: HUB_ID, target: id, kind: 'contact', value: contacts })
      }
    }
  }

  // Markets and tools are shared nodes: one per distinct name (case-insensitive,
  // trimmed), created only when a shown company links to it, so never orphaned.
  const addShared = (
    kind: 'market' | 'software',
    linkKind: 'market' | 'uses',
    val: number,
    namesOf: (c: Company) => string[],
  ) => {
    for (const c of companies) {
      const seen = new Set<string>()
      for (const raw of namesOf(c)) {
        const label = raw.trim()
        if (!label) continue
        const key = label.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        const id = `${kind}:${key}`
        let node = nodes.get(id)
        if (!node) {
          node = { id, kind, label, color: KIND_COLOURS[kind], val, contacts: 0 }
          nodes.set(id, node)
        }
        node.contacts += contactsOf(c)
        links.push({ source: `company:${c.id}`, target: id, kind: linkKind, value: 1 })
      }
    }
  }
  if (opts.layers.markets) addShared('market', 'market', MARKET_VAL, (c) => splitList(c.markets ?? ''))
  if (opts.layers.software) {
    addShared('software', 'uses', SOFTWARE_VAL, (c) => (idx.software.get(c.id) ?? []).map((s) => s.tool ?? ''))
  }

  nodes.set(HUB_ID, {
    id: HUB_ID,
    kind: 'hub',
    label: HUB_LABEL,
    color: KIND_COLOURS.hub,
    val: HUB_VAL,
    contacts: total,
  })

  const sortedLinks = links.sort((a, b) => {
    const ka = linkKey(a)
    const kb = linkKey(b)
    return ka < kb ? -1 : ka > kb ? 1 : 0
  })
  return { nodes: [...nodes.values()].sort(byId), links: sortedLinks }
}

// A string that changes only when what is drawn changes (ids, labels, stages,
// colours, sizes, counts and links). The view keeps the same graph object while
// it is unchanged, so a background refetch does not restart the layout.
export function graphSignature(g: GraphData): string {
  return JSON.stringify([
    g.nodes.map((n) => [n.id, n.kind, n.label, n.companyId ?? '', n.stage ?? '', n.color, n.val, n.contacts]),
    g.links.map((l) => [l.source, l.target, l.kind, l.value]),
  ])
}

export interface Positioned {
  x?: number
  y?: number
  vx?: number
  vy?: number
  fx?: number
  fy?: number
}

const POS_KEYS = ['x', 'y', 'vx', 'vy', 'fx', 'fy'] as const

// Copies of the next nodes that keep the position and velocity of the previous
// node with the same id, so the layout does not jump when the data changes. A
// new node starts next to a linked node that already has a position (a person
// beside their company), or is left for the simulation to place.
export function carryPositions<N extends { id: string }>(
  next: readonly N[],
  prev: readonly ({ id: string } & Positioned)[] | null | undefined,
  links: readonly { source: string; target: string }[] = [],
): (N & Positioned)[] {
  const old = new Map((prev ?? []).map((n) => [n.id, n]))
  const out = next.map((n) => {
    const copy = { ...n } as N & Positioned
    const o = old.get(n.id)
    if (o) {
      const pos: Positioned = {}
      for (const k of POS_KEYS) if (typeof o[k] === 'number' && Number.isFinite(o[k])) pos[k] = o[k]
      Object.assign(copy, pos)
    }
    return copy
  })

  const byNodeId = new Map(out.map((n) => [n.id, n]))
  const neighbours = new Map<string, string[]>()
  for (const l of links) {
    for (const [a, b] of [
      [l.source, l.target],
      [l.target, l.source],
    ]) {
      const list = neighbours.get(a)
      if (list) list.push(b)
      else neighbours.set(a, [b])
    }
  }
  let k = 0
  for (const n of out) {
    if (typeof n.x === 'number' && typeof n.y === 'number') continue
    // Prefer the company (or other neighbour) to the hub, which every contacted
    // node links to.
    const placed = (neighbours.get(n.id) ?? [])
      .map((id) => byNodeId.get(id))
      .filter((m): m is N & Positioned => !!m && old.has(m.id) && typeof m.x === 'number' && typeof m.y === 'number')
    const anchor = placed.find((m) => m.id !== HUB_ID) ?? placed[0]
    if (!anchor) continue
    k += 1
    const angle = k * 2.399963 // golden angle, so siblings do not overlap
    n.x = (anchor.x as number) + 12 * Math.cos(angle)
    n.y = (anchor.y as number) + 12 * Math.sin(angle)
  }
  return out
}
