import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { encrypt } from '../lib/session'
import {
  DELETE,
  GET,
  PATCH,
  POST,
  PUT,
} from '../app/api/partner/v1/[[...slugs]]/route'
import {
  GET as ownerGET,
  POST as ownerPOST,
} from '../app/api/[[...slugs]]/route'
import { resetDatabase } from './support/db'
import { db } from '@/db/index'
import { feedback, users } from '@/db/schema'
import { claimPulse } from '@/server/feedback-submission'
import { createPartner, creditPartner, issueApiKey } from '@/server/partners'

const background = vi.hoisted(() => ({ tasks: [] as Array<() => unknown> }))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: (task: () => unknown) => background.tasks.push(task),
}))
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]),
}))
vi.mock('@/lib/storage/r2', () => ({
  AUDIO_KEY_PREFIX: 'test/',
  uploadAudio: vi.fn().mockResolvedValue(undefined),
  deleteAudio: vi.fn().mockResolvedValue(undefined),
  downloadAudio: vi.fn(),
  getAudioUrl: vi.fn((key: string) =>
    Promise.resolve(`https://r2.test/${key}?signed`),
  ),
}))
vi.mock('@/lib/email/low-pulse', () => ({
  sendLowPulseEmail: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/server/turnstile', () => ({
  passesTurnstile: vi.fn().mockResolvedValue(true),
}))

const base = 'https://pulse.test/api/partner/v1'
const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/server/webhook-transport', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postWebhook: async (
    url: string,
    init: { headers: Record<string, string>; body: string },
  ) => ((await fetchMock(url, init)) as Response).status,
}))

let key: string
let partnerId: string

