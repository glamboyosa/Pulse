import { Elysia, t } from 'elysia'
import { eq } from 'drizzle-orm'
import { after } from 'next/server'

import { db, inSandbox, testingPartner } from '@/db/partner-context'
import { webhookDeliveries } from '@/db/schema'
import { PARTNER_TOPUPS } from '@/lib/pricing'
import { getAudioUrl } from '@/lib/storage/r2'
import { deleteAccount } from '@/server/account-data'
import { createPartnerCheckout } from '@/server/billing'
import { BrandingError, removeLogo, setLogo } from '@/server/branding'
import {
  PartnerApiError,
  accountView,
  archivePartnerSpot,
  checkExternalId,
  creditsOf,
  findPartnerFeedback,
  listAccounts,
  listPartnerFeedback,
  listPartnerSpots,
  partnerForAuthorization,
  partnerUsage,
  partnerView,
  putAccount,
  putSpot,
  requireAccount,
  spotView,
  updatePartnerSettings,
} from '@/server/partners'
import { RateLimitError, enforceRateLimit } from '@/server/rate-limit'
import { SpotError } from '@/server/spots'
import {
  createEndpoint,
  deleteEndpoint,
  deliverDue,
  deliveryView,
  endpointView,
  enqueueEvent,
  listDeliveries,
  listEndpoints,
  retryDelivery,
  rotateEndpointSecret,
  updateEndpoint,
} from '@/server/webhooks'

// Explicit opt-in keeps checkout, storage and future live effects out of test mode.
const testRoutes = new Set([
  'GET /me',
  'GET /balance',
  'GET /usage',
  'GET /accounts',
  'GET /accounts/:externalId',
  'PUT /accounts/:externalId',
  'GET /accounts/:externalId/spots',
  'PUT /accounts/:externalId/spots/:spotId',
  'GET /feedback',
  'GET /feedback/:id',
  'GET /webhooks',
  'POST /webhooks',
  'PATCH /webhooks/:id',
  'DELETE /webhooks/:id',
  'POST /webhooks/:id/rotate-secret',
  'POST /webhooks/:id/ping',
  'GET /webhook-deliveries',
  'POST /webhook-deliveries/:id/retry',
])

const AUDIO_LINK_SECONDS = 3600

const nullableString = (max: number) =>
  t.Optional(t.Union([t.String({ maxLength: max }), t.Null()]))

const page = {
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
  cursor: t.Optional(t.String({ maxLength: 200 })),
}

const uuidParam = t.Object({ id: t.String({ format: 'uuid' }) })

const notFound = (what: string) =>
  new PartnerApiError(404, 'not_found', `No ${what} with that ID`)

const errorBody = (code: string, message: string) => ({
  error: { code, message },
})

/**
 * The partner API: a partner's server makes and themes accounts, keeps their
 * spots in step with its own tables, reads feedback and manages webhooks.
 * Every request needs `Authorization: Bearer pk_live_… or pk_test_…`. See docs/partner-api.md.
 */
