# Outreach dashboard

Private web app, for @catdev.org work emails with the team password, where the Cat Development team tracks outreach to data centre developers. It is separate from the market model and its website: nothing here reads from or writes to those repositories.

- **Board**: every company is a block in one of eight areas (Need to contact, Contacted, Follow up, In conversation, Meeting booked, Pilot, Client, Parked). Drag a block to another area to change its stage; the keyboard works too.
- **Graph**: a knowledge graph with Cat Development at the centre. A line from the centre to a company means we have contacted it; the thicker the line, the more contacts logged. Layers add people, markets and software tools.
- **List**: the same companies as a sortable table, with a CSV download.
- **Activity**: who changed what, live.
- **Company drawer** (click any company): overview and next step, organisation contact route, senior people, completed and pipeline projects (capacity always with its power basis), software evidence, sources, the outreach log and the change history. Escape, Close or a click beside the drawer asks first when a form in it holds unsaved input. The Stage select saves a keyboard choice once you stop on a stage for 0.6 seconds or leave the field, and a mouse choice at once.

Everyone sees each other's changes within about four seconds. The top bar says Live while that works, and "Offline, last updated 10:42" when the server cannot be reached; the dashboard keeps trying and returns to Live by itself. Every change records the name of the person who made it, taken from their work email (jane.doe@catdev.org shows as Jane Doe).

## What it stores, and what it never stores

- Companies, and their senior people in their professional role: name, title, office, source. **No personal email addresses, phone numbers or personal profile links.** The server refuses them everywhere (organisation mailboxes are fine: a role word such as `info@`, optionally with a region, a two-letter code or another role word, as in `contact.fr@` or `investor-relations@`, but not with a name, as in `office.max.mustermann@`; a switchboard number is allowed in a company's contact route), also when written out (`jane(at)example.com`, `max(at)firma(punkt)de`), in fullwidth or percent-encoded characters, with typographic dashes or invisible characters, without a plus (`212-555-0199`, `44 20 7946 0958`) or after a phone label (`Tel: 2125550199`). Profile links include LinkedIn `in/` and `pub/`, LinkedIn post links (`posts/`, which carry the author's profile name), and Sales Navigator and Recruiter links to a person, XING profiles, WhatsApp and Telegram chat links, and every X, Twitter, Facebook, Instagram, TikTok, Threads, Bluesky, Medium, YouTube and about.me account link, a company's own included, since the server cannot tell them apart; LinkedIn company pages are fine. The guard is a safety net, not a guarantee: its known gaps are listed in `docs/decisions/2026-12-14-personal-data-guard-follow-up.md`.
- **Deleting a person erases them from the history too**: earlier entries about them keep only their id ("edited a person (P012): title"), an edit of a person records which fields changed but not the values, and a Replace import does the same to every person entry written before it (`docs/decisions/2026-12-14-person-history-retention.md`). No Merge or research import adds a deleted person back, under their old id or a new one at the same developer; the app keeps their id and a one-way hash of their company and name for this, not the name (`docs/decisions/2026-12-14-import-integrity-follow-up.md`). Backups downloaded earlier still hold the name, and restoring one with Replace brings them back.
- Every capacity keeps its power basis (IT MW, facility MW, MVA, MW basis not stated, several bases, not public). Blank values show as "not public", never as empty space.
- The dashboard only **logs** contacts. It never sends email. Outreach to organisations for data still goes through the outreach agent in `CAT-DEVELOPMENT-SERVICES/outreach`.
- The research data (named people) is loaded through the app from a file kept in the company's Drive. It is never committed to this repository. If a seed, research, backup or combined file must sit in a checkout while you work, put it in `private/`, the only place for it: `.gitignore` blocks `private/`, `research/`, `seed/` and every JSON file in any folder and any letter case, with its copies and variants (`.json.bak`, `.json~`, `.jsonl`, `.ndjson`), except `package.json`, `package-lock.json`, `tsconfig.json`, `vercel.json` and the synthetic fixtures `e2e/fixture.json` and `e2e/research-fixture.json`. A new fixture must be added to that list in `.gitignore` (`tests/gitignore.test.ts` checks it).

## Deploy to Vercel

The Vercel project lives in the CAT DEVELOPMENT team, deploys `main` to production and runs its functions in Frankfurt (`fra1`, set in `vercel.json`). Vercel's Hobby plan is for non-commercial personal use only, so keep the team on a paid plan for a company tool.

What each part needs, once:

1. **GitHub link.** The Vercel GitHub app must be installed on the `CAT-DEVELOPMENT-SERVICES` organisation with access to this repository, so that every push to `main` deploys. (In Vercel: Add New, Project, Continue with GitHub, Install, choose this repository.)
2. **Database.** In the project: Storage, Create Database, **Neon** (Postgres), region **Frankfurt**, connect it to the project. This sets `DATABASE_URL` by itself; the app creates its tables on first use. Neon wakes up by itself after idle periods.
3. **Team password.** Settings, Environment Variables, Production: `TEAM_PASSWORD`, a long passphrase of at least 12 characters, chosen by you and shared with teammates through a password manager, never in chat or email.
4. **Redeploy** (Deployments, the latest one, Redeploy) so the new settings apply.

