import { createPolar, webhooks } from '@polar-sh/sdk/2026-10'
import { and, desc, eq, gt, like, sql } from 'drizzle-orm'

import type { PackId } from '@/lib/pricing'
import { db } from '@/db/index'
import { feedback, partnerCredits, pulsePurchases } from '@/db/schema'
import { env } from '@/env'
import {
  CUSTOM_PULSES_MAX,
  CUSTOM_PULSES_MIN,
  PACKS,
  PARTNER_PULSE_PRICE_CENTS,
  PARTNER_TOPUPS,
  customPriceCents,
} from '@/lib/pricing'
import { isUuid } from '@/lib/uuid'
import { creditPartner } from '@/server/partners'

export type PolarEnvironment = 'sandbox' | 'production'

export const polarEnvironment = (): PolarEnvironment =>
  env.POLAR_ENVIRONMENT === 'sandbox' ? 'sandbox' : 'production'

const polarToken = (environment: PolarEnvironment) =>
  environment === 'sandbox' ? env.POLAR_SANDBOX_API_TOKEN : env.POLAR_API_KEY

export const polarWebhookSecret = (environment: PolarEnvironment) =>
  environment === 'sandbox'
    ? env.POLAR_SANDBOX_WEBHOOK_SECRET
    : env.POLAR_WEBHOOK_SECRET

const SANDBOX_STARTER = '9d2ffe60-4204-4ed0-abc2-9707e66d713f'

// The Polar catalogue products behind the original packs, per Polar
// environment. Newer packs use the neutral credits product below.
const PACK_PRODUCTS: Record<
  PolarEnvironment,
  Partial<Record<PackId, string>>
> = {
  sandbox: {
    starter: SANDBOX_STARTER,
    popular: '1d502f05-c411-49f8-8f27-83e7b6e7e515',
    growth: 'd04c9f17-af15-4ee1-86bb-da89b340b562',
    scale: 'cfa4b754-6a75-4c39-a703-93cf92597d02',
  },
  production: {
    starter: 'f4f82b5c-2c39-4b8d-a8bf-53de00594e21',
    popular: '80ed7c99-0512-48af-88d5-83dc29cfec50',
    growth: 'fad8b1dd-d9f5-42a1-b84d-c4a07059e475',
    scale: '1a60a8a1-a88e-4aa9-8cd1-43bf88cd15f5',
  },
}

// A neutral "Pulse credits" product for custom amounts, so the checkout and
// receipt don't show a pack's name. Sandbox has none and uses its starter pack.
const CUSTOM_PRODUCT: Record<PolarEnvironment, string> = {
  sandbox: SANDBOX_STARTER,
  production: '87b9fe15-5339-4b5c-a3d3-6fe6cca3cdfe',
}

export type CheckoutRequest =
  | { kind: 'pack'; packId: PackId }
  | { kind: 'custom'; pulses: number }

export class CheckoutError extends Error {}

export type CheckoutUser = { id: string; email: string; name: string }

// Pinned to one Polar API version, so a new default can't change behaviour
// under us. Moving to a newer version is a deliberate change here.
type PolarClient = ReturnType<typeof createPolar>
type CheckoutClient = Pick<PolarClient, 'checkouts'>

const defaultClient = (environment: PolarEnvironment): PolarClient => {
  const accessToken = polarToken(environment)
  if (!accessToken) {
    throw new CheckoutError(`Polar ${environment} access token is not set`)
  }
  return createPolar({ accessToken, environment })
}

/**
 * Creates a Polar checkout for the signed-in user. The amount and price come
 * from the server: the browser only names a pack or a pulse count. The pulse
 * count travels in the checkout metadata, which Polar copies onto the order.
 */
