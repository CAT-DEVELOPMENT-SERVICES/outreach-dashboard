# Merge import: same record or refuse; never blank; ids never reused

Date: 14 Dec 2026. Status: applied; amended the same day after a review of the first version (findings rev-1 to rev-5).

## Context

A code review (findings data-1, ux-1, data-2, data-8, ux-8) reproduced on Postgres 16 that Merge matched rows by id alone. A file whose ids collided with rows added in the app renamed the company, kept the team's stage, owner, notes and contact log under the new name, and could move a person to another company, so a logged contact named someone at a different company. Merge also wrote a blank over every research field the file left out, including website and contact route, which the team edits in the drawer. Ids were max + 1, so a deleted top id was given out again. Add developer compared names exactly, so "Data4" could be added beside "DATA4 Group".

A review of the first version of these rules (rev-1 to rev-5) found five gaps. Name keys kept only a to z and 0 to 9, so a Greek or Cyrillic name had an empty key and never matched: Add developer took the same name twice and each research import added the company and its people again. A source with a link on both sides matched only by its link, so correcting a link in the drawer refused every later Merge with a message that showed the same title on both sides. An id matched on a shared website host alone, so a sister company on a group website that reused an id had its research written onto the other developer. A website edited in the drawer could take another developer's host, which Add developer refuses. And the consequences understated what a team edit does to later Merges.

## Decision

1. **An id match counts only if it is the same record.** An id is a claim; the name must confirm it. Companies: the same name by `nameKey` (case, accents, punctuation and legal suffixes ignored). A website on the same host is not enough, because group companies share one: a sister company that reuses an id is a conflict. People and projects: the same company and the same plain key of the name. Software: the same company and tool. Sources: the same company and either the same link or the same plain key of the title, so the team can correct one of the two; with no title on either side, two different links are two sources.
2. **One conflict refuses the whole file** with status 409 and nothing written. The message lists up to ten conflicting ids with the name here and the name in the file, and says how many more there are. Where the two names read the same, it adds the identifying fields that differ (title, link, company, website).
3. **Merge never changes what identifies a row**: not a company's name, not a child row's company. A person's or project's name, a tool, and a source's title and link are filled only while empty here.
4. **Merge never blanks a field.** It writes only fields the file gives a non-blank value for; a missing key, null or blank keeps the stored value. To clear a field, edit it in the drawer. (Amended: a project's capacity, power basis, basis as stated, status, year, evidence and source link are written together whenever the file gives any of them, see `2026-12-14-import-integrity-follow-up.md`.)
5. **Website and contact route are team fields in Merge**: filled from the file only while empty here.
6. **Team fields are untouched as before**: stage, owner, next step and due date, notes, a person's title check and notes, logged contacts.
7. **Ids are never reused.** `meta` keeps a high-water mark per table (`next_id:companies`, `next_id:people`, and so on). The next id is the greater of the mark and max(existing) + 1, and the mark moves on in the same transaction. Every import, Merge or Replace, moves the mark past the ids it wrote, and Replace never lowers it. (Amended: imports take ids of 3 to 7 digits, marks are `bigint`, the schema sets them from the stored ids, and Merge does not add back an id deleted here, see `2026-12-14-import-integrity-follow-up.md`.)
8. **Imports take the id locks.** Merge, Replace and research imports take the advisory lock of all five tables, in one fixed order, before reading, so explicit ids cannot race an id given out by Add developer.
9. **One rule for "may be the same developer"** (`CompanyMatcher` in `lib/research.ts`): the same name key or a website on the same host. It serves Add developer, drawer edits and research files. Add developer refuses a name or website host already on the board and names that developer and its id. A rename may not take another developer's name, and a website edit may not take another developer's host. When two companies already share a key, the oldest id wins. Both this rule and item 1 lean towards refusing: a shared host is enough to refuse a new developer as a possible duplicate, but not enough to accept an id. A subsidiary that has only the group website is added without a website, with the group page as a source.
10. **Research files deduplicate sources without a link** by the plain key of title plus publisher within the company.
11. The import result reports, per table, rows inserted, rows updated (at least one value changed) and rows unchanged.
12. **Keys work in any script.** `companyKey`, `plainKey` and `nameKey` decompose the text (NFKD), drop accents (combining marks U+0300 to U+036F), lower-case it and keep letters, marks and digits of every script, so Greek and Cyrillic names match as Latin ones do and letters such as ø stay part of the name. Other marks, such as Indic vowel signs, are part of the word and stay. Legal suffixes are removed only as whole words in any script. A name with no letter or digit at all is compared as its trimmed lower-case text, so it still matches itself.

## Not chosen

- Giving a colliding file row a fresh id, as research files do: the file's child rows and logged contacts point at the old id, so renumbering one table silently rewires the others. Refusing is safer; the research file path already matches by name and website and gives fresh ids.
- Letting a blank in the file clear a value: an older export or a sheet without a column would wipe the team's edits.
- Letting developers share a website host everywhere instead of refusing it in drawer edits: it would drop the check that catches one developer under two names, and a duplicate splits the outreach log. A missing website on a subsidiary costs less.
- Accepting a person or project whose name the team edited when some other field still matches (title, office, link): two people at one company can share a title or a team page, and Merge would then write one person's research onto the other. Refusing names the row, so the file can be corrected.
- A Postgres sequence per table: ids are text with a prefix and must also move past ids written by imports; one `meta` row per table does both without a schema change.

## Consequences

- A refreshed sheet file whose own new ids clash with developers added in the app is refused. Add those developers with a research file, or give the rows new ids.
- One team edit in the app can refuse the whole file, not only its row: a developer renamed beyond case, accents, punctuation and legal suffixes, or a person's or project's name or a tool edited beyond case, accents and punctuation, refuses every later Merge of that file until the file is corrected or those rows get new ids. A source is refused only when both its title and its link were changed; correcting one of the two is fine.
- A sheet row that reuses an app-added id for another developer on the same group website is refused, not merged.
- A Merge row whose id is new but which names a developer already on the board under another id is still added as a second company. Merge also does not apply the website rule of item 9: a new row, or a website filled where empty, may share a host with another developer. Research files are the way to add developers without that risk.
- A sister company can no longer be given the group's website in the drawer; it keeps its own website or none.
- Ids may have gaps after deletes and restores. That is intended.
