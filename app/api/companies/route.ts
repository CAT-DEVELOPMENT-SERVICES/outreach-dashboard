import { ok, readJson, route } from '@/lib/http'
import { createCompany } from '@/lib/repo'

export const POST = route(async ({ req, db, user }) => ok(await createCompany(db, await readJson(req), user.name), 201))
