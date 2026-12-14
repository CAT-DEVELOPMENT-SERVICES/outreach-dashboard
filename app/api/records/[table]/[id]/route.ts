import { ok, readJson, route } from '@/lib/http'
import { deleteChild, updateChild } from '@/lib/repo'
import { childTable } from '@/lib/tables'

type Ctx = { params: Promise<{ table: string; id: string }> }

export const PATCH = route<Ctx>(async ({ req, ctx, db, user }) => {
  const { table, id } = await ctx.params
  return ok(await updateChild(db, childTable(table), id, await readJson(req), user.name))
})

export const DELETE = route<Ctx>(async ({ ctx, db, user }) => {
  const { table, id } = await ctx.params
  await deleteChild(db, childTable(table), id, user.name)
  return ok({ ok: true })
})
