import { sql } from 'drizzle-orm'

import { db } from '@/db/index'
import {
  PRODUCT_UPDATE_WEEK,
  sendProductUpdateEmail,
} from '@/lib/email/product-update'
import { digestWeekFor, getsDigest } from '@/server/digest'

/** Stays under Resend's default limit of 2 requests a second. */
const SEND_INTERVAL_MS = 600
const RATE_LIMIT_RETRIES = 3
const RATE_LIMIT_WAIT_MS = 1000

/**
 * Only the 08:00 run sends. The 14:00 run retries failed digests, and left
 * alone it can't send anyone a second copy or compete with them for Resend's
 * rate limit. The idempotency keys still cover a cron call made twice.
 */
const SEND_FROM = new Date(`${PRODUCT_UPDATE_WEEK}T08:00:00Z`)
const SEND_UNTIL = new Date(`${PRODUCT_UPDATE_WEEK}T14:00:00Z`)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Emails the product update to every address that gets no weekly digest from
 * this run: verified owners below the digest threshold, and partner contacts.
 * Digest owners get the same update inside their digest instead.
 */
export const sendProductUpdates = async (
  now = new Date(),
): Promise<{ sent: number; failed: number }> => {
  const result = { sent: 0, failed: 0 }
  if (now < SEND_FROM || now >= SEND_UNTIL) return result

  const recipients = await db.execute<{ email: string; partner: boolean }>(sql`
    with digest as (
      select u.id, u.email from users u where ${getsDigest(digestWeekFor(now))}
    )
    select r.email, bool_or(r.partner) as partner
    from (
      select u.email, false as partner from users u
      where u.is_verified and u.email_alerts
      union all
      select p.contact_email, true from partners p
    ) r
    where r.email not in (select email from digest)
    group by r.email
    order by r.email
  `)

  for (const { email, partner } of recipients.rows) {
    for (let attempt = 0; ; attempt++) {
      const [error] = await Promise.all([
        sendProductUpdateEmail({
          to: email,
          audience: partner ? 'partner' : 'owner',
          idempotencyKey: `product-update/${PRODUCT_UPDATE_WEEK}/${email}`,
        }),
        sleep(SEND_INTERVAL_MS),
      ])
      if (!error) {
        result.sent++
        break
      }
      // A refused request is not recorded against its key, so a retry is safe.
      if (
        error.name === 'rate_limit_exceeded' &&
        attempt < RATE_LIMIT_RETRIES
      ) {
        await sleep(RATE_LIMIT_WAIT_MS)
        continue
      }
      console.error('[product-update] failed', { error })
      result.failed++
      // Still limited, or over the daily or monthly quota: every later send
      // would fail too, so stop.
      if (error.statusCode === 429) return result
      break
    }
  }
  return result
}
