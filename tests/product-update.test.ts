import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createBusiness, resetDatabase } from './support/db'
import { db } from '@/db/index'
import { feedback } from '@/db/schema'
import { createPartner } from '@/server/partners'
import { sendProductUpdates } from '@/server/product-update'

// Resend as the update sees it: a key it has seen sends nothing new.
const resend = vi.hoisted(() => ({
  keys: new Set<string>(),
  delivered: [] as Array<{ to: string; audience: string }>,
  send: vi.fn(),
}))
vi.mock('@/lib/email/product-update', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendProductUpdateEmail: resend.send,
}))

const morning = new Date('2026-12-14T08:00:00Z')
const afternoon = new Date('2026-12-14T14:00:00Z')

/** An owner with `count` notes in the week the 14 December digest covers. */
const ownerWithNotes = async (
  count: number,
  overrides: Parameters<typeof createBusiness>[0] = {},
) => {
  const owner = await createBusiness(overrides)
  if (count > 0) {
    await db.insert(feedback).values(
      Array.from({ length: count }, (_, i) => ({
        userId: owner.id,
        status: 'ready',
        transcript: `Lovely, visit ${i}.`,
        createdAt: new Date('2026-12-10T12:00:00Z'),
      })),
    )
  }
  return owner
}

const deliveredTo = (to: string) =>
  resend.delivered.filter((email) => email.to === to)

beforeEach(async () => {
  await resetDatabase()
  resend.keys.clear()
  resend.delivered = []
  resend.send.mockReset()
  resend.send.mockImplementation(
    async ({ to, audience, idempotencyKey }: Record<string, string>) => {
      if (!resend.keys.has(idempotencyKey)) {
        resend.keys.add(idempotencyKey)
        resend.delivered.push({ to, audience })
      }
      return null
    },
  )
})

describe('sendProductUpdates', () => {
  it('emails an owner below the digest threshold exactly once', async () => {
    const owner = await ownerWithNotes(1)
    await sendProductUpdates(morning)
    expect(deliveredTo(owner.email)).toEqual([
      { to: owner.email, audience: 'owner' },
    ])
  })

  it('sends no separate email to an owner who gets the digest', async () => {
    const owner = await ownerWithNotes(2)
    expect(await sendProductUpdates(morning)).toEqual({ sent: 0, failed: 0 })
    expect(deliveredTo(owner.email)).toEqual([])
  })

  it('sends partner contacts the partner version, once per address', async () => {
    await ownerWithNotes(0, { email: 'ops@test-platform.example' })
    await createPartner({
      slug: 'test-platform-130',
      name: 'Test Platform 130',
      contactEmail: 'ops@test-platform.example',
    })
    await sendProductUpdates(morning)
    expect(resend.delivered).toEqual([
      { to: 'ops@test-platform.example', audience: 'partner' },
    ])
  })

  it('skips unverified accounts and accounts with emails turned off', async () => {
    await ownerWithNotes(0, { isVerified: false })
    await ownerWithNotes(0, { emailAlerts: false })
    await sendProductUpdates(morning)
    expect(resend.send).not.toHaveBeenCalled()
  })

  it('sends nothing new from the 14:00 rerun', async () => {
    await ownerWithNotes(0)
    await ownerWithNotes(1)
    await ownerWithNotes(3)
    expect(await sendProductUpdates(morning)).toEqual({ sent: 2, failed: 0 })

    expect(await sendProductUpdates(afternoon)).toEqual({ sent: 0, failed: 0 })
    expect(resend.send).toHaveBeenCalledTimes(2)
  })

  it('sends each address once when the 08:00 cron is called twice', async () => {
    const owner = await ownerWithNotes(0)
    await Promise.all([
      sendProductUpdates(morning),
      sendProductUpdates(morning),
    ])
    expect(deliveredTo(owner.email)).toHaveLength(1)
  })

  it('stops at the quota instead of failing every remaining send', async () => {
    await ownerWithNotes(0)
    await ownerWithNotes(0)
    resend.send.mockResolvedValue({
      name: 'daily_quota_exceeded',
      statusCode: 429,
    })
    expect(await sendProductUpdates(morning)).toEqual({ sent: 0, failed: 1 })
    expect(resend.send).toHaveBeenCalledTimes(1)
  })

  it('sends nothing outside the 08:00 run on 14 December', async () => {
    await ownerWithNotes(0)
    await sendProductUpdates(new Date('2026-12-14T07:59:00Z'))
    await sendProductUpdates(new Date('2026-12-15T08:00:00Z'))
    await sendProductUpdates(new Date('2026-12-21T08:00:00Z'))
    expect(resend.send).not.toHaveBeenCalled()
  })
})