Nothing else is needed. `SESSION_SECRET` is optional: without it the server creates a random signing key once and keeps it in the database, so no secret is ever copied by hand. `ALLOWED_EMAIL_DOMAINS` (default `catdev.org`, comma-separated) sets which work emails may sign in.

Check a deployment at `/api/health`. It needs no sign-in, says which part is missing, never its value (`"password":"missing"` also covers a password shorter than 12 characters), and runs no database query for an anonymous caller, whatever cookie it sends: `database` is then what that server instance last saw in its own work, `"not checked"` until it has used the database, `"not configured"` without a database URL. `{"ok":true,"password":"set","database":"not checked"}` therefore means the deployment is configured. To test the database itself, sign in (sign-in uses it) and open `/api/health` in the same browser: a signed-in request gets a live check, at most once a minute per instance (every 10 seconds after a failure), and `{"ok":true,"password":"set","database":"ok"}` when everything works. Without `SESSION_SECRET`, an instance checks a session cookie only once it has read its signing key from the database for a page or API call, so on a freshly started instance the first answer may still say `"not checked"`: open the dashboard and reload.

Then **load the starting file**: sign in, Import / export, choose the starting file from the restricted Drive folder, keep Merge research, import. The file names people, so it never goes into this repository. The current one is `outreach-start-2026-12-15.json`: 115 developers (38 from the outreach tracker sheet, 77 from the first research pass over every developer in the market model, each checked against its sources), 477 people, 587 projects, 132 software tools and 1,036 sources. It passed `npm run check:seed` on PGlite and Postgres on 15 Dec 2026.

## Day-to-day

- **Log every contact** in the company's Outreach tab. Logging the first outbound contact moves the company from Need to contact to Contacted. A next step or due date entered there replaces the company's next step and due date, both together. While the company's next step is still the one a contact set, editing that contact changes it too and deleting the contact clears it. When several contacts carry the same step and date, only an edit of the latest of them changes it, and a delete keeps it until no contact carries it (`docs/decisions/2026-12-14-shared-next-step.md`). Deleting the last outbound contact returns a company in Contacted to Need to contact (`docs/decisions/2026-12-14-contact-next-step-pair.md`). Overdue next steps are red on the board and counted at the top.
- **Back up** weekly: Import / export, Download full backup. The file is one consistent snapshot, so it always restores, even if teammates were editing while it downloaded. Store it in the restricted Drive folder. Neon also keeps its own point-in-time history.
- **Restore** a backup: Import / export, choose the backup, Replace everything, type REPLACE. It brings back exactly what the backup holds, rows deleted since included.
- **Refresh research** later: to add developers or top up known ones, import a research file (`docs/research.md`); it matches developers by name or website, gives new rows fresh ids and leaves out people deleted at that developer earlier. Merge of a dashboard file suits files that keep this dashboard's ids. It adds missing rows and updates research fields the file gives a value for. It never clears a value, except that a project's capacity, power basis, basis as stated, status, year, evidence and source link are written together from the file whenever it gives any of them (a blank basis as "not public"), so a figure never keeps another source's basis. It fills website and contact route only where empty, does not add back a row deleted here (it lists them under Skipped), never renames a developer or moves a row to another one, and never touches stages, owners, next steps, notes, title checks or logged contacts. If an id in the file belongs to a different developer or record here, it refuses the whole file and changes nothing (`docs/decisions/2026-12-14-merge-import-rules.md`). A developer's id must come with the same name (a shared website is not enough), so one developer renamed in the app, or one person's or project's name or tool edited beyond case, accents and punctuation, refuses the whole file until the file is corrected or those rows get new ids. A source matches by its link or its title, so correcting one of the two is fine. Ids are a letter and 3 to 7 digits; a file with a longer id is refused and names the row.
- **Change the password**: change `TEAM_PASSWORD` in Vercel and redeploy. Everyone is signed out. Do this when someone leaves the team.
- **Add developers**: one at a time with Add developer, several at once with a research file (format and brief in `docs/research.md`). Both refuse or match a developer already on the board under the same name (case, accents and legal suffixes ignored, in any script) or website, and a website or name edited in the drawer may not be another developer's either. Ids (C001, P001 and so on) are never given out twice, even after a delete.
- **Rename or remove a developer**: in its drawer, Overview, Edit corrects the name. Remove developer, at the bottom of Overview, asks you to type the name exactly as shown, then deletes the developer with its people, projects, software, sources and logged contacts, erases its people from the history as a person delete does, and records one activity entry naming the developer. Earlier entries about it stay in the Activity view with a line giving its name and id. A teammate who has its drawer open sees the drawer close with a notice saying who removed it. A Merge import does not bring it back. It cannot be undone in the app; restore a backup if needed (`docs/decisions/2026-12-14-rename-and-remove-developer.md`, `docs/decisions/2026-12-14-remove-developer-follow-up.md`).
- **Change the stages**: edit `lib/stages.ts`. Labels and colours can change freely; renaming a stage id needs a data migration.

### Running costs and limits to know

