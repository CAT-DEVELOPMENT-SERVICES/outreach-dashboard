// Pure helpers shared by the views. No React here, so they are unit-tested.

import { stageLabel } from './stages'
import type { Activity, Company, DashboardState, Interaction, Person, Project, Software, Source } from './types'

export interface CompanyIndex {
  byId: Map<string, Company>
  people: Map<string, Person[]>
  projects: Map<string, Project[]>
  software: Map<string, Software[]>
  sources: Map<string, Source[]>
  interactions: Map<string, Interaction[]>
  personById: Map<string, Person>
}

function group<T extends { company_id: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const list = m.get(r.company_id)
    if (list) list.push(r)
    else m.set(r.company_id, [r])
  }
  return m
}

export function indexState(s: DashboardState): CompanyIndex {
  return {
    byId: new Map(s.companies.map((c) => [c.id, c])),
    people: group(s.people),
    projects: group(s.projects),
    software: group(s.software),
    sources: group(s.sources),
    interactions: group(s.interactions),
    personById: new Map(s.people.map((p) => [p.id, p])),
  }
}

// ------------------------------------------------------- removed developers

// The opening of the activity row a removal records, "removed Example Edge
// (C012)". The feed reads the name back from it (removedDevelopers).
const REMOVED = 'removed '
const idMark = (id: string) => ` (${id})`

export function removalSummary(name: string, id: string): string {
  return `${REMOVED}${name}${idMark(id)}`
}

const isRemoval = (a: Activity) => a.action === 'delete' && a.entity === 'company'

// Names of developers removed from the board, by id, read from the removal
// rows among the given activity.
export function removedDevelopers(activity: Activity[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const a of activity) {
    if (!isRemoval(a) || out.has(a.entity_id)) continue
    const end = a.summary.lastIndexOf(idMark(a.entity_id))
    if (a.summary.startsWith(REMOVED) && end > REMOVED.length) out.set(a.entity_id, a.summary.slice(REMOVED.length, end))
  }
  return out
}

// The line an activity row shows for its developer once it has left the
// board: its name and id when the feed holds its removal, else its id alone
// (a developer gone in a Replace, which records no removal row). Null when the
// row is about no developer, its developer is still on the board, or it is the
// removal row itself, whose summary names it.
export function goneDeveloperLabel(a: Activity, idx: Pick<CompanyIndex, 'byId'>, removed: Map<string, string>): string | null {
  if (!a.company_id || idx.byId.has(a.company_id) || isRemoval(a)) return null
  const name = removed.get(a.company_id)
  return name ? `${name} (${a.company_id}), removed` : `${a.company_id}, no longer on the board`
}

// What the dashboard says when the developer whose drawer is open leaves the
// board in a refresh: who removed it, from its removal row, and that the
// drawer closed with it.
export function removedNotice(name: string, id: string, activity: Activity[], me: string): string {
  const row = activity.find((a) => isRemoval(a) && a.entity_id === id)
  if (!row) return `${name} is no longer on the board, so its drawer closed.`
  if (me && row.actor === me) return `${name} was removed in another window, so its drawer closed.`
  return `${name} was removed by ${row.actor}, so its drawer closed.`
}