export const createCheckout = async (
  user: CheckoutUser,
  request: CheckoutRequest,
  client: CheckoutClient = defaultClient(polarEnvironment()),
  environment: PolarEnvironment = polarEnvironment(),
): Promise<{ url: string }> => {
  const products = PACK_PRODUCTS[environment]
  const appUrl = env.SERVER_URL || 'http://localhost:3000'

  let productId: string
  let pulses: number
  let priceCents: number

  if (request.kind === 'pack') {
    const pack = PACKS.find((p) => p.id === request.packId)
    if (!pack) throw new CheckoutError('Unknown pack')
    productId = products[pack.id] ?? CUSTOM_PRODUCT[environment]
    pulses = pack.pulses
    priceCents = pack.priceCents
  } else {
    if (
      !Number.isInteger(request.pulses) ||
      request.pulses < CUSTOM_PULSES_MIN ||
      request.pulses > CUSTOM_PULSES_MAX
    ) {
      throw new CheckoutError(
        `Choose between ${CUSTOM_PULSES_MIN} and ${CUSTOM_PULSES_MAX} pulses`,
      )
    }
    productId = CUSTOM_PRODUCT[environment]
    pulses = request.pulses
    priceCents = customPriceCents(pulses)
  }

  const checkout = await client.checkouts.create({
    products: [productId],
    // An ad-hoc price for this checkout only, so the amount always comes from
    // PACKS and never from a catalogue price set in the Polar dashboard.
    prices: {
      [productId]: [
        {
          amount_type: 'fixed',
          price_amount: priceCents,
          price_currency: 'usd',
        },
      ],
    },
    external_customer_id: user.id,
    customer_email: user.email,
    customer_name: user.name,
    metadata: { pulses: String(pulses), userId: user.id },
    // When the checkout started, so the dashboard can wait for this purchase
    // and not mistake an earlier one for it.
    success_url: `${appUrl}/dashboard?payment=success&after=${Date.now()}`,
    return_url: `${appUrl}/buy-pulses`,
  })

  return { url: checkout.url }
}

/**
 * A checkout that tops up a partner's pool, on the same neutral credits
 * product. The partner ID in the metadata is what sends the pulses to the
 * pool. No customer ID or email is set: whoever pays (often a finance inbox,
 * not the contact) enters their own, and Polar can't tie it to an owner.
 */
export const createPartnerCheckout = async (
  partner: { id: string; name: string },
  pulses: number,
  client: CheckoutClient = defaultClient(polarEnvironment()),
  environment: PolarEnvironment = polarEnvironment(),
): Promise<{ url: string }> => {
  if (!PARTNER_TOPUPS.some((size) => size === pulses)) {
    throw new CheckoutError(`Choose ${PARTNER_TOPUPS.join(', ')} pulses`)
  }
  const appUrl = env.SERVER_URL || 'http://localhost:3000'
  const productId = CUSTOM_PRODUCT[environment]
  const checkout = await client.checkouts.create({
    products: [productId],
    prices: {
      [productId]: [
        {
          amount_type: 'fixed',
          price_amount: pulses * PARTNER_PULSE_PRICE_CENTS,
          price_currency: 'usd',
        },
      ],
    },
    customer_name: partner.name,
    metadata: { pulses: String(pulses), partnerId: partner.id },
    success_url: `${appUrl}/partner?payment=success&after=${Date.now()}`,
    return_url: `${appUrl}/partner`,
  })
  return { url: checkout.url }
}

/** What the webhook needs from a Polar order. */
export type PaidOrder = {
  id: string
  productId: string | null
  totalAmount: number
  // Before tax. Polar reports refunds before tax too, in refundedAmount.
  netAmount: number
  refundedAmount: number
  metadata: Record<string, string | number | boolean>
  customer: { externalId: string | null; email: string | null }
}

/** The parts of a Polar webhook's order that crediting and refunds use. */
export const paidOrder = (
  order: webhooks.WebhookOrderPaidPayload['data'],
): PaidOrder => ({
  id: order.id,
  productId: order.product_id,
  totalAmount: order.total_amount,
  netAmount: order.net_amount,
  refundedAmount: order.refunded_amount,
  metadata: order.metadata,
  customer: {
    externalId: order.customer.external_id ?? null,
    email: order.customer.email ?? null,
  },
})

const pulsesForOrder = (order: PaidOrder): number => {
  const fromMetadata = Number(order.metadata.pulses)
  if (Number.isInteger(fromMetadata) && fromMetadata > 0) return fromMetadata

  // Orders from a Polar checkout link carry no metadata: use the catalogue.
  for (const environment of ['production', 'sandbox'] as const) {
    for (const pack of PACKS) {
      if (PACK_PRODUCTS[environment][pack.id] === order.productId) {
        return pack.pulses
      }
    }
  }
  return 0
}

export type CreditResult =
  | { status: 'credited'; userId: string; pulses: number }
  | { status: 'credited_partner'; partnerId: string; pulses: number }
  | { status: 'duplicate' }
  | { status: 'unmatched'; reason: string }

