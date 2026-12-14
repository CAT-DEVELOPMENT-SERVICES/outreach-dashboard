import { ok, readJson, route } from '@/lib/http'
import { HttpError, importData, importResearch } from '@/lib/repo'

// Vercel caps request bodies at 4.5 MB.
const MAX = 4_000_000

// mode merge | replace: a dashboard file (export or seed).
// mode research: a research file (docs/research.md) that adds new developers.
export const POST = route(async ({ req, db, user }) => {
  const body = (await readJson(req, MAX)) as { mode?: string; confirm?: string; data?: unknown }
  if (body?.mode === 'research') return ok(await importResearch(db, body.data, user.name))
  const mode = body?.mode === 'replace' ? 'replace' : body?.mode === 'merge' ? 'merge' : null
  if (!mode) throw new HttpError(400, 'Choose merge, replace or research.')
  if (mode === 'replace' && body.confirm !== 'REPLACE') throw new HttpError(400, 'Type REPLACE to confirm replacing all data.')
  return ok(await importData(db, body.data, mode, user.name))
})
