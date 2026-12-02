import { beforeEach, describe, expect, it, vi } from 'vitest'

import { openCustomerPortalAction } from '../app/actions/billing'
import { encrypt } from '../lib/session'
import { createBusiness, resetDatabase } from './support/db'

const cookieJar = vi.hoisted(() => ({ get: vi.fn() }))
const portal = vi.hoisted(() => ({ create: vi.fn() }))

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve(cookieJar),
}))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))
vi.mock('@/server/billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/billing')>()),
  customerPortalUrl: portal.create,
  polarEnvironment: () => 'production',
}))

let ownerId: string

const openPortal = () =>
  openCustomerPortalAction().catch((error: Error) => error.message)

beforeEach(async () => {
  await resetDatabase()
  portal.create.mockReset()
  const user = await createBusiness()
  ownerId = user.id
  const token = await encrypt({
    userId: user.id,
    email: user.email,
    expiresAt: new Date(Date.now() + 3600_000),
  })
  cookieJar.get.mockReturnValue({ value: token })
})

describe('openCustomerPortalAction', () => {
  it('sends the owner to their signed-in portal session', async () => {
    portal.create.mockResolvedValue('https://polar.test/session')

    expect(await openPortal()).toBe('redirect:https://polar.test/session')
    expect(portal.create).toHaveBeenCalledWith(ownerId)
  })

  it('falls back to the public portal when Polar refuses the session', async () => {
    portal.create.mockRejectedValue(new Error('Customer not found'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await openPortal()).toBe(
      'redirect:https://polar.sh/pulse-app/portal',
    )
  })
})
