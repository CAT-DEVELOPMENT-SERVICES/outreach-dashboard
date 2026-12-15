# Deleting a person erases them from the history

Date: 14 Dec 2026. Status: applied.

## Context

A code review (finding security-4) found that deleting a person removed their row but not their data. The activity row of the delete held the whole deleted row (name, title, office, notes, source) in `detail`. Summaries such as "added person <name>" and "edited person <name>: title" stayed in the Activity feed, in the company's History tab and in every backup. An edit kept the old and the new value of each field, and Replace cleared every table except `activity`. A named executive who asks to be erased, or a private individual recorded by mistake, could not be removed from the dashboard.

## Decision

1. While a person is on the dashboard, the history names them: "added person <name>", "edited person <name>: title, notes".
2. An edit of a person records which fields changed (`detail` is `{ "fields": [...] }`), never the old or new values. Edits of companies, projects, tools and sources keep their old and new values as before.
3. **Deleting a person erases them from the history**, in the same transaction as the delete. Every activity row about them (entity `person` and their id) gets a summary that names them by id only ("added a person (P012)", "edited a person (P012): title", "removed a person (P012)") and no detail. Rows of logged contacts that carry their id in `detail` (a deleted contact keeps a copy of itself there) lose that detail, and their name if the summary holds it. The delete itself records "removed a person (P012)" with no detail. (Amended the same day: the delete takes the people table lock first, so it waits for a running import, see `2026-12-14-person-delete-waits-for-imports.md`.)
4. **Replace redacts every person row written before it** in the same way, because it swaps out the people table. People in the file are named again in history written after the import. (Amended: it deletes the people first and redacts after, so an edit committed meanwhile is redacted too, see `2026-12-14-import-integrity-follow-up.md`.)
5. Contacts logged with the person stay, without the name, as before. Free text the team typed elsewhere (notes, a contact's summary, a company's next step) is not scanned; edit it by hand if it names the person.
6. The People tab's delete confirmation says that the name is also removed from the history.

## Not chosen

- Clearing the whole activity log on Replace: it would lose who changed what at each company, which is what the log is for.
- A separate "Erase person" action beside Delete: two buttons with nearly the same effect. A delete already means the person should not be on the dashboard.
- Scanning every free-text field for the name: names are short and collide with ordinary words; the person's id is the reliable link.

## Consequences

- Backups downloaded before the delete still hold the name. If erasure is required, delete or replace those files in the Drive folder; the app cannot reach them. Neon's own point-in-time history keeps old data for its retention window.
- The History tab and the Activity feed show "a person (P012)" for a deleted person. The id is never given out again.
- Restoring a backup with Replace turns earlier person entries in the history into id-only entries, even for people the backup brings back.
