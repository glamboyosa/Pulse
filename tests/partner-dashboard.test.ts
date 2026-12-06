import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getCurrentPartner, partnerLoginAction } from '../app/actions/partner'
import { encrypt } from '../lib/session'
import { createBusiness, pulsesOf, resetDatabase } from './support/db'
import { db } from '@/db/index'
import {
  feedback,
  otpCodes,
  partnerCredits,
  partners,
  spots,
} from '@/db/schema'
import {
  CheckoutError,
  createPartnerCheckout,
  creditPaidOrder,
  partnerPurchasedSince,
  refundOrder,
} from '@/server/billing'
import { partnerDashboard } from '@/server/partner-dashboard'
import {
  createPartner,
  issueApiKey,
  putAccount,
  putSpot,
  revokeApiKey,
} from '@/server/partners'
import { createEndpoint } from '@/server/webhooks'

// A cookie jar that keeps what is set, like the browser between requests.
const jar = vi.hoisted(() => new Map<string, string>())
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      set: (name: string, value: string) => jar.set(name, value),
      get: (name: string) =>
        jar.has(name) ? { name, value: jar.get(name) } : undefined,
      delete: (name: string) => jar.delete(name),
    }),
}))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))

const contact = 'ops@pos.example.test'

const makePartner = (pilotPulses?: number) =>
  createPartner({
    slug: `pos-${crypto.randomUUID().slice(0, 6)}`,
    name: 'Test POS',
    contactEmail: contact,
    pilotPulses,
  })

const poolOf = async (partnerId: string) =>
  (
    await db
      .select({ pulses: partners.pulsesRemaining })
      .from(partners)
      .where(eq(partners.id, partnerId))
  )[0].pulses

const signIn = async (email: string, code = '123456') => {
  // Codes are stored under the lowercase email, as /api/auth/send-otp does.
  await db.insert(otpCodes).values({
    email: email.toLowerCase(),
    code,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  })
  const form = new FormData()
  form.append('email', email)
  form.append('otpCode', code)
  return partnerLoginAction(undefined, form).catch(
    (error: Error) => error.message,
  )
}

beforeEach(async () => {
  await resetDatabase()
  jar.clear()
})

describe('pilot pulses', () => {
  it('puts the pilot pulses in a new partner’s pool, once, on the ledger', async () => {
    const partner = await makePartner(30)

    expect(partner.pulsesRemaining).toBe(30)
    const credits = await db
      .select()
      .from(partnerCredits)
      .where(eq(partnerCredits.partnerId, partner.id))
    expect(credits).toMatchObject([
      { pulses: 30, priceCents: 0, note: 'Pilot pulses' },
    ])
  })

  it('starts a partner with an empty pool when there is no pilot', async () => {
    const partner = await makePartner(0)

    expect(partner.pulsesRemaining).toBe(0)
  })
})

describe('partner sign-in', () => {
  it('signs in the partner’s contact email and opens the dashboard', async () => {
    const partner = await makePartner()

    expect(await signIn('OPS@pos.example.test')).toBe('redirect:/partner')
    expect(await getCurrentPartner()).toMatchObject({ id: partner.id })
  })

  it('turns away an email that is not a partner contact', async () => {
    await makePartner()

    const result = await signIn('owner@example.test')

    expect(result).toEqual({
      error: expect.stringContaining('not a partner contact'),
    })
    expect(await getCurrentPartner()).toBeNull()
  })

  it('refuses a wrong code', async () => {
    await makePartner()
    await db.insert(otpCodes).values({
      email: contact,
      code: '111111',
      expiresAt: new Date(Date.now() + 10 * 60_000),
    })
    const form = new FormData()
    form.append('email', contact)
    form.append('otpCode', '222222')

    expect(await partnerLoginAction(undefined, form)).toEqual({
      error: expect.stringContaining('not right'),
    })
    expect(await getCurrentPartner()).toBeNull()
  })

  it('ends the session when the contact email changes', async () => {
    const partner = await makePartner()
    await signIn(contact)

    await db
      .update(partners)
      .set({ contactEmail: 'new@pos.example.test' })
      .where(eq(partners.id, partner.id))

    expect(await getCurrentPartner()).toBeNull()
  })

  it('does not take an owner’s session as a partner’s', async () => {
    const partner = await makePartner()
    const ownerToken = await encrypt({
      userId: partner.id,
      email: contact,
      expiresAt: new Date(Date.now() + 60_000),
    })
    jar.set('partner_session', ownerToken)

    expect(await getCurrentPartner()).toBeNull()
  })
})

