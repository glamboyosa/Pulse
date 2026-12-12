import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createBusiness, pulsesOf, resetDatabase } from './support/db'
import { db } from '@/db/index'
import {
  feedback,
  partners,
  spots,
  users,
  webhookDeliveries,
} from '@/db/schema'
import { brandingFor, updateBranding } from '@/server/branding'
import {
  analyseFeedback,
  claimPulse,
  recoverFeedback,
  processFeedback,
  submitFeedback,
  submitTypedFeedback,
} from '@/server/feedback-submission'
import {
  createPartner,
  creditPartner,
  issueApiKey,
  partnerForAuthorization,
  partnerUsage,
  putAccount,
  putSpot,
  revokeApiKey,
  setBadge,
} from '@/server/partners'
import { createEndpoint } from '@/server/webhooks'
import { deleteAccount, deleteFeedback } from '@/server/account-data'

const storage = vi.hoisted(() => ({ uploadAudio: vi.fn() }))
vi.mock('@/lib/storage/r2', () => ({
  AUDIO_KEY_PREFIX: 'test/',
  uploadAudio: storage.uploadAudio,
  deleteAudio: vi.fn().mockResolvedValue(undefined),
  downloadAudio: vi.fn(),
  getAudioUrl: vi.fn(),
}))
vi.mock('@/lib/ai/elevenlabs', () => ({
  transcribeAudioWithElevenLabs: vi.fn(),
}))
vi.mock('@/lib/ai/text-analysis', () => ({
  analyseTranscript: vi.fn().mockResolvedValue({
    sentiment: 'negative',
    customerName: null,
    language: 'German',
    translation: 'The soup was cold.',
    summary: 'Cold soup.',
    themes: ['food'],
    likes: [],
    dislikes: ['cold soup'],
  }),
}))
const emails = vi.hoisted(() => ({
  received: vi.fn(),
  low: vi.fn(),
  partnerLow: vi.fn(),
}))
vi.mock('@/lib/email/feedback-received', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendFeedbackReceivedEmail: emails.received,
}))
vi.mock('@/lib/email/low-pulse', () => ({ sendLowPulseEmail: emails.low }))
vi.mock('@/lib/email/partner-low-pulse', () => ({
  sendPartnerLowPulseEmail: emails.partnerLow,
}))
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]),
}))

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/server/webhook-transport', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postWebhook: async (
    url: string,
    init: { headers: Record<string, string>; body: string },
  ) => ((await fetchMock(url, init)) as Response).status,
}))

const poolOf = async (partnerId: string) =>
  (
    await db
      .select({ pulses: partners.pulsesRemaining })
      .from(partners)
      .where(eq(partners.id, partnerId))
  )[0].pulses

const makePartner = async (pulses = 0) => {
  const partner = await createPartner({
    slug: `pos-${crypto.randomUUID().slice(0, 6)}`,
    name: 'Test POS',
    contactEmail: 'ops@pos.example.test',
  })
  if (pulses > 0) {
    await creditPartner({
      partnerId: partner.id,
      pulses,
      reference: `INV-${crypto.randomUUID()}`,
    })
  }
  return (
    await db.select().from(partners).where(eq(partners.id, partner.id))
  )[0]
}

beforeEach(async () => {
  await resetDatabase()
  vi.clearAllMocks()
  emails.received.mockResolvedValue(undefined)
  emails.low.mockResolvedValue(undefined)
  emails.partnerLow.mockResolvedValue(undefined)
  storage.uploadAudio.mockResolvedValue(undefined)
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
})

