import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm'
import { after } from 'next/server'

import { db } from '@/db/partner-context'
import { webhookDeliveries, webhookEndpoints } from '@/db/schema'
import { PartnerApiError } from '@/server/partners'
import {
  PrivateAddressError,
  isPublicAddress,
  postWebhook,
  resolvesPublic,
} from '@/server/webhook-transport'

export const WEBHOOK_EVENTS = [
  'feedback.created',
  'feedback.updated',
  'feedback.deleted',
  'account.deleted',
  'pulses.low',
  'ping',
] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

// Waits before each retry. With the first try that is 8 attempts over about
// 45 hours, enough to ride out a partner's outage over a weekend night.
export const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 3_600_000,
  6 * 3_600_000,
  12 * 3_600_000,
  24 * 3_600_000,
]
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1
// An endpoint failing every try for this long is turned off.
export const DISABLE_AFTER_MS = 3 * 24 * 3_600_000
export const WEBHOOK_LOG_DAYS = 30
const TIMEOUT_MS = 10_000
// A claimed delivery is due again after this if its sender died mid-send.
const LEASE = sql`interval '2 minutes'`

export const newWebhookSecret = () =>
  `whsec_${randomBytes(24).toString('base64')}`

/**
 * The Standard Webhooks signature (as Svix and Resend use): HMAC-SHA256 of
 * "id.timestamp.body" with the secret's bytes, so receivers can verify with
 * an off-the-shelf library.
 */
export const signWebhook = (
  secret: string,
  id: string,
  timestamp: number,
  body: string,
) =>
  `v1,${createHmac(
    'sha256',
    Buffer.from(secret.replace(/^whsec_/, ''), 'base64'),
  )
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64')}`

const isPrivateHost = (hostname: string) => {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  return isIP(host) !== 0 && !isPublicAddress(host)
}

/** Refuses a URL whose host already resolves to a private address. */
const checkResolves = async (url: string) => {
  const ok = await resolvesPublic(new URL(url).hostname).catch(
    // Not resolving yet is fine: the partner may still be setting up DNS,
    // and each send checks again.
    () => true,
  )
  if (!ok) {
    throw new PartnerApiError(
      422,
      'invalid_url',
      'That address points to a private network. Use a public https:// address',
    )
  }
  return url
}

/** An endpoint must be a public https:// address. */
export const parseEndpointUrl = (input: string) => {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new PartnerApiError(422, 'invalid_url', 'The URL is not valid')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    isPrivateHost(url.hostname)
  ) {
    throw new PartnerApiError(
      422,
      'invalid_url',
      'Use a public https:// address',
    )
  }
  return url.toString()
}

export const parseEvents = (events: Array<string> | undefined) => {
  const unknown = (events ?? []).filter(
    (event) => !(WEBHOOK_EVENTS as ReadonlyArray<string>).includes(event),
  )
  if (unknown.length > 0) {
    throw new PartnerApiError(
      422,
      'invalid_events',
      `Unknown events: ${unknown.join(', ')}. Use: ${WEBHOOK_EVENTS.join(', ')}`,
    )
  }
  return [...new Set(events ?? [])]
}

type EndpointRow = typeof webhookEndpoints.$inferSelect

export const endpointView = (endpoint: EndpointRow) => ({
  id: endpoint.id,
  url: endpoint.url,
  description: endpoint.description,
  events: endpoint.events,
  enabled: endpoint.disabledAt === null,
  disabled_reason: endpoint.disabledReason,
  failing_since: endpoint.failingSince?.toISOString() ?? null,
  created_at: endpoint.createdAt.toISOString(),
})

type DeliveryRow = typeof webhookDeliveries.$inferSelect

export const deliveryView = (delivery: DeliveryRow) => ({
  id: delivery.id,
  endpoint_id: delivery.endpointId,
  event_id: delivery.eventId,
  event_type: delivery.eventType,
  status: delivery.status,
  attempts: delivery.attempts,
  next_attempt_at:
    delivery.status === 'pending' ? delivery.nextAttemptAt.toISOString() : null,
  last_status_code: delivery.lastStatusCode,
  last_error: delivery.lastError,
  delivered_at: delivery.deliveredAt?.toISOString() ?? null,
  created_at: delivery.createdAt.toISOString(),
})

export const listEndpoints = (partnerId: string) =>
  db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.partnerId, partnerId))
    .orderBy(webhookEndpoints.createdAt)

export const MAX_ENDPOINTS = 10

