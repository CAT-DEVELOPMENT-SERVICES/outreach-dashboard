// Personal-data guard. The dashboard stores companies and named people in their
// professional role only: never a person's email address, phone number or
// personal profile link. Organisation mailboxes (info@, press@ and similar) are
// allowed; phone numbers are allowed only in a company's contact route
// (switchboards).
//
// Every value is checked as it reads, not as it is encoded: NFKC first, so
// fullwidth and other compatibility forms count as their plain characters ('＠'
// is '@', '＋' is '+', '０６' is '06'), then percent escapes decoded ('%40' is
// '@', '%2F' is '/'), so a redirect link that wraps a profile link is seen too.

// A plain address, in any script. Each pattern starts only at the start of a
// word (the lookbehind), which also keeps long values quick to check.
const EMAIL = /(?<![\p{L}\p{N}._%+'-])[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu

// An address written to slip past scrapers: jane(at)example.com,
// jane [at] example [dot] com, jane @ example.com.
const DOT_WORD = String.raw`\s*[(\[{<]\s*(?:dot|\.)\s*[)\]}>]\s*|\s+dot\s+`
const DOMAIN = String.raw`(?:[\p{L}\p{N}-]+(?:\.|${DOT_WORD}))+\p{L}{2,}(?![\p{L}\p{N}])`
const MARKED_AT = new RegExp(
  String.raw`(?<![\p{L}\p{N}._%+'-])([\p{L}\p{N}._%+'-]+)(?:\s*[(\[{<]\s*at\s*[)\]}>]\s*|\s+@\s*|\s*@\s+)(${DOMAIN})`,
  'giu',
)
// With a plain ' at ' it is an address only when the word before looks like one
// (a dot, underscore or plus inside: jane.doe at example.com) or the domain
// spells out 'dot'. Prose such as "the portal at portal.example.com" is not an
// address, nor is a domain followed by a path or starting www.
const SPACED_AT = new RegExp(
  String.raw`(?<![\p{L}\p{N}._%+'-])([\p{L}\p{N}]+(?:[._+-][\p{L}\p{N}]+)*)\s+at\s+(${DOMAIN})(?![\/:?#]|\.[\p{L}\p{N}])`,
  'giu',
)

// Links to a person's own page. LinkedIn company and showcase pages are fine.
// On X, Twitter, Facebook and Instagram a company's account cannot be told
// from a person's, so every account link there is refused. Group 1 names the
// kind of link in the message.
const PROFILE: RegExp[] = [
  /(linkedin\.com\/(?:mwlite\/)?(?:in|pub|profile)\/)/i,
  /(?<![\w-])(lnkd\.in\/)\S/i,
  /(xing\.com\/profile\/)/i,
  /(?<![\w-])(wa\.me\/)\S/i,
  /(?<![\w-])(t\.me\/)[\w+]/i,
  /(?<![\w-])((?:x|twitter)\.com\/)[\w@]/i,
  /(?<![\w-])((?:facebook|fb)\.com\/)[\w.@-]/i,
  /(?<![\w-])(instagram\.com\/)[\w.]/i,
]

// A run of digits with common separators, 9 to 15 digits, starting the way
// phone numbers do: +, (0, or 0 at the start of a word or straight after a
// phone label (Tel0612345678, tel:06...). Years, dates, capacities and company
// numbers do not start that way. A run starting 000 is never a phone number (no
// country code starts with 0) but is how French ICPE installation numbers are
// written, so it is not flagged.
const PHONE_LABEL = String.raw`(?<!\p{L})(?:tel|tél|tele|telefon|telephone|téléphone|phone|fon|mob|mobile|portable|cell|gsm|fax|ph|tlf|tfn)`
const LEADING = new RegExp(String.raw`(?:\+|\(0|(?=0)(?:(?<![\p{L}\p{N}_])|(?<=${PHONE_LABEL}[.:]?))0)[\d\s().\/-]{7,}\d`, 'giu')
// North American numbers: (212) 555-0199, 212-555-0199, 212.555.0199.
const NANP = /(?<![\p{N}.,])(?:\(\d{3}\) ?\d{3}[-. ]|\d{3}([-. ])\d{3}\1)\d{4}(?!\p{N}|[.,]\p{N})/gu
// International numbers written without the plus: 44 20 7946 0958,
// 33 6 12 34 56 78. A country code of one to three digits, then groups of one
// to four digits, one separator throughout, 10 to 15 digits in all.
const INTL = /(?<![\p{N}.,+\-\/])[1-9]\d{0,2}([-. ])\d{1,4}(?:\1\d{1,4})+(?!\p{N}|[.,]\p{N})/gu

// A number straight after a company register label is that register's number
// (SIRET 552 100 554 00013, VAT BE 0123.456.789), and one followed by a unit is
// a figure (1 200 MW, 10 20 30 40 60 MW).
const REGISTER_BEFORE =
  /\b(?:siret|siren|rcs|tva|vat|kvk|hrb|hra|cvr|iva|nif|nipc|uid|cro|abn|ein|duns|lei|bce|kbo|orgnr|org\.?\s?nr|organisationsnummer|company\s+(?:no|number)|registration\s+(?:no|number)|registered\s+number)\b[\s.:°n#-]*(?:[a-z]{2}[\s-]?)?$/i
const UNIT_AFTER =
  /^\s*(?:mw|mwe|mwit|kw|kwe|gw|mva|kva|kv|mwh|gwh|twh|m2|m3|sqm|sq\.?\s?(?:ft|m)|ft2|ha|hectares?|acres?|%|eur|€|usd|\$|gbp|£)(?!\p{L})/iu

const ROLE_LOCAL =
  /^(info|information|contact|contacts|contactus|hello|hi|enquiries|enquiry|inquiries|inquiry|sales|press|presse|media|pr|news|marketing|communication|communications|comms|ir|investor|investors|investorrelations|partnerships|partnership|partners|bd|business|commercial|office|reception|accueil|admin|support|service|services|helpdesk|datacenter|datacenters|datacentre|datacentres|leasing|lettings|realestate|property|properties|development|developments|projects|team|general|mail|kontakt|anfrage|vertrieb|contato|geral|hej|post)([._+-].*)?$/i

export interface GuardOptions {
  allowPhone?: boolean
}

// The text as the guard reads it: NFKC, then percent escapes decoded (a few
// rounds, for links encoded twice). A run of escapes that is not valid UTF-8
// keeps its non-ASCII escapes as written.
export function normalise(text: string): string {
  let s = text.normalize('NFKC')
  for (let round = 0; round < 3; round++) {
    const next = decodePercent(s).normalize('NFKC')
    if (next === s) break
    s = next
  }
  return s
}

function decodePercent(s: string): string {
  return s.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run)
    } catch {
      return run.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    }
  })
}