/**
 * Credits a paid order exactly once. The purchase insert and the balance update
 * run in one statement: a redelivered or concurrent webhook for the same order
 * hits the unique order id, inserts nothing, and so adds nothing.
 */
export const creditPaidOrder = async (
  order: PaidOrder,
): Promise<CreditResult> => {
  const pulses = pulsesForOrder(order)
  if (pulses === 0) {
    return { status: 'unmatched', reason: 'no pulse amount on order' }
  }

  // A partner's top-up goes to its pool, never to an owner with that email.
  const partnerId = order.metadata.partnerId
  if (isUuid(partnerId)) {
    const credited = await creditPartner({
      partnerId,
      pulses,
      reference: `checkout:${order.id}`,
      priceCents: order.totalAmount,
      currency: 'USD',
      note: 'Checkout',
    })
    return credited
      ? { status: 'credited_partner', partnerId, pulses }
      : { status: 'duplicate' }
  }

  const externalId = isUuid(order.customer.externalId)
    ? order.customer.externalId.toLowerCase()
    : isUuid(order.metadata.userId)
      ? order.metadata.userId.toLowerCase()
      : null

  const result = await db.execute<{ user_id: string }>(sql`
    with buyer as (
      select id from users
      where ${externalId ? sql`id = ${externalId}::uuid` : sql`false`}
         or lower(email) = lower(${order.customer.email})
      order by (id::text = ${externalId ?? ''}) desc
      limit 1
    ),
    purchase as (
      insert into pulse_purchases (user_id, amount, price, stripe_payment_id, status)
      select id, ${pulses}, ${order.totalAmount}, ${order.id}, 'completed' from buyer
      on conflict (stripe_payment_id) do nothing
      returning user_id, amount
    )
    update users set
      pulses_remaining = users.pulses_remaining + purchase.amount,
      -- A paying owner no longer needs the "why no free pulses" note.
      free_pulses_withheld = null,
      updated_at = now()
    from purchase
    where users.id = purchase.user_id
    returning users.id as user_id
  `)

  if (result.rows.length === 1) {
    return { status: 'credited', userId: result.rows[0].user_id, pulses }
  }

  const existing = await db.execute(
    sql`select 1 from pulse_purchases where stripe_payment_id = ${order.id}`,
  )
  return existing.rows.length > 0
    ? { status: 'duplicate' }
    : { status: 'unmatched', reason: 'no user for order customer' }
}

/**
 * Removes the pulses a refund covers. A partial refund removes a proportional
 * share, rounded down. The purchase row records how many pulses have been
 * refunded so far, so a repeated event removes nothing extra. The balance can
 * go below zero if the pulses were already used; new feedback is then refused
 * until the business tops up.
 */
export const refundOrder = async (
  order: PaidOrder,
): Promise<{ removed: number }> => {
  if (isUuid(order.metadata.partnerId)) return refundPartnerOrder(order)
  const result = await db.execute<{ removed: number }>(sql`
    with target as (
      select id, user_id, refunded_pulses,
        least(amount, floor(amount * ${order.refundedAmount}::numeric / nullif(${order.netAmount}, 0)))::int as refund_total
      from pulse_purchases
      where stripe_payment_id = ${order.id}
      for update
    ),
    changed as (
      update pulse_purchases p set
        refunded_pulses = target.refund_total,
        status = case when target.refund_total >= p.amount then 'refunded' else 'partially_refunded' end
      from target
      where p.id = target.id and target.refund_total > target.refunded_pulses
      returning p.user_id, target.refund_total - target.refunded_pulses as removed
    )
    update users set
      pulses_remaining = users.pulses_remaining - changed.removed,
      updated_at = now()
    from changed
    where users.id = changed.user_id
    returning changed.removed as removed
  `)

  return { removed: result.rows[0]?.removed ?? 0 }
}

/**
 * Takes a refunded top-up back out of the partner's pool, in proportion to
 * the refund. Each refund is a negative ledger row whose reference names the
 * order and the refunded total so far, so a repeated event removes nothing
 * extra. Like an owner's balance, the pool can go below zero.
 */