/** Adds an endpoint and returns it with its secret, which is shown only now. */
export const createEndpoint = async (
  partnerId: string,
  input: { url: string; events?: Array<string>; description?: string },
) => {
  const existing = await listEndpoints(partnerId)
  if (existing.length >= MAX_ENDPOINTS) {
    throw new PartnerApiError(
      422,
      'too_many_endpoints',
      `A partner can have up to ${MAX_ENDPOINTS} endpoints`,
    )
  }
  const [endpoint] = await db
    .insert(webhookEndpoints)
    .values({
      partnerId,
      url: await checkResolves(parseEndpointUrl(input.url)),
      events: parseEvents(input.events),
      description: input.description?.trim() || null,
      secret: newWebhookSecret(),
    })
    .returning()
  return { ...endpointView(endpoint), secret: endpoint.secret }
}

const ownEndpoint = (partnerId: string, endpointId: string) =>
  and(
    eq(webhookEndpoints.id, endpointId),
    eq(webhookEndpoints.partnerId, partnerId),
  )

/** Changes an endpoint. Turning it back on clears its failure streak. */
export const updateEndpoint = async (
  partnerId: string,
  endpointId: string,
  input: {
    url?: string
    events?: Array<string>
    description?: string | null
    enabled?: boolean
  },
) => {
  const endpoint = (
    await db
      .update(webhookEndpoints)
      .set({
        ...(input.url !== undefined && {
          url: await checkResolves(parseEndpointUrl(input.url)),
        }),
        ...(input.events !== undefined && {
          events: parseEvents(input.events),
        }),
        ...(input.description !== undefined && {
          description: input.description?.trim() || null,
        }),
        ...(input.enabled === true && {
          disabledAt: null,
          disabledReason: null,
          failingSince: null,
        }),
        ...(input.enabled === false && {
          disabledAt: new Date(),
          disabledReason: 'Turned off by the partner',
        }),
      })
      .where(ownEndpoint(partnerId, endpointId))
      .returning()
  ).at(0)
  if (!endpoint) {
    throw new PartnerApiError(404, 'not_found', 'No endpoint with that ID')
  }
  return endpointView(endpoint)
}

/** A new secret, shown once. The old one stops working straight away. */
export const rotateEndpointSecret = async (
  partnerId: string,
  endpointId: string,
) => {
  const endpoint = (
    await db
      .update(webhookEndpoints)
      .set({ secret: newWebhookSecret() })
      .where(ownEndpoint(partnerId, endpointId))
      .returning()
  ).at(0)
  if (!endpoint) {
    throw new PartnerApiError(404, 'not_found', 'No endpoint with that ID')
  }
  return { ...endpointView(endpoint), secret: endpoint.secret }
}

export const deleteEndpoint = async (partnerId: string, endpointId: string) =>
  (
    await db
      .delete(webhookEndpoints)
      .where(ownEndpoint(partnerId, endpointId))
      .returning({ id: webhookEndpoints.id })
  ).length > 0

/**
 * Queues one event for each live endpoint of the partner that takes it, and
 * returns the delivery IDs. `only` limits it to one endpoint (a test ping).
 */
export const enqueueEvent = async (
  partnerId: string,
  type: WebhookEvent,
  data: Record<string, unknown>,
  options: { feedbackId?: string | null; only?: string } = {},
  connection: Pick<typeof db, 'select' | 'insert'> = db,
) => {
  const endpoints = (
    await connection
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.partnerId, partnerId),
          isNull(webhookEndpoints.disabledAt),
          options.only ? eq(webhookEndpoints.id, options.only) : undefined,
        ),
      )
  ).filter(
    (endpoint) =>
      options.only ||
      endpoint.events.length === 0 ||
      endpoint.events.includes(type),
  )
  if (endpoints.length === 0) return []

  const eventId = `evt_${randomUUID().replaceAll('-', '')}`
  const payload = {
    id: eventId,
    type,
    created_at: new Date().toISOString(),
    data,
  }
  const rows = await connection
    .insert(webhookDeliveries)
    .values(
      endpoints.map((endpoint) => ({
        endpointId: endpoint.id,
        partnerId,
        eventId,
        eventType: type,
        feedbackId: options.feedbackId ?? null,
        payload,
      })),
    )
    .returning({ id: webhookDeliveries.id })
  return rows.map((row) => row.id)
}

type Claimed = {
  id: string
  endpoint_id: string
  event_id: string
  payload: unknown
  attempts: number
  url: string
  secret: string
}

type Outcome =
  | { ok: true; status: number }
  | { ok: false; status: number | null; error: string }