describe('partner pulse pool', () => {
  it('leaves an ordinary account with no pulses unable to take feedback', async () => {
    await makePartner(100)
    const owner = await createBusiness({ pulsesRemaining: 0 })

    expect(await claimPulse(owner.uniqueCode!)).toBeNull()
  })

  it("draws a partner's account from the partner's pool", async () => {
    const partner = await makePartner(10)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })

    const claimed = await claimPulse(account.uniqueCode!)

    expect(claimed).toMatchObject({ partnerId: partner.id, pulsesRemaining: 9 })
    expect(await poolOf(partner.id)).toBe(9)
    expect(await pulsesOf(account.id)).toBe(0)
  })

  it('spends an account’s own pulses before the pool', async () => {
    const partner = await makePartner(10)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    await db.execute(
      sql`update users set pulses_remaining = 1 where id = ${account.id}`,
    )

    expect(await claimPulse(account.uniqueCode!)).toMatchObject({
      partnerId: null,
    })
    expect(await claimPulse(account.uniqueCode!)).toMatchObject({
      partnerId: partner.id,
    })
    expect(await poolOf(partner.id)).toBe(9)
  })

  it('lets only one of two submissions spend the last pooled pulse', async () => {
    const partner = await makePartner(1)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    const other = await putAccount(partner, 'loc-2', {
      name: 'Bar Linde',
      email: 'bar@example.test',
    })

    const results = await Promise.all([
      claimPulse(account.uniqueCode!),
      claimPulse(other.account.uniqueCode!),
    ])

    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await poolOf(partner.id)).toBe(0)
  })

  it('records which partner paid for a note, and gives the pulse back to the pool if storing fails', async () => {
    const partner = await makePartner(5)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })

    const { feedbackId } = await submitTypedFeedback({
      code: account.uniqueCode!,
      text: 'The soup was cold.',
      customerName: null,
    })
    const [stored] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(stored.partnerId).toBe(partner.id)
    expect(await poolOf(partner.id)).toBe(4)

    storage.uploadAudio.mockRejectedValueOnce(new Error('R2 down'))
    await expect(
      submitFeedback({
        code: account.uniqueCode!,
        audio: new Blob([new Uint8Array(64)], { type: 'audio/mp4' }),
        durationSeconds: 5,
        customerName: null,
      }),
    ).rejects.toThrow('R2 down')
    expect(await poolOf(partner.id)).toBe(4)
  })

  it('credits an invoice reference only once', async () => {
    const partner = await makePartner()
    const credit = () =>
      creditPartner({ partnerId: partner.id, pulses: 500, reference: 'INV-1' })

    expect(await credit()).toBe(true)
    expect(await credit()).toBe(false)
    expect(await poolOf(partner.id)).toBe(500)
  })
})

