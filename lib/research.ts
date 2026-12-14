// Research files: the format the research brief produces (docs/research.md).
// One object per company with its leaders, completed and pipeline projects,
// software evidence and sources. The dashboard turns each into rows, giving
// new companies fresh ids and adding only what a known company lacks.

import { z } from 'zod'
import { POWER_BASES } from './stages'

const s = z.preprocess((v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v), z.string().trim().max(5000))

const Leader = z.object({
  name: s,
  title: s.optional(),
  office: s.optional(),
  source_url: s.optional(),
  source_type: s.optional(),
  seen: s.optional(),
})
const Completed = z.object({
  project: s,
  city: s.optional(),
  country: s.optional(),
  capacity: s.optional(),
  basis: s.optional(),
  year: s.optional(),
  source_url: s.optional(),
  source_type: s.optional(),
  evidence: s.optional(),
})
const Pipeline = Completed.extend({ status: s.optional(), expected: s.optional() })
const Tool = z.object({ tool: s, category: s.optional(), evidence: s.optional(), source_url: s.optional() })
const Src = z.object({ url: s.optional(), title: s.optional(), publisher: s.optional(), date: s.optional(), type: s.optional() })

export const ResearchCompany = z.object({
  key: s.optional(),
  company: z.string().trim().min(1).max(300),
  legal_or_parent: s.optional(),
  ownership: s.optional(),
  segment: s.optional(),
  hq_city: s.optional(),
  hq_country: s.optional(),
  website: s.optional(),
  european_offices: s.optional(),
  fit_notes: s.optional(),
  markets: s.optional(),
  leadership: z.array(Leader).max(200).default([]),
  completed: z.array(Completed).max(500).default([]),
  pipeline: z.array(Pipeline).max(500).default([]),
  software: z.array(Tool).max(200).default([]),
  sources: z.array(Src).max(1000).default([]),
  gaps: s.optional(),
})
export type ResearchCompanyT = z.infer<typeof ResearchCompany>

// Accepts a bare list or { companies: [...] }.
export const ResearchFile = z.union([
  z.array(ResearchCompany).min(1).max(500),
  z.object({ companies: z.array(ResearchCompany).min(1).max(500) }).transform((v) => v.companies),
])

export function isResearchFile(data: unknown): boolean {
  const list = Array.isArray(data) ? data : (data as { companies?: unknown })?.companies
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    typeof list[0] === 'object' &&
    list[0] !== null &&
    'company' in list[0] &&
    !('id' in list[0])
  )
}

const CANON = new Set<string>(POWER_BASES)

// The basis exactly as the research recorded it, mapped to the six values the
// dashboard uses. Anything mixed or unclear becomes "several bases (see note)";
// the original wording is kept in "basis as stated".
export function normaliseBasis(raw: string | undefined): string {
  const v = (raw ?? '').trim()
  if (CANON.has(v)) return v
  if (!v || /^(none|n\/a|not public)$/i.test(v)) return 'not public'
  const low = v.toLowerCase()
  const kinds = new Set<string>()
  if (/\bit mw\b|\bit load|\bmw it\b/.test(low)) kinds.add('IT MW')
  if (/\bmva\b/.test(low)) kinds.add('MVA')
  if (/facility|feed|supply|site power|connection|secured power|grid/.test(low)) kinds.add('facility MW')
  if (/basis not stated/.test(low) || /^mw$/.test(low)) kinds.add('MW (basis not stated)')
  if (kinds.size === 1) return [...kinds][0]
  return 'several bases (see note)'
}

// Role groups as in the research tracker. Order matters: a development title
// wins over a country title, which wins over a general executive title.
export function roleGroup(title: string | undefined): string {
  const t = (title ?? '').toLowerCase()
  if (
    /develop|développement|entwicklung|utveckling|desenvolvimento|real estate|immobili|\bsite|\bland\b|foncier|acquisition|expansion|construction|\bbau|design|energy|énergie|power|infrastructure|engineering|investment|investissement/.test(
      t,
    )
  )
    return 'Development, land and construction'
  if (
    /country|general manager|head of (france|uk|iberia|nordics|dach|austria|portugal|sweden)|\b(france|uk|united kingdom|iberia|nordic|nordics|dach|austria|portugal|sweden|emea|europe|benelux)\b/.test(
      t,
    )
  )
    return 'Regional and country leadership'
  if (
    /chief|\bceo\b|\bcfo\b|\bcoo\b|\bcto\b|\bcco\b|\bcro\b|founder|fondat|chair|president|président|presidente|directeur général|directrice générale|director general|directeur financier|directeur administratif|\bdaf\b|geschäftsführ|vorstand|\bvd\b|verkställande|managing director|administrador/.test(
      t,
    )
  )
    return 'Executive'
  if (/director|directeur|directrice|officer|board|member|prokurist|conseil|aufsichtsrat|styrelse/.test(t)) return 'Board and other directors'
  return 'Other'
}

