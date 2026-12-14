import { ok, route } from '@/lib/http'
import { getVersion } from '@/lib/repo'

export const GET = route(async ({ db }) => ok({ version: await getVersion(db) }))