export function findPersonalData(text: string, opts: GuardOptions = {}): string[] {
  if (!text) return []
  const issues: string[] = []
  const t = normalise(text)

  for (const m of t.matchAll(EMAIL)) {
    const local = m[0].split('@')[0]
    if (!ROLE_LOCAL.test(local)) issues.push(`a personal email address (${mask(m[0])})`)
  }
  for (const m of t.matchAll(MARKED_AT)) {
    if (!ROLE_LOCAL.test(m[1])) issues.push(`a personal email address (${mask(m[0].trim())})`)
  }
  for (const m of t.matchAll(SPACED_AT)) {
    const local = m[1]
    const domain = m[2]
    const addressLike = /[._+]/.test(local) || !/^[^\s()[\]{}<>]+$/.test(domain)
    if (!addressLike || /^www\./i.test(domain) || ROLE_LOCAL.test(local)) continue
    issues.push(`a personal email address (${mask(m[0].trim())})`)
  }

  for (const re of PROFILE) {
    const m = t.match(re)
    if (m) issues.push(`a personal profile link (${m[1].toLowerCase()}...)`)
  }

  if (!opts.allowPhone) {
    // Long numeric ids inside links are not phone numbers. Links are cut out
    // before percent escapes are decoded, so an escaped space cannot split one.
    const raw = text.normalize('NFKC').replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    for (const p of findPhones(normalise(raw))) issues.push(`a phone number (${mask(p)})`)
  }
  return issues
}

function findPhones(text: string): string[] {
  const found: string[] = []
  // Each number found is blanked out (same length, so positions hold) before
  // the next pattern runs, so one number is reported once.
  let work = text
  const take = (index: number, s: string) => {
    found.push(s.trim())
    work = work.slice(0, index) + ' '.repeat(s.length) + work.slice(index + s.length)
  }
  const exempt = (index: number, s: string) =>
    !s.startsWith('+') && (REGISTER_BEFORE.test(text.slice(Math.max(0, index - 40), index)) || UNIT_AFTER.test(text.slice(index + s.length)))

  for (const m of [...work.matchAll(LEADING)]) {
    const digits = m[0].replace(/\D/g, '')
    if (!m[0].startsWith('+') && digits.startsWith('000')) continue
    if (digits.length < 9 || digits.length > 15 || exempt(m.index, m[0])) continue
    take(m.index, m[0])
  }
  for (const m of [...work.matchAll(NANP)]) {
    if (exempt(m.index, m[0])) continue
    take(m.index, m[0])
  }
  for (const m of [...work.matchAll(INTL)]) {
    const groups = m[0].split(m[1])
    const rest = groups.slice(1)
    const digits = groups.join('')
    if (digits.length < 10 || digits.length > 15) continue
    // 1 200 000 000 is a figure written in thousands, not a phone number.
    if (rest.every((g) => g.length === 3)) continue
    // Phone groups are rarely one digit; a list such as 1 2 3 4 5 is not a number.
    if (rest.filter((g) => g.length === 1).length > 1) continue
    // Two or more years in a row (12 2025 2026 2027) are a list of years.
    if (rest.filter((g) => /^(?:19|20)\d\d$/.test(g)).length > 1) continue
    if (exempt(m.index, m[0])) continue
    take(m.index, m[0])
  }
  return found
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
