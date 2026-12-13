import { eq, sql } from 'drizzle-orm'
import { inSandbox, db as testDb } from '@/db/partner-context'
import { deliverDue } from '@/server/webhooks'
import {
  createPreview,
  readPreview,
  rotateTestKey,
  submitSample,
  pruneSandboxes,
} from '@/server/playground'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { NextFetchEvent, NextRequest } from 'next/server'

import { encrypt } from '../lib/session'
import { proxy } from '../proxy'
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
const checkout = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/server/billing', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createPartnerCheckout: checkout.create,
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

  it('starts a checkout for a top-up size', async () => {
    checkout.create.mockResolvedValue({ url: 'https://pay.example.test/c1' })

    const started = await api.post('/balance/checkout', { pulses: 500 })
    const odd = await api.post('/balance/checkout', { pulses: 300 })

    expect(await started.json()).toEqual({ url: 'https://pay.example.test/c1' })
    expect(checkout.create).toHaveBeenCalledTimes(1)
    expect(checkout.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: partnerId }),
      500,
    )
    expect(odd.status).toBe(422)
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

describe('widget', () => {
  type Account = {
    code: string
    widget: { key: string | null; sites: Array<string> }
  }
  const putSites = async (sites: unknown, externalId = 'loc-1') =>
    api.put(`/accounts/${externalId}`, { widget_sites: sites })

  it('is off for an account until its sites are listed', async () => {
    const account = (await makeAccount()) as unknown as Account
    expect(account.widget).toEqual({ key: null, sites: [] })
  })

  it('turns on with the sites listed when the account is created', async () => {
    const response = await api.put('/accounts/loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
      widget_sites: ['app.example.test', 'https://staging.example.test/r/x'],
    })
    const account = (await response.json()) as Account
    expect(response.status).toBe(201)
    expect(account.widget.key).toMatch(/^pk_[\w-]{24}$/)
    expect(account.widget.sites).toEqual([
      'https://app.example.test',
      'https://staging.example.test',
    ])
  })

  it('keeps the key when sites change, and when they are cleared', async () => {
    await makeAccount()
    const first = (await (
      await putSites(['app.example.test'])
    ).json()) as Account
    const changed = (await (
      await putSites(['app.example.test', 'other.example.test'])
    ).json()) as Account
    const cleared = (await (await putSites(null)).json()) as Account
    const unrelated = (await (
      await api.put('/accounts/loc-1', { email_alerts: false })
    ).json()) as Account

    expect(first.widget.key).toBeTruthy()
    expect(changed.widget).toEqual({
      key: first.widget.key,
      sites: ['https://app.example.test', 'https://other.example.test'],
    })
    // No sites: nobody may show it, but code already out there keeps its key.
    expect(cleared.widget).toEqual({ key: first.widget.key, sites: [] })
    expect(unrelated.widget).toEqual({ key: first.widget.key, sites: [] })
  })

  it('gives each account its own key', async () => {
    await makeAccount('loc-1', 'linde@example.test')
    await makeAccount('loc-2', 'eiche@example.test')
    const one = (await (
      await putSites(['a.example.test'], 'loc-1')
    ).json()) as Account
    const two = (await (
      await putSites(['a.example.test'], 'loc-2')
    ).json()) as Account
    expect(one.widget.key).not.toBe(two.widget.key)
  })

  it('refuses sites that are not https, wildcards, or too many, changing nothing', async () => {
    await makeAccount()
    for (const sites of [
      ['http://app.example.test'],
      ['*.example.test'],
      ['not a site'],
      Array.from({ length: 11 }, (_, n) => `s${n}.example.test`),
    ]) {
      const response = await putSites(sites)
      expect(response.status).toBe(422)
      expect(await response.json()).toMatchObject({
        error: { code: 'invalid_widget_sites' },
      })
    }
    const account = (await (await api.get('/accounts/loc-1')).json()) as Account
    expect(account.widget).toEqual({ key: null, sites: [] })
  })

  it('refuses a new account with bad sites without creating it', async () => {
    const response = await api.put('/accounts/loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
      widget_sites: ['http://app.example.test'],
    })
    expect(response.status).toBe(422)
    expect((await api.get('/accounts/loc-1')).status).toBe(404)
  })

  it('lets only the listed sites frame the recorder', async () => {
    await makeAccount()
    const account = (await (
      await putSites(['app.example.test', 'staging.example.test'])
    ).json()) as Account
    const response = await proxy(
      new NextRequest(`https://pulse.test/embed/${account.widget.key}`),
      { waitUntil: () => {} } as unknown as NextFetchEvent,
    )
    expect(response.headers.get('content-security-policy')).toBe(
      'frame-ancestors https://app.example.test https://staging.example.test',
    )
  })

  it('takes a dish note from the pool and hands its context back', async () => {
    await creditPartner({ partnerId, pulses: 5, reference: 'INV-1' })
    await makeAccount()
    const account = (await (
      await putSites(['app.example.test'])
    ).json()) as Account

    const response = await ownerPOST(
      new Request('https://pulse.test/api/feedback/submit-text', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: account.code,
          text: 'The fish was cold.',
          widgetKey: account.widget.key,
          context: JSON.stringify({
            page: '/r/linde/table/8/success',
            custom: { rating: 'dish', dish: 'Fish & Chips', dish_id: '42' },
          }),
        }),
      }),
    )
    expect(response.status).toBe(200)

    const list = (await (await api.get('/feedback')).json()) as {
      data: Array<{ channel?: string; context: unknown }>
    }
    expect(list.data).toHaveLength(1)
    expect(list.data[0].context).toMatchObject({
      page: '/r/linde/table/8/success',
      custom: { rating: 'dish', dish: 'Fish & Chips', dish_id: '42' },
    })
    const balance = (await (await api.get('/balance')).json()) as {
      pulses_remaining: number
    }
    expect(balance.pulses_remaining).toBe(4)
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

