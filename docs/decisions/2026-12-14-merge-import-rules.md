# Merge import: same record or refuse; never blank; ids never reused

Date: 14 Dec 2026. Status: applied.

## Context

A code review (findings data-1, ux-1, data-2, data-8, ux-8) reproduced on Postgres 16 that Merge matched rows by id alone. A file whose ids collided with rows added in the app renamed the company, kept the team's stage, owner, notes and contact log under the new name, and could move a person to another company, so a logged contact named someone at a different company. Merge also wrote a blank over every research field the file left out, including website and contact route, which the team edits in the drawer. Ids were max + 1, so a deleted top id was given out again. Add developer compared names exactly, so "Data4" could be added beside "DATA4 Group".

## Decision

1. **An id match counts only if it is the same record.** Companies: the same name by `companyKey` (case, accents, punctuation and legal suffixes ignored) or a website on the same host. People and projects: the same company and the same plain key of the name. Software: the same company and tool. Sources: the same company and link, or, when either side has no link, the same plain key of the title.
2. **One conflict refuses the whole file** with status 409 and nothing written. The message lists up to ten conflicting ids with the name here and the name in the file, and says how many more there are.
3. **Merge never changes what identifies a row**: not a company's name, not a child row's company. A person's or project's name, a tool, and a source's title and link are filled only while empty here.
4. **Merge never blanks a field.** It writes only fields the file gives a non-blank value for; a missing key, null or blank keeps the stored value. To clear a field, edit it in the drawer.
5. **Website and contact route are team fields in Merge**: filled from the file only while empty here.
6. **Team fields are untouched as before**: stage, owner, next step and due date, notes, a person's title check and notes, logged contacts.
7. **Ids are never reused.** `meta` keeps a high-water mark per table (`next_id:companies`, `next_id:people`, and so on). The next id is the greater of the mark and max(existing) + 1, and the mark moves on in the same transaction. Every import, Merge or Replace, moves the mark past the ids it wrote, and Replace never lowers it.
8. **Imports take the id locks.** Merge, Replace and research imports take the advisory lock of all five tables, in one fixed order, before reading, so explicit ids cannot race an id given out by Add developer.
9. **One rule for "the same developer"** (`sameCompany` and `CompanyMatcher` in `lib/research.ts`) serves Add developer, renames, research files and Merge. Add developer refuses a name or website host already on the board and names that developer and its id. A rename may not take another developer's name. When two companies already share a key, the oldest id wins.
10. **Research files deduplicate sources without a link** by the plain key of title plus publisher within the company.
11. The import result reports, per table, rows inserted, rows updated (at least one value changed) and rows unchanged.

## Not chosen

- Giving a colliding file row a fresh id, as research files do: the file's child rows and logged contacts point at the old id, so renumbering one table silently rewires the others. Refusing is safer; the research file path already matches by name and website and gives fresh ids.
- Letting a blank in the file clear a value: an older export or a sheet without a column would wipe the team's edits.
- A Postgres sequence per table: ids are text with a prefix and must also move past ids written by imports; one `meta` row per table does both without a schema change.

## Consequences

- A refreshed sheet file whose own new ids clash with developers added in the app is refused. Add those developers with a research file, or give the rows new ids.
- If the team renames a developer so that neither the name key nor the website host matches the file any more, Merge refuses that row until the file is corrected.
- A Merge row whose id is new but which names a developer already on the board under another id is still added as a second company. Research files are the way to add developers without that risk.
- Ids may have gaps after deletes and restores. That is intended.