- The browser checks for changes every four seconds while the tab is visible and stops when it is hidden. With Neon's scale-to-zero, an open dashboard keeps the database awake; close idle tabs. An uptime monitor on `/api/health` does not, as an anonymous health check never queries the database, whatever cookie it sends.
- Vercel limits a request body to 4.5 MB, so an import file must stay under 4 MB (the seed is about 0.35 MB).

## Security model (read this before sharing the link)

- Sign-in takes a work email on an allowed domain (default `catdev.org`, exact match, so lookalike domains are refused) and the shared team password. **The email check proves nothing on its own**: anyone can type an address ending in @catdev.org, and no message is sent to it. The team password is what keeps outsiders out. Only a display name taken from the email is kept; the address itself is not stored anywhere by the app, neither on the server nor in the browser (the browser's own autofill may offer it, as for any login form).
- Sessions are signed, HttpOnly cookies valid for 30 days. Changing the password, the signing key or the allowed domains signs everyone out.
- Attribution is therefore self-declared: anyone with the password can sign in under any @catdev.org name. For real per-person sign-in, add Google sign-in limited to the catdev.org Workspace (needs an OAuth client created in Google Cloud by an administrator).
- Password guessing is limited, in fixed 15-minute windows. After 10 failed sign-ins from one client, or 100 from all clients together, in the same window, every further attempt (from that client, or from anyone) is refused with "Too many attempts. Try again in N minutes." (HTTP 429 with `Retry-After`) until the window ends, before the password is even compared, so the right password is refused too. Each attempt counts as a failure until its password proves right, so parallel guesses cannot slip past. A missing or short `TEAM_PASSWORD` or a bad signing key answers 503 before anything is counted, so nobody is locked out by trying while the deployment is misconfigured. A successful sign-in clears its own client's count, not the total. A client at its own limit adds nothing to the total, so locking the whole team out takes failures from at least 10 addresses; that is the price of a firm overall cap. Once the total is reached, a refused attempt stores nothing, so new addresses cannot fill the database. Each wrong password also waits about a second before the answer.
- A client is its address as the platform reports it: `x-vercel-forwarded-for`, then `x-real-ip`, then the first `x-forwarded-for` value. Vercel sets these headers itself (vercel.com/docs/headers/request-headers); outside Vercel a client can choose them, so there only the total limit holds. The database keeps only an HMAC of the address, keyed with the session signing key, and deletes counts older than a day. The counts record no activity row (`docs/decisions/2026-12-14-sign-in-hardening.md`). Use a long passphrase all the same.
- After sign-in the browser goes only to a page of this site: any `next` value that would lead elsewhere (another host, a backslash, a tab or line break, a path that resolves to `//`), the login page or an API route becomes `/`.
- The sign-in form is a POST form: a sign-in sent before the page's script has loaded (a password manager that submits at once, Enter on a slow connection) only shows the form again, and the password never goes into the address bar, the history or a request log.
- Writes are accepted only from the site itself (Origin check), pages cannot be framed, and search engines are told not to index anything.

## Local development

```bash
npm install
```

```bash
npm run dev
```

`npm run dev` listens on 127.0.0.1 only, so other machines on the network cannot reach it. Without `DATABASE_URL` and `POSTGRES_URL` the app uses an embedded Postgres (PGlite) stored in `.data/`; only then does it accept the password `outreach-dev` (with any @catdev.org email) unless `TEAM_PASSWORD` is set, and sign sessions with a fixed development key. With either database URL set, also under `npm run dev` (for example after `vercel env pull`), the production rules apply: `TEAM_PASSWORD` of at least 12 characters is required, and sessions are signed with `SESSION_SECRET` or the key kept in that database. The embedded database is refused on Vercel and in production builds.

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

(checks a seed or backup file without committing it; to add research files on top and write one combined starting file, add `RESEARCH_FILES=private/a.json,private/b.json SEED_OUT=private/combined.json`, keeping every path in `private/` or outside the repository)

```bash
npm run test:e2e
```

(builds the app and drives it in Chromium: sign in, import, drag, log a contact, rename and remove a developer, graph, live update between two users, the offline indicator)

## Layout

| Path | What |
|---|---|
| `lib/schema.ts` | Database tables, created on first use; bump `SCHEMA_VERSION` with every schema change, or existing databases never get it, and keep changes additive: an older build runs no DDL on a newer database |
| `lib/repo.ts` | Every read and write (each in `writeTx`), the activity log, the data version and import/export |
| `lib/guard.ts` | Refuses personal email addresses, phone numbers and profile links |
| `lib/validate.ts` | Input rules for every write |
| `lib/auth.ts`, `proxy.ts` | Shared-password sign-in and the guard in front of every route |
| `lib/health.ts` | The health check: no database query for anonymous callers, a cached live check for signed-in ones |
| `lib/client.ts` | Browser data hook: one cache, version polling, optimistic edits |
| `lib/stages.ts` | Stages, channels, project types, power bases, role groups |
| `components/` | Board, Graph, List, Activity, company drawer, import page |
| `app/api/` | JSON API used by the browser |
| `docs/decisions/` | Decisions with reasons |
