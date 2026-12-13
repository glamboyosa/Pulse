import { inSandbox } from '@/db/partner-context'
import { pruneSandboxes } from '@/server/playground'
import { isCronRequest } from '@/server/cron-auth'
import { deliverDue } from '@/server/webhooks'

export const maxDuration = 300

/**
 * Vercel Cron calls this (vercel.json) to send webhook retries that are due.
 * Partner API requests also send their partner's due retries, so retries
 * keep moving between runs.
 */
export const GET = async (request: Request) => {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const totals = { delivered: 0, retrying: 0, failed: 0 }
  // Batches until nothing is due, well inside the function's time limit.
  const startedAt = Date.now()
  while (Date.now() - startedAt < 240_000) {
    const batch = await deliverDue({ limit: 50 })
    totals.delivered += batch.delivered
    totals.retrying += batch.retrying
    totals.failed += batch.failed
    if (batch.delivered + batch.retrying + batch.failed < 50) break
  }
  await pruneSandboxes()
  if (Date.now() - startedAt < 250_000)
    await inSandbox(() => deliverDue({ limit: 10 }))
  return Response.json(totals)
}
