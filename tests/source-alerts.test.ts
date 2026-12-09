import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createBusiness, resetDatabase } from './support/db'
import { createPartner } from '@/server/partners'
import { alertPurchase } from '@/server/source-alerts'

const sendPurchaseAlert = vi.hoisted(() => vi.fn())
vi.mock('@/lib/email/source-alerts', () => ({ sendPurchaseAlert }))

const order = {
  id: crypto.randomUUID(),
  productId: 'product',
  totalAmount: 5500,
  netAmount: 5500,
  refundedAmount: 0,
  metadata: {},
  customer: { externalId: null, email: null },
}

beforeEach(async () => {
  await resetDatabase()
  sendPurchaseAlert.mockClear()
})

describe('the purchase alert', () => {
  it('names the owner and the tagged link they signed up from', async () => {
    const owner = await createBusiness({
      email: 'cafe@example.test',
      signupSource: 'remi/launch',
    })

    await alertPurchase(
      'founder@example.test',
      { status: 'credited', userId: owner.id, pulses: 100 },
      order,
    )

    expect(sendPurchaseAlert).toHaveBeenCalledWith({
      to: 'founder@example.test',
      buyer: 'cafe@example.test',
      source: 'remi/launch',
      pulses: 100,
      amount: '$55',
    })
  })

  it('names the partner for a pool top-up', async () => {
    const partner = await createPartner({
      slug: 'test-platform-130',
      name: 'Test Platform 130',
      contactEmail: 'ops@platform.example.test',
      pilotPulses: 0,
    })

    await alertPurchase(
      'founder@example.test',
      { status: 'credited_partner', partnerId: partner.id, pulses: 250 },
      order,
    )

    expect(sendPurchaseAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        buyer: 'Partner Test Platform 130',
        source: null,
        pulses: 250,
      }),
    )
  })
})