// Markets are stored as one text field, separated by semicolons or commas.
export function splitList(value: string): string[] {
  return value
    .split(/[;,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function isOverdue(c: Pick<Company, 'next_step_due'>, todayIso: string): boolean {
  return Boolean(c.next_step_due && c.next_step_due < todayIso)
}

// A next step and its due date are a pair (no step is '', no date is null).
// True when the company's pair is the one the contact carries.
export function sameNextStep(
  c: Pick<Company, 'next_step' | 'next_step_due'>,
  i: Pick<Interaction, 'next_step' | 'next_step_due'>,
): boolean {
  return (c.next_step ?? '') === (i.next_step ?? '') && (c.next_step_due ?? null) === (i.next_step_due ?? null)
}

type ContactPair = Pick<Interaction, 'direction' | 'next_step' | 'next_step_due'>

// What deleting a logged contact also changes on its company, as the server
// does it (deleteInteraction in lib/repo.ts). remaining holds the company's
// other contacts, those left once this one is gone. The next step is cleared
// only while no remaining contact carries the same pair, so deleting one of two
// identical contacts keeps it.
export function contactDeleteEffects(
  i: ContactPair,
  c: Pick<Company, 'stage' | 'next_step' | 'next_step_due'>,
  remaining: readonly ContactPair[],
): { clearsNextStep: boolean; backToNeedToContact: boolean } {
  return {
    clearsNextStep: Boolean(i.next_step || i.next_step_due) && sameNextStep(c, i) && !remaining.some((r) => sameNextStep(c, r)),
    backToNeedToContact:
      i.direction === 'Outbound' && c.stage === 'contacted' && !remaining.some((r) => r.direction === 'Outbound'),
  }
}

// The confirmation before deleting a logged contact: says what else changes.
// others holds the company's other logged contacts.
export function deleteContactQuestion(
  what: string,
  i: ContactPair,
  c: Pick<Company, 'stage' | 'next_step' | 'next_step_due'>,
  others: readonly ContactPair[],
): string {
  const effects = contactDeleteEffects(i, c, others)
  const parts = [`Delete the ${what}?`]
  if (effects.clearsNextStep) parts.push("The company's next step and due date, which this contact set, are cleared.")
  if (effects.backToNeedToContact) {
    parts.push(`No other outbound contact is logged, so the company goes back to ${stageLabel('need_to_contact')}.`)
  }
  parts.push('The count of contacts goes down by one.')
  return parts.join(' ')
}

export function isDueSoon(c: Pick<Company, 'next_step_due'>, todayIso: string, days = 7): boolean {
  if (!c.next_step_due || c.next_step_due < todayIso) return false
  const limit = new Date(`${todayIso}T00:00:00Z`)
  limit.setUTCDate(limit.getUTCDate() + days)
  return c.next_step_due <= limit.toISOString().slice(0, 10)
}

export function daysSince(dateIso: string | null, todayIso: string): number | null {
  if (!dateIso) return null
  const a = Date.parse(`${dateIso}T00:00:00Z`)
  const b = Date.parse(`${todayIso}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return null
  return Math.round((b - a) / 86_400_000)
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

// A company matches a search if its own fields, its people, projects or tools
// contain every word of the query (accents and case ignored).
export function matchesSearch(c: Company, idx: CompanyIndex, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = fold(
    [
      c.id,
      c.name,
      c.segment,
      c.markets,
      c.hq_city,
      c.hq_country,
      c.owner,
      c.ownership,
      c.legal_entity,
      c.next_step,
      ...(idx.people.get(c.id) ?? []).map((p) => `${p.name} ${p.title}`),
      ...(idx.projects.get(c.id) ?? []).map((p) => `${p.name} ${p.city} ${p.country}`),
      ...(idx.software.get(c.id) ?? []).map((s) => s.tool),
    ].join(' \u0001 '),
  )
  return words.every((w) => hay.includes(w))
}

// Capacity as recorded (often free text with its own unit). A bare number gets
// the unit of its power basis; the basis itself is shown next to it as a badge.
export function capacityText(p: Pick<Project, 'capacity' | 'power_basis'>): string {
  const cap = p.capacity.trim()
  if (!cap || /^not public$/i.test(cap)) return 'not public'
  if (/^[\d.,]+$/.test(cap)) {
    const unit: Record<string, string> = {
      'IT MW': 'MW',
      'facility MW': 'MW',
      MVA: 'MVA',
      'MW (basis not stated)': 'MW',
    }
    return unit[p.power_basis] ? `${cap} ${unit[p.power_basis]}` : cap
  }
  return cap
}

// The power basis badge: IT MW, facility MW, MVA, MW (basis not stated),
// several bases (see note) or not public. Never blank.
export function basisLabel(p: Pick<Project, 'power_basis'>): string {
  return p.power_basis.trim() || 'not public'
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
