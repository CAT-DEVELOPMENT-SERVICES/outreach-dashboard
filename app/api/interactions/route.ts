import { ok, readJson, route } from '@/lib/http'
import { createInteraction } from '@/lib/repo'

export const POST = route(async ({ req, db, user }) => ok(await createInteraction(db, await readJson(req), user.name), 201))
