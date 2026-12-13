import { isCronRequest } from '@/server/cron-auth'
import { sendWeeklyDigests } from '@/server/digest'
import { sendProductUpdates } from '@/server/product-update'

// Writes several AI digests in one run. Kept out of the API catch-all so
// other routes keep the default limit.
export const maxDuration = 300

/** Vercel Cron calls this on Mondays (vercel.json) with the CRON_SECRET bearer. */
export const GET = async (request: Request) => {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const now = new Date()
  // In parallel, so the update goes out on time however long the digests
  // take. A failed update must not take the digest results down with it.
  const [digests, productUpdates] = await Promise.all([
    sendWeeklyDigests(now),
    sendProductUpdates(now).catch((error: unknown) => {
      console.error('[product-update] run failed', { error })
      return 'failed' as const
    }),
  ])
  return Response.json({ ...digests, productUpdates })
}