export function evidenceLabel(t: string | undefined): string {
  const v = (t ?? '').toLowerCase()
  if (!v) return 'see source'
  if (v.includes('unverified') || v.includes('aggregator')) return 'aggregator (unverified)'
  if (v.includes('market model')) return 'Cat Development market model'
  for (const [k, label] of [
    ['registry', 'registry'],
    ['regulator', 'regulator'],
    ['annual report', 'annual report'],
    ['company', 'company source'],
    ['press', 'press'],
    ['vendor', 'vendor source'],
    ['job', 'job advert'],
  ] as const) {
    if (v.includes(k)) return label
  }
  return t ?? 'see source'
}

// Keys compare names in any script (Latin, Greek, Cyrillic and others):
// without accents, case or punctuation. Accents are the combining marks
// U+0300 to U+036F; other marks, such as Indic vowel signs, are part of the
// word and stay.
function fold(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}
const NOT_WORD = /[^\p{L}\p{M}\p{N}]/gu
const LEGAL_SUFFIX = /(?<![\p{L}\p{M}\p{N}])(sas|sa|sarl|ltd|limited|plc|gmbh|ab|inc|llc|bv|nv|se|kg|co|socimi|holdings?|group|groupe)(?![\p{L}\p{M}\p{N}])/gu

// Names compared without accents, case, punctuation or legal suffixes.
export function companyKey(name: string): string {
  return fold(name).replace(LEGAL_SUFFIX, ' ').replace(NOT_WORD, '')
}

export function plainKey(s: string): string {
  return fold(s).replace(NOT_WORD, '')
}

// plainKey, or for text with no letter or digit at all the trimmed lower-case
// text, so that such a name still matches itself and nothing else.
export function matchKey(s: string): string {
  return plainKey(s) || s.trim().toLowerCase()
}

export function hostKey(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

export interface CompanyRef {
  id: string
  name: string
  website: string
}

// The name part of "the same developer": companyKey, or for a name made only
// of legal words (such as "Group") or of symbols, matchKey, so it still
// matches itself.
export function nameKey(name: string): string {
  return companyKey(name) || matchKey(name)
}

export interface CompanyMatch {
  company: CompanyRef
  by: 'name' | 'website'
}

// One rule for "may be the same developer", shared by Add developer, drawer
// edits and research files: the same name by nameKey, or a website on the same
// host. An empty key never matches. The first company added under a key keeps
// it, so loading rows in id order makes the oldest company win. Merge asks more
// of an id (lib/repo.ts sameRecord): the same name, because group companies
// can share a website host.
export class CompanyMatcher {
  private byName = new Map<string, CompanyRef>()
  private byHost = new Map<string, CompanyRef>()

  constructor(rows: CompanyRef[] = []) {
    for (const r of rows) this.add(r)
  }

  add(r: CompanyRef): void {
    const k = nameKey(r.name)
    if (k && !this.byName.has(k)) this.byName.set(k, r)
    const h = hostKey(r.website)
    if (h && !this.byHost.has(h)) this.byHost.set(h, r)
  }

  find(name: string, website?: string): CompanyMatch | undefined {
    const k = nameKey(name)
    const byName = k ? this.byName.get(k) : undefined
    if (byName) return { company: byName, by: 'name' }
    return this.findWebsite(website)
  }

  findWebsite(website: string | undefined): CompanyMatch | undefined {
    const h = hostKey(website)
    const byHost = h ? this.byHost.get(h) : undefined
    return byHost ? { company: byHost, by: 'website' } : undefined
  }
}
