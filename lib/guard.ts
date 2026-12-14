// Personal-data guard. The dashboard stores companies and named people in their
// professional role only: never a person's email address, phone number or
// personal profile link. Organisation mailboxes (info@, press@ and similar) are
// allowed; phone numbers are allowed only in a company's contact route
// (switchboards).

const EMAIL = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const PROFILE = /linkedin\.com\/(?:in|pub)\//i
// A run of digits with common separators, 9 to 15 digits, starting the way
// phone numbers do (+, 00 or 0). Years, dates, capacities and company numbers
// do not start that way, which keeps false alarms low. A run starting 000 is
// never a phone number (no country code starts with 0) but is how French ICPE
// installation numbers are written, so it is not flagged.
const PHONE_CANDIDATE = /(?:\+|\(0|\b0)[\d\s().\/-]{7,}\d/g

const ROLE_LOCAL =
  /^(info|information|contact|contacts|contactus|hello|hi|enquiries|enquiry|inquiries|inquiry|sales|press|presse|media|pr|news|marketing|communication|communications|comms|ir|investor|investors|investorrelations|partnerships|partnership|partners|bd|business|commercial|office|reception|accueil|admin|support|service|services|helpdesk|datacenter|datacenters|datacentre|datacentres|leasing|lettings|realestate|property|properties|development|developments|projects|team|general|mail|kontakt|anfrage|vertrieb|contato|geral|hej|post)([._+-].*)?$/i

export interface GuardOptions {
  allowPhone?: boolean
}

export function findPersonalData(text: string, opts: GuardOptions = {}): string[] {
  if (!text) return []
  const issues: string[] = []
  for (const m of text.matchAll(EMAIL)) {
    const local = m[0].split('@')[0]
    if (!ROLE_LOCAL.test(local)) issues.push(`a personal email address (${mask(m[0])})`)
  }
  if (PROFILE.test(text)) issues.push('a personal profile link (linkedin.com/in/...)')
  if (!opts.allowPhone) {
    // Long numeric ids inside links are not phone numbers.
    const withoutLinks = text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    for (const m of withoutLinks.matchAll(PHONE_CANDIDATE)) {
      const digits = m[0].replace(/\D/g, '')
      if (!m[0].startsWith('+') && digits.startsWith('000')) continue
      if (digits.length >= 9 && digits.length <= 15) {
        issues.push(`a phone number (${mask(m[0].trim())})`)
      }
    }
  }
  return issues
}

function mask(s: string): string {
  if (s.length <= 4) return '****'
  return `${s.slice(0, 2)}...${s.slice(-2)}`
}

// Fields where a switchboard number is acceptable.
export const PHONE_ALLOWED_FIELDS = new Set(['companies.contact_route'])

export function guardRecord(table: string, record: Record<string, unknown>): string[] {
  const issues: string[] = []
  for (const [key, value] of Object.entries(record)) {
    if (typeof value !== 'string' || !value) continue
    const found = findPersonalData(value, { allowPhone: PHONE_ALLOWED_FIELDS.has(`${table}.${key}`) })
    for (const f of found) issues.push(`${key}: ${f}`)
  }
  return issues
}
