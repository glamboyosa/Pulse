import { Elysia, t } from 'elysia'
import { webhooks } from '@polar-sh/sdk/2026-10'
import { and, eq } from 'drizzle-orm'
import { after } from 'next/server'

import type { ResendEmailReceivedData } from '@/types/resend'
import type { SummaryLanguage } from '@/lib/summary-language'
import { db } from '@/db/index'
import { feedback, otpCodes, partners, users } from '@/db/schema'
import { env } from '@/env'
import { sendOTPEmail } from '@/lib/email'
import { OTP_TTL_MS, generateOTP } from '@/lib/otp'
import { parseLoudness } from '@/lib/audio-loudness'
import { getAudioUrl } from '@/lib/storage/r2'
import { getUserFromSession } from '@/lib/auth-helpers'
import { getResendClient } from '@/lib/utils/resend'
import {
  feedbackEmail,
  feedbackEmailParams,
} from '@/lib/email/feedback-received'
import { escapeHtml } from '@/lib/utils/html'
import { handlePartnerRequest } from '@/server/partner-approval'
import { alertPurchase } from '@/server/source-alerts'
import { SUMMARY_LANGUAGES } from '@/lib/summary-language'
import {
  CheckoutError,
  createCheckout,
  creditPaidOrder,
  paidOrder,
  polarEnvironment,
  polarWebhookSecret,
  refundOrder,
} from '@/server/billing'
import {
  SubmissionError,
  processFeedback,
  submitFeedback,
  submitTypedFeedback,
} from '@/server/feedback-submission'
import { getFeedbackStats, listFeedback } from '@/server/feedback-queries'
import {
  deleteFeedback,
  editLikesDislikes,
  exportAccount,
} from '@/server/account-data'
import { SpotError, archiveSpot, createSpot, listSpots } from '@/server/spots'
import { ReplyError, contactEmailFrom, replyToFeedback } from '@/server/replies'
import {
  BrandingError,
  logoUrlFor,
  removeLogo,
  setLogo,
  updateBranding,
} from '@/server/branding'
import {
  MIN_FEEDBACK_FOR_DIGEST,
  countReadyFeedback,
  currentWeek,
  refreshDigest,
} from '@/server/digest'
import { RateLimitError, clientIp, enforceRateLimit } from '@/server/rate-limit'
import { passesTurnstile } from '@/server/turnstile'
import { isTestNoteToken } from '@/server/test-notes'
import {
  WidgetError,
  createWidgetKey,
  isWidgetKeyFor,
  parseWidgetContext,
  removeWidgetKey,
  setWidgetOrigins,
  widgetSettings,
} from '@/server/widget'
import {
  VoucherError,
  claimVoucher,
  findVoucher,
  publicOffer,
  redeemVoucher,
  updateVoucherSettings,
  voucherCookie,
} from '@/server/vouchers'

const HOUR_MS = 60 * 60 * 1000
const FOUNDER_EMAIL = 'ogbemudiatimothy@gmail.com'
const WIDGET_OFF = 'This feedback button is turned off.'

/**
 * Feedback through the website widget carries its key, and page context that
 * only the widget may send. false: the key isn't this business's live key.
 */
const widgetFor = async (body: {
  code: string
  widgetKey?: string
  context?: string
}) => {
  if (!body.widgetKey) return undefined
  if (!(await isWidgetKeyFor(body.code, body.widgetKey))) return false
  return { context: parseWidgetContext(body.context) }
}

const cookiesOf = (request: Request) =>
  Object.fromEntries(
    (request.headers.get('cookie') ?? '').split(';').flatMap((pair) => {
      const at = pair.indexOf('=')
      return at > 0 ? [[pair.slice(0, at).trim(), pair.slice(at + 1)]] : []
    }),
  ) as Record<string, string>

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const submissionFields = {
  code: t.String({ minLength: 1, maxLength: 64 }),
  customerName: t.Optional(t.String({ maxLength: 200 })),
  spot: t.Optional(t.String({ maxLength: 64 })),
  contactEmail: t.Optional(t.String({ maxLength: 300 })),
  turnstileToken: t.Optional(t.String({ maxLength: 2048 })),
  widgetKey: t.Optional(t.String({ maxLength: 64 })),
  // The owner's test link: the note is free. See src/server/test-notes.ts.
  test: t.Optional(t.String({ maxLength: 64 })),
  // Generous, so oversized context is dropped by the parser rather
  // than losing the customer's note to a validation error.
  context: t.Optional(t.String({ maxLength: 16384 })),
}

