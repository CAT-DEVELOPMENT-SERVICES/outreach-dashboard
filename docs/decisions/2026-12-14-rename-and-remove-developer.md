# A developer can be renamed and removed in the app

Date: 14 Dec 2026. Status: applied. Builds on `2026-12-14-person-history-retention.md` and `2026-12-14-person-delete-waits-for-imports.md`.

## Context

Review finding ux-6: a developer's name could not be corrected in the app, and a developer could not be removed. Developers are added by hand as we go, so typos and duplicates are expected. The only fix was a backup, a hand-edited file and a Replace import, which also risks losing teammates' edits made meanwhile.

## Decision

1. **Rename**: the Overview tab's Edit form (now "Edit name and research") carries Name. A rename follows the rule of Add developer: it may not take the name of another developer on the board (case, accents and legal suffixes ignored, in any script). The history records the old and the new name, as for any company edit; developers are organisations, so their names may stay in the history.
2. **Remove**: "Remove developer" at the bottom of the Overview tab. The user types the developer's name exactly as shown; the button stays disabled until it matches, and the server checks it again (`DELETE /api/companies/<id>` with `{ "confirm": "<name>" }`, signed in only). Surrounding spaces are ignored; case is not.
3. One transaction in `lib/repo.ts` (`deleteCompany`) deletes the developer with its people, projects, software tools, sources and logged contacts. It erases its people from the history exactly as deleting a person does, and records one activity row naming the developer and what went with it, for example "removed Example Edge (C012) with 2 people, 1 project and 3 logged contacts".
4. The delete first takes every id table lock in the order an import takes them, so it waits for a running import and holds the people lock before it redacts the history. (Amended the same day: it then locks the developer's logged contacts before its row, the order the contact routes take them in, see `2026-12-14-remove-developer-follow-up.md`.)
5. The removed developer's id is never given out again. (Amended: nor does Merge bring it back, with anything under it, see `2026-12-14-import-integrity-follow-up.md`.)

## Not chosen

- Archiving (a hidden flag) instead of deleting: Parked already keeps a developer on the board without work; a duplicate or a mistake should go, and people under it should be erased, which a hidden row would not do.
- A confirmation dialog with OK and Cancel: one click too many is the usual cause of an accidental delete; typing the name is the common guard for an action that cannot be undone in the app.

## Consequences

- A removal cannot be undone in the app. Restore a backup with Replace if it was a mistake; backups downloaded before the removal still hold the developer and its people.
- Earlier rows about the developer stay in the Activity feed; no other developer's History tab shows them, since ids are not reused. (Amended the same day: most of these rows do not name the developer, so the feed adds a line with its name and id, read from the removal row, and a teammate with its drawer open sees the drawer close with a notice, see `2026-12-14-remove-developer-follow-up.md`.)