const send = async (delivery: Claimed): Promise<Outcome> => {
  const body = JSON.stringify(delivery.payload)
  const timestamp = Math.floor(Date.now() / 1000)
  try {
    const status = await postWebhook(delivery.url, {
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Pulse-Webhooks/1',
        'webhook-id': delivery.event_id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signWebhook(
          delivery.secret,
          delivery.event_id,
          timestamp,
          body,
        ),
      },
      body,
      timeoutMs: TIMEOUT_MS,
    })
    return status >= 200 && status < 300
      ? { ok: true, status }
      : { ok: false, status, error: `Answered ${status}` }
  } catch (error) {
    return {
      ok: false,
      status: null,
      error:
        error instanceof PrivateAddressError
          ? error.message
          : error instanceof Error &&
              (error.name === 'AbortError' || error.name === 'TimeoutError')
            ? `No answer within ${TIMEOUT_MS / 1000} seconds`
            : 'Could not connect',
    }
  }
}

const disableEndpoint = async (endpointId: string, reason: string) => {
  await db
    .update(webhookEndpoints)
    .set({ disabledAt: new Date(), disabledReason: reason })
    .where(
      and(
        eq(webhookEndpoints.id, endpointId),
        isNull(webhookEndpoints.disabledAt),
      ),
    )
  await db
    .update(webhookDeliveries)
    .set({ status: 'failed', lastError: `Endpoint turned off: ${reason}` })
    .where(
      and(
        eq(webhookDeliveries.endpointId, endpointId),
        eq(webhookDeliveries.status, 'pending'),
      ),
    )
}

const record = async (delivery: Claimed, outcome: Outcome) => {
  if (outcome.ok) {
    await db
      .update(webhookDeliveries)
      .set({
        status: 'delivered',
        deliveredAt: new Date(),
        lastStatusCode: outcome.status,
        lastError: null,
      })
      .where(eq(webhookDeliveries.id, delivery.id))
    await db
      .update(webhookEndpoints)
      .set({ failingSince: null })
      .where(eq(webhookEndpoints.id, delivery.endpoint_id))
    return 'delivered' as const
  }

  const last = delivery.attempts >= MAX_ATTEMPTS
  await db
    .update(webhookDeliveries)
    .set({
      // Another delivery may have turned the endpoint off while this one was
      // in flight; then this one stops too, instead of waiting to retry.
      status: last
        ? 'failed'
        : sql`case when exists (select 1 from webhook_endpoints e where e.id = ${delivery.endpoint_id} and e.disabled_at is not null) then 'failed' else 'pending' end`,
      lastStatusCode: outcome.status,
      lastError: outcome.error,
      nextAttemptAt: sql`now() + ${RETRY_DELAYS_MS[delivery.attempts - 1] ?? 0} * interval '1 millisecond'`,
    })
    .where(eq(webhookDeliveries.id, delivery.id))

  // 410 Gone is the receiver saying "stop": turn the endpoint off now.
  if (outcome.status === 410) {
    await disableEndpoint(
      delivery.endpoint_id,
      'The endpoint answered 410 Gone',
    )
    return 'failed' as const
  }
  const endpoint = (
    await db
      .update(webhookEndpoints)
      .set({
        failingSince: sql`coalesce(${webhookEndpoints.failingSince}, now())`,
      })
      .where(eq(webhookEndpoints.id, delivery.endpoint_id))
      .returning({ failingSince: webhookEndpoints.failingSince })
  ).at(0)
  if (
    endpoint?.failingSince &&
    Date.now() - endpoint.failingSince.getTime() > DISABLE_AFTER_MS
  ) {
    await disableEndpoint(
      delivery.endpoint_id,
      'Every delivery failed for 3 days',
    )
  }
  return last ? ('failed' as const) : ('retrying' as const)
}

/**
 * Sends deliveries that are due, oldest first. Each is claimed with a lease
 * (attempts + 1, due again in 2 minutes) in one statement, so two runners
 * never send the same delivery at once, and one that dies mid-send is
 * picked up again.
 */
export const deliverDue = async (
  options: { ids?: Array<string>; partnerId?: string; limit?: number } = {},
) => {
  if (options.ids?.length === 0) return { delivered: 0, retrying: 0, failed: 0 }
  const claimed = await db.execute<Claimed>(sql`
    with due as (
      select d.id from webhook_deliveries d
      join webhook_endpoints e on e.id = d.endpoint_id
      where d.status = 'pending' and d.next_attempt_at <= now()
        and e.disabled_at is null
        ${
          options.ids
            ? sql`and d.id in (${sql.join(
                options.ids.map((id) => sql`${id}::uuid`),
                sql`, `,
              )})`
            : sql``
        }
        ${options.partnerId ? sql`and d.partner_id = ${options.partnerId}` : sql``}
      order by d.next_attempt_at
      limit ${options.limit ?? 25}
      for update of d skip locked
    )
    update webhook_deliveries d set
      attempts = d.attempts + 1,
      next_attempt_at = now() + ${LEASE}
    from due, webhook_endpoints e
    where d.id = due.id and e.id = d.endpoint_id
    returning d.id, d.endpoint_id, d.event_id, d.payload, d.attempts, e.url, e.secret
  `)
  const results = await Promise.all(
    claimed.rows.map(async (delivery) =>
      record(delivery, await send(delivery)),
    ),
  )
  return {
    delivered: results.filter((r) => r === 'delivered').length,
    retrying: results.filter((r) => r === 'retrying').length,
    failed: results.filter((r) => r === 'failed').length,
  }
}