describe('hosted partner testing', () => {
  it('keeps the same external IDs, payments and events isolated and revokes on reset', async () => {
    const live = key
    const owner = crypto.randomUUID()
    key = await rotateTestKey(owner, false)
    expect(key.startsWith('pk_test_')).toBe(true)
    expect((await api.get('/me')).status).toBe(200)
    expect((await api.post('/balance/checkout', { pulses: 250 })).status).toBe(
      403,
    )
    expect(checkout.create).not.toHaveBeenCalled()
    const path = '/accounts/demo'
    expect(
      (await api.put(path, { name: 'Test 130', email: 'demo@example.com' }))
        .status,
    ).toBe(422)
    const created = await api.put(path, {
      name: 'Test 130',
      email: 'test130@example.test',
    })
    expect(created.status).toBe(201)
    expect((await api.get(path, 'Bearer ' + live)).status).toBe(404)
    const table = await (
      await api.put(path + '/spots/table', { name: 'Table 1' })
    ).json()
    expect(table.feedback_url).toContain('/partners/sample/')
    const url = new URL(table.feedback_url)
    const endpoint = await api.post('/webhooks', {
      url: 'https://pos.example.test/notes',
    })
    expect(endpoint.status).toBe(201)
    const ids = await submitSample(
      url.pathname.split('/').at(-1)!,
      url.searchParams.get('spot'),
      null,
    )
    expect(ids).toHaveLength(1)
    await inSandbox(() => deliverDue({ ids: ids! }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(await (await api.get('/feedback')).json()).toMatchObject({
      data: [{ spot: { external_id: 'table' } }],
    })
    expect(await (await api.get('/me')).json()).toMatchObject({
      pulses_remaining: 99,
    })
    expect(
      await (await api.get('/feedback', 'Bearer ' + live)).json(),
    ).toMatchObject({ data: [] })
    expect(await db.select().from(users)).toHaveLength(0)
    const preview = await createPreview(owner, 'Test 130', 'Table 2')
    const link = new URL(preview.spot.feedback_url)
    const queued = await submitSample(
      link.pathname.split('/').at(-1)!,
      link.searchParams.get('spot'),
      null,
    )
    await inSandbox(() => deliverDue({ ids: queued! }))
    expect((await readPreview(preview.token))?.event).toEqual(
      JSON.parse(fetchMock.mock.calls.at(-1)![1].body),
    )
    const other = await rotateTestKey(crypto.randomUUID(), false)
    expect((await api.get(path, 'Bearer ' + other)).status).toBe(404)
    expect(
      (await api.get('/me', 'Bearer ' + key.replace('pk_test_', 'pk_live_')))
        .status,
    ).toBe(401)
    const old = key
    key = await rotateTestKey(owner, true)
    expect((await api.get('/me', 'Bearer ' + old)).status).toBe(401)
    expect((await api.get(path)).status).toBe(404)
    expect(
      await submitSample(
        url.pathname.split('/').at(-1)!,
        url.searchParams.get('spot'),
        null,
      ),
    ).toBeNull()
  })
  it('previews stay private and sample links cannot overspend', async () => {
    const demo = await createPreview(null, 'Test 130', 'Table 1')
    const url = new URL(demo.spot.feedback_url)
    expect(await readPreview(crypto.randomUUID())).toBeNull()
    expect(await readPreview(demo.token)).toEqual({ event: null })
    const results = await Promise.all(
      Array.from({ length: 7 }, () =>
        submitSample(
          url.pathname.split('/').at(-1)!,
          url.searchParams.get('spot'),
          'Good soup',
        ),
      ),
    )
    expect(results.filter(Boolean)).toHaveLength(5)
    expect(await readPreview(demo.token)).toMatchObject({
      event: {
        type: 'feedback.created',
        data: { feedback: { transcript: 'Good soup' } },
      },
    })
    await inSandbox(async () => {
      await testDb.execute(
        sql`update partners set created_at=now()-interval '1 hour' where id=(select partner_id from users where id=${demo.account.id})`,
      )
    })
    expect(await readPreview(demo.token)).toBeNull()
    await pruneSandboxes()
  })
})
