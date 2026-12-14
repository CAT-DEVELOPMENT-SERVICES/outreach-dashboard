# Sign-in hardening: guess limits, safe redirects, development fallbacks, health cache, private files

Date: 14 Dec 2026. Status: applied. Amends `2026-12-14-email-sign-in-and-deploy.md`.

## Context

A verified security review of the dashboard (findings security-1, 2, 5, 6, 7 and 8) found: an open redirect after sign-in (`/login?next=/%09/evil.example` led to another site, where a copy of the login page could collect the team password); no real limit on password guessing (a wrong password only delayed its own answer, so parallel guesses ran at hundreds a second); the development password and signing key applied whenever `NODE_ENV` was not production, even against a real database; a public health check that queried the database on every request; a `.gitignore` that let research and combined files at the root be committed; and a login form that kept the full work email in the browser after sign-out.

## Decision

1. **Password guessing is limited in Postgres.** Table `login_failures` holds a count per client and one in total, per fixed 15-minute window. After 10 failures from one client or 100 in total in a window, sign-in answers 429 with `Retry-After` until the window ends, before the password is compared. Each attempt counts as a failure inside one transaction before its password is compared, and a correct password takes its count back, so parallel guesses cannot slip past a limit. A successful sign-in clears its client's count but not the total. A client at its limit adds nothing to the total, so one client alone cannot lock the team out. The random wait on a wrong password stays. (Amended the same day: configuration is checked before an attempt is counted, so a missing or short `TEAM_PASSWORD` answers 503 and counts nothing, see `2026-12-14-sign-in-review-follow-up.md`.)
2. **A client is identified by** `x-vercel-forwarded-for`, then `x-real-ip`, then the first `x-forwarded-for` value (Vercel sets these itself, per its request headers documentation). Only an HMAC of the address, keyed with the session signing key, is stored, and counts older than a day are deleted on every write.
3. **These counters record no activity row.** Like the session key in `meta`, they are server configuration, not outreach data, and a sign-in attempt is not a change anyone needs in the history. This is the second exception to the rule that every write records one; both are written next to `sessionKey` in `lib/repo.ts`, the only place that writes them. They do not move the data version.
4. **After sign-in the browser goes only to a page of this site.** `safeNext` refuses any value with a control character or a backslash, resolves the rest against a placeholder origin, and keeps the path, query and fragment only if the origin is unchanged and the path does not start with `//` (`/.//evil.example` resolves to `//evil.example`). The login page and `/api/` paths become `/`.
5. **The development password `outreach-dev` and the fixed development key apply only to the embedded database** (no `DATABASE_URL` and no `POSTGRES_URL`, outside production). With a real database URL, also under `next dev`, `TEAM_PASSWORD` of at least 12 characters is required and sessions are signed with `SESSION_SECRET` or the key kept in that database. `npm run dev` listens on 127.0.0.1 only.
6. **`/api/health` stays public** and caches its database result per instance: 60 seconds after success, 10 seconds after a failure; requests during a check share it. The password shows only as `set` or `missing`. (Amended the same day: the anonymous check runs no database query and reports what the instance last saw; only a signed-in request gets the cached live check, see `2026-12-14-sign-in-review-follow-up.md`.)
7. **Files that name people may sit in a checkout only in `private/`.** `.gitignore` also blocks `research/`, `seed.json`, `*.research.json` and every JSON file at the root except `package.json`, `package-lock.json`, `tsconfig.json` and `vercel.json`. (Amended the same day: every JSON file in any folder is ignored, except those four and the two synthetic fixtures in `e2e/`, see `2026-12-14-sign-in-review-follow-up.md`.)
8. **The app stores the work email nowhere**, neither on the server nor in the browser. The login form relies on the browser's own autofill (`autocomplete="username"`) and removes the `outreach.email` key that earlier versions left; sign-out removes it too.

## Not chosen

- Counting only after the password check: simpler, but every request of a parallel burst passes the check before any failure is written, so a burst could exceed the limit by its own size.
- A Vercel Firewall rate-limit rule instead of counters: it would need configuration outside the repository and would not exist in local or test runs. It can still be added on top.
- A lockout per email address: the address proves nothing (anyone can type any @catdev.org address), so an attacker would simply vary it.
- Raising the password minimum to 16 characters: the owner may already have set a 12-character password, and a change would stop the deployment until it is replaced. The limits above remove the guessing rate that made 12 characters weak.
- Moving the health check's database test behind the session: deployment checks after a redeploy should not need a sign-in. (Reversed the same day for the live database test only, see `2026-12-14-sign-in-review-follow-up.md`.)

## Consequences

- Someone guessing from 10 or more addresses can keep the whole team out for up to 15 minutes at a time. If that happens, wait for the window to end; a Vercel Firewall rule on `POST /api/login` is the next step.
- A teammate who mistypes the password 10 times waits up to 15 minutes, or signs in from another network.
- Outside Vercel the address headers come from the client, so there only the total limit holds.
- Schema version 3 adds the table; older builds on the same database ignore it.
- An uptime monitor on `/api/health` still touches the database up to once a minute per instance, which keeps Neon awake. (No longer so, see `2026-12-14-sign-in-review-follow-up.md`.)
