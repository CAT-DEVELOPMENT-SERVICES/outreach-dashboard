# Import integrity: erasure through Replace, one-snapshot backups, deleted ids stay deleted, bounded ids, figures with their basis

Date: 14 Dec 2026. Status: applied. Amends items 4 and 7 of `2026-12-14-merge-import-rules.md`, item 4 of `2026-12-14-person-history-retention.md` and item 5 of `2026-12-14-rename-and-remove-developer.md`.

## Context

A final review of the import, backup and history rules (findings R-A to R-F) reproduced six faults, on Postgres 16 with two connections where concurrency mattered:

- **R-A.** Replace redacted the history before it deleted the people. A teammate's edit of a person, or the delete of a contact logged with that person, committed between the two survived the Replace with the name ("edited person <name>: title", or a deleted contact's copy of itself with its `person_id` and summary). Person edits and contact deletes take no table lock, so they did not wait for the import.
- **R-B.** Ids of any length were accepted, but the id marks were cast to `int`. An id of 10 digits or more failed the whole import as a 500; `C2147483646` set the mark to the int maximum, after which Add developer and research imports failed for good, since marks are never lowered.
- **R-C.** Deleting a person erased them, but the next Merge of the starting file (the documented way to refresh research) inserted them again under the same id, and a research file added them again under a new one. A removed developer also came back under its old id with all its people.
- **R-D.** The marks were created only at the first new id or import. On data written by a build from before the marks, deleting the top id before anything new was added let that id be given out again, and the new developer inherited the old one's history.
- **R-E.** A backup ran seven queries at READ COMMITTED, each with its own snapshot. A backup downloaded while a teammate added a developer and a person could hold the person without the developer, and Replace then refused that backup. The dashboard state could be mismatched the same way until the next poll.
- **R-F.** Merge wrote each project field separately and skipped blanks, so a file row with a new capacity and a blank basis kept the stored basis, evidence and link from another source, and a new basis with a blank capacity relabelled the old figure.

## Decision

1. **Replace deletes first, then redacts.** It deletes the contacts, then the other tables, the people with `delete ... returning id, name`, and only then rewrites every person row of the history with those names. A Postgres delete waits for any open edit of the row it deletes, and the redaction, a later statement at READ COMMITTED, takes a fresh snapshot, so every person edit or contact delete committed before the delete is in what it redacts; one that comes later finds the row gone. No new lock is taken, so no new deadlock is possible. Amends item 4 of `2026-12-14-person-history-retention.md`.
2. **A backup and the dashboard state are one snapshot.** `exportData` and `getState` run in a REPEATABLE READ READ ONLY transaction (`Db.tx(fn, { snapshot: true })`; on PGlite, which runs one transaction at a time, `set transaction` gives the same mode). A write committed while a backup is read is either all in it or not in it at all, so a backup always restores.
3. **Deleted ids stay deleted.** A new table `removed_ids` keeps each id deleted in the app (people, projects, tools, sources, and a removed developer with every id under it) and, for a person, a SHA-256 hash of their company id and name key (`matchKey`: case, accents and punctuation ignored). It keeps no name. Merge leaves out, and lists under Skipped:
   - a row whose id was deleted here;
   - every row under a developer that was removed;
   - a new person whose company and name key match a deleted person, under any id.

   A research file leaves out a person deleted at that developer and counts them as "deleted here earlier". A row on the board is never left out. The lines name developers, which are organisations, and people by id only, since they also go into the import's activity row. Replace brings back exactly what its file holds and takes the ids it writes off the list: restoring a backup remains the way to undo a delete. Amends item 5 of `2026-12-14-rename-and-remove-developer.md`: a removed id is neither given out again nor brought back by Merge.
4. **A project's figure is one group in Merge**: capacity, power basis, basis as stated, status, year, evidence and source link. If the file gives any of them a value, Merge writes all of them from the file, a blank or missing basis as "not public" and a blank of the others as blank (shown as "not public"). If it gives none, the group is left alone. Every other field keeps the never-blank rule. Amends item 4 of `2026-12-14-merge-import-rules.md`.
5. **Ids are bounded and never overflow.** An import takes a letter and 3 to 7 digits (`C012`, `P1234567`) and refuses a longer number with status 400, naming the row and the value. The marks and the next id are computed in `bigint`, so ids after `C9999999` keep counting (`C10000000`), and an id stored before this limit cannot stop new ids either. A logged contact's id in a Replace file, a Postgres `serial`, is at most 9 digits for the same reason. Amends item 7 of `2026-12-14-merge-import-rules.md`.
6. **The schema sets the marks.** `SCHEMA_VERSION` 4 creates `removed_ids` and sets each table's mark to the greater of the stored mark and max(id) + 1, so a database written by an older build gets its marks on the first cold start of this one, before any delete can free the top id.

## Not chosen

- Refusing the whole Merge when it holds a deleted id: every delete would then block the routine re-import of the starting file until someone edited it. Leaving the rows out and saying so keeps the import useful and the deletion in force.
- Keeping deleted people's names, or their name keys in clear, to recognise them: the hash is enough to match a later import and cannot be read back. Someone who guesses a name can confirm it from the hash, which is what makes the match possible.
- Leaving out a deleted person at every developer: two different people can share a name, and a person who moves to another developer is new research.
- Capping ids in the database's check constraint as well: once an import has written `C9999999`, the next id has 8 digits, and a 7-digit check would then refuse every Add developer for good, the fault R-B describes. The import limit and `bigint` arithmetic are enough.
- Refusing an id far above the current mark as a likely typo: the 7-digit limit already bounds the damage to longer ids, and any threshold would be arbitrary.
- An advisory lock on person edits and contact deletes so that they wait for Replace: it would add a lock to the busiest write paths for a case that the order of statements in Replace already closes.

## Consequences

- To bring back a person or developer deleted by mistake, add them again by hand (a new id) or restore a backup with Replace. A Merge or research file will not.
- Removing a developer and adding it again from a research file creates a new developer, and its people come back with it: the hashes name the old developer's id. To keep a person off the dashboard for good, delete the person.
- To change one of a project's figure fields through Merge, the file row must give the whole figure: a status alone, with capacity blank, now writes a blank capacity. The research files always give the whole figure.
- A backup reflects the moment its first query ran; a change committed during the download is in the next one.
- `removed_ids` grows by one row per delete. It is small, and Replace trims it.
