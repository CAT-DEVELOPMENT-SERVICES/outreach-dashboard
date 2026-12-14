import { ok, readJson, route } from '@/lib/http'
import { updateCompany } from '@/lib/repo'

type Ctx = { params: Promise<{ id: string }> }

export const PATCH = route<Ctx>(async ({ req, ctx, db, user }) => {
  const { id } = await ctx.params
  return ok(await updateCompany(db, id, await readJson(req), user.name))
})
