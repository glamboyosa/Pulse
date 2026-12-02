import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createBusiness, pulsesOf, resetDatabase } from './support/db'
import type { PaidOrder } from '@/server/billing'
import { db } from '@/db/index'
import { feedback, pulsePurchases, users } from '@/db/schema'
import { PolarError } from '@polar-sh/sdk/models/errors/polarerror.js'
import { customPriceCents } from '@/lib/pricing'
import {
  CheckoutError,
  billingHistory,
  createCheckout,
  creditPaidOrder,
  customerPortalUrl,
  refundOrder,
} from '@/server/billing'

const STARTER_SANDBOX = '9d2ffe60-4204-4ed0-abc2-9707e66d713f'
const SCALE_PRODUCTION = '1a60a8a1-a88e-4aa9-8cd1-43bf88cd15f5'
const STARTER_PRODUCTION = 'f4f82b5c-2c39-4b8d-a8bf-53de00594e21'
const CREDITS_PRODUCTION = '87b9fe15-5339-4b5c-a3d3-6fe6cca3cdfe'

const order = (overrides: Partial<PaidOrder> = {}): PaidOrder => ({
  id: crypto.randomUUID(),
  productId: STARTER_SANDBOX,
  totalAmount: 700,
  netAmount: 700,
  refundedAmount: 0,
  metadata: {},
  customer: { externalId: null, email: 'nobody@example.test' },
  ...overrides,
})

beforeEach(resetDatabase)

describe('custom pricing', () => {
  it('charges the rate of the largest pack the amount reaches', () => {
    expect(customPriceCents(11)).toBe(440) // starter rate, $0.40
    expect(customPriceCents(30)).toBe(1080) // popular rate, $0.36
    expect(customPriceCents(60)).toBe(1920) // growth rate, $0.32
    expect(customPriceCents(200)).toBe(5600) // scale rate, $0.28
    expect(customPriceCents(300)).toBe(7800) // pro rate, $0.26
    expect(customPriceCents(1000)).toBe(24000) // bulk rate, $0.24
  })

  it('is never cheaper per pulse than the pack at the same size', () => {
    expect(customPriceCents(25)).toBe(900)
    expect(customPriceCents(100)).toBe(2800)
    expect(customPriceCents(500)).toBe(12000)
  })
})

describe('createCheckout', () => {
  const user = {
    id: crypto.randomUUID(),
    email: 'owner@example.test',
    name: 'Owner',
  }
  const fakeClient = () => {
    const create = vi
      .fn()
      .mockResolvedValue({ url: 'https://polar.test/checkout' })
    return { create, client: { checkouts: { create } } as never }
  }

  it('uses the catalogue product with the price from code for a pack', async () => {
    const { create, client } = fakeClient()
    const result = await createCheckout(
      user,
      { kind: 'pack', packId: 'popular' },
      client,
      'sandbox',
    )

    expect(result.url).toBe('https://polar.test/checkout')
    const args = create.mock.calls[0][0]
    const product = '1d502f05-c411-49f8-8f27-83e7b6e7e515'
    expect(args.products).toEqual([product])
    expect(args.prices[product]).toEqual([
      { amountType: 'fixed', priceAmount: 900, priceCurrency: 'usd' },
    ])
    expect(args.externalCustomerId).toBe(user.id)
    expect(args.metadata).toEqual({ pulses: '25', userId: user.id })
    expect(args.successUrl).toBe('https://pulse.test/dashboard?payment=success')
  })

  it('prices a custom amount on the server with an ad-hoc price', async () => {
    const { create, client } = fakeClient()
    await createCheckout(
      user,
      { kind: 'custom', pulses: 60 },
      client,
      'production',
    )

    const args = create.mock.calls[0][0]
    const product = CREDITS_PRODUCTION
    expect(args.products).toEqual([product])
    expect(args.prices[product]).toEqual([
      { amountType: 'fixed', priceAmount: 1920, priceCurrency: 'usd' },
    ])
    expect(args.metadata.pulses).toBe('60')
  })

  it('sells the $4 starter pack as the production Starter Pack product', async () => {
    const { create, client } = fakeClient()
    await createCheckout(
      user,
      { kind: 'pack', packId: 'starter' },
      client,
      'production',
    )
    const args = create.mock.calls[0][0]
    expect(args.products).toEqual([STARTER_PRODUCTION])
    expect(args.prices[STARTER_PRODUCTION][0].priceAmount).toBe(400)
  })

  it('sells a pack without a catalogue product as Pulse credits', async () => {
    const { create, client } = fakeClient()
    await createCheckout(
      user,
      { kind: 'pack', packId: 'bulk' },
      client,
      'production',
    )
    const args = create.mock.calls[0][0]
    expect(args.products).toEqual([CREDITS_PRODUCTION])
    expect(args.prices[CREDITS_PRODUCTION][0].priceAmount).toBe(12000)
    expect(args.metadata.pulses).toBe('500')
  })

  it.each([0, 10, 1001, 2.5, -10])(
    'rejects a custom amount of %s pulses',
    async (pulses) => {
      const { create, client } = fakeClient()
      await expect(
        createCheckout(user, { kind: 'custom', pulses }, client, 'sandbox'),
      ).rejects.toBeInstanceOf(CheckoutError)
      expect(create).not.toHaveBeenCalled()
    },
  )
})

