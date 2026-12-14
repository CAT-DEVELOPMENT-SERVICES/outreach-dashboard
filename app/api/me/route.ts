import { currentUser, errorResponse, ok } from '@/lib/http'

export async function GET() {
  try {
    const user = await currentUser()
    return ok(user)
  } catch (e) {
    return errorResponse(e)
  }
}
