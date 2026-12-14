# 2026-12-14: Outreach dashboard as a separate app on Vercel and Postgres

## Context

The user asked for a live, password-protected, shareable dashboard to track outreach to data centre developers: companies as blocks dragged between stage areas, a visual knowledge graph of who has been contacted and how often, and a detail view per company (contact route, people, software, projects). It must not interfere with the market model or its website. Until now the research sat in a Google Sheet ("developer prospect tracker", 38 companies, 182 people, 250 projects).

## Decision

1. **Separate private repository** `CAT-DEVELOPMENT-SERVICES/outreach-dashboard`. No code or data is shared with `DC-modelling-paris` or `dc-frontend`.
2. **Next.js on Vercel with Postgres (Neon through the Vercel Marketplace).** One database is the record of outreach. Local development and tests use PGlite (embedded Postgres), which is refused on Vercel and in production builds.
3. **Live edits by polling, not websockets.** The browser polls a tiny version endpoint every 4 seconds while the tab is visible and refetches the state when it changes. Every write appends to an activity log whose highest id is that version. Company edits are optimistic; the last write wins field by field and the log shows who did what. Reason: Vercel functions do not hold websockets, a team of a few people does not need sub-second updates, and polling needs no third-party realtime service. (Amended the same day: the version is now a commit-ordered counter in `meta`, see `2026-12-14-data-version-and-schema-check.md`.)
4. **One shared team password plus a self-declared name**, signed HttpOnly cookie, guard in `proxy.ts` on every route. Reason: no accounts to manage; Vercel's own password protection is a paid add-on and gives no attribution. Limit accepted: the name is attribution, not identity.
5. **No personal contact details.** People are stored with name, title, office and source only. The server refuses personal email addresses, phone numbers and personal profile links in every field; organisation mailboxes are allowed, and a switchboard is allowed in a company's contact route. This follows the organisation rule "companies and public bodies only, never private individuals; no personal contact details".
6. **Research data is loaded through the app, never committed.** The seed file (named executives) lives in the company Drive; the repository holds only synthetic test data.
7. **The dashboard logs contacts and never sends mail.** Outreach to organisations for data stays with the outreach agent.
8. **The Google Sheet becomes a research snapshot.** After the first import the dashboard is the source of truth for outreach; research refreshes come in through Merge, which never overwrites stages, owners, next steps, notes, title checks or logged contacts.

## Alternatives considered

- Google Sheet as the backend: no drag and drop or graph without building an app anyway, and concurrent edits through the Sheets API are fragile.
- Supabase with realtime subscriptions: true push updates, but adds a second vendor and row-level security to configure; not needed at this team size. Revisit if the team grows or wants per-person accounts.
- Per-person accounts (OAuth): better identity, more setup. Deferred until needed.

## Consequences

- Open tabs keep the Neon compute awake while visible; polling stops when hidden.
- A teammate who knows the password can sign in under any name.
- Stage ids are stored in the database; renaming one needs a migration.
