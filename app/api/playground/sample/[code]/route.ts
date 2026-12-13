import { after } from 'next/server'
import { z } from 'zod'
import { inSandbox } from '@/db/partner-context'
import { submitSample } from '@/server/playground'
import { deliverDue } from '@/server/webhooks'
import { clientIp, enforceRateLimit, RateLimitError } from '@/server/rate-limit'

export const POST = async (
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) => {
  const { code } = await params
  const input = z.union([
    z.object({ sample: z.literal(true) }),
    z.object({ text: z.string().trim().min(1).max(500) }),
  ])
  const parsed = input.safeParse(await request.json().catch(() => null))
  if (!parsed.success)
    return Response.json({ error: 'Enter a short test note.' }, { status: 422 })
  try {
    await enforceRateLimit('sample:' + clientIp(request), 30, 1800000)
  } catch (e) {
    if (e instanceof RateLimitError)
      return Response.json({ error: 'Try again later.' }, { status: 429 })
    throw e
  }
  const ids = await submitSample(
    code,
    new URL(request.url).searchParams.get('spot'),
    'text' in parsed.data ? parsed.data.text : null,
  )
  if (!ids)
    return Response.json(
      { error: 'This test link expired or is out of test pulses.' },
      { status: 410 },
    )
  if (ids.length) after(() => inSandbox(() => deliverDue({ ids })))
  return Response.json({ ok: true })
}