describe('partner pool checkout', () => {
  const fakeClient = () => {
    const create = vi
      .fn()
      .mockResolvedValue({ url: 'https://polar.test/checkout' })
    return { create, client: { checkouts: { create } } as never }
  }
  const partner = {
    id: crypto.randomUUID(),
    name: 'Test POS',
    contactEmail: contact,
  }

  it('prices a top-up at the partner rate and tags it with the partner', async () => {
    const { create, client } = fakeClient()

    const { url } = await createPartnerCheckout(
      partner,
      500,
      client,
      'production',
    )

    expect(url).toBe('https://polar.test/checkout')
    const args = create.mock.calls[0][0]
    const product = '87b9fe15-5339-4b5c-a3d3-6fe6cca3cdfe'
    expect(args.products).toEqual([product])
    expect(args.prices[product]).toEqual([
      { amountType: 'fixed', priceAmount: 11000, priceCurrency: 'usd' },
    ])
    expect(args.metadata).toEqual({ pulses: '500', partnerId: partner.id })
    expect(args.externalCustomerId).toBeUndefined()
    expect(args.customerEmail).toBeUndefined()
    expect(args.successUrl).toMatch(
      /^https:\/\/pulse\.test\/partner\?payment=success&after=\d+$/,
    )
  })

  it.each([0, 100, 251, Number.NaN])(
    'refuses a top-up of %s pulses',
    async (pulses) => {
      const { create, client } = fakeClient()
      await expect(
        createPartnerCheckout(partner, pulses, client, 'sandbox'),
      ).rejects.toBeInstanceOf(CheckoutError)
      expect(create).not.toHaveBeenCalled()
    },
  )
})

