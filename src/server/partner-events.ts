import { eq, sql } from 'drizzle-orm'

import { db } from '@/db/index'
import { partners, users } from '@/db/schema'
import { env } from '@/env'
import { feedbackForEvent } from '@/server/partners'
import { emit, enqueueEvent } from '@/server/webhooks'

/** Tells the partner, if one owns the account, that a note is new or changed. */
export const emitFeedbackEvent = async (
  type: 'feedback.created' | 'feedback.updated',
  feedbackId: string,
) => {
  const found = await feedbackForEvent(feedbackId)
  if (!found) return
  await emit(
    found.partnerId,
    type,
    { feedback: found.feedback },
    { feedbackId, sendDue: true },
  )
}

export const queuePartnerBalance = async (
  tx: Pick<typeof db, 'select' | 'insert'>,
  partnerId: string,
  remaining: number,
) => {
  const [partner] = await tx
    .select()
    .from(partners)
    .where(eq(partners.id, partnerId))
  if (!partner || (remaining !== partner.lowBalanceAt && remaining !== 0))
    return
  const topUpUrl = `${env.SERVER_URL || 'https://www.pulseapp.click'}/partner#buy`
  const deliveries = await enqueueEvent(
    partnerId,
    'pulses.low',
    {
      pulses_remaining: remaining,
      low_balance_at: partner.lowBalanceAt,
      top_up_url: topUpUrl,
    },
    {},
    tx,
  )
  return {
    deliveries,
    email: {
      to: partner.contactEmail,
      partnerName: partner.name,
      pulsesRemaining: remaining,
      topUpUrl,
    },
  }
}

/**
 * After a note is deleted: drop its logged deliveries, whose payloads hold
 * its transcript, and tell the partner so it can delete its copy.
 */
export const emitFeedbackDeleted = async (
  account: {
    id: string
    partnerId: string | null
    partnerExternalId: string | null
  },
  feedbackIds: Array<string>,
) => {
  if (feedbackIds.length === 0) return
  await db.execute(sql`
    delete from webhook_deliveries
    where feedback_id in (${sql.join(
      feedbackIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
  `)
  if (!account.partnerId) return
  for (const id of feedbackIds) {
    await emit(
      account.partnerId,
      'feedback.deleted',
      {
        feedback: {
          id,
          account: { id: account.id, external_id: account.partnerExternalId },
        },
      },
      { background: true },
    )
  }
}

export const accountPartner = async (accountId: string) =>
  (
    await db
      .select({
        id: users.id,
        partnerId: users.partnerId,
        partnerExternalId: users.partnerExternalId,
      })
      .from(users)
      .where(eq(users.id, accountId))
      .limit(1)
  ).at(0) ?? null