describe('creditPaidOrder', () => {
  it('credits the pulses from the checkout metadata to the external customer', async () => {
    const owner = await createBusiness({ pulsesRemaining: 2 })
    const result = await creditPaidOrder(
      order({
        metadata: { pulses: '60' },
        customer: { externalId: owner.id, email: 'other@example.test' },
        totalAmount: 3600,
      }),
    )

    expect(result).toEqual({ status: 'credited', userId: owner.id, pulses: 60 })
    expect(await pulsesOf(owner.id)).toBe(62)
  })

  it('clears the no-free-pulses note once an owner buys pulses', async () => {
    const owner = await createBusiness({
      pulsesRemaining: 0,
      freePulsesWithheld: 'inbox',
    })
    await creditPaidOrder(
      order({
        metadata: { pulses: '60' },
        customer: { externalId: owner.id, email: owner.email },
      }),
    )
    const [row] = await db
      .select({ withheld: users.freePulsesWithheld })
      .from(users)
      .where(eq(users.id, owner.id))
    expect(row.withheld).toBeNull()
  })

  it('falls back to the catalogue pack when the order has no metadata', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    await creditPaidOrder(
      order({
        productId: SCALE_PRODUCTION,
        customer: { externalId: owner.id, email: owner.email },
      }),
    )
    expect(await pulsesOf(owner.id)).toBe(100)
  })

  it('matches the buyer by email when there is no external id', async () => {
    const owner = await createBusiness({ pulsesRemaining: 1 })
    await creditPaidOrder(
      order({
        customer: { externalId: null, email: owner.email.toUpperCase() },
      }),
    )
    expect(await pulsesOf(owner.id)).toBe(11)
  })

  it('falls back to email without failing when externalId is not a UUID or metadata.userId is not a string', async () => {
    const owner = await createBusiness({ pulsesRemaining: 1 })
    const result1 = await creditPaidOrder(
      order({
        metadata: { pulses: '10', userId: 12345 },
        customer: { externalId: 'cus_not_a_uuid', email: owner.email },
      }),
    )
    expect(result1).toEqual({
      status: 'credited',
      userId: owner.id,
      pulses: 10,
    })
    expect(await pulsesOf(owner.id)).toBe(11)

    const result2 = await creditPaidOrder(
      order({
        metadata: { pulses: '5', userId: true },
        customer: { externalId: null, email: owner.email },
      }),
    )
    expect(result2).toEqual({ status: 'credited', userId: owner.id, pulses: 5 })
    expect(await pulsesOf(owner.id)).toBe(16)
  })

  it('prioritizes an uppercase valid UUID externalId over a different email', async () => {
    const byId = await createBusiness({ pulsesRemaining: 0 })
    const byEmail = await createBusiness({ pulsesRemaining: 0 })
    const result = await creditPaidOrder(
      order({
        metadata: { pulses: '20' },
        customer: {
          externalId: byId.id.toUpperCase(),
          email: byEmail.email,
        },
      }),
    )
    expect(result).toEqual({ status: 'credited', userId: byId.id, pulses: 20 })
    expect(await pulsesOf(byId.id)).toBe(20)
    expect(await pulsesOf(byEmail.id)).toBe(0)
  })

  it('uses a valid UUID metadata.userId when customer.externalId is not a UUID', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const result = await creditPaidOrder(
      order({
        metadata: { pulses: '15', userId: owner.id },
        customer: {
          externalId: 'cus_not_a_uuid',
          email: 'different@example.test',
        },
      }),
    )
    expect(result).toEqual({ status: 'credited', userId: owner.id, pulses: 15 })
    expect(await pulsesOf(owner.id)).toBe(15)
  })

  it('credits a redelivered order only once', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const paid = order({
      customer: { externalId: owner.id, email: owner.email },
    })

    expect((await creditPaidOrder(paid)).status).toBe('credited')
    expect(await creditPaidOrder(paid)).toEqual({ status: 'duplicate' })
    expect(await pulsesOf(owner.id)).toBe(10)
  })

  it('credits once when the same order arrives many times at once', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const paid = order({
      customer: { externalId: owner.id, email: owner.email },
    })

    const results = await Promise.all(
      Array.from({ length: 8 }, () => creditPaidOrder(paid)),
    )
    expect(results.filter((r) => r.status === 'credited')).toHaveLength(1)
    expect(await pulsesOf(owner.id)).toBe(10)
  })

  it('reports an order it cannot match and credits nobody', async () => {
    const owner = await createBusiness({ pulsesRemaining: 3 })
    expect((await creditPaidOrder(order())).status).toBe('unmatched')
    expect(
      (
        await creditPaidOrder(
          order({
            productId: 'not-a-pack',
            customer: { externalId: owner.id, email: owner.email },
          }),
        )
      ).status,
    ).toBe('unmatched')
    expect(await pulsesOf(owner.id)).toBe(3)
  })

  it('stores the amount actually paid', async () => {
    const owner = await createBusiness()
    const paid = order({
      totalAmount: 1600,
      metadata: { pulses: '25' },
      customer: { externalId: owner.id, email: owner.email },
    })
    await creditPaidOrder(paid)
    const rows = await db.execute<{ price: number; amount: number }>(
      sql`select price, amount from pulse_purchases where stripe_payment_id = ${paid.id}`,
    )
    expect(rows.rows[0]).toEqual({ price: 1600, amount: 25 })
  })
})