const call = (
  handler: (request: Request) => Promise<Response> | Response,
  method: string,
  path: string,
  body?: unknown,
  auth: string | null = `Bearer ${key}`,
) =>
  handler(
    new Request(`${base}${path}`, {
      method,
      headers: {
        ...(auth ? { authorization: auth } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  )

const api = {
  get: (path: string, auth?: string | null) =>
    call(GET, 'GET', path, undefined, auth),
  put: (path: string, body: unknown) => call(PUT, 'PUT', path, body),
  post: (path: string, body?: unknown) => call(POST, 'POST', path, body ?? {}),
  patch: (path: string, body: unknown) => call(PATCH, 'PATCH', path, body),
  delete: (path: string) => call(DELETE, 'DELETE', path),
}

const makeAccount = async (
  externalId = 'loc-1',
  email = 'linde@example.test',
) =>
  (await (
    await api.put(`/accounts/${externalId}`, { name: 'Café Linde', email })
  ).json()) as { id: string; code: string }

const addNote = async (userId: string, at: Date) =>
  (
    await db
      .insert(feedback)
      .values({
        userId,
        partnerId,
        source: 'text',
        transcript: 'Cold soup',
        contactEmail: 'guest@example.test',
        createdAt: at,
      })
      .returning({ id: feedback.id })
  )[0].id

beforeEach(async () => {
  await resetDatabase()
  vi.clearAllMocks()
  background.tasks = []
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
  const partner = await createPartner({
    slug: 'pos',
    name: 'Test POS',
    contactEmail: 'ops@pos.example.test',
  })
  partnerId = partner.id
  key = await issueApiKey(partner.id, 'test')
})

describe('auth', () => {
  it('needs a live key and answers in the partner error format', async () => {
    const missing = await api.get('/me', null)
    const wrong = await api.get('/me', 'Bearer pk_live_nope')

    expect(missing.status).toBe(401)
    expect(await missing.json()).toEqual({
      error: {
        code: 'unauthorized',
        message: expect.stringContaining('Bearer'),
      },
    })
    expect(wrong.status).toBe(401)
  })

  it("can't see another partner's accounts", async () => {
    await makeAccount()
    const other = await createPartner({
      slug: 'other',
      name: 'Other',
      contactEmail: 'o@example.test',
    })
    key = await issueApiKey(other.id, 'test')

    expect((await api.get('/accounts/loc-1')).status).toBe(404)
    expect(await (await api.get('/accounts')).json()).toEqual({
      data: [],
      next_cursor: null,
    })
  })
})

describe('the partner', () => {
  it('reads and changes its theme, but not its badge mode', async () => {
    const response = await api.patch('/me', {
      default_question: 'Wie war es?',
      default_accent: 'green',
      default_summary_language: 'de',
      badge_label: 'Test POS',
      badge_url: 'https://pos.example.test',
      badge_mode: 'none',
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      theme: {
        default_question: 'Wie war es?',
        default_accent: 'green',
        default_summary_language: 'de',
      },
      badge: { mode: 'pulse', label: 'Test POS' },
    })
  })

  it('explains a bad accent or link', async () => {
    const accent = await api.patch('/me', { default_accent: 'pink' })
    const link = await api.patch('/me', { badge_url: 'http://x.test' })

    expect(accent.status).toBe(422)
    expect((await accent.json()).error.message).toContain('green')
    expect(link.status).toBe(422)
    expect((await link.json()).error.code).toBe('invalid_url')
  })

  it('shows its balance and credits', async () => {
    await creditPartner({
      partnerId,
      pulses: 500,
      reference: 'INV-1',
      priceCents: 9900,
      currency: 'EUR',
    })

    expect(await (await api.get('/balance')).json()).toMatchObject({
      pulses_remaining: 500,
      credits: [{ pulses: 500, reference: 'INV-1', currency: 'EUR' }],
    })
  })
})

describe('accounts', () => {
  it('creates an account with 201, then updates it with 200', async () => {
    await api.patch('/me', { default_summary_language: 'de' })
    const created = await api.put('/accounts/loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
      branding: { question: 'Wie war das Essen?' },
    })
    const updated = await api.put('/accounts/loc-1', { email_alerts: false })

    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({
      external_id: 'loc-1',
      code: 'cafe-linde',
      feedback_url: 'https://pulse.test/f/cafe-linde',
      summary_language: 'de',
      branding: { question: 'Wie war das Essen?' },
    })
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({ email_alerts: false })
  })

  it('refuses a new account without an email, and an invalid one', async () => {
    const noEmail = await api.put('/accounts/loc-1', { name: 'Linde' })
    const badEmail = await api.put('/accounts/loc-1', {
      name: 'Linde',
      email: 'nope',
    })
    const badId = await api.put('/accounts/has%20space', {
      name: 'Linde',
      email: 'a@example.test',
    })

    expect(noEmail.status).toBe(422)
    expect((await noEmail.json()).error.code).toBe('missing_fields')
    expect(badEmail.status).toBe(422)
    expect((await badEmail.json()).error.code).toBe('invalid_request')
    expect((await badId.json()).error.code).toBe('invalid_external_id')
  })

  it('pages through accounts', async () => {
    for (let i = 1; i <= 3; i++) {
      await makeAccount(`loc-${i}`, `a${i}@example.test`)
    }

    const first = await (await api.get('/accounts?limit=2')).json()
    const second = await (
      await api.get(`/accounts?limit=2&cursor=${first.next_cursor}`)
    ).json()

    expect(first.data).toHaveLength(2)
    expect(second.data).toHaveLength(1)
    expect(second.next_cursor).toBeNull()
  })

  it('deletes an account', async () => {
    const account = await makeAccount()

    expect((await api.delete('/accounts/loc-1')).status).toBe(200)
    expect(
      await db.select().from(users).where(eq(users.id, account.id)),
    ).toHaveLength(0)
  })
})

describe('spots', () => {
  it('syncs tables by external ID and returns their QR links', async () => {
    await makeAccount()
    const created = await api.put('/accounts/loc-1/spots/tbl-6', {
      name: 'Table 6',
    })
    const again = await api.put('/accounts/loc-1/spots/tbl-6', {
      name: 'Table 6 (window)',
    })

    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({
      external_id: 'tbl-6',
      slug: 'table-6',
      feedback_url: 'https://pulse.test/f/cafe-linde?spot=table-6',
    })
    expect(again.status).toBe(200)

    expect((await api.delete('/accounts/loc-1/spots/tbl-6')).status).toBe(200)
    expect((await api.delete('/accounts/loc-1/spots/tbl-6')).status).toBe(404)
    expect(await (await api.get('/accounts/loc-1/spots')).json()).toEqual({
      data: [],
    })
  })
})

describe('feedback', () => {
  it('pages oldest first without skipping notes made in the same millisecond', async () => {
    const account = await makeAccount()
    const at = new Date('2026-12-01T10:00:00Z')
    const ids = [
      await addNote(account.id, at),
      await addNote(account.id, at),
      await addNote(account.id, new Date('2026-12-02T10:00:00Z')),
    ]

    const seen: Array<string> = []
    let cursor: string | null = null
    do {
      const page: { data: Array<{ id: string }>; next_cursor: string | null } =
        await (
          await api.get(`/feedback?limit=1${cursor ? `&cursor=${cursor}` : ''}`)
        ).json()
      seen.push(...page.data.map((note) => note.id))
      cursor = page.next_cursor
    } while (cursor)

    expect(seen.toSorted()).toEqual(ids.toSorted())
    expect(seen).toHaveLength(3)
  })

  it('filters by account and date, and never shows the guest’s reply address', async () => {
    const account = await makeAccount()
    await makeAccount('loc-2', 'b@example.test')
    await addNote(account.id, new Date('2026-11-01T10:00:00Z'))
    const recent = await addNote(account.id, new Date('2026-12-02T10:00:00Z'))

    const page = await (
      await api.get('/feedback?account=loc-1&since=2026-12-01T00:00:00Z')
    ).json()

    expect(page.data.map((note: { id: string }) => note.id)).toEqual([recent])
    expect(JSON.stringify(page)).not.toContain('guest@example.test')
  })

  it('rejects a broken cursor', async () => {
    const response = await api.get('/feedback?cursor=bm9wZQ')

    expect(response.status).toBe(422)
    expect((await response.json()).error.code).toBe('invalid_cursor')
  })

  it('reports pulses each account drew from the pool in a month', async () => {
    await creditPartner({ partnerId, pulses: 10, reference: 'INV-1' })
    const account = await makeAccount()
    await claimPulse(account.code)
    await claimPulse(account.code)
    const month = new Date().toISOString().slice(0, 7)

    expect(await (await api.get(`/usage?month=${month}`)).json()).toMatchObject(
      { total: 2, accounts: [{ external_id: 'loc-1', pulses: 2 }] },
    )
    expect(await (await api.get('/usage?month=2020-01')).json()).toMatchObject({
      total: 0,
      accounts: [],
    })
  })
})

describe('webhooks', () => {
  it('creates an endpoint, shows the secret once, pings it and logs it', async () => {
    const created = await api.post('/webhooks', {
      url: 'https://pos.example.test/hook',
      events: ['feedback.created'],
    })
    const endpoint = await created.json()

    expect(created.status).toBe(201)
    expect(endpoint.secret).toMatch(/^whsec_/)
    expect(
      (await (await api.get('/webhooks')).json()).data[0],
    ).not.toHaveProperty('secret')

    const ping = await api.post(`/webhooks/${endpoint.id}/ping`)
    expect(await ping.json()).toMatchObject({
      event_type: 'ping',
      status: 'delivered',
    })
    expect(
      (await (await api.get('/webhook-deliveries?status=delivered')).json())
        .data,
    ).toHaveLength(1)
  })

  it('refuses unknown events and private addresses', async () => {
    const events = await api.post('/webhooks', {
      url: 'https://pos.example.test/hook',
      events: ['feedback.eaten'],
    })
    const local = await api.post('/webhooks', { url: 'https://localhost/x' })

    expect((await events.json()).error.code).toBe('invalid_events')
    expect((await local.json()).error.code).toBe('invalid_url')
  })

  it('turns an endpoint off and on, and rotates its secret', async () => {
    const endpoint = await (
      await api.post('/webhooks', { url: 'https://pos.example.test/hook' })
    ).json()

    const off = await api.patch(`/webhooks/${endpoint.id}`, { enabled: false })
    expect(await off.json()).toMatchObject({ enabled: false })
    expect((await api.post(`/webhooks/${endpoint.id}/ping`)).status).toBe(404)

    await api.patch(`/webhooks/${endpoint.id}`, { enabled: true })
    const rotated = await (
      await api.post(`/webhooks/${endpoint.id}/rotate-secret`)
    ).json()
    expect(rotated.secret).not.toBe(endpoint.secret)
  })

  it("moves the partner's due retries along on each request", async () => {
    await api.get('/me')

    expect(background.tasks).toHaveLength(1)
  })
})

describe('owner API for a partner account', () => {
  const sessionCookie = async (user: { id: string; email: string }) =>
    `session=${await encrypt({ userId: user.id, email: user.email, expiresAt: new Date(Date.now() + 3600_000) })}`

  it("takes feedback while the partner's pool has pulses", async () => {
    const account = await makeAccount()
    const status = () =>
      ownerGET(
        new Request(`https://pulse.test/api/businesses/${account.code}/status`),
      )

    expect(await (await status()).json()).toMatchObject({ accepting: false })
    await creditPartner({ partnerId, pulses: 10, reference: 'INV-1' })
    expect(await (await status()).json()).toMatchObject({ accepting: true })
  })

  it("won't sell pulses to a partner's account", async () => {
    const account = await makeAccount()
    const response = await ownerPOST(
      new Request('https://pulse.test/api/checkout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: await sessionCookie({
            id: account.id,
            email: 'linde@example.test',
          }),
        },
        body: JSON.stringify({ packId: 'starter' }),
      }),
    )

    expect(response.status).toBe(403)
  })
})