const guardSubmission = async (
  request: Request,
  body: {
    code: string
    turnstileToken?: string
    widgetKey?: string
    context?: string
    test?: string
  },
) => {
  if (body.test && !isTestNoteToken(body.code, body.test)) {
    return json(400, {
      error: 'This test link has expired. Open a new one from your dashboard.',
    })
  }
  const ip = clientIp(request)
  if (!(await passesTurnstile(body.turnstileToken, ip))) {
    return json(400, {
      error: "We couldn't check you're human. Please try again.",
    })
  }
  // Customers in one venue often share an IP, so the per-IP cap is loose;
  // the per-business cap stops a script from draining a business's pulses.
  await enforceRateLimit(`submit:ip:${ip}:${body.code}`, 10, 10 * 60 * 1000)
  await enforceRateLimit(`submit:business:${body.code}`, 120, HOUR_MS)
  const widget = await widgetFor(body)
  if (widget === false) return json(403, { error: WIDGET_OFF })
  return { widget, test: Boolean(body.test) }
}

const app = new Elysia({ prefix: '/api' })
  // Elysia ignores the status of a Response returned from onError, so the
  // status goes through `set`.
  .onError(({ error, set }) => {
    if (error instanceof RateLimitError) {
      set.status = 429
      set.headers['retry-after'] = String(error.retryAfterSeconds)
      return { error: error.message }
    }
    if (error instanceof CheckoutError) {
      set.status = 400
      return { error: error.message }
    }
    if (
      error instanceof SubmissionError ||
      error instanceof SpotError ||
      error instanceof ReplyError ||
      error instanceof BrandingError ||
      error instanceof WidgetError ||
      error instanceof VoucherError
    ) {
      set.status = error.status
      return { error: error.message }
    }
  })
  .post(
    '/auth/send-otp',
    async ({ body, request, set }) => {
      // Before the rate limits, so bots can't use up a real person's quota.
      if (!(await passesTurnstile(body.turnstileToken, clientIp(request)))) {
        set.status = 400
        return {
          success: false,
          error: "We couldn't check you're human. Please try again.",
        }
      }
      const email = body.email.toLowerCase()
      await enforceRateLimit(`otp:email:${email}`, 5, HOUR_MS)
      await enforceRateLimit(`otp:ip:${clientIp(request)}`, 10, HOUR_MS)

      const code = generateOTP()
      const [inserted] = await db
        .insert(otpCodes)
        .values({
          email,
          code,
          expiresAt: new Date(Date.now() + OTP_TTL_MS),
        })
        .returning({ id: otpCodes.id })

      try {
        await sendOTPEmail({ to: email, otpCode: code })
      } catch (error) {
        console.error('[auth] failed to send OTP email', error)
        await db
          .delete(otpCodes)
          .where(eq(otpCodes.id, inserted.id))
          .catch((cleanupError: unknown) =>
            console.error('[auth] failed to remove unsent OTP', cleanupError),
          )
        set.status = 500
        return {
          success: false,
          error: 'Failed to send email. Please try again.',
        }
      }
      return { success: true, message: 'OTP sent to your email' }
    },
    {
      body: t.Object({
        email: t.String({ format: 'email' }),
        turnstileToken: t.Optional(t.String({ maxLength: 2048 })),
      }),
    },
  )
  // Public: whether a business's feedback page should take a recording.
  .get('/businesses/:code/status', async ({ params }) => {
    const business = (
      await db
        .select({
          id: users.id,
          name: users.businessName,
          pulsesRemaining: users.pulsesRemaining,
          partnerPulses: partners.pulsesRemaining,
          voucherEnabled: users.voucherEnabled,
          voucherOffer: users.voucherOffer,
          voucherMonthlyCap: users.voucherMonthlyCap,
        })
        .from(users)
        .leftJoin(partners, eq(partners.id, users.partnerId))
        .where(eq(users.uniqueCode, params.code))
        .limit(1)
    ).at(0)
    if (!business) return json(404, { error: 'Business not found' })
    return {
      name: business.name,
      // A partner's account also draws on the partner's pool; see claimPulse.
      accepting:
        business.pulsesRemaining > 0 || (business.partnerPulses ?? 0) > 0,
      offer: await publicOffer(business),
    }
  })
  // Public: a customer's recording, one request per submission.
  .post(
    '/feedback/submit',
    async ({ body, request }) => {
      const guarded = await guardSubmission(request, body)
      if (guarded instanceof Response) return guarded

      const result = await submitFeedback({
        submissionId: body.submissionId,
        widget: guarded.widget,
        test: guarded.test,
        code: body.code,
        audio: body.audio,
        durationSeconds: body.duration,
        customerName: body.customerName?.trim().slice(0, 80) || null,
        spot: body.spot,
        contactEmail: contactEmailFrom(body.contactEmail),
      })
      if (!('business' in result))
        return { success: true, feedbackId: result.feedbackId }
      const { feedbackId, business, audio } = result
      const loudness = parseLoudness(body.loudness)
      after(() =>
        processFeedback(feedbackId, business, {
          audio: { ...audio, loudness },
        }),
      )
      return { success: true, feedbackId }
    },
    {
      body: t.Object({
        ...submissionFields,
        submissionId: t.Optional(t.String({ format: 'uuid' })),
        audio: t.File(),
        duration: t.Numeric({ minimum: 0 }),
        loudness: t.Optional(t.String({ maxLength: 20_000 })),
      }),
    },
  )
  .post(
    '/feedback/submit-text',
    async ({ body, request }) => {
      const guarded = await guardSubmission(request, body)
      if (guarded instanceof Response) return guarded

      const { feedbackId, business } = await submitTypedFeedback({
        widget: guarded.widget,
        test: guarded.test,
        code: body.code,
        text: body.text,
        customerName: body.customerName?.trim().slice(0, 80) || null,
        spot: body.spot,
        contactEmail: contactEmailFrom(body.contactEmail),
      })
      after(() => processFeedback(feedbackId, business, { typed: true }))
      return { success: true, feedbackId }
    },
    {
      body: t.Object({
        ...submissionFields,
        text: t.String({ maxLength: 5000 }),
      }),
    },
  )
  // Public: the customer's voucher for the note they just sent. The note's ID
  // is only ever given to the browser that sent it.
  .get(
    '/feedback/:id/voucher',
    async ({ params, request, set }) => {
      const claim = await claimVoucher({
        feedbackId: params.id,
        cookies: cookiesOf(request),
        ip: clientIp(request),
      })
      if (!claim) return json(404, { error: 'Feedback not found' })
      set.headers['cache-control'] = 'no-store'
      if (claim.status !== 'issued') return claim
      set.headers['set-cookie'] = await voucherCookie(claim.businessId)
      return { status: claim.status, voucher: claim.voucher }
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  .get('/feedback', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })

    return { feedback: await listFeedback(user.id) }
  })
  .get('/feedback/stats', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })

    return getFeedbackStats(user.id)
  })
  .get(
    '/feedback/:id',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })

      const f = (
        await db
          .select()
          .from(feedback)
          .where(and(eq(feedback.id, params.id), eq(feedback.userId, user.id)))
          .limit(1)
      ).at(0)
      if (!f) return json(404, { error: 'Feedback not found' })

      return {
        id: f.id,
        transcript: f.transcript,
        sentiment: f.sentiment,
        customerName: f.customerName,
        status: f.status,
        duration: f.duration,
        createdAt: f.createdAt,
      }
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  // The email the owner got about a note, for the walkthrough to show.
  .get(
    '/feedback/:id/email',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })

      const note = (
        await db
          .select()
          .from(feedback)
          .where(and(eq(feedback.id, params.id), eq(feedback.userId, user.id)))
          .limit(1)
      ).at(0)
      if (!note) return json(404, { error: 'Feedback not found' })

      const { subject, html } = feedbackEmail(
        feedbackEmailParams(
          note,
          user.businessName || user.email.split('@')[0],
        ),
      )
      return { subject, html }
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  .get(
    '/feedback/:id/audio-url',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })

      const f = (
        await db
          .select({ audioKey: feedback.audioKey })
          .from(feedback)
          .where(and(eq(feedback.id, params.id), eq(feedback.userId, user.id)))
          .limit(1)
      ).at(0)
      if (!f?.audioKey) return json(404, { error: 'Audio not found' })

      return { audioUrl: await getAudioUrl(f.audioKey) }
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  .get('/pulses', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    return { pulsesRemaining: user.pulsesRemaining }
  })
  // Starts a Polar checkout for the signed-in owner. The browser names a pack
  // or a pulse count; the price is worked out here.
  .post(
    '/checkout',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      // Their pulses come from the partner, which is billed separately.
      if (user.partnerId) {
        return json(403, { error: 'Your pulses are provided by your partner' })
      }

      const { url } = await createCheckout(
        {
          id: user.id,
          email: user.email,
          name: user.businessName || user.email.split('@')[0],
        },
        body.packId
          ? { kind: 'pack', packId: body.packId }
          : { kind: 'custom', pulses: body.pulses ?? 0 },
      )
      return { url }
    },
    {
      body: t.Object({
        packId: t.Optional(
          t.Union([
            t.Literal('starter'),
            t.Literal('popular'),
            t.Literal('growth'),
            t.Literal('scale'),
            t.Literal('pro'),
            t.Literal('bulk'),
          ]),
        ),
        pulses: t.Optional(t.Integer()),
      }),
    },
  )
  // Public: a stable logo address that redirects to a short-lived R2 link.
  .get('/businesses/:code/logo', async ({ params }) => {
    const url = await logoUrlFor(params.code)
    if (!url) return json(404, { error: 'No logo' })
    return new Response(null, {
      status: 302,
      // s-maxage lets Vercel's CDN answer repeat views without running this.
      headers: {
        location: url,
        'cache-control': 'public, max-age=3000, s-maxage=3000',
      },
    })
  })
  // The website widget: one public key, usable only from the listed origins.
  .get('/settings/widget', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    return widgetSettings(user.id)
  })
  .post('/settings/widget/key', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    return { key: await createWidgetKey(user.id) }
  })
  .delete('/settings/widget/key', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    await removeWidgetKey(user.id)
    return { success: true }
  })
  .put(
    '/settings/widget/origins',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      return { origins: await setWidgetOrigins(user.id, body.origins) }
    },
    {
      body: t.Object({
        origins: t.Array(t.String({ maxLength: 300 }), { maxItems: 50 }),
      }),
    },
  )
  .put(
    '/settings/summary-language',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      await db
        .update(users)
        .set({ summaryLanguage: body.language, updatedAt: new Date() })
        .where(eq(users.id, user.id))
      return { success: true }
    },
    {
      body: t.Object({
        language: t.Union(
          (Object.keys(SUMMARY_LANGUAGES) as Array<SummaryLanguage>).map(
            (code) => t.Literal(code),
          ),
        ),
      }),
    },
  )
  .put(
    '/settings/vouchers',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      await updateVoucherSettings(user.id, body)
      return { success: true }
    },
    {
      body: t.Object({
        enabled: t.Boolean(),
        offer: t.String({ maxLength: 1000 }),
        expiryDays: t.Integer(),
        monthlyCap: t.Integer(),
      }),
    },
  )
  // Staff check and redeem a voucher, signed in as the owner.
  .get(
    '/vouchers/:code',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      const voucher = await findVoucher(user.id, params.code)
      return voucher
        ? { voucher }
        : json(404, { error: 'No voucher with that code' })
    },
    { params: t.Object({ code: t.String({ maxLength: 32 }) }) },
  )
  .post(
    '/vouchers/:code/redeem',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      const result = await redeemVoucher(user.id, params.code)
      if (!result) return json(404, { error: 'No voucher with that code' })
      return result.redeemed
        ? { voucher: result.voucher }
        : json(409, {
            error:
              result.voucher.state === 'redeemed'
                ? 'Already redeemed'
                : 'This voucher has expired',
            voucher: result.voucher,
          })
    },
    { params: t.Object({ code: t.String({ maxLength: 32 }) }) },
  )
  .put(
    '/settings/branding',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      await updateBranding(user.id, body)
      return { success: true }
    },
    {
      body: t.Object({
        feedbackQuestion: t.String({ maxLength: 1000 }),
        accentColor: t.String({ maxLength: 20 }),
        googleReviewUrl: t.String({ maxLength: 2000 }),
        thankYouMessage: t.String({ maxLength: 1000 }),
      }),
    },
  )
  .post(
    '/settings/logo',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      await setLogo(user.id, body.logo)
      return { success: true }
    },
    // setLogo enforces the 1 MB limit with a clear message; Vercel caps the
    // whole request at 4.5 MB before it gets here.
    { body: t.Object({ logo: t.File() }) },
  )
  .delete('/settings/logo', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    await removeLogo(user.id)
    return { success: true }
  })
  .post(
    '/feedback/:id/reply',
    async ({ body, params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      // Each reply emails an address Pulse can't verify, so keep the volume low.
      await enforceRateLimit(`reply:${user.id}`, 20, 24 * HOUR_MS)
      await replyToFeedback(user.id, params.id, body.message)
      return { success: true }
    },
    {
      params: t.Object({ id: t.String({ format: 'uuid' }) }),
      body: t.Object({ message: t.String({ maxLength: 5000 }) }),
    },
  )
  .patch(
    '/feedback/:id',
    async ({ body, params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      return (await editLikesDislikes(user.id, params.id, body))
        ? { success: true }
        : json(404, { error: 'Feedback not found' })
    },
    {
      params: t.Object({ id: t.String({ format: 'uuid' }) }),
      body: t.Object({
        likes: t.Array(t.String({ maxLength: 100 }), { maxItems: 5 }),
        dislikes: t.Array(t.String({ maxLength: 100 }), { maxItems: 5 }),
      }),
    },
  )
  .delete(
    '/feedback/:id',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      return (await deleteFeedback(user.id, params.id))
        ? { success: true }
        : json(404, { error: 'Feedback not found' })
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  .get('/account/export', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    const day = new Date().toISOString().slice(0, 10)
    return new Response(JSON.stringify(await exportAccount(user.id), null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="pulse-export-${day}.json"`,
        'cache-control': 'no-store',
      },
    })
  })
  .get('/spots', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    return { spots: await listSpots(user.id) }
  })
  .post(
    '/spots',
    async ({ body, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      return { spot: await createSpot(user.id, body.name) }
    },
    { body: t.Object({ name: t.String({ maxLength: 200 }) }) },
  )
  .delete(
    '/spots/:id',
    async ({ params, request }) => {
      const user = await getUserFromSession(request)
      if (!user) return json(401, { error: 'Unauthorized' })
      return (await archiveSpot(user.id, params.id))
        ? { success: true }
        : json(404, { error: 'That branch or table was already removed' })
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  )
  .post('/insights/digest', async ({ request }) => {
    const user = await getUserFromSession(request)
    if (!user) return json(401, { error: 'Unauthorized' })
    // Checked first, so a refresh that can't work doesn't use up the limit.
    const thisWeek = await countReadyFeedback(user.id, currentWeek())
    if (thisWeek < MIN_FEEDBACK_FOR_DIGEST) {
      return json(422, { error: 'Not enough feedback this week yet' })
    }
    await enforceRateLimit(`digest:${user.id}`, 3, 24 * HOUR_MS)

    const digest = await refreshDigest(user.id)
    if (!digest) {
      return json(422, { error: 'Not enough feedback this week yet' })
    }
    return { digest }
  })
  .post('/webhook/polar', async ({ request }) => {
    const environment = polarEnvironment()
    const secret = polarWebhookSecret(environment)
    if (!secret) return json(500, { error: 'Webhook secret not configured' })

    const body = await request.text()
    let event: webhooks.WebhookPayload
    try {
      event = await webhooks.validateEvent(
        body,
        Object.fromEntries(request.headers.entries()),
        secret,
      )
    } catch (error) {
      if (error instanceof webhooks.PolarWebhookVerificationError) {
        return json(403, { error: 'Invalid signature' })
      }
      // Signed by Polar, but an event this API version doesn't describe.
      if (error instanceof webhooks.PolarWebhookUnknownTypeError) {
        return { received: true }
      }
      throw error
    }

    // Errors below return 500 so Polar retries; both handlers are idempotent.
    if (event.type === 'order.paid') {
      const order = paidOrder(event.data)
      const result = await creditPaidOrder(order)
      const alertTo = env.SIGNUP_ALERT_EMAIL
      if (
        alertTo &&
        (result.status === 'credited' || result.status === 'credited_partner')
      ) {
        // After the response, so a failed alert never makes Polar retry.
        after(() =>
          alertPurchase(alertTo, result, order).catch((error: unknown) => {
            console.error('[purchase alert]', error)
          }),
        )
      }
      if (result.status === 'unmatched') {
        console.error('[polar] could not credit order', {
          orderId: event.data.id,
          reason: result.reason,
        })
      }
    } else if (event.type === 'order.refunded') {
      await refundOrder(paidOrder(event.data))
    }
    return { received: true }
  })
  // Forwards mail sent to the Pulse support address to the founder's inbox.
  .post('/webhook/resend', async ({ request }) => {
    const secret = env.RESEND_WEBHOOK_SECRET
    if (!secret) return json(500, { error: 'Webhook secret not configured' })

    const payload = await request.text()
    const resend = getResendClient()
    let event: { type?: unknown; data?: unknown }
    try {
      event = resend.webhooks.verify({
        payload,
        headers: {
          id: request.headers.get('svix-id') || '',
          timestamp: request.headers.get('svix-timestamp') || '',
          signature: request.headers.get('svix-signature') || '',
        },
        webhookSecret: secret,
      }) as { type?: unknown; data?: unknown }
    } catch {
      return json(400, { error: 'Invalid webhook' })
    }

    if (event.type !== 'email.received') {
      return { received: true }
    }

    const email = event.data as Partial<ResendEmailReceivedData> | undefined
    if (
      !email ||
      typeof email !== 'object' ||
      typeof email.email_id !== 'string' ||
      !email.email_id.trim()
    ) {
      return json(400, { error: 'Invalid webhook payload' })
    }

    const content = await resend.emails.receiving.get(email.email_id)
    if (content.error) return json(500, { error: 'Failed to fetch email' })

    const to = Array.isArray(email.to) ? email.to : []
    const cc = Array.isArray(email.cc) ? email.cc : []
    const header = [
      `From: ${email.from ?? ''}`,
      `To: ${to.join(', ')}`,
      cc.length > 0 ? `Cc: ${cc.join(', ')}` : null,
      `Date: ${new Date(email.created_at ?? Date.now()).toLocaleString()}`,
    ]
      .filter(Boolean)
      .join('\n')

    const forwarded = await resend.emails.send({
      from: 'Pulse Forwarding <support@pulseapp.click>',
      to: FOUNDER_EMAIL,
      replyTo: typeof email.from === 'string' ? email.from : undefined,
      subject: `[Forwarded] ${email.subject || '(No subject)'}`,
      html: `<pre style="font-family: Arial, sans-serif; background: #f5f5f5; padding: 12px;">${escapeHtml(header)}</pre>${content.data.html || `<pre>${escapeHtml(content.data.text || '')}</pre>`}`,
      text: `${header}\n\n${content.data.text || ''}`,
    })
    if (forwarded.error) return json(500, { error: 'Failed to forward email' })

    // The forward is out, so a failure here must not make Resend retry the
    // webhook and forward the email twice.
    await handlePartnerRequest({
      from: typeof email.from === 'string' ? email.from : '',
      subject: email.subject ?? '',
      founderEmail: FOUNDER_EMAIL,
    }).catch((error) => {
      console.error('[partner request] failed', error)
    })
    return { success: true }
  })

export type App = typeof app

export const GET = app.fetch
export const POST = app.fetch
export const PUT = app.fetch
export const PATCH = app.fetch
export const DELETE = app.fetch
