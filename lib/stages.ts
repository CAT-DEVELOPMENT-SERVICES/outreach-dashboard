// Outreach stages, in board order. Edit labels or add stages here; ids are stored
// in the database, so renaming an id needs a data migration.
export const STAGES = [
  { id: 'need_to_contact', label: 'Need to contact', hint: 'Researched, not yet approached', colour: '#64748b' },
  { id: 'contacted', label: 'Contacted', hint: 'First message sent, no reply yet', colour: '#2563eb' },
  { id: 'follow_up', label: 'Follow up', hint: 'Chase or answer due', colour: '#d97706' },
  { id: 'in_conversation', label: 'In conversation', hint: 'Two-way exchange under way', colour: '#7c3aed' },
  { id: 'meeting_booked', label: 'Meeting booked', hint: 'Call or meeting in the diary', colour: '#0891b2' },
  { id: 'pilot', label: 'Pilot', hint: 'Pilot proposed or running', colour: '#db2777' },
  { id: 'client', label: 'Client', hint: 'Paying client', colour: '#16a34a' },
  { id: 'parked', label: 'Parked', hint: 'Not a fit now, or declined', colour: '#9ca3af' },
] as const

export type StageId = (typeof STAGES)[number]['id']

export const STAGE_IDS = STAGES.map((s) => s.id) as [StageId, ...StageId[]]

export const DEFAULT_STAGE: StageId = 'need_to_contact'

export function stageLabel(id: string): string {
  return STAGES.find((s) => s.id === id)?.label ?? id
}

export function stageColour(id: string): string {
  return STAGES.find((s) => s.id === id)?.colour ?? '#64748b'
}

// Statuses used in the Google Sheet tracker, mapped to dashboard stages on import.
const SHEET_STATUS: Record<string, StageId> = {
  'not contacted': 'need_to_contact',
  researching: 'need_to_contact',
  contacted: 'contacted',
  'follow up': 'follow_up',
  'in conversation': 'in_conversation',
  'meeting booked': 'meeting_booked',
  'pilot proposed': 'pilot',
  'pilot running': 'pilot',
  client: 'client',
  'not a fit': 'parked',
  parked: 'parked',
}

export function stageFromAny(value: unknown): StageId | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const v = value.trim()
  if ((STAGE_IDS as readonly string[]).includes(v)) return v as StageId
  return SHEET_STATUS[v.toLowerCase()] ?? null
}

export const CHANNELS = ['Email', 'Phone', 'Video call', 'Meeting', 'Event', 'LinkedIn message', 'Web form', 'Other'] as const
export const DIRECTIONS = ['Outbound', 'Inbound'] as const
export const PROJECT_TYPES = ['Completed', 'Pipeline'] as const
export const POWER_BASES = [
  'IT MW',
  'facility MW',
  'MVA',
  'MW (basis not stated)',
  'several bases (see note)',
  'not public',
] as const
// Role groups as used in the research tracker.
export const ROLE_GROUPS = [
  'Executive',
  'Development, land and construction',
  'Regional and country leadership',
  'Board and other directors',
  'Other',
] as const
