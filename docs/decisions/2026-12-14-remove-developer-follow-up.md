# Removing a developer: lock order, feed rows, an open drawer

Date: 14 Dec 2026. Status: applied. Amends item 4 and the Consequences of `2026-12-14-rename-and-remove-developer.md`.

## Context

An adversarial review of the removal found three faults:

- **rev-1.** `deleteCompany` locked the developer's row and then, by cascade, its logged contacts. Editing or deleting a contact takes the contact first, then its developer (the order Replace takes them in). A removal and a teammate's contact edit or delete could deadlock; Postgres aborted one of them with 40P01, which the app reports as "Something went wrong on the server." A two-connection test on Postgres 16 reproduced it.
- **rev-2.** The decision said earlier rows about a removed developer stay in the Activity feed "with its name and id". The feed named a developer only while it was on the board, and most summaries do not name it ("edited owner", "added project PAR1"), so those rows lost any sign of which developer they were about.
- **rev-3.** A drawer open on a developer that a teammate removed vanished at the next refresh with no explanation, and a Stage choice still waiting was sent for the removed id, which answered with the error "No company C012".

## Decision

1. **Contacts before the developer.** After the id table locks, `deleteCompany` locks the developer's logged contacts (`select ... from interactions where company_id = $1 order by id for update`), then its row. A contact edit or delete and a removal now queue: the later one waits, and a contact route that waited for a removal answers 404 because its contact went with the developer.
2. **Feed rows name a removed developer.** A row whose developer is no longer on the board shows "Example Edge (C012), removed", the name read back from the removal row (`removedDevelopers` in `lib/derive.ts`, which shares the summary format with `lib/repo.ts`). With no removal row in the feed, as after a Replace, it shows "C012, no longer on the board". The removal row itself names the developer in its summary and gets no second line. The line is text, not a link.
3. **An open drawer closes with a notice.** When a refresh no longer holds the developer whose drawer is open, the dashboard clears the selection and shows "Example Edge was removed by Jane Doe, so its drawer closed." ("in another window" when the removal row is the user's own, "is no longer on the board" when there is none, as after a Replace). The tab that removed it closes the drawer without this notice (`removedHere` in `lib/client.ts`). An id in the address that was never on the board is left alone.
4. **Nothing waiting is sent for a removed developer.** As a drawer closes, a waiting Stage choice is saved only while the developer is still on the board as last refreshed; otherwise it is dropped (`discard` in `components/drawer/stageChoice.ts`). The dashboard keeps that board in a ref updated in a layout effect, so it is current before the closing drawer's cleanup runs.

## Not chosen

- Retrying a write once on 40P01: it hides a lock-order fault instead of removing it, and the tests could no longer tell the two apart.
- Keeping the drawer open in a read-only "removed" state so a draft could be copied: more interface for a rare event; the notice says what happened.
- Adding the developer's name to every activity row: it would need a schema change and a backfill, and a rename would leave old rows with the old name.

## Consequences

- Unsaved input in the closed drawer is lost; nothing in it could be saved once the developer was gone, and the notice says why the drawer closed.
- One narrow case can still deadlock: a contact whose logging already held the developer's row when the removal started, edited or deleted within the few milliseconds between that logging ending and the removal deleting it. No person can act that fast on a contact they have just saved, so it is not guarded against.
- The removal row is newer than every row about the developer, so a feed row about a developer removed in the app always has its name; the id alone shows only for developers that went in a Replace.
