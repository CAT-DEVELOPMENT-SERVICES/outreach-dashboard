# Outreach dashboard

Private, password-protected web app where the Cat Development team tracks outreach to data centre developers. It is separate from the market model and its website: nothing here reads from or writes to those repositories.

- **Board**: every company is a block in one of eight areas (Need to contact, Contacted, Follow up, In conversation, Meeting booked, Pilot, Client, Parked). Drag a block to another area to change its stage; the keyboard works too.
- **Graph**: a knowledge graph with Cat Development at the centre. A line from the centre to a company means we have contacted it; the thicker the line, the more contacts logged. Layers add people, markets and software tools.
- **List**: the same companies as a sortable table, with a CSV download.
- **Activity**: who changed what, live.
- **Company drawer** (click any company): overview and next step, organisation contact route, senior people, completed and pipeline projects (capacity always with its power basis), software evidence, sources, the outreach log and the change history.

Everyone sees each other's changes within about four seconds. Every change records the name of the person who made it.

## What it stores, and what it never stores

- Companies, and their senior people in their professional role: name, title, office, source. **No personal email addresses, phone numbers or personal profile links.** The server refuses them everywhere (organisation mailboxes such as `info@` are fine, and a switchboard number is allowed in a company's contact route).
- Every capacity keeps its power basis (IT MW, facility MW, MVA, MW basis not stated, several bases, not public). Blank values show as "not public", never as empty space.
- The dashboard only **logs** contacts. It never sends email. Outreach to organisations for data still goes through the outreach agent in `CAT-DEVELOPMENT-SERVICES/outreach`.
- The research data (named people) is loaded through the app from a file kept in the company's Drive. It is never committed to this repository; `.gitignore` blocks `seed/`, `*.seed.json` and `outreach-export-*.json`.

## Deploy to Vercel (first time, about 15 minutes)

You need a Vercel account with access to the `CAT-DEVELOPMENT-SERVICES` GitHub organisation. Vercel's Hobby plan is limited to non-commercial personal use, so use a team on a paid plan for a company tool.

1. **Import the repository.** In Vercel: Add New, Project, import `CAT-DEVELOPMENT-SERVICES/outreach-dashboard`. If the organisation is not listed, install the Vercel GitHub app on it (Configure GitHub App) and grant this repository. Framework preset: Next.js (detected). Do not deploy yet if Vercel offers to; a first deploy without the database simply shows a "not configured" message.
2. **Add the database.** In the project: Storage, Create Database, choose **Neon** (Postgres) from the Marketplace. Pick an EU region (for example Frankfurt) because the data names people in Europe. Connect it to the project for Production, Preview and Development. This sets `DATABASE_URL` automatically. The app creates its tables on first use.
3. **Set the two secrets.** Settings, Environment Variables, for Production (and Preview if you use previews):
   - `TEAM_PASSWORD`: a long passphrase, at least 12 characters (the app refuses shorter ones).
   - `SESSION_SECRET`: at least 32 random characters. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` or a password manager.
4. **Set the function region** next to the database: Settings, Functions, Function Region, the same area as Neon (for example Frankfurt, `fra1`). This keeps each request fast.
5. **Deploy** (Deployments, Redeploy, or push to `main`). Production deploys from `main`.
6. **Load the research.** Open the site, sign in with the team password and your name, go to **Import / export**, choose the seed file from Drive (`outreach-seed-2026-12-14.json`), keep **Merge research**, and import. You should see 38 companies, 182 people, 250 projects, 36 software rows and 256 sources.
7. **Share** the address and the password with teammates through a password manager, not in plain email or chat.

## Day-to-day

- **Log every contact** in the company's Outreach tab. Logging the first outbound contact moves the company from Need to contact to Contacted, and a next step entered there becomes the company's next step. Overdue next steps are red on the board and counted at the top.
- **Back up** weekly: Import / export, Download full backup. Store the file in the restricted Drive folder. Neon also keeps its own point-in-time history.
- **Restore** a backup: Import / export, choose the backup, Replace everything, type REPLACE.
- **Refresh research** later: produce a file in the same format and import it with Merge. Merge adds new companies and people and refreshes research fields, and never touches stages, owners, next steps, notes, title checks or logged contacts.
- **Change the password**: change `TEAM_PASSWORD` in Vercel and redeploy. Everyone is signed out. Do this when someone leaves the team.
- **Change the stages**: edit `lib/stages.ts`. Labels and colours can change freely; renaming a stage id needs a data migration.

### Running costs and limits to know

- The browser checks for changes every four seconds while the tab is visible and stops when it is hidden. With Neon's scale-to-zero, an open dashboard keeps the database awake; close idle tabs.
- Vercel limits a request body to 4.5 MB, so an import file must stay under 4 MB (the seed is about 0.35 MB).

## Security model (read this before sharing the link)

- One shared team password protects every page and API route. Sessions are signed, HttpOnly cookies valid for 30 days. Changing the password or the secret signs everyone out.
- The name typed at sign-in is used for attribution only. Anyone with the password can type any name; this is a team tool, not an audit system. If you need per-person accounts later, add an identity provider (for example Vercel's or Google sign-in) in front of the app.
- Wrong passwords are slowed down, but there is no lockout. Use a long passphrase.
- Writes are accepted only from the site itself (Origin check), pages cannot be framed, and search engines are told not to index anything.

## Local development

```bash
npm install
```

```bash
npm run dev
```

Without `DATABASE_URL` the app uses an embedded Postgres (PGlite) stored in `.data/` and accepts the password `outreach-dev` unless `TEAM_PASSWORD` is set. The embedded database is refused on Vercel and in production builds.

Tests:

```bash
npm test
```

```bash
TEST_DATABASE_URL=postgres://user@localhost:5432/postgres npm test
```

(the second form runs the same data tests through the production Postgres driver, one throwaway database per test)

```bash
SEED_FILE=/path/to/outreach-seed.json npm run check:seed
```

(checks a seed or backup file without committing it; to add research files on top and write one combined starting file, add `RESEARCH_FILES=a.json,b.json SEED_OUT=/path/to/combined.json`, keeping every path outside the repository)

```bash
npm run test:e2e
```

(builds the app and drives it in Chromium: sign in, import, drag, log a contact, graph, live update between two users)

## Layout

| Path | What |
|---|---|
| `lib/schema.ts` | Database tables, created idempotently on first use |
| `lib/repo.ts` | Every read and write, the activity log and import/export |
| `lib/guard.ts` | Refuses personal email addresses, phone numbers and profile links |
| `lib/validate.ts` | Input rules for every write |
| `lib/auth.ts`, `proxy.ts` | Shared-password sign-in and the guard in front of every route |
| `lib/client.ts` | Browser data hook: one cache, version polling, optimistic edits |
| `lib/stages.ts` | Stages, channels, project types, power bases, role groups |
| `components/` | Board, Graph, List, Activity, company drawer, import page |
| `app/api/` | JSON API used by the browser |
| `docs/decisions/` | Decisions with reasons |