describe('refundOrder', () => {
  const buy = async (pulses: number, price: number, tax = 0) => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const paid = order({
      totalAmount: price + tax,
      netAmount: price,
      metadata: { pulses: String(pulses) },
      customer: { externalId: owner.id, email: owner.email },
    })
    await creditPaidOrder(paid)
    return { owner, paid }
  }

  it('removes all the pulses on a full refund', async () => {
    const { owner, paid } = await buy(25, 1600)
    expect(await refundOrder({ ...paid, refundedAmount: 1600 })).toEqual({
      removed: 25,
    })
    expect(await pulsesOf(owner.id)).toBe(0)
  })

  it('removes all the pulses when a taxed order is fully refunded', async () => {
    // Polar reports the refund before tax, in refundedAmount.
    const { owner, paid } = await buy(10, 700, 70)
    expect(await refundOrder({ ...paid, refundedAmount: 700 })).toEqual({
      removed: 10,
    })
    expect(await pulsesOf(owner.id)).toBe(0)
  })

  it('removes a proportional share on a partial refund, then the rest', async () => {
    const { owner, paid } = await buy(50, 3000)
    expect(await refundOrder({ ...paid, refundedAmount: 1500 })).toEqual({
      removed: 25,
    })
    expect(await pulsesOf(owner.id)).toBe(25)
    expect(await refundOrder({ ...paid, refundedAmount: 3000 })).toEqual({
      removed: 25,
    })
    expect(await pulsesOf(owner.id)).toBe(0)
  })

  it('removes nothing when the same refund arrives again', async () => {
    const { owner, paid } = await buy(10, 700)
    await refundOrder({ ...paid, refundedAmount: 700 })
    await refundOrder({ ...paid, refundedAmount: 700 })
    expect(await pulsesOf(owner.id)).toBe(0)
  })

  it('lets the balance go negative when the refunded pulses were already used', async () => {
    const { owner, paid } = await buy(10, 700)
    await db.execute(
      sql`update users set pulses_remaining = 3 where id = ${owner.id}`,
    )
    await refundOrder({ ...paid, refundedAmount: 700 })
    expect(await pulsesOf(owner.id)).toBe(-7)
  })

  it('ignores a refund for an order it never credited', async () => {
    expect(await refundOrder(order({ refundedAmount: 700 }))).toEqual({
      removed: 0,
    })
  })
})