describe('processFeedback for a partner account', () => {
  const submit = async (code: string) => {
    const result = await submitTypedFeedback({
      code,
      text: 'Die Suppe war kalt.',
      customerName: null,
    })
    await processFeedback(result.feedbackId, { typed: true })
    return result.feedbackId
  }

  it('queues creation atomically even if the first worker never starts', async () => {
    const partner = await makePartner(10)
    const { account } = await putAccount(partner, 'demo-130', {
      name: 'Test Cafe 130',
      email: 'demo130@example.test',
    })
    await createEndpoint(partner.id, {
      url: 'https://pos.example.test/hook',
      events: ['feedback.created'],
    })
    const result = await submitTypedFeedback({
      code: account.uniqueCode!,
      text: 'The soup was cold.',
      customerName: null,
    })
    await db
      .update(feedback)
      .set({ analysisStartedAt: new Date(0) })
      .where(eq(feedback.id, result.feedbackId))
    await recoverFeedback()
    await processFeedback(result.feedbackId, { typed: true })
    expect(await poolOf(partner.id)).toBe(9)
    expect(await db.select().from(webhookDeliveries)).toMatchObject([
      { eventType: 'feedback.created', status: 'delivered' },
    ])
    const next = await submitTypedFeedback({
      code: account.uniqueCode!,
      text: 'The soup was hot.',
      customerName: null,
    })
    await analyseFeedback(next.feedbackId, { typed: true })
    const [pending] = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.feedbackId, next.feedbackId))
    expect(pending).toMatchObject({
      eventType: 'feedback.created',
      status: 'pending',
    })
  })

  it('sends a signed feedback.created webhook with the analysis and spot', async () => {
    const partner = await makePartner(100)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    const { spot } = await putSpot(account.id, 'table-6', 'Table 6')
    await createEndpoint(partner.id, { url: 'https://pos.example.test/hook' })

    const result = await submitTypedFeedback({
      code: account.uniqueCode!,
      text: 'Die Suppe war kalt.',
      customerName: null,
      spot: spot.slug,
    })
    await processFeedback(result.feedbackId, { typed: true })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://pos.example.test/hook')
    const body = JSON.parse(init.body as string)
    expect(body).toMatchObject({
      type: 'feedback.created',
      data: {
        feedback: {
          id: result.feedbackId,
          account: { id: account.id, external_id: 'loc-1' },
          spot: { external_id: 'table-6', name: 'Table 6' },
          status: 'ready',
          summary: 'Cold soup.',
          translation: 'The soup was cold.',
          likes: [],
          dislikes: ['cold soup'],
        },
      },
    })
    expect(body.data.feedback).not.toHaveProperty('contact_email')
    const [delivery] = await db.select().from(webhookDeliveries)
    expect(delivery).toMatchObject({ status: 'delivered', attempts: 1 })
  })

  it("skips the owner's email when the partner turned alerts off", async () => {
    const partner = await makePartner(100)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
      email_alerts: false,
    })

    await submit(account.uniqueCode!)

    expect(emails.received).not.toHaveBeenCalled()
  })

  it('persists the empty pool event before sending notifications', async () => {
    const partner = await makePartner(1)
    const { account } = await putAccount(partner, 'demo-130', {
      name: 'Test Cafe 130',
      email: 'demo130@example.test',
    })
    await createEndpoint(partner.id, {
      url: 'https://pos.example.test/hook',
      events: ['pulses.low'],
    })
    const { feedbackId } = await submitTypedFeedback({
      code: account.uniqueCode!,
      text: 'The soup was cold.',
      customerName: null,
    })
    await analyseFeedback(feedbackId, { typed: true })
    await analyseFeedback(feedbackId, { typed: true })
    expect(await db.select().from(webhookDeliveries)).toMatchObject([
      { eventType: 'pulses.low', status: 'pending' },
    ])
    expect(emails.partnerLow).not.toHaveBeenCalled()
  })

  it('emails the partner and sends pulses.low when the pool reaches its mark', async () => {
    const partner = await makePartner(51)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    await createEndpoint(partner.id, {
      url: 'https://pos.example.test/hook',
      events: ['pulses.low'],
    })

    await submit(account.uniqueCode!)

    expect(emails.partnerLow).toHaveBeenCalledWith({
      to: 'ops@pos.example.test',
      partnerName: 'Test POS',
      pulsesRemaining: 50,
      topUpUrl: expect.stringMatching(/\/partner#buy$/),
    })
    expect(emails.low).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      type: 'pulses.low',
      data: {
        pulses_remaining: 50,
        low_balance_at: 50,
        top_up_url: expect.stringMatching(/\/partner#buy$/),
      },
    })
  })

  it("doesn't tell a partner's owner to buy pulses while spending ones they bought before", async () => {
    const partner = await makePartner(100)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    await db
      .update(users)
      .set({ pulsesRemaining: 10 })
      .where(eq(users.id, account.id))

    await submit(account.uniqueCode!)

    expect(await pulsesOf(account.id)).toBe(9)
    expect(emails.low).not.toHaveBeenCalled()
  })

  it("keeps a month's usage when its notes and account are deleted", async () => {
    const partner = await makePartner(100)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    const first = await submit(account.uniqueCode!)
    await submit(account.uniqueCode!)
    const month = new Date().toISOString().slice(0, 7)

    await deleteFeedback(account.id, first)
    await deleteAccount(account.id)

    expect(await partnerUsage(partner.id, month)).toMatchObject({
      total: 2,
      accounts: [{ external_id: 'loc-1', name: 'Café Linde', pulses: 2 }],
    })
  })

  it('sends nothing for an ordinary account', async () => {
    const partner = await makePartner(100)
    await createEndpoint(partner.id, { url: 'https://pos.example.test/hook' })
    const owner = await createBusiness()

    await submit(owner.uniqueCode!)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(await db.select().from(webhookDeliveries)).toHaveLength(0)
  })

  it('drops logged payloads and sends feedback.deleted when a note is deleted', async () => {
    const partner = await makePartner(100)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    await createEndpoint(partner.id, { url: 'https://pos.example.test/hook' })
    const feedbackId = await submit(account.uniqueCode!)

    expect(await deleteFeedback(account.id, feedbackId)).toBe(true)

    const rows = await db.select().from(webhookDeliveries)
    expect(rows.map((row) => row.eventType)).toEqual(['feedback.deleted'])
    expect(rows[0].payload).toMatchObject({
      data: { feedback: { id: feedbackId, account: { external_id: 'loc-1' } } },
    })
  })

  it('sends account.deleted and keeps no transcripts when an account goes', async () => {
    const partner = await makePartner(100)
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })
    await createEndpoint(partner.id, { url: 'https://pos.example.test/hook' })
    await submit(account.uniqueCode!)

    await deleteAccount(account.id)

    const rows = await db.select().from(webhookDeliveries)
    expect(rows.map((row) => row.eventType)).toEqual(['account.deleted'])
  })
})

