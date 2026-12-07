import { createHmac, timingSafeEqual } from 'node:crypto'

import { env } from '@/env'
import { sendPartnerWelcomeEmail } from '@/lib/email/partner-welcome'
import { slugify } from '@/server/spots'
import {
  PILOT_PULSES,
  createPartner,
  issueApiKey,
  partnerByContactEmail,
  partnerBySlug,
} from '@/server/partners'

// A partner request forwarded to the founder carries a link that approves the
// sender in one click. The link is the only credential, so it is signed and
// expires.
const LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000

/**
 * A new email whose subject mentions "partner" is a partner request. Replies
 * and auto-replies are not, so our own automatic answer can't start a loop.
 */
export const isPartnerRequest = (subject: string) =>
  /partner/i.test(subject) &&
  !/^\s*(re|aw|sv|fw|fwd|auto(matic)?(\s+reply)?|out of office)\b/i.test(
    subject,
  )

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
  const base = slugify(name)
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`
    if (!(await partnerBySlug(slug))) return slug
  }
}

/**
 * Creates the partner from an approval link, with the pilot pulses and a first
 * API key, and sends the welcome email. Approving the same email twice does
 * nothing.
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
  if (existing) return { partner: existing, created: false }

  const partner = await createPartner({
    slug: await freeSlug(name),
    name,
    contactEmail: email,
    pilotPulses: PILOT_PULSES,
  })
  await sendPartnerWelcomeEmail({
    to: partner.contactEmail,
    partnerName: partner.name,
    pulses: partner.pulsesRemaining,
    apiKey: await issueApiKey(partner.id, 'default'),
  })
  return { partner, created: true }
}
