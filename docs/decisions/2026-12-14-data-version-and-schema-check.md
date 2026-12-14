# Data version as a commit-ordered counter; schema DDL only when its version changes

Date: 14 Dec 2026. Status: applied. Amends item 3 of `2026-12-14-outreach-dashboard.md`, which made the highest activity id the version.

## Context

A code review (findings data-6 and data-7) found two faults.

- The version clients poll was the highest activity id. Serial ids are given out at insert, not at commit, so a transaction that inserted id N and committed after another that inserted N+1 never raised the version. A client that loaded the state in between kept stale data until someone else wrote or the tab regained focus.
- Every cold start ran all `create ... if not exists` statements in one transaction. `create index if not exists` locks its table even when the index exists, so a cold start queued behind any open write, and it could deadlock with a Replace import, which locks the same tables in the other order.

## Decision

1. **The data version is a counter in `meta`** (key `data_version`). Every write transaction (`writeTx` in `lib/repo.ts`) that records activity moves it on as its last statement. The row lock makes writers queue at that point, so versions follow commit order. The counter is never lower than the highest activity id, so tabs opened before this change keep refreshing. `logActivity` refuses to run outside `writeTx`, so no write can skip the bump.
2. `/api/version` and `getState` read the counter. `getState` reads it before the data, so a client never holds a version newer than its data.
3. **`ensureSchema` reads `meta.schema_version` first** (a new database without `meta` counts as none) and runs no DDL when it equals `SCHEMA_VERSION` (amended the same day: or is newer, see `2026-12-14-schema-newer-version.md`). Otherwise it runs the DDL with a lock timeout of 3 seconds and retries once on a deadlock or a lock timeout. A second failure fails that request; the next request tries again.
4. `SCHEMA_VERSION` is now 2: that step creates `data_version`, starting at the highest activity id. **Every change to `SCHEMA_SQL` must bump `SCHEMA_VERSION`**, or existing databases never receive it. The stored version is never lowered.

## Not chosen

- A Postgres sequence or a timestamp as the version: neither follows commit order.
- Bumping the counter inside `logActivity` itself: a transaction that records activity and then locks a company row (logging a contact does) would hold the counter while it waits, and could deadlock with a transaction that locked the company first.
- A slow periodic full refetch as a backstop: it hides the fault instead of fixing it, and costs a full state load per open tab.
- Running the index statements outside the transaction: they would still lock tables on every cold start.

## Consequences

- Writers queue for the length of a commit at the end of their transactions. At this team's write rate the cost is not measurable.
- A schema change that forgets to bump `SCHEMA_VERSION` is not applied to existing databases, while tests on a fresh database still pass. Check the bump in review.