const refundPartnerOrder = (order: PaidOrder): Promise<{ removed: number }> =>
  db.transaction(async (tx) => {
    // Locks the top-up first, so two refunds of one order are worked out one
    // after the other and the second sees what the first took back.
    const credit = (
      await tx.execute<{ partner_id: string; pulses: number }>(sql`
        select partner_id, pulses from partner_credits
        where reference = ${`checkout:${order.id}`}
        for update
      `)
    ).rows.at(0)
    if (!credit) return { removed: 0 }

    const result = await tx.execute<{ removed: number }>(sql`
      with done as (
        select coalesce(-sum(pulses), 0)::int as removed from partner_credits
        where reference like ${`checkout-refund:${order.id}:%`}
      ),
      target as (
        select least(${credit.pulses}, floor(${credit.pulses} * ${order.refundedAmount}::numeric / nullif(${order.netAmount}, 0)))::int - done.removed as pulses
        from done
      ),
      refund as (
        insert into partner_credits (partner_id, pulses, currency, reference, note)
        select ${credit.partner_id}, -pulses, 'USD', ${`checkout-refund:${order.id}:${order.refundedAmount}`}, 'Refund'
        from target where pulses > 0
        on conflict (reference) do nothing
        returning partner_id, pulses
      )
      update partners set pulses_remaining = partners.pulses_remaining + refund.pulses,
        updated_at = now()
      from refund where partners.id = refund.partner_id
      returning -refund.pulses as removed
    `)
    return { removed: result.rows.at(0)?.removed ?? 0 }
  })

/** Whether a partner's checkout started at `since` has reached its pool. */
export const partnerPurchasedSince = async (partnerId: string, since: Date) => {
  const [row] = await db
    .select({ id: partnerCredits.id })
    .from(partnerCredits)
    .where(
      and(
        eq(partnerCredits.partnerId, partnerId),
        like(partnerCredits.reference, 'checkout:%'),
        gt(partnerCredits.createdAt, since),
      ),
    )
    .limit(1)
  return row !== undefined
}

/**
 * Whether the Polar webhook has recorded a purchase for this owner since
 * `since`, the moment their checkout was created.
 */
export const purchasedSince = async (userId: string, since: Date) => {
  const [row] = await db
    .select({ id: pulsePurchases.id })
    .from(pulsePurchases)
    .where(
      and(
        eq(pulsePurchases.userId, userId),
        gt(pulsePurchases.createdAt, since),
      ),
    )
    .limit(1)
  return row !== undefined
}

/**
 * What the billing page shows besides the balance: every purchase, newest
 * first, and pulses used, counted from feedback rows this calendar month (UTC)
 * and all time. Feedback the owner deleted no longer counts.
 */
export const billingHistory = async (userId: string) => {
  const [purchases, [usage]] = await Promise.all([
    db
      .select({
        id: pulsePurchases.id,
        pulses: pulsePurchases.amount,
        priceCents: pulsePurchases.price,
        createdAt: pulsePurchases.createdAt,
      })
      .from(pulsePurchases)
      .where(eq(pulsePurchases.userId, userId))
      .orderBy(desc(pulsePurchases.createdAt)),
    db
      .select({
        thisMonth: sql<number>`count(*) filter (where ${feedback.createdAt} >= date_trunc('month', now() at time zone 'utc'))::int`,
        allTime: sql<number>`count(*)::int`,
      })
      .from(feedback)
      .where(eq(feedback.userId, userId)),
  ])
  return {
    purchases,
    usedThisMonth: usage.thisMonth,
    usedAllTime: usage.allTime,
  }
}

type PortalClient = Pick<PolarClient, 'customerSessions'>

/** Where owners sign in with their purchase email and a code from Polar. */
export const PUBLIC_PORTAL: Record<PolarEnvironment, string> = {
  sandbox: 'https://sandbox.polar.sh/pulse-app/portal',
  production: 'https://polar.sh/pulse-app/portal',
}

/**
 * A one-off, signed-in link to Polar's customer portal, where an owner finds
 * receipts and invoices. Polar knows the owner by the id every checkout sets.
 */
export const customerPortalUrl = async (
  ownerId: string,
  client: PortalClient = defaultClient(polarEnvironment()),
): Promise<string> => {
  const session = await client.customerSessions.create({
    external_customer_id: ownerId,
    return_url: `${env.SERVER_URL || 'http://localhost:3000'}/dashboard/billing`,
  })
  return session.customer_portal_url
}
