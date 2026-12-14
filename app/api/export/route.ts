import { route } from '@/lib/http'
import { exportData } from '@/lib/repo'

export const GET = route(async ({ db }) => {
  const data = await exportData(db)
  const stamp = data.exported_at.slice(0, 16).replace(/[:T]/g, '-')
  return new Response(JSON.stringify(data, null, 1), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="outreach-export-${stamp}.json"`,
      'Cache-Control': 'no-store',
    },
  })
})
