import { z } from 'zod'
import { getCurrentPartner } from '../../actions/partner'
import { createPreview, readPreview } from '@/server/playground'
import { clientIp, enforceRateLimit, RateLimitError } from '@/server/rate-limit'

const input = z.object({
  name: z.string().trim().min(1).max(100),
  table: z.string().trim().min(1).max(60),
  authenticated: z.boolean(),
})
const error = (message: string, status: number) =>
  Response.json({ error: message }, { status })
export const POST = async (request: Request) => {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return error('Expected JSON', 415)
  const parsed = input.safeParse(await request.json().catch(() => null))
  if (!parsed.success)
    return error('Check the restaurant and table names.', 422)
  const { authenticated, name, table } = parsed.data
  const owner = authenticated ? await getCurrentPartner() : null
  if (authenticated && !owner) return error('Sign in again.', 401)
  try {
    await enforceRateLimit('preview:' + clientIp(request), 15, 1800000)
    await enforceRateLimit(
      owner ? 'partner-previews:' + owner.id : 'guest-previews',
      owner ? 30 : 200,
      86400000,
    )
    return Response.json(await createPreview(owner?.id ?? null, name, table))
  } catch (e) {
    if (e instanceof RateLimitError)
      return error('Preview limit reached. Try again later.', 429)
    throw e
  }
}

export const GET = async (request: Request) => {
  const id = z
    .string()
    .uuid()
    .safeParse(new URL(request.url).searchParams.get('token'))
  if (!id.success) return error('Invalid preview.', 400)
  const result = await readPreview(id.data)
  return result
    ? Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
    : error('Preview expired.', 410)
}
