import { eq, sql } from 'drizzle-orm'
import { Webhook } from 'standardwebhooks'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resetDatabase } from './support/db'
import { db } from '@/db/index'
import { webhookDeliveries, webhookEndpoints } from '@/db/schema'
import { createPartner } from '@/server/partners'
import {
  DISABLE_AFTER_MS,
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  createEndpoint,
  deliverDue,
  emit,
  parseEndpointUrl,
  pruneDeliveries,
  retryDelivery,
} from '@/server/webhooks'
import { PrivateAddressError, publicLookup } from '@/server/webhook-transport'

const dns = vi.hoisted(() => ({ lookup: vi.fn(), lookupAll: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup: dns.lookup }))
vi.mock('node:dns', () => ({ lookup: dns.lookupAll }))

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/server/webhook-transport', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postWebhook: async (
    url: string,
    init: { headers: Record<string, string>; body: string },
  ) => ((await fetchMock(url, init)) as Response).status,
}))

const setup = async (events?: Array<string>) => {
  const partner = await createPartner({
    slug: 'pos',
    name: 'Test POS',
    contactEmail: 'ops@pos.example.test',
  })
  const endpoint = await createEndpoint(partner.id, {
    url: 'https://pos.example.test/hook',
    events,
  })
  return { partner, endpoint }
}

const deliveries = () => db.select().from(webhookDeliveries)

/** Makes every pending delivery due now, as if its wait had passed. */
const fastForward = () =>
  db.execute(
    sql`update webhook_deliveries set next_attempt_at = now() - interval '1 second' where status = 'pending'`,
  )

beforeEach(async () => {
  await resetDatabase()
  vi.clearAllMocks()
  dns.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
})

describe('signing', () => {
  it('signs so a Standard Webhooks library accepts the delivery', async () => {
    const { partner, endpoint } = await setup()

    await emit(partner.id, 'ping', { message: 'hi' })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const headers = init.headers as Record<string, string>
    const payload = new Webhook(endpoint.secret).verify(
      init.body as string,
      headers,
    )
    expect(payload).toMatchObject({ type: 'ping', data: { message: 'hi' } })
    expect(headers['webhook-id']).toMatch(/^evt_/)
    expect(() =>
      new Webhook(endpoint.secret).verify(`${init.body as string} `, headers),
    ).toThrow('No matching signature found')
  })
})

describe('delivery', () => {
  it('only sends events an endpoint asked for', async () => {
    const { partner } = await setup(['pulses.low'])

    await emit(partner.id, 'feedback.created', {})
    await emit(partner.id, 'pulses.low', {})

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await deliveries()).map((d) => d.eventType)).toEqual(['pulses.low'])
  })

  it('retries a failure on the backoff schedule, then gives up', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }))

    const before = Date.now()
    await emit(partner.id, 'ping', {})
    const [first] = await deliveries()
    expect(first).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastStatusCode: 500,
      lastError: 'Answered 500',
    })
    expect(first.nextAttemptAt.getTime() - before).toBeGreaterThanOrEqual(
      RETRY_DELAYS_MS[0] - 1000,
    )

    // Not due yet, so nothing is sent.
    await deliverDue()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      await fastForward()
      await deliverDue()
    }
    const [last] = await deliveries()
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS)
    expect(last).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS })
  })

  it('sends due retries along with the next event', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
    await emit(partner.id, 'ping', { n: 1 })
    await fastForward()

    await emit(partner.id, 'ping', { n: 2 }, { sendDue: true })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect((await deliveries()).map((d) => d.status)).toEqual([
      'delivered',
      'delivered',
    ])
  })

  it('treats a timeout or refused connection as a failure to retry', async () => {
    const { partner } = await setup()
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))

    await emit(partner.id, 'ping', {})

    expect((await deliveries())[0]).toMatchObject({
      status: 'pending',
      lastStatusCode: null,
      lastError: 'Could not connect',
    })
  })

  it('turns an endpoint off when it answers 410 Gone', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValue(new Response(null, { status: 410 }))

    await emit(partner.id, 'ping', {})
    await emit(partner.id, 'ping', {})

    const [endpoint] = await db.select().from(webhookEndpoints)
    expect(endpoint.disabledAt).not.toBeNull()
    // The second event found no live endpoint, so nothing was queued.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await deliveries())[0].status).toBe('failed')
  })

  it('turns an endpoint off after 3 days of failures, and a success resets the streak', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }))
    await emit(partner.id, 'ping', {})
    await db
      .update(webhookEndpoints)
      .set({ failingSince: new Date(Date.now() - DISABLE_AFTER_MS - 60_000) })

    await fastForward()
    await deliverDue()

    const [endpoint] = await db.select().from(webhookEndpoints)
    expect(endpoint.disabledReason).toBe('Every delivery failed for 3 days')

    await db
      .update(webhookEndpoints)
      .set({ disabledAt: null, disabledReason: null, failingSince: new Date() })
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
    await emit(partner.id, 'ping', {})
    const [healthy] = await db.select().from(webhookEndpoints)
    expect(healthy.failingSince).toBeNull()
  })

  it('stops a delivery in flight when another one turned the endpoint off', async () => {
    const { partner } = await setup()
    let answerSecond: (response: Response) => void = () => undefined
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
    await emit(partner.id, 'ping', { n: 1 })
    await emit(partner.id, 'ping', { n: 2 })
    await fastForward()
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 410 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            answerSecond = resolve
          }),
      )

    const run = deliverDue()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    await vi.waitFor(async () => {
      const [endpoint] = await db.select().from(webhookEndpoints)
      expect(endpoint.disabledAt).not.toBeNull()
    })
    answerSecond(new Response(null, { status: 500 }))
    await run

    expect((await deliveries()).map((d) => d.status)).toEqual([
      'failed',
      'failed',
    ])
  })

  it('never sends one delivery twice when two runners overlap', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }))
    await emit(partner.id, 'ping', {})
    await fastForward()
    fetchMock.mockClear()

    await Promise.all([deliverDue(), deliverDue(), deliverDue()])

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not follow redirects', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'https://x' } }),
    )

    await emit(partner.id, 'ping', {})

    expect((await deliveries())[0].status).toBe('pending')
  })

  it('sends a failed delivery again with a fresh set of retries', async () => {
    const { partner } = await setup()
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
    await emit(partner.id, 'ping', {})
    const [failed] = await deliveries()
    await db
      .update(webhookDeliveries)
      .set({ status: 'failed', attempts: MAX_ATTEMPTS })
      .where(eq(webhookDeliveries.id, failed.id))

    const retried = await retryDelivery(partner.id, failed.id)

    expect(retried).toMatchObject({ status: 'delivered', attempts: 1 })
  })

  it('prunes delivery logs after 30 days', async () => {
    const { partner } = await setup()
    await emit(partner.id, 'ping', {})

    expect(await pruneDeliveries(new Date(Date.now() + 29 * 86_400_000))).toBe(
      0,
    )
    expect(await pruneDeliveries(new Date(Date.now() + 31 * 86_400_000))).toBe(
      1,
    )
  })
})