/**
 * Sends after the response is out, so a slow endpoint never holds up the
 * request that caused the event. Outside a request (a script, a test) it
 * sends straight away.
 */
const sendAfterResponse = async (ids: Array<string>) => {
  const task = () =>
    deliverDue({ ids }).catch((error: unknown) =>
      console.error('[webhooks] background send failed', { error }),
    )
  try {
    after(task)
  } catch {
    // after() throws outside a request: nothing to wait behind, so send now.
    await task()
  }
}

/** Queues an event and tries to send it straight away. Never throws. */
export const emit = async (
  partnerId: string,
  type: WebhookEvent,
  data: Record<string, unknown>,
  options: {
    feedbackId?: string | null
    only?: string
    sendDue?: boolean
    background?: boolean
  } = {},
) => {
  try {
    const ids = await enqueueEvent(partnerId, type, data, options)
    if (options.background) {
      await sendAfterResponse(ids)
      return ids
    }
    await deliverDue({ ids })
    // Retries only move when something runs, so new feedback also sends the
    // partner's retries that have come due. Deletes skip this so the owner
    // doesn't wait on a slow endpoint twice.
    if (options.sendDue) await deliverDue({ partnerId, limit: 10 })
    return ids
  } catch (error) {
    console.error('[webhooks] could not emit', { type, error })
    return []
  }
}

/** The partner's deliveries, newest first, a page at a time. */
export const listDeliveries = async (
  partnerId: string,
  options: {
    limit: number
    before: string | null
    endpointId: string | null
    status: string | null
  },
) => {
  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.partnerId, partnerId),
        options.endpointId
          ? eq(webhookDeliveries.endpointId, options.endpointId)
          : undefined,
        options.status
          ? eq(webhookDeliveries.status, options.status)
          : undefined,
        options.before
          ? sql`(${webhookDeliveries.createdAt}, ${webhookDeliveries.id}) < (select created_at, id from webhook_deliveries where id = ${options.before}::uuid and partner_id = ${partnerId})`
          : undefined,
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
    .limit(options.limit + 1)
  return {
    data: rows.slice(0, options.limit).map(deliveryView),
    next_cursor:
      rows.length > options.limit ? rows[options.limit - 1].id : null,
  }
}

/** Sends a delivery again with a fresh set of retries. */
export const retryDelivery = async (partnerId: string, deliveryId: string) => {
  const delivery = (
    await db
      .select({
        id: webhookDeliveries.id,
        disabledAt: webhookEndpoints.disabledAt,
      })
      .from(webhookDeliveries)
      .innerJoin(
        webhookEndpoints,
        eq(webhookEndpoints.id, webhookDeliveries.endpointId),
      )
      .where(
        and(
          eq(webhookDeliveries.id, deliveryId),
          eq(webhookDeliveries.partnerId, partnerId),
        ),
      )
  ).at(0)
  if (!delivery) {
    throw new PartnerApiError(404, 'not_found', 'No delivery with that ID')
  }
  if (delivery.disabledAt) {
    throw new PartnerApiError(
      409,
      'endpoint_disabled',
      'Turn the endpoint back on first',
    )
  }
  await db
    .update(webhookDeliveries)
    .set({ status: 'pending', attempts: 0, nextAttemptAt: sql`now()` })
    .where(eq(webhookDeliveries.id, deliveryId))
  await deliverDue({ ids: [deliveryId] })
  const [sent] = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, deliveryId))
  return deliveryView(sent)
}

/** Drops delivery logs past WEBHOOK_LOG_DAYS: their payloads hold transcripts. */
export const pruneDeliveries = async (now = new Date()) =>
  (
    await db
      .delete(webhookDeliveries)
      .where(
        lt(
          webhookDeliveries.createdAt,
          new Date(now.getTime() - WEBHOOK_LOG_DAYS * 24 * 3_600_000),
        ),
      )
      .returning({ id: webhookDeliveries.id })
  ).length
