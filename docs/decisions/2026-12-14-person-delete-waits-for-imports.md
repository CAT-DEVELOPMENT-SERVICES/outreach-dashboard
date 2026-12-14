# A person delete waits for a running import

Date: 14 Dec 2026. Status: applied. Adds to item 3 of `2026-12-14-person-history-retention.md`.

## Context

Review finding R2: deleting a person deletes their row, which locks their logged contacts (`on delete set null`), and then redacts their activity rows. A Replace import redacts every person activity row first, then deletes contacts and people: the other order. A person deleted while a Replace restore ran could deadlock with it, and Postgres could abort either side, the restore included. A two-connection test on Postgres 16 reproduced it.

## Decision

1. **Deleting a person first takes the people table lock** (`lockTables(tx, ['people'])` in `lib/repo.ts`), which every import (Merge, Replace, research file) holds for its whole transaction and Add person holds while it gives out an id. A person delete and an import therefore run one after the other.
2. Any new write that redacts the history, or otherwise locks activity rows before contacts or people, takes the people lock first.

## Not chosen

- Redacting before the delete statement, so that both paths lock activity, then contacts, then people: it fixes these two paths but leaves the order implicit, and the next change can break it. The table lock is one statement and is already the rule for ids.

## Consequences

- A person delete started during an import waits until the import ends, then runs; it answers "No person" if the restored file does not hold that person. A person delete also queues briefly behind Add person.
