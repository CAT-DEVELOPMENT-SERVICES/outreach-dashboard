# Personal-data guard follow-up: text as displayed, more chat and profile links, labelled and joined numbers, German and French written-out addresses

Date: 14 Dec 2026. Status: applied. Amends items 1 to 4 and the last consequence of `2026-12-14-personal-data-guard.md`.

## Context

An adversarial review of the guard after security-3 confirmed six faults:

- **S3-R1.** Typographic dashes and invisible characters got through. A phone number written with non-breaking hyphens (U+2011), a hyphen (U+2010), a figure dash, an en dash or a minus sign (`+33 6-12-34-56-78`) passed. So did a zero-width character or a soft hyphen inside an address, link or number (`jane.doe` + U+200B + `@example.com`). Each looks the same as the plain form, and non-breaking hyphens are common in text copied from web pages and PDFs.
- **S3-R2.** README says WhatsApp and Telegram links are refused, but only `wa.me/` and `t.me/` were. `api.whatsapp.com/send?phone=...`, `whatsapp://send` and `telegram.me/` passed.
- **S3-R3.** LinkedIn Sales Navigator (`sales/lead/`, `sales/people/`) and Recruiter (`talent/profile/`) links to a person passed.
- **S3-R4.** A labelled number without a plus or leading zero passed (`Tel: 2125550199`, `Phone: 33612345678`).
- **S3-R5.** German and French written-out addresses passed (`max.mustermann(at)firma(punkt)de`, `jean.dupont(arobase)societe.fr`, `jane.doe[@]example.com`), although README says addresses are refused also when written out.
- **S3-R6.** The decision said a number with its plus or leading zero is caught "in the usual layouts". Two numbers joined by ` / ` (`Tel. 01 23 45 67 89 / 06 12 34 56 78`, 20 digits) passed, and the remaining gaps were not listed.

## Decision

1. **Text is read as displayed.** Before percent escapes are decoded, and again after each round, the guard drops Unicode's default-ignorable code points: zero-width space, non-joiner and joiner, word joiner, soft hyphen, direction marks, byte order mark and variation selectors. It drops them both before and after NFKC. It then reads every dash (Unicode category Pd, which includes the non-breaking hyphen) and the minus sign (U+2212) as `-`. The phone check reads the text the same way before it cuts links out.
2. **More chat and profile links refused:**
   - WhatsApp: `api.whatsapp.com/send`, `web.whatsapp.com/send` and `whatsapp://send`.
   - Telegram: `telegram.me/`, `telegram.dog/` and `tg://resolve`.
   - LinkedIn: `sales/lead/`, `sales/people/`, and any `talent/` or `recruiter/` link with `profile/` in its path.
   - Account links on TikTok (`tiktok.com/@`), Threads (`threads.net/@`, `threads.com/@`), Medium (`medium.com/@`), YouTube (`youtube.com/@`, `c/`, `user/`, `channel/`), Bluesky (`bsky.app/profile/`) and `about.me/`. As on X and Facebook, a company's account there cannot be told from a person's, so all are refused.

   Sales Navigator company links (`sales/company/`), YouTube video links and Medium publication posts stay allowed.
3. **German and French written-out addresses refused.** Inside brackets, `punkt` and `point` count as a dot, and `arobase` and `@` count as the at sign: `max.mustermann(at)firma(punkt)de`, `jean.dupont [at] societe [point] fr`, `jane.doe[@]example.com`. Outside brackets these words are prose and are not read. Organisation mailboxes stay allowed (`info(at)firma(punkt)de`).
4. **A number after a phone label is refused whatever its first digit.** The pattern is a label (`Tel`, `Tél`, `Telefon`, `Phone`, `Mobile`, `Mobil`, `Handy`, `Fax`, `GSM` and the others in `lib/guard.ts`), then optionally `no`, `nr` or `number`, then an optional `:` or `.`, then 9 to 15 digits with the usual separators. Examples: `Tel: 2125550199`, `Phone no. 33 612 345 678`. A figure followed by a unit stays exempt; frequencies (`Hz`, `kHz`, `MHz`, `GHz`) now count as units, so `GSM 900 1800 2100 MHz` is not a number.
5. **Two numbers written together are split.** A run of more than 15 digits is split at each slash or spaced dash, or failing those at each dash. Each part of 9 to 15 digits is then checked as a number, so `Tel. 01 23 45 67 89 / 06 12 34 56 78` gives two. A run that stays too long, with none of those breaks, is still not a number.

## Not chosen

- Splitting at the space before a new leading 0. A list such as `Lots 01 02 03 04 05 06 07 08 09 10 11 12` would then be refused as two numbers.
- Keeping the `phone=` value of a link for the phone check instead of naming WhatsApp's link forms. It would refuse click-to-call links on any site. The number in a WhatsApp link also has neither plus nor leading zero, so the phone patterns would still miss it.
- Reading a bare `punkt`, `point` or `arobase` between words, outside brackets: `point` is an everyday word in French and English.

## Consequences

- Checked against the seed of 14 Dec 2026, the combined trial file and the 16 research batches (25,866 text values): no value is newly refused. Only four of those values contain a typographic dash and none an invisible character, so this check says little about item 1. The tests in `tests/guard.test.ts` cover ranges, dates, figures and register numbers written with typographic dashes and non-breaking spaces.
- A research or dashboard file that cites a YouTube channel, a Medium profile or another account above is refused. `docs/research.md` tells researchers to cite the company's site, a press release or the video's own link instead.
- The guard is a safety net, not a guarantee. These gaps are known and not closed:
  - two numbers joined by a single space (`01 23 45 67 89 06 12 34 56 78`);
  - a number without a plus, leading zero or label in rarer layouts (`49 30 1234567`, with a group of more than four digits, or mixed separators);
  - digits in other scripts (Arabic-Indic, Devanagari), which NFKC does not map;
  - HTML entities (`&#64;`);
  - `(a)` or a bare `arobase` used as the at sign;
  - personal sites on a subdomain (`janedoe.medium.com`, `janedoe.substack.com`);
  - Mastodon and other federated profile links (`mastodon.social/@jane`; the handle `@jane@mastodon.social` is refused as an address);
  - networks not named above (GitHub, Reddit, Pinterest, Snapchat, Linktree and others);
  - (added in `2026-12-14-health-guard-and-focus-follow-up.md`) a role word followed by a two-letter part that is a first name (`info.jo@`), and LinkedIn article links (`linkedin.com/pulse/`), which often end with the author's name.
