# Sign-in follow-up: POST form, configuration errors not counted, health check without queries, every JSON file ignored

Date: 14 Dec 2026. Status: applied. Amends items 1, 6 and 7 and the health check entry under "Not chosen" of `2026-12-14-sign-in-hardening.md`.

## Context

An adversarial review of the sign-in hardening found four faults:

- **login-form-password-in-url.** The inputs gained `name` attributes for the browser's autofill, but the form had no method. A submit before the script had loaded (a password manager that submits at once, Enter on a slow connection, a failed script) became a native GET, which put the work email and the team password in the address, the history and request logs.
- **config-error-counts-as-failure.** A sign-in was counted before `passwordMatches` found that `TEAM_PASSWORD` was missing or too short. Each such attempt answered 503 but used up the allowance, so once the configuration was fixed the person who had tried was refused with 429 for up to 15 minutes.
- **security-6-keeps-neon-awake.** The public health check still queried the database once a minute per instance, enough to keep Neon's compute from suspending for anyone polling it.
- **security-7-partial.** Only JSON files at the root were ignored; a research or combined file in `docs/`, `tests/` or `scripts/` could still be committed.

## Decision

1. **The sign-in form posts** (`method="post"`). A submit before the script runs is a plain form post to the login page, which Next renders again without reading the body; the fields never go into the URL. The `name` attributes stay for the browser's autofill. The button is not disabled until the script has loaded: a reload after such a post fetches the script again, whereas a disabled button would leave a failed script with no way forward.
2. **Configuration is checked before an attempt is counted.** The login route calls `teamPassword()`, then `clientKey` (which needs the signing key), before `beginLoginAttempt`, so a missing or short `TEAM_PASSWORD` or a bad `SESSION_SECRET` answers 503 and counts nothing. After those checks `passwordMatches` has nothing left that can fail.
3. **The anonymous health check runs no database query.** It reports `database` as what the instance last saw in its own work: `ok` or `unreachable` from opening the database or a query (a Postgres error is an answer from the server, so it counts as reached; a connection that fails counts as unreachable), `not checked` until the instance has used it, `not configured` without a database URL. `ok` is true when the password is set and the database is `ok` or `not checked`. The state is kept per instance on `globalThis`, like the connection (`databaseSeen` in `lib/db.ts`).
4. **A signed-in request gets a live check**, cached per instance as before (60 seconds after success, 10 after a failure), and its result becomes what the anonymous check reports. A request carrying any session cookie may read the stored signing key once per instance when `SESSION_SECRET` is not set, as every page does. (Amended: the health check no longer reads the key; it checks a cookie only once the instance holds it, see `2026-12-14-health-guard-and-focus-follow-up.md`.)
5. **Every JSON file is ignored, in any folder**, except `package.json`, `package-lock.json`, `tsconfig.json`, `vercel.json`, `e2e/fixture.json` and `e2e/research-fixture.json`. A new fixture must be added to that list; `tests/gitignore.test.ts` checks that research-like names are ignored everywhere, that the listed files are kept, and that no tracked file is ignored.

## Not chosen

- Dropping the `name` attributes instead of posting: the browser's autofill then has less to go on, and a later change could add them back without anyone noticing the GET.
- Taking the count back when `passwordMatches` throws: it needs a third throttle write path for a case the earlier check already rules out.
- A `HEALTH_TOKEN` for a live check by uptime monitors: a monitor that queries the database is exactly what keeps Neon awake, and a new secret has to be created and shared. Signing in already tests the database.
- Leaving the once-a-minute query documented as a cost: anyone on the internet could keep the database compute running.

## Consequences

- After a redeploy, `/api/health` without sign-in answers `{"ok":true,"password":"set","database":"not checked"}` on a fresh instance. To test the database, sign in and open `/api/health` in the same browser.
- With many instances, the anonymous answer reflects only the instance that served it; `ok` may be older than the last minute, and an instance that has never used the database says `not checked`.
- A JSON file that should be committed needs a line in `.gitignore`.
