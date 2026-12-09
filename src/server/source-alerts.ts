import { eq } from 'drizzle-orm'

import type { CreditResult, PaidOrder } from '@/server/billing'
import { db } from '@/db/index'
import { partners, users } from '@/db/schema'
import { sendPurchaseAlert } from '@/lib/email/source-alerts'
import { formatUsd } from '@/lib/pricing'

/**
 * Emails the founder about a newly credited order. An owner's purchase carries
 * the tagged link they signed up from; partners don't record a source.
 */
export const alertPurchase = async (
  to: string,
  result: Extract<CreditResult, { status: 'credited' | 'credited_partner' }>,
  order: PaidOrder,
) => {
  const details = {
    to,
    pulses: result.pulses,
    amount: formatUsd(order.totalAmount),
  }
  if (result.status === 'credited') {
    const [owner] = await db
      .select({ email: users.email, source: users.signupSource })
      .from(users)
      .where(eq(users.id, result.userId))
    await sendPurchaseAlert({
      ...details,
      buyer: owner.email,
      source: owner.source,
    })
    return
  }
  const [partner] = await db
    .select({ name: partners.name })
    .from(partners)
    .where(eq(partners.id, result.partnerId))
  await sendPurchaseAlert({
    ...details,
    buyer: `Partner ${partner.name}`,
    source: null,
  })
}
