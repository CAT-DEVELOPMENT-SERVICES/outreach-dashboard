# Outreach dashboard: rules for sessions

Internal outreach tracker for Cat Development (Next.js 16 on Vercel, Postgres). Read `README.md`, then the files in `docs/decisions/`.

## Rules

- British English, concise, no em or en dashes, no emojis, in code, comments, UI text and documents.
- **Never commit research or export files.** They name people. Only synthetic data (`e2e/fixture.json`, `tests/helpers.ts`) belongs in git. Never commit credentials or `.env` files.
- **No personal contact details**, ever: no fields, inputs or imports for a person's email address, phone number or personal profile link. Keep `lib/guard.ts` strict and tested.
- **Evidence travels with every figure:** a capacity is always shown with its power basis; a blank value shows as "not public".
- **Logging only.** The app never sends email or contacts anyone; outreach to organisations goes through `CAT-DEVELOPMENT-SERVICES/outreach`.
- This repository is separate from the market model. Do not import from or write to `DC-modelling-paris` or `dc-frontend`.
- `node_modules/next/AGENTS.md`: this Next.js version differs from older training data; read `node_modules/next/dist/docs/` before using a Next API (middleware is `proxy.ts`, route params are promises).
- Every write goes through `lib/repo.ts` in a transaction and records an activity row; do not write to the database elsewhere.
- Before committing: `npx tsc --noEmit`, `npm test`, and `npm run test:e2e` for UI changes. Say what was not tested.
- A decision is a new file in `docs/decisions/YYYY-MM-DD-<slug>.md`.
