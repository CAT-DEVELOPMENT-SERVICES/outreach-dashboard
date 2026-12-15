import { z } from 'zod'
import { CHANNELS, DIRECTIONS, STAGE_IDS } from './stages'

const SHORT = 300
const LONG = 5000

const text = (max = SHORT) => z.string().trim().max(max)
const required = (max = SHORT) => z.string().trim().min(1, 'Required').max(max)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine(validCalendarDate, 'Not a real date')
const optionalDate = z
  .union([isoDate, z.literal(''), z.null()])
  .transform((v) => (v ? v : null))
const url = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'Must start with http:// or https://')

function validCalendarDate(v: string): boolean {
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export const companyFields = {
  name: required(),
  stage: z.enum(STAGE_IDS),
  owner: text(),
  next_step: text(1000),
  next_step_due: optionalDate,
  segment: text(),
  markets: text(1000),
  hq_city: text(),
  hq_country: text(),
  legal_entity: text(1000),
  ownership: text(1000),
  european_offices: text(LONG),
  website: url,
  contact_route: text(1000),
  fit_notes: text(LONG),
  research_gaps: text(LONG),
  researched_on: text(),
  notes: text(LONG),
}
export const CompanyCreate = z.object(companyFields).partial().required({ name: true }).strict()
export const CompanyPatch = z.object(companyFields).partial().strict()
// Removing a developer: the id from the address, and its name typed again.
export const CompanyId = z.string().regex(/^C[0-9]{3,}$/, 'Not a company id')
export const CompanyDelete = z.object({ confirm: z.string().trim().max(SHORT) }).strict()

export const personFields = {
  company_id: required(),
  name: required(),
  title: text(),
  office: text(),
  role_group: text(),
  evidence: text(LONG),
  source_url: url,
  seen: text(),
  title_checked: z.boolean(),
  notes: text(LONG),
}
export const PersonCreate = z.object(personFields).partial().required({ company_id: true, name: true }).strict()
export const PersonPatch = z.object(personFields).omit({ company_id: true }).partial().strict()

export const projectFields = {
  company_id: required(),
  type: text(),
  name: required(),
  city: text(),
  country: text(),
  capacity: text(),
  power_basis: text(),
  basis_as_stated: text(),
  status: text(),
  year: text(),
  evidence: text(LONG),
  source_url: url,
}
export const ProjectCreate = z.object(projectFields).partial().required({ company_id: true, name: true }).strict()
export const ProjectPatch = z.object(projectFields).omit({ company_id: true }).partial().strict()

export const softwareFields = {
  company_id: required(),
  tool: required(),
  category: text(),
  evidence: text(LONG),
  source_url: url,
}
export const SoftwareCreate = z.object(softwareFields).partial().required({ company_id: true, tool: true }).strict()
export const SoftwarePatch = z.object(softwareFields).omit({ company_id: true }).partial().strict()

export const sourceFields = {
  company_id: required(),
  title: text(1000),
  publisher: text(),
  date: text(),
  type: text(),
  url: url,
}
export const SourceCreate = z
  .object(sourceFields)
  .partial()
  .required({ company_id: true })
  .strict()
  .refine((v) => Boolean(v.title || v.url), 'Give a title or a link')
export const SourcePatch = z.object(sourceFields).omit({ company_id: true }).partial().strict()

export const interactionFields = {
  company_id: required(),
  person_id: z
    .union([z.string().trim().max(20), z.null()])
    .transform((v) => (v ? v : null)),
  date: isoDate,
  channel: z.enum(CHANNELS),
  direction: z.enum(DIRECTIONS),
  summary: text(LONG),
  outcome: text(1000),
  next_step: text(1000),
  next_step_due: optionalDate,
}
export const InteractionCreate = z
  .object(interactionFields)
  .partial()
  .required({ company_id: true, date: true, channel: true, direction: true })
  .strict()
export const InteractionPatch = z.object(interactionFields).omit({ company_id: true }).partial().strict()

export const LoginBody = z
  .object({
    email: z.string().trim().min(3, 'Enter your work email').max(254),
    password: z.string().min(1).max(500),
    next: z.string().max(500).optional(),
  })
  .strict()

export function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 8)
    .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
    .join('; ')
}
