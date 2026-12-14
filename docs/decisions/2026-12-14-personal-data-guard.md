# Personal-data guard reads text as displayed and knows more forms

Date: 14 Dec 2026. Status: applied. Extends item 5 of `2026-12-14-outreach-dashboard.md`.

## Context

The review finding security-3 showed that `lib/guard.ts`, the only check on every write and import, let through common forms of personal contact details: XING, LinkedIn mobile and `profile/view` links, `lnkd.in` short links, X links, WhatsApp links, a LinkedIn link inside a percent-encoded redirect, Impressum-style addresses such as `max.mustermann(at)firma.de`, a fullwidth at sign, North American numbers such as `(212) 555-0199`, international numbers without the plus such as `44 20 7946 0958`, a fullwidth plus and a number glued to its label (`Tel0612345678`). README and `docs/research.md` say the server refuses all of these.

## Decision

1. **Every value is checked as it reads.** The guard applies NFKC (fullwidth and other compatibility forms become plain characters, a non-breaking space becomes a space) and then decodes percent escapes, up to three rounds for links encoded twice. A run of escapes that is not valid UTF-8 keeps its non-ASCII escapes as written and never throws. Links are cut out before decoding when looking for phone numbers, so an escaped space cannot split a link into loose digits.
2. **Profile links refused:** LinkedIn `in/`, `pub/` and `profile/` (also under `mwlite/`), `lnkd.in/`, `xing.com/profile/`, `wa.me/`, `t.me/<handle>`, and any account link on `x.com`, `twitter.com`, `facebook.com`, `fb.com` and `instagram.com`. On those four sites a company's account cannot be told from a person's, and the rule is to keep personal profile links out, so all are refused. LinkedIn `company/` and `showcase/` pages and XING company pages stay allowed. Hosts that only end in the same letters (`box.com`, `art.me`) are not caught.
3. **Written-out addresses refused:** `(at)`, `[at]`, `{at}`, `<at>` and `@` with spaces around it, with the domain's dots written as `.`, `(dot)`, `[dot]` or ` dot `. A plain ` at ` counts only when the word before it looks like an address (a dot, underscore or plus inside, as in `jane.doe at example.com`) or the domain spells out `dot`, and never when the domain starts `www.` or is followed by a path: research evidence says "the customer portal at portal.example.com", which is not an address. Organisation mailboxes (`info(at)firma.de`) stay allowed, as before. Addresses in any script are matched, not only ASCII.
4. **Phone numbers refused**, outside a company's contact route, in three patterns. The existing one (`+`, `(0`, or `0` at the start of a word, 9 to 15 digits) now also starts straight after a phone label such as `Tel`, `Tél`, `Mobile` or `Fax`. North American `(212) 555-0199`, `212-555-0199`, `212.555.0199` and `212 555 0199`. International without the plus: a country code of one to three digits, then groups of one to four digits with one separator throughout, 10 to 15 digits in all. One number is reported once.
5. **Exemptions**, all tested: runs starting `000` without a plus (French ICPE ids); dates; postcodes; a figure followed by a unit (MW, MVA, kW, m2, ha and similar); a figure written in thousands (`1 500 000 000`, every group after the first exactly three digits); a run with more than one single-digit group or more than one year; a number straight after a company register label (SIRET, SIREN, RCS, TVA, VAT, KvK, HRB, CVR, company number and similar). A plus-prefixed number is never exempt.

## Not chosen

- Treating any word before ` at ` and a domain as an address: several evidence quotes in the research files of 14 Dec 2026 have that shape and none is an address.
- A stop list of English words that may precede ` at `: it fails in other languages and in both directions.
- Refusing only X links with a handle that looks like a name: the guard cannot know whose handle it is.
- Decoding HTML entities (`&#64;`): research files are plain text; add it if a file ever carries them.

## Consequences

- A research or dashboard file that cites an X, Twitter, Facebook or Instagram page, even a company's own post, is refused. `docs/research.md` tells researchers to cite the company's site or a press release instead.
- Checked before commit against the seed of 14 Dec 2026, the combined trial file and the 16 research batches (about 26,000 text values): no value is newly refused.
- North American and unprefixed international numbers can still slip through in rarer layouts (for example `49 30 1234567` with a group of more than four digits, or mixed separators); a number written with its plus or leading zero is caught in the usual layouts.