describe('billingHistory', () => {
  it("lists only the owner's purchases, newest first", async () => {
    const owner = await createBusiness()
    const other = await createBusiness()
    await db.insert(pulsePurchases).values([
      {
        userId: owner.id,
        amount: 10,
        price: 400,
        createdAt: new Date('2026-10-01T12:00:00Z'),
      },
      {
        userId: owner.id,
        amount: 50,
        price: 1600,
        createdAt: new Date('2026-11-01T12:00:00Z'),
      },
      { userId: other.id, amount: 25, price: 900 },
    ])

    const { purchases } = await billingHistory(owner.id)

    expect(purchases).toMatchObject([
      { pulses: 50, priceCents: 1600 },
      { pulses: 10, priceCents: 400 },
    ])
    expect(purchases).toHaveLength(2)
  })

  it('counts pulses used this calendar month and all time', async () => {
    const owner = await createBusiness()
    const other = await createBusiness()
    const lastMonth = new Date()
    lastMonth.setUTCDate(1)
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1)
    await db
      .insert(feedback)
      .values([
        { userId: owner.id },
        { userId: owner.id, status: 'failed' },
        { userId: owner.id, createdAt: lastMonth },
        { userId: other.id },
      ])

    expect(await billingHistory(owner.id)).toMatchObject({
      usedThisMonth: 2,
      usedAllTime: 3,
    })
  })

  it('is empty for a new owner', async () => {
    const owner = await createBusiness()
    expect(await billingHistory(owner.id)).toEqual({
      purchases: [],
      usedThisMonth: 0,
      usedAllTime: 0,
    })
  })
})

describe('customerPortalUrl', () => {
  const owner = { id: 'owner-id', email: 'owner@example.test' }
  const returnUrl = 'https://pulse.test/dashboard/billing'
  const polarError = (status: number) =>
    new PolarError('Polar error', {
      response: new Response('', { status }),
      request: new Request('https://polar.test'),
      body: '',
    })
  const fakeClient = (
    sessions: Array<unknown>,
    customers: Array<{ id: string }> = [],
  ) => {
    const create = vi.fn()
    for (const result of sessions) {
      if (result instanceof Error) create.mockRejectedValueOnce(result)
      else create.mockResolvedValueOnce(result)
    }
    const list = vi.fn().mockResolvedValue({ result: { items: customers } })
    return {
      create,
      list,
      client: { customerSessions: { create }, customers: { list } } as never,
    }
  }

  it("opens Polar's portal for the owner's external id", async () => {
    const { create, list, client } = fakeClient([
      { customerPortalUrl: 'https://polar.test/portal' },
    ])

    expect(await customerPortalUrl(owner, client)).toBe(
      'https://polar.test/portal',
    )
    expect(create).toHaveBeenCalledWith({
      externalCustomerId: 'owner-id',
      returnUrl,
    })
    expect(list).not.toHaveBeenCalled()
  })

  it('finds an owner Polar only knows by email', async () => {
    const { create, list, client } = fakeClient(
      [polarError(404), { customerPortalUrl: 'https://polar.test/by-email' }],
      [{ id: 'polar-customer' }],
    )

    expect(await customerPortalUrl(owner, client)).toBe(
      'https://polar.test/by-email',
    )
    expect(list).toHaveBeenCalledWith({ email: owner.email, limit: 1 })
    expect(create).toHaveBeenLastCalledWith({
      customerId: 'polar-customer',
      returnUrl,
    })
  })

  it('fails when Polar has no customer by id or email', async () => {
    const { client } = fakeClient([polarError(404)])
    await expect(customerPortalUrl(owner, client)).rejects.toThrow(PolarError)
  })

  it('does not look up by email when Polar refuses the request', async () => {
    const { list, client } = fakeClient([polarError(401)])
    await expect(customerPortalUrl(owner, client)).rejects.toThrow(PolarError)
    expect(list).not.toHaveBeenCalled()
  })
})