const app = new Elysia({ prefix: '/api/partner/v1' })
  // Elysia ignores the status of a Response returned from onError, so the
  // status goes through `set`.
  .onError(({ code, error, set }) => {
    if (error instanceof PartnerApiError) {
      set.status = error.status
      return errorBody(error.code, error.message)
    }
    if (error instanceof RateLimitError) {
      set.status = 429
      set.headers['retry-after'] = String(error.retryAfterSeconds)
      return errorBody('rate_limited', error.message)
    }
    if (error instanceof BrandingError || error instanceof SpotError) {
      set.status = error.status === 400 ? 422 : error.status
      return errorBody('invalid_request', error.message)
    }
    if (code === 'VALIDATION') {
      set.status = 422
      const first = error.all.at(0)
      const field =
        first && 'path' in first && first.path ? `${first.path}: ` : ''
      const summary =
        first && 'summary' in first && first.summary
          ? first.summary
          : 'Check the request'
      return errorBody('invalid_request', `${field}${summary}`)
    }
    if (code === 'PARSE') {
      set.status = 400
      return errorBody('invalid_json', 'The body is not valid JSON')
    }
    if (code === 'NOT_FOUND') {
      set.status = 404
      return errorBody('not_found', 'No such route')
    }
    console.error('[partner-api] request failed', error)
    set.status = 500
    return errorBody('server_error', 'Something went wrong on our side')
  })
  .derive(async ({ request, route }) => {
    const partner = await partnerForAuthorization(
      request.headers.get('authorization'),
    )
    if (!partner) {
      throw new PartnerApiError(401, 'unauthorized', 'Send a valid Bearer key')
    }
    const test = testingPartner()
    if (test) {
      await enforceRateLimit(`sandbox-api:${partner.id}`, 300, 86400000, db)
      const endpoint = route.replace('/api/partner/v1', '')
      if (!testRoutes.has(request.method + ' ' + endpoint)) {
        throw new PartnerApiError(
          403,
          'test_mode',
          'This operation is unavailable in test mode',
        )
      }
    } else await enforceRateLimit(`partner:${partner.id}`, 600, 60_000)
    const deliver = () => deliverDue({ partnerId: partner.id, limit: 10 })
    after(() => (test ? inSandbox(deliver) : deliver()))
    return { partner }
  })

  // --- The partner itself ---
  .get('/me', ({ partner }) => partnerView(partner))
  .patch(
    '/me',
    async ({ partner, body }) =>
      partnerView(await updatePartnerSettings(partner, body)),
    {
      body: t.Object({
        contact_email: t.Optional(t.String({ format: 'email' })),
        low_balance_at: t.Optional(t.Integer({ minimum: 0 })),
        default_question: nullableString(500),
        default_accent: nullableString(20),
        default_thank_you_message: nullableString(500),
        default_summary_language: nullableString(10),
        badge_label: nullableString(200),
        badge_url: nullableString(500),
        privacy_url: nullableString(500),
      }),
    },
  )
  .get('/balance', async ({ partner }) => ({
    pulses_remaining: partner.pulsesRemaining,
    low_balance_at: partner.lowBalanceAt,
    credits: (await creditsOf(partner.id)).map((credit) => ({
      pulses: credit.pulses,
      price_cents: credit.priceCents,
      currency: credit.currency,
      reference: credit.reference,
      created_at: credit.createdAt.toISOString(),
    })),
  }))
  .post(
    '/balance/checkout',
    ({ partner, body }) => createPartnerCheckout(partner, body.pulses),
    {
      body: t.Object({
        pulses: t.Union(PARTNER_TOPUPS.map((size) => t.Literal(size))),
      }),
    },
  )
  .get(
    '/usage',
    ({ partner, query }) =>
      partnerUsage(
        partner.id,
        query.month ?? new Date().toISOString().slice(0, 7),
      ),
    { query: t.Object({ month: t.Optional(t.String({ maxLength: 7 })) }) },
  )

  // --- Accounts ---
  .get(
    '/accounts',
    ({ partner, query }) =>
      listAccounts(partner.id, {
        limit: query.limit ?? 50,
        cursor: query.cursor ?? null,
      }),
    {
      query: t.Object({
        ...page,
        cursor: t.Optional(t.String()),
      }),
    },
  )
  .put(
    '/accounts/:externalId',
    async ({ partner, params, body, set }) => {
      if (
        testingPartner() &&
        (body.widget_sites ||
          (body.email && !body.email.toLowerCase().endsWith('.test')))
      )
        throw new PartnerApiError(
          422,
          'invalid_request',
          'Use a .test email and omit widget sites',
        )
      const { created, account } = await putAccount(
        partner,
        params.externalId,
        body,
      )
      set.status = created ? 201 : 200
      return accountView(account)
    },
    {
      body: t.Object({
        name: t.Optional(t.String({ maxLength: 200 })),
        email: t.Optional(t.String({ format: 'email', maxLength: 300 })),
        summary_language: t.Optional(t.String({ maxLength: 10 })),
        email_alerts: t.Optional(t.Boolean()),
        widget_sites: t.Optional(
          t.Union([
            t.Array(t.String({ maxLength: 300 }), { maxItems: 50 }),
            t.Null(),
          ]),
        ),
        branding: t.Optional(
          t.Object({
            question: nullableString(500),
            accent: nullableString(20),
            thank_you_message: nullableString(500),
            google_review_url: nullableString(500),
          }),
        ),
      }),
    },
  )
  .get('/accounts/:externalId', async ({ partner, params }) =>
    accountView(await requireAccount(partner.id, params.externalId)),
  )
  .delete('/accounts/:externalId', async ({ partner, params }) => {
    const account = await requireAccount(partner.id, params.externalId)
    await deleteAccount(account.id)
    return { deleted: true }
  })
  .put(
    '/accounts/:externalId/logo',
    async ({ partner, params, body }) => {
      const account = await requireAccount(partner.id, params.externalId)
      await setLogo(account.id, body.logo)
      return accountView(await requireAccount(partner.id, params.externalId))
    },
    { body: t.Object({ logo: t.File() }) },
  )
  .delete('/accounts/:externalId/logo', async ({ partner, params }) => {
    const account = await requireAccount(partner.id, params.externalId)
    await removeLogo(account.id)
    return accountView(await requireAccount(partner.id, params.externalId))
  })

  // --- Spots: one per table, branch or anything with its own QR code ---
  .get('/accounts/:externalId/spots', async ({ partner, params }) => {
    const account = await requireAccount(partner.id, params.externalId)
    const spots = await listPartnerSpots(account.id)
    return { data: spots.map((spot) => spotView(account, spot)) }
  })
  .put(
    '/accounts/:externalId/spots/:spotId',
    async ({ partner, params, body, set }) => {
      const account = await requireAccount(partner.id, params.externalId)
      const { created, spot } = await putSpot(
        account.id,
        params.spotId,
        body.name,
      )
      set.status = created ? 201 : 200
      return spotView(account, spot)
    },
    { body: t.Object({ name: t.String({ maxLength: 200 }) }) },
  )
  .delete(
    '/accounts/:externalId/spots/:spotId',
    async ({ partner, params }) => {
      const account = await requireAccount(partner.id, params.externalId)
      checkExternalId(params.spotId, 'spot')
      if (!(await archivePartnerSpot(account.id, params.spotId))) {
        throw notFound('spot')
      }
      return { deleted: true }
    },
  )

  // --- Feedback ---
  .get(
    '/feedback',
    async ({ partner, query }) => {
      await enforceRateLimit(`partner-feedback:${partner.id}`, 60, 60_000, db)
      const account = query.account
        ? await requireAccount(partner.id, query.account)
        : null
      const since = query.since ? new Date(query.since) : null
      if (since && Number.isNaN(since.getTime())) {
        throw new PartnerApiError(
          422,
          'invalid_request',
          'since must be an ISO date, like 2026-12-01T00:00:00Z',
        )
      }
      return listPartnerFeedback(partner.id, {
        limit: query.limit ?? 50,
        cursor: query.cursor ?? null,
        accountId: account?.id ?? null,
        since,
      })
    },
    {
      query: t.Object({
        ...page,
        account: t.Optional(t.String({ maxLength: 100 })),
        since: t.Optional(t.String({ maxLength: 40 })),
      }),
    },
  )
  .get(
    '/feedback/:id',
    async ({ partner, params }) => {
      const found = await findPartnerFeedback(partner.id, params.id)
      if (!found) throw notFound('feedback')
      return found.view
    },
    { params: uuidParam },
  )
  .get(
    '/feedback/:id/audio',
    async ({ partner, params }) => {
      const found = await findPartnerFeedback(partner.id, params.id)
      if (!found?.audioKey) throw notFound('recording')
      return {
        url: await getAudioUrl(found.audioKey, AUDIO_LINK_SECONDS),
        expires_in: AUDIO_LINK_SECONDS,
      }
    },
    { params: uuidParam },
  )

  // --- Webhooks ---
  .get('/webhooks', async ({ partner }) => ({
    data: (await listEndpoints(partner.id)).map(endpointView),
  }))
  .post(
    '/webhooks',
    async ({ partner, body, set }) => {
      set.status = 201
      return createEndpoint(partner.id, body)
    },
    {
      body: t.Object({
        url: t.String({ maxLength: 2000 }),
        events: t.Optional(
          t.Array(t.String({ maxLength: 50 }), { maxItems: 20 }),
        ),
        description: t.Optional(t.String({ maxLength: 200 })),
      }),
    },
  )
  .patch(
    '/webhooks/:id',
    ({ partner, params, body }) => updateEndpoint(partner.id, params.id, body),
    {
      params: uuidParam,
      body: t.Object({
        url: t.Optional(t.String({ maxLength: 2000 })),
        events: t.Optional(
          t.Array(t.String({ maxLength: 50 }), { maxItems: 20 }),
        ),
        description: nullableString(200),
        enabled: t.Optional(t.Boolean()),
      }),
    },
  )
  .delete(
    '/webhooks/:id',
    async ({ partner, params }) => {
      if (!(await deleteEndpoint(partner.id, params.id))) {
        throw notFound('endpoint')
      }
      return { deleted: true }
    },
    { params: uuidParam },
  )
  .post(
    '/webhooks/:id/rotate-secret',
    ({ partner, params }) => rotateEndpointSecret(partner.id, params.id),
    { params: uuidParam },
  )
  .post(
    '/webhooks/:id/ping',
    async ({ partner, params }) => {
      const [deliveryId] = await enqueueEvent(
        partner.id,
        'ping',
        { message: 'Hello from Pulse' },
        { only: params.id },
      )
      if (!deliveryId) {
        throw new PartnerApiError(
          404,
          'not_found',
          'No enabled endpoint with that ID',
        )
      }
      await deliverDue({ ids: [deliveryId] })
      const [delivery] = await db
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.id, deliveryId))
      return deliveryView(delivery)
    },
    { params: uuidParam },
  )
  .get(
    '/webhook-deliveries',
    ({ partner, query }) =>
      listDeliveries(partner.id, {
        limit: query.limit ?? 50,
        before: query.cursor ?? null,
        endpointId: query.endpoint ?? null,
        status: query.status ?? null,
      }),
    {
      query: t.Object({
        limit: page.limit,
        cursor: t.Optional(t.String({ format: 'uuid' })),
        endpoint: t.Optional(t.String({ format: 'uuid' })),
        status: t.Optional(
          t.Union([
            t.Literal('pending'),
            t.Literal('delivered'),
            t.Literal('failed'),
          ]),
        ),
      }),
    },
  )
  .post(
    '/webhook-deliveries/:id/retry',
    ({ partner, params }) => retryDelivery(partner.id, params.id),
    { params: uuidParam },
  )

const handle = (request: Request) =>
  request.headers.get('authorization')?.startsWith('Bearer pk_test_')
    ? inSandbox(async () => app.fetch(request))
    : app.fetch(request)

export const GET = handle
export const POST = handle
export const PUT = handle
export const PATCH = handle
export const DELETE = handle
