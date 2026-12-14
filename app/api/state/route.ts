import { ok, route } from '@/lib/http'
import { getState } from '@/lib/repo'

export const GET = route(async ({ db }) => ok(await getState(db)))
