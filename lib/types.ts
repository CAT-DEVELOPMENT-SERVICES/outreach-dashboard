import type { StageId } from './stages'

export interface Company {
  id: string
  name: string
  stage: StageId
  owner: string
  next_step: string
  next_step_due: string | null
  segment: string
  markets: string
  hq_city: string
  hq_country: string
  legal_entity: string
  ownership: string
  european_offices: string
  website: string
  contact_route: string
  fit_notes: string
  research_gaps: string
  researched_on: string
  notes: string
  created_at: string
  updated_at: string
  updated_by: string
  // Derived on read
  contacts_count: number
  outbound_count: number
  inbound_count: number
  last_contact: string | null
}

export interface Person {
  id: string
  company_id: string
  name: string
  title: string
  office: string
  role_group: string
  evidence: string
  source_url: string
  seen: string
  title_checked: boolean
  notes: string
  updated_at: string
  updated_by: string
}

export interface Project {
  id: string
  company_id: string
  type: string
  name: string
  city: string
  country: string
  capacity: string
  power_basis: string
  basis_as_stated: string
  status: string
  year: string
  evidence: string
  source_url: string
  updated_at: string
  updated_by: string
}

export interface Software {
  id: string
  company_id: string
  tool: string
  category: string
  evidence: string
  source_url: string
  updated_at: string
  updated_by: string
}

export interface Source {
  id: string
  company_id: string
  title: string
  publisher: string
  date: string
  type: string
  url: string
  updated_at: string
  updated_by: string
}

export interface Interaction {
  id: number
  company_id: string
  person_id: string | null
  date: string
  channel: string
  direction: string
  summary: string
  outcome: string
  next_step: string
  next_step_due: string | null
  logged_by: string
  created_at: string
  updated_at: string
}

export interface Activity {
  id: number
  at: string
  actor: string
  action: string
  entity: string
  entity_id: string
  company_id: string | null
  summary: string
}

export interface DashboardState {
  version: number
  companies: Company[]
  people: Person[]
  projects: Project[]
  software: Software[]
  sources: Source[]
  interactions: Interaction[]
  activity: Activity[]
}
