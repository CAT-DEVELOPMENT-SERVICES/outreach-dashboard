# An older build runs no schema DDL on a newer database

Date: 14 Dec 2026. Status: applied. Amends item 3 of `2026-12-14-data-version-and-schema-check.md`.

## Context

Review finding R3: `ensureSchema` skipped the DDL only when the stored `schema_version` equalled `SCHEMA_VERSION`. A build older than the database, after an Instant Rollback that follows a schema bump or with a preview deployment on the shared database, therefore ran every `create ... if not exists` on every cold start. Those cold starts again queued behind open writes and could deadlock with a Replace import, the fault data-7 fixed.

## Decision

1. `ensureSchema`, and its re-check once it holds the schema lock, run no DDL when the stored version is a whole number at least `SCHEMA_VERSION`, compared as numbers (`schemaIsCurrent` in `lib/schema.ts`). A missing version, or one that is not a whole number, counts as out of date.
2. **Schema changes stay additive** (new tables, new columns with defaults, new indexes), so a build one version behind still works on the newer database. A change that removes or renames anything needs its own decision on how older builds are kept off the database.

## Not chosen

- Running the older DDL anyway: it can only recreate what a newer version removed, and it brings back the cold-start lock.
- Refusing to start an older build: Instant Rollback would stop working after every schema bump.

## Consequences

- An older build never changes the schema. Review every schema change for the version bump and for additivity.
