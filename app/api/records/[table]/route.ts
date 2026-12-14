import { ok, readJson, route } from '@/lib/http'
import { createChild } from '@/lib/repo'
import { childTable } from '@/lib/tables'

type Ctx = { params: Promise<{ table: string }> }

export const POST = route<Ctx>(async ({ req, ctx, db, user }) => {
  const table = childTable((await ctx.params).table)
  return ok(await createChild(db, table, await readJson(req), user.name), 201)
})
