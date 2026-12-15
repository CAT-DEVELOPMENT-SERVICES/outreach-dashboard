import { ok, readJson, route } from '@/lib/http'
import { HttpError, deleteCompany, updateCompany } from '@/lib/repo'
import { CompanyId } from '@/lib/validate'

type Ctx = { params: Promise<{ id: string }> }

export const PATCH = route<Ctx>(async ({ req, ctx, db, user }) => {
  const { id } = await ctx.params
  return ok(await updateCompany(db, id, await readJson(req), user.name))
})

// Body: { "confirm": "<the developer's name>" }.
export const DELETE = route<Ctx>(async ({ req, ctx, db, user }) => {
  const { id } = await ctx.params
  const parsed = CompanyId.safeParse(id)
  if (!parsed.success) throw new HttpError(404, `No company ${id}`)
  await deleteCompany(db, parsed.data, await readJson(req), user.name)
  return ok({ ok: true })
})
