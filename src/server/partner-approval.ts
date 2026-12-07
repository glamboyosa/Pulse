import { createHmac, timingSafeEqual } from 'node:crypto'

import { and, count, eq, isNull } from 'drizzle-orm'

import { db } from '@/db/index'
import { partnerApiKeys } from '@/db/schema'
import { env } from '@/env'
import {
  sendPartnerApprovalRequest,
  sendPartnerRequestReceived,
  sendPartnerWelcomeEmail,
} from '@/lib/email/partner-welcome'
import { RateLimitError, enforceRateLimit } from '@/server/rate-limit'
import { slugify } from '@/server/spots'
import {
  PILOT_PULSES,
  createPartner,
  issueApiKey,
  keyPrefixOf,
  partnerByContactEmail,
  partnerBySlug,
  revokeApiKey,
} from '@/server/partners'

// A partner request forwarded to the founder carries a link that approves the
// sender in one click. The link is the only credential, so it is signed and
// expires.
const DAY_MS = 24 * 60 * 60 * 1000
const LINK_TTL_MS = 14 * DAY_MS

/**
 * A new email whose subject mentions "partner" is a partner request. Replies,
 * auto-replies and bounces are not, so our automatic answer can't start a loop.
 */
export const isPartnerRequest = (subject: string) =>
  // Doubled letters too: a real request came in as "Pulse Parrtner".
  /p+a+r+t+n+e+r/i.test(subject) &&
  !/^\s*(re|aw|sv|fw|fwd|wg|tr)\s*:/i.test(subject) &&
  !/auto(matic)?[ -]?reply|out of office|abwesenheit|absence|undeliver|delivery (status|failure)|returned mail|mail delivery/i.test(
    subject,
  )

/** Senders that never get an automatic answer: ours, and robots. */
const isRobotOrOurs = (address: string) =>
  /^(mailer-daemon|postmaster|no-?reply|bounces?)@/.test(address) ||
  /@([a-z0-9-]+\.)*pulseapp\.click$/.test(address)

const sign = (email: string, expires: string) => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return createHmac('sha256', env.SESSION_SECRET)
    .update(`partner-approval:${email}:${expires}`)
    .digest('base64url')
}

export const partnerApprovalToken = (email: string, now = Date.now()) => {
  const expires = (now + LINK_TTL_MS).toString(36)
  return `${expires}.${sign(email.toLowerCase(), expires)}`
}

export const isPartnerApprovalToken = (
  email: string,
  token: string,
  now = Date.now(),
) => {
  const [expires, signature = ''] = token.split('.')
  const expected = Buffer.from(sign(email.toLowerCase(), expires))
  const given = Buffer.from(signature)
  return (
    given.length === expected.length &&
    timingSafeEqual(given, expected) &&
    parseInt(expires, 36) > now
  )
}

/** The bare address from a From header like `Ada <ada@example.com>`. */
export const senderAddress = (from: string) => {
  const address = (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null
}

/** A starting name for the partner: the display name, else the email domain. */
export const suggestedPartnerName = (from: string) => {
  const display = from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]?.trim()
  if (display) return display
  const domain = senderAddress(from)?.split('@')[1]?.split('.')[0] ?? ''
  return domain.charAt(0).toUpperCase() + domain.slice(1)
}

export const approvalUrl = (from: string) => {
  const email = senderAddress(from)
  if (!email) return null
  const url = new URL(
    '/partner/approve',
    env.SERVER_URL || 'http://localhost:3000',
  )
  url.searchParams.set('email', email)
  url.searchParams.set('name', suggestedPartnerName(from))
  url.searchParams.set('token', partnerApprovalToken(email))
  return url.toString()
}

export class PartnerApprovalError extends Error {}

/** The first free slug for this name: `name`, then `name-2`, `name-3`… */
const freeSlug = async (name: string) => {
  // slugify falls back to 'spot' for names with no Latin letters.
  const slugged = slugify(name)
  const base = slugged === 'spot' && !/spot/i.test(name) ? 'partner' : slugged
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`
    if (!(await partnerBySlug(slug))) return slug
  }
}

const liveKeyCount = async (partnerId: string) => {
  const [row] = await db
    .select({ n: count() })
    .from(partnerApiKeys)
    .where(
      and(
        eq(partnerApiKeys.partnerId, partnerId),
        isNull(partnerApiKeys.revokedAt),
      ),
    )
  return row.n
}

/**
 * Creates the partner from an approval link, with the pilot pulses and a first
 * API key, and sends the welcome email. Approving again does nothing, unless
 * the partner has no live key, as when the first welcome email failed to send:
 * then it issues a key and sends the welcome email again.
 */
export const approvePartner = async (input: {
  email: string
  name: string
  token: string
}) => {
  const email = input.email.toLowerCase()
  if (!isPartnerApprovalToken(email, input.token)) {
    throw new PartnerApprovalError('This approval link is invalid or expired.')
  }
  const name = input.name.trim()
  if (!name || name.length > 100) {
    throw new PartnerApprovalError(
      'Give the partner a name, up to 100 characters.',
    )
  }
  const existing = await partnerByContactEmail(email)
  if (existing && (await liveKeyCount(existing.id)) > 0) {
    return { partner: existing, created: false }
  }

  const partner =
    existing ??
    (await createPartner({
      slug: await freeSlug(name),
      name,
      contactEmail: email,
      pilotPulses: PILOT_PULSES,
    }))
  const apiKey = await issueApiKey(partner.id, 'default')
  try {
    await sendPartnerWelcomeEmail({
      to: partner.contactEmail,
      partnerName: partner.name,
      pulses: partner.pulsesRemaining,
      apiKey,
    })
  } catch (error) {
    // Nobody has seen this key, so drop it; the next approval click retries.
    await revokeApiKey(partner.id, keyPrefixOf(apiKey))
    throw new PartnerApprovalError(
      `${partner.name} is created, but the welcome email didn't send. Click approve again to retry.`,
      { cause: error },
    )
  }
  return { partner, created: true }
}

/**
 * Runs after a support email is forwarded. For a partner request it sends the
 * founder a separate email with the approve button, so replying to the
 * forward can never hand the requester the link, and tells the requester when
 * to expect an answer, at most once a day per sender.
 */
export const handlePartnerRequest = async ({
  from,
  subject,
  founderEmail,
}: {
  from: string
  subject: string
  founderEmail: string
}) => {
  const sender = senderAddress(from)
  if (!sender || isRobotOrOurs(sender) || !isPartnerRequest(subject)) return

  // Each send stands alone: a failed approval email still lets the reply go.
  if (env.SESSION_SECRET) {
    await sendPartnerApprovalRequest({
      to: founderEmail,
      from,
      subject,
      approveUrl: approvalUrl(from)!,
    }).catch((error) => {
      console.error('[partner request] approval email failed', error)
    })
  }

  try {
    await enforceRateLimit(`partner-request-reply:${sender}`, 1, DAY_MS)
  } catch (error) {
    if (error instanceof RateLimitError) return
    throw error
  }
  await sendPartnerRequestReceived({ to: sender })
}