describe('accounts and spots', () => {
  it('makes an account once per external ID and updates it after', async () => {
    const partner = await makePartner()
    const first = await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'Linde@Example.test',
    })
    const second = await putAccount(partner, 'loc-1', {
      name: 'Café Linde Mitte',
      summary_language: 'de',
    })

    expect(first.created).toBe(true)
    expect(first.account).toMatchObject({
      email: 'linde@example.test',
      uniqueCode: 'cafe-linde',
      pulsesRemaining: 0,
      isVerified: true,
    })
    expect(second.created).toBe(false)
    expect(second.account).toMatchObject({
      id: first.account.id,
      businessName: 'Café Linde Mitte',
      summaryLanguage: 'de',
      uniqueCode: 'cafe-linde',
    })
  })

  it('refuses an email that already has an account, and a changed email', async () => {
    const partner = await makePartner()
    await createBusiness({ email: 'taken@example.test' })
    await putAccount(partner, 'loc-1', {
      name: 'Café Linde',
      email: 'linde@example.test',
    })

    await expect(
      putAccount(partner, 'loc-2', {
        name: 'Other',
        email: 'taken@example.test',
      }),
    ).rejects.toMatchObject({ code: 'email_in_use', status: 409 })
    await expect(
      putAccount(partner, 'loc-1', { email: 'new@example.test' }),
    ).rejects.toMatchObject({ code: 'email_cannot_change' })
  })

  it('gives a second account with the same name its own code', async () => {
    const partner = await makePartner()
    await putAccount(partner, 'loc-1', {
      name: 'Linde',
      email: 'a@example.test',
    })
    const { account } = await putAccount(partner, 'loc-2', {
      name: 'Linde',
      email: 'b@example.test',
    })

    expect(account.uniqueCode).toBe('linde-2')
  })

  it('keeps a spot’s slug on rename and brings back an archived one', async () => {
    const partner = await makePartner()
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Linde',
      email: 'a@example.test',
    })
    const created = await putSpot(account.id, 'tbl-6', 'Table 6')
    await db
      .update(spots)
      .set({ archivedAt: new Date() })
      .where(eq(spots.id, created.spot.id))

    const renamed = await putSpot(account.id, 'tbl-6', 'Window table')

    expect(created.created).toBe(true)
    expect(renamed).toMatchObject({
      created: false,
      spot: {
        id: created.spot.id,
        name: 'Window table',
        slug: 'table-6',
        archivedAt: null,
      },
    })
  })

  it('makes one spot when two requests for the same table race', async () => {
    const partner = await makePartner()
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Linde',
      email: 'a@example.test',
    })

    await Promise.all([
      putSpot(account.id, 'tbl-6', 'Table 6'),
      putSpot(account.id, 'tbl-6', 'Table 6'),
    ])

    expect(
      await db.select().from(spots).where(eq(spots.userId, account.id)),
    ).toHaveLength(1)
  })
})

describe('theme and badge', () => {
  it("fills in what the account hasn't set from the partner, and the account wins", async () => {
    const partner = await makePartner()
    await db
      .update(partners)
      .set({
        defaultQuestion: 'Wie war es?',
        defaultAccent: 'green',
        defaultThankYouMessage: 'Danke!',
        badgeMode: 'cobrand',
        badgeLabel: 'Test POS',
        badgeUrl: 'https://pos.example.test',
      })
      .where(eq(partners.id, partner.id))
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Linde',
      email: 'a@example.test',
      branding: { accent: 'blue' },
    })

    expect(await brandingFor(account.uniqueCode!)).toMatchObject({
      question: 'Wie war es?',
      accent: '#2563eb',
      thankYouMessage: 'Danke!',
      badge: {
        mode: 'cobrand',
        label: 'Test POS',
        url: 'https://pos.example.test',
      },
    })
  })

  it("keeps following the partner's accent when the owner saves settings without changing it", async () => {
    const partner = await makePartner()
    await db
      .update(partners)
      .set({ defaultAccent: 'green' })
      .where(eq(partners.id, partner.id))
    const { account } = await putAccount(partner, 'loc-1', {
      name: 'Linde',
      email: 'a@example.test',
    })
    const settings = {
      feedbackQuestion: 'Wie war es?',
      googleReviewUrl: '',
      thankYouMessage: '',
    }

    await updateBranding(account.id, { ...settings, accentColor: 'green' })
    await db
      .update(partners)
      .set({ defaultAccent: 'blue' })
      .where(eq(partners.id, partner.id))
    expect((await brandingFor(account.uniqueCode!))?.accent).toBe('#2563eb')

    await updateBranding(account.id, { ...settings, accentColor: 'black' })
    await db
      .update(partners)
      .set({ defaultAccent: 'green' })
      .where(eq(partners.id, partner.id))
    // An accent the owner picked stays theirs.
    expect((await brandingFor(account.uniqueCode!))?.accent).toBe('#111111')
  })

  it('shows the Pulse badge for an ordinary account', async () => {
    const owner = await createBusiness()

    expect((await brandingFor(owner.uniqueCode!))?.badge.mode).toBe('pulse')
  })

  it('needs a privacy link before the badge can be turned off', async () => {
    const partner = await makePartner()

    await expect(setBadge(partner.id, 'none')).rejects.toThrow('privacy')
    await setBadge(partner.id, 'none', 'https://pos.example.test/privacy')
  })
})

describe('API keys', () => {
  it('finds the partner by a live key only', async () => {
    const partner = await makePartner()
    const key = await issueApiKey(partner.id, 'server')

    expect((await partnerForAuthorization(`Bearer ${key}`))?.id).toBe(
      partner.id,
    )
    expect(await partnerForAuthorization(key)).toBeNull()
    expect(await partnerForAuthorization(`Bearer ${key}x`)).toBeNull()

    await revokeApiKey(partner.id, key.slice(0, 14))
    expect(await partnerForAuthorization(`Bearer ${key}`)).toBeNull()
  })
})
