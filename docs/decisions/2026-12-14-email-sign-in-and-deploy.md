# Sign-in by @catdev.org work email; deploy on Vercel with Neon

Date: 14 Dec 2026. Status: applied.

## Decision

- Sign-in asks for a work email and the team password. The server accepts only addresses whose domain is exactly one of `ALLOWED_EMAIL_DOMAINS` (default `catdev.org`); lookalikes and subdomains are refused. The user asked for a login page that only accepts @catdev.org addresses (14 Dec 2026).
- The team password stays. A domain check alone proves nothing: anyone can type an address ending in @catdev.org and no message is sent to it, and the data names people. Without a secret the site would be open to anyone who finds the address.
- Only a display name taken from the email (jane.doe becomes Jane Doe) is kept, in the cookie and on every change. The address itself is not stored anywhere by the app, neither on the server nor in the browser, so exports and the activity log hold no email addresses. The repository rule against fields for a person's email concerns prospects' data; the login email is checked and discarded. (Amended the same day: the login form had kept the address in the browser's local storage; it no longer does, relies on the browser's own autofill, and removes the key earlier versions left. See `2026-12-14-sign-in-hardening.md`.)
- `SESSION_SECRET` becomes optional. Without it, production creates a random 32-byte key once and keeps it in the `meta` table (amended the same day: so does any run on a real database, also `next dev`; the fixed development key and password apply only to the embedded database, see `2026-12-14-sign-in-hardening.md`). No secret has to be copied by hand or pass through chat. This row is server configuration, not outreach data, so it records no activity row (an exception to the rule that every write records one).
- Production runs on Vercel (team CAT DEVELOPMENT), functions in Frankfurt (`vercel.json`), with Neon Postgres in Frankfurt connected through Vercel Storage. The market model's Supabase project is not used: the dashboard stays separate from the product, as the user asked.

## Not chosen

- Email only, no password: anyone could sign in by typing any @catdev.org address.
- Magic links by email: the app would send email, which this repository rules out, and it needs a mail provider account.
- Google sign-in limited to the catdev.org Workspace: the right next step for real per-person accounts, but it needs an OAuth client that only an administrator can create. Recommended when the team grows or attribution must be trusted.

## What a person does once

Link GitHub to Vercel, add the Neon database, set `TEAM_PASSWORD`, redeploy (README, "Deploy to Vercel"). Creating accounts, accepting terms and choosing the password are the user's actions.
