import { NextResponse } from 'next/server'
import { health } from '@/lib/health'

export const dynamic = 'force-dynamic'

// Public: says whether the deployment is configured, never what with. The
// database result is cached per instance (lib/health.ts).
export async function GET() {
  const body = await health()
  return NextResponse.json(body, { status: body.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
