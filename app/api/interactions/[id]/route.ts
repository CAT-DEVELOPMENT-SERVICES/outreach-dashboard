import { ok, readJson, route } from '@/lib/http'
import { HttpError, deleteInteraction, updateInteraction } from '@/lib/repo'

type Ctx = { params: Promise<{ id: string }> }

async function idOf(ctx: Ctx): Promise<number> {
  const raw = (await ctx.params).id
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Unknown logged contact.')
  return id
}

export const PATCH = route<Ctx>(async ({ req, ctx, db, user }) =>
  ok(await updateInteraction(db, await idOf(ctx), await readJson(req), user.name)),
)

export const DELETE = route<Ctx>(async ({ ctx, db, user }) => {
  await deleteInteraction(db, await idOf(ctx), user.name)
  return ok({ ok: true })
})
