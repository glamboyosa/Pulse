import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm'

import type { Partner } from '@/db/schema'
import { db } from '@/db/index'
import { partnerApiKeys, spots, users } from '@/db/schema'
import {
  accountView,
  creditsOf,
  partnerUsage,
  recentPartnerFeedback,
  spotView,
} from '@/server/partners'
import { endpointView, listDeliveries, listEndpoints } from '@/server/webhooks'

const RECENT_FEEDBACK = 20
const RECENT_DELIVERIES = 15

/** Everything the partner dashboard shows, read in one go. */
export const partnerDashboard = async (partner: Partner) => {
  const month = new Date().toISOString().slice(0, 7)
  const [usage, credits, accountRows, feedback, endpoints, deliveries, keys] =
    await Promise.all([
      partnerUsage(partner.id, month),
      creditsOf(partner.id),
      db
        .select()
        .from(users)
        .where(eq(users.partnerId, partner.id))
        .orderBy(asc(users.createdAt)),
      recentPartnerFeedback(partner.id, RECENT_FEEDBACK),
      listEndpoints(partner.id),
      listDeliveries(partner.id, {
        limit: RECENT_DELIVERIES,
        before: null,
        endpointId: null,
        status: null,
      }),
      db
        .select({
          id: partnerApiKeys.id,
          name: partnerApiKeys.name,
          prefix: partnerApiKeys.prefix,
          lastUsedAt: partnerApiKeys.lastUsedAt,
          createdAt: partnerApiKeys.createdAt,
        })
        .from(partnerApiKeys)
        .where(
          and(
            eq(partnerApiKeys.partnerId, partner.id),
            isNull(partnerApiKeys.revokedAt),
          ),
        )
        .orderBy(desc(partnerApiKeys.createdAt)),
    ])

  const spotRows =
    accountRows.length === 0
      ? []
      : await db
          .select()
          .from(spots)
          .where(
            and(
              inArray(
                spots.userId,
                accountRows.map((account) => account.id),
              ),
              isNull(spots.archivedAt),
            ),
          )
          .orderBy(asc(spots.createdAt))

  const usedBy = new Map(
    usage.accounts.map((account) => [account.id, account.pulses]),
  )
  const accounts = accountRows.map((row) => ({
    ...accountView(row),
    usedThisMonth: usedBy.get(row.id) ?? 0,
    spots: spotRows
      .filter((spot) => spot.userId === row.id)
      .map((spot) => spotView(row, spot)),
  }))
  const accountNames = new Map(
    accountRows.map((row) => [row.id, row.businessName]),
  )

  return {
    usedThisMonth: usage.total,
    credits: credits.toReversed(),
    accounts,
    feedback: feedback.map((note) =>
      Object.assign(note, {
        accountName: accountNames.get(note.account.id) ?? null,
      }),
    ),
    endpoints: endpoints.map(endpointView),
    deliveries: deliveries.data,
    keys,
  }
}

export type PartnerDashboard = Awaited<ReturnType<typeof partnerDashboard>>