describe('crediting a partner’s paid order', () => {
  const paidOrder = (partnerId: string, email = contact) => ({
    id: crypto.randomUUID(),
    productId: '87b9fe15-5339-4b5c-a3d3-6fe6cca3cdfe',
    totalAmount: 5500,
    netAmount: 5500,
    refundedAmount: 0,
    metadata: { pulses: '250', partnerId },
    customer: { externalId: null, email },
  })

  it('adds the pulses to the pool once, however often the webhook comes', async () => {
    const partner = await makePartner(30)
    const started = new Date(Date.now() - 1000)
    const order = paidOrder(partner.id)

    expect(await creditPaidOrder(order)).toEqual({
      status: 'credited_partner',
      partnerId: partner.id,
      pulses: 250,
    })
    expect(await creditPaidOrder(order)).toEqual({ status: 'duplicate' })
    expect(await poolOf(partner.id)).toBe(280)
    expect(await partnerPurchasedSince(partner.id, started)).toBe(true)
    // The ledger is readable through the partner API, so it must not name the payment provider.
    const references = await db
      .select({ reference: partnerCredits.reference })
      .from(partnerCredits)
      .where(eq(partnerCredits.partnerId, partner.id))
    expect(references.map((row) => row.reference)).toContain(
      `checkout:${order.id}`,
    )
    expect(references.map((row) => row.reference).join()).not.toMatch(
      /polar/i,
    )
  })

  it('never credits an owner who shares the contact email', async () => {
    const partner = await makePartner(0)
    const owner = await createBusiness({ email: contact, pulsesRemaining: 5 })

    await creditPaidOrder(paidOrder(partner.id))

    expect(await pulsesOf(owner.id)).toBe(5)
    expect(await poolOf(partner.id)).toBe(250)
  })

  it('takes refunded pulses back out of the pool, once per refund', async () => {
    const partner = await makePartner(0)
    const order = paidOrder(partner.id)
    await creditPaidOrder(order)

    const half = { ...order, refundedAmount: 2750 }
    expect(await refundOrder(half)).toEqual({ removed: 125 })
    expect(await refundOrder(half)).toEqual({ removed: 0 })
    expect(await poolOf(partner.id)).toBe(125)

    const full = { ...order, refundedAmount: 5500 }
    expect(await refundOrder(full)).toEqual({ removed: 125 })
    expect(await refundOrder(full)).toEqual({ removed: 0 })
    expect(await poolOf(partner.id)).toBe(0)
  })

  it('never takes back more than the top-up when refunds arrive together', async () => {
    const partner = await makePartner(0)
    const order = paidOrder(partner.id)
    await creditPaidOrder(order)

    // Hold the partner row so both refunds are in flight before either ends.
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const holder = db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from partners where id = ${partner.id} for update`,
      )
      await held
    })
    const refunds = Promise.all([
      refundOrder({ ...order, refundedAmount: 2750 }),
      refundOrder({ ...order, refundedAmount: 5500 }),
    ])
    await new Promise((resolve) => setTimeout(resolve, 300))
    release()
    await holder
    const results = await refunds

    expect(results.reduce((sum, { removed }) => sum + removed, 0)).toBe(250)
    expect(await poolOf(partner.id)).toBe(0)
  })

  it('does not count pilot pulses as a purchase', async () => {
    const started = new Date(Date.now() - 1000)
    const partner = await makePartner(30)

    expect(await partnerPurchasedSince(partner.id, started)).toBe(false)
  })
})

describe('partnerDashboard', () => {
  it('shows only this partner’s accounts, links, notes and live keys', async () => {
    const partner = await makePartner(30)
    const other = await makePartner(30)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Demo Cafe',
      email: 'demo@example.test',
    })
    await putSpot(account.id, 'table-1', 'Table 1')
    const { spot: archived } = await putSpot(account.id, 'table-2', 'Table 2')
    await db
      .update(spots)
      .set({ archivedAt: new Date() })
      .where(eq(spots.id, archived.id))
    await putAccount(other, 'loc-1', {
      name: 'Elsewhere',
      email: 'elsewhere@example.test',
    })
    await db.insert(feedback).values([
      {
        userId: account.id,
        status: 'ready',
        summary: 'Older note',
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        userId: account.id,
        status: 'ready',
        summary: 'Newer note',
        sentiment: 'negative',
        createdAt: new Date('2026-12-02T10:00:00Z'),
      },
    ])
    await issueApiKey(partner.id, 'production')
    const old = await issueApiKey(partner.id, 'old')
    await revokeApiKey(partner.id, old.slice(0, 14))
    await createEndpoint(partner.id, { url: 'https://pos.example.test/hook' })

    const data = await partnerDashboard(partner)

    expect(data.accounts).toHaveLength(1)
    expect(data.accounts[0]).toMatchObject({
      name: 'Demo Cafe',
      feedback_url: 'https://pulse.test/f/demo-cafe',
      spots: [
        {
          name: 'Table 1',
          feedback_url: 'https://pulse.test/f/demo-cafe?spot=table-1',
        },
      ],
    })
    expect(data.feedback.map((note) => note.summary)).toEqual([
      'Newer note',
      'Older note',
    ])
    expect(data.feedback[0].accountName).toBe('Demo Cafe')
    expect(data.keys.map((key) => key.name)).toEqual(['production'])
    expect(data.keys[0]).not.toHaveProperty('keyHash')
    expect(data.endpoints).toMatchObject([
      { url: 'https://pos.example.test/hook', enabled: true },
    ])
    expect(data.credits).toMatchObject([{ pulses: 30 }])
  })
})
