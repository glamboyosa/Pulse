/**
 * Pulse's side of a partner deal, run by hand:
 *
 *   bun scripts/partners.ts create <slug> <name> <contact-email> [--pilot-pulses 30] [--no-email]
 *   bun scripts/partners.ts show <slug>
 *   bun scripts/partners.ts key <slug> <key-name>
 *   bun scripts/partners.ts revoke-key <slug> <key-prefix>
 *   bun scripts/partners.ts credit <slug> <pulses> <reference> [--price-cents 9900] [--currency EUR] [--note "…"]
 *   bun scripts/partners.ts badge <slug> pulse|cobrand|none [--privacy-url https://…]
 *
 * A new partner gets PILOT_PULSES free unless --pilot-pulses says otherwise
 * (0 for none). Its contact email signs in to the partner dashboard at
 * /partner/login. Unless --no-email, the contact gets the welcome email with
 * that link and a first API key. Partner requests to support@ can also be
 * approved from the button in the forwarded email.
 *
 * It writes to whatever DATABASE_URL points at, and says which host first.
 */
import { parseArgs } from 'node:util'

import type { BadgeMode } from '@/db/schema'
import {
  PILOT_PULSES,
  createPartner,
  creditPartner,
  issueApiKey,
  partnerBySlug,
  partnerView,
  revokeApiKey,
  setBadge,
} from '@/server/partners'
import { sendPartnerWelcomeEmail } from '@/lib/email/partner-welcome'

const BADGE_MODES: Array<BadgeMode> = ['pulse', 'cobrand', 'none']

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'price-cents': { type: 'string' },
    currency: { type: 'string' },
    note: { type: 'string' },
    'privacy-url': { type: 'string' },
    'pilot-pulses': { type: 'string' },
    'no-email': { type: 'boolean' },
  },
})
const command = positionals.at(0)
const slug = positionals.at(1)
const rest = positionals.slice(2)

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const requirePartner = async () =>
  (slug ? await partnerBySlug(slug) : null) ??
  fail(`No partner with slug "${slug ?? ''}"`)

const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? '').host
  } catch {
    return fail('Set DATABASE_URL')
  }
})()
console.error(`Database: ${host}`)

switch (command) {
  case 'create': {
    const [name, contactEmail] = rest
    const pilotPulses = Number(values['pilot-pulses'] ?? PILOT_PULSES)
    if (!Number.isInteger(pilotPulses) || pilotPulses < 0) {
      fail('--pilot-pulses must be a whole number, 0 or more')
    }
    const input =
      slug && name && contactEmail
        ? { slug, name, contactEmail, pilotPulses }
        : fail(
            'Usage: create <slug> <name> <contact-email> [--pilot-pulses N] [--no-email]',
          )
    const partner = await createPartner(input)
    console.log(JSON.stringify(partnerView(partner), null, 2))
    console.log(
      `Dashboard: ${process.env.SERVER_URL ?? 'https://www.pulseapp.click'}/partner/login, signing in as ${partner.contactEmail}`,
    )
    if (values['no-email']) break
    await sendPartnerWelcomeEmail({
      to: partner.contactEmail,
      partnerName: partner.name,
      pulses: partner.pulsesRemaining,
      apiKey: await issueApiKey(partner.id, 'default'),
    })
    console.log(
      `Welcome email with a first API key sent to ${partner.contactEmail}`,
    )
    break
  }
  case 'show': {
    console.log(JSON.stringify(partnerView(await requirePartner()), null, 2))
    break
  }
  case 'key': {
    const partner = await requirePartner()
    const key = await issueApiKey(partner.id, rest[0] ?? 'default')
    console.log(`API key for ${partner.name} (shown once):\n${key}`)
    break
  }
  case 'revoke-key': {
    const partner = await requirePartner()
    const revoked = await revokeApiKey(partner.id, rest[0] ?? '')
    console.log(revoked > 0 ? 'Revoked' : 'No live key with that prefix')
    break
  }
  case 'credit': {
    const partner = await requirePartner()
    const [pulses, reference] = rest
    if (!pulses || !reference) {
      fail('Usage: credit <slug> <pulses> <reference> [--price-cents N]')
    }
    // The dashboard formats the price in this currency, so it must be a code.
    if (values.currency && !/^[A-Z]{3}$/.test(values.currency)) {
      fail('--currency must be a three-letter code like EUR')
    }
    const credited = await creditPartner({
      partnerId: partner.id,
      pulses: Number(pulses),
      reference,
      priceCents: values['price-cents'] ? Number(values['price-cents']) : null,
      currency: values.currency ?? null,
      note: values.note ?? null,
    })
    console.log(
      credited
        ? `Added ${pulses} pulses to ${partner.name}`
        : `Reference ${reference} was already credited; nothing added`,
    )
    break
  }
  case 'badge': {
    const partner = await requirePartner()
    const mode = rest[0] as BadgeMode
    if (!BADGE_MODES.includes(mode)) {
      fail(`Usage: badge <slug> ${BADGE_MODES.join('|')}`)
    }
    await setBadge(partner.id, mode, values['privacy-url'])
    console.log(`Badge for ${partner.name} is now ${mode}`)
    break
  }
  case undefined:
  default:
    fail('Commands: create, show, key, revoke-key, credit, badge')
}
process.exit(0)