describe('addresses behind a name', () => {
  it('refuses to save a URL whose name points at a private network', async () => {
    const partner = await createPartner({
      slug: 'pos',
      name: 'Test POS',
      contactEmail: 'ops@pos.example.test',
    })
    dns.lookup.mockResolvedValue([{ address: '10.0.0.7', family: 4 }])

    await expect(
      createEndpoint(partner.id, { url: 'https://internal.example.test/hook' }),
    ).rejects.toThrow('That address points to a private network')
  })

  it('saves a URL that does not resolve yet', async () => {
    const partner = await createPartner({
      slug: 'pos',
      name: 'Test POS',
      contactEmail: 'ops@pos.example.test',
    })
    dns.lookup.mockRejectedValue(new Error('ENOTFOUND'))

    await expect(
      createEndpoint(partner.id, { url: 'https://soon.example.test/hook' }),
    ).resolves.toMatchObject({ url: 'https://soon.example.test/hook' })
  })

  it('connects only to the public address it checked', () => {
    const answer =
      (addresses: Array<{ address: string; family: number }>) =>
      (
        _host: string,
        _options: object,
        done: (error: null, found: typeof addresses) => void,
      ) => {
        done(null, addresses)
      }
    const resolveWith = (
      addresses: Array<{ address: string; family: number }>,
    ) => {
      dns.lookupAll.mockImplementation(answer(addresses))
      let result: { error: Error | null; address: unknown } = {
        error: null,
        address: null,
      }
      publicLookup('pos.example.test', { all: false }, (error, address) => {
        result = { error, address }
      })
      return result
    }

    expect(
      resolveWith([
        { address: '93.184.216.34', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ]).error,
    ).toBeInstanceOf(PrivateAddressError)
    const notFound = Object.assign(new Error('ENOTFOUND'), {
      code: 'ENOTFOUND',
    })
    dns.lookupAll.mockImplementation(
      (_host: string, _options: object, done: (error: Error) => void) => {
        done(notFound)
      },
    )
    let failed: Error | null = null
    publicLookup('gone.example.test', { all: false }, (error) => {
      failed = error
    })
    expect(failed).toBe(notFound)

    expect(resolveWith([{ address: '93.184.216.34', family: 4 }])).toEqual({
      error: null,
      address: '93.184.216.34',
    })
  })

  it('records a private address as a failed try', async () => {
    const { partner } = await setup()
    fetchMock.mockRejectedValueOnce(new PrivateAddressError())

    await emit(partner.id, 'ping', {})

    expect((await deliveries())[0]).toMatchObject({
      status: 'pending',
      lastError: 'The address resolves to a private network',
    })
  })
})

describe('endpoint URLs', () => {
  it.each([
    'http://pos.example.test/hook',
    'https://localhost/hook',
    'https://127.0.0.1/hook',
    'https://10.0.0.5/hook',
    'https://192.168.1.2/hook',
    'https://[::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[::ffff:a9fe:a9fe]/hook',
    'https://100.64.0.1/hook',
    'https://169.254.169.254/latest',
    'https://[::]/hook',
    'https://user:pass@pos.example.test/hook',
    'not a url',
  ])('refuses %s', (url) => {
    expect(() => parseEndpointUrl(url)).toThrow(
      /Use a public https:\/\/ address|The URL is not valid/,
    )
  })

  it('accepts a public https address', () => {
    expect(parseEndpointUrl(' https://pos.example.test/hook ')).toBe(
      'https://pos.example.test/hook',
    )
  })
})
