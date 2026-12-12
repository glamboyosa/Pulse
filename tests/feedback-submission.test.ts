import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GET as recover } from '../app/api/cron/feedback/route'
import { createBusiness, pulsesOf, resetDatabase } from './support/db'
import { db } from '@/db/index'
import { feedback, users } from '@/db/schema'
import {
  MAX_ANALYSIS_RETRIES,
  MAX_AUDIO_BYTES,
  SubmissionError,
  analyseFeedback,
  claimPulse,
  processFeedback,
  retryAnalysis,
  retryStuckAnalyses,
  submitFeedback,
  submitTypedFeedback,
} from '@/server/feedback-submission'

const storage = vi.hoisted(() => ({
  uploadAudio: vi.fn(),
  deleteAudio: vi.fn(),
  downloadAudio: vi.fn(),
}))
vi.mock('@/lib/storage/r2', () => ({ ...storage, AUDIO_KEY_PREFIX: 'test/' }))

const ai = vi.hoisted(() => ({
  transcribe: vi.fn(),
  analyse: vi.fn(),
}))
vi.mock('@/lib/ai/elevenlabs', () => ({
  transcribeAudioWithElevenLabs: ai.transcribe,
}))
vi.mock('@/lib/ai/text-analysis', () => ({
  analyseTranscript: ai.analyse,
}))

const emails = vi.hoisted(() => ({ received: vi.fn(), low: vi.fn() }))
vi.mock('@/lib/email/feedback-received', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendFeedbackReceivedEmail: emails.received,
}))
vi.mock('@/lib/email/low-pulse', () => ({ sendLowPulseEmail: emails.low }))

const recording = (type = 'audio/mp4', bytes = 1024) =>
  new Blob([new Uint8Array(bytes)], { type })

beforeEach(async () => {
  await resetDatabase()
  vi.clearAllMocks()
  storage.uploadAudio.mockResolvedValue(undefined)
  storage.deleteAudio.mockResolvedValue(undefined)
  ai.transcribe.mockResolvedValue('Hi, I am Sam. The coffee was great.')
  ai.analyse.mockResolvedValue({
    sentiment: 'positive',
    customerName: 'Sam',
    language: 'English',
    translation: null,
    summary: 'Sam loved the coffee.',
    themes: ['food quality'],
  })
  emails.received.mockResolvedValue(undefined)
  emails.low.mockResolvedValue(undefined)
})

describe('claimPulse', () => {
  it('refuses a business with no pulses left', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    expect(await claimPulse(owner.uniqueCode!)).toBeNull()
    expect(await pulsesOf(owner.id)).toBe(0)
  })

  it('never spends more pulses than the business has, even all at once', async () => {
    const owner = await createBusiness({ pulsesRemaining: 3 })
    const claims = await Promise.all(
      Array.from({ length: 12 }, () => claimPulse(owner.uniqueCode!)),
    )
    expect(claims.filter(Boolean)).toHaveLength(3)
    expect(await pulsesOf(owner.id)).toBe(0)
  })

  it('refuses an unknown code', async () => {
    expect(await claimPulse('no-such-business')).toBeNull()
  })
})

describe('submitFeedback', () => {
  it('stores the recording under a server-made id and spends one pulse', async () => {
    const owner = await createBusiness({ pulsesRemaining: 5 })
    const { feedbackId } = await submitFeedback({
      code: owner.uniqueCode!,
      audio: recording('audio/mp4;codecs=mp4a.40.2'),
      durationSeconds: 14.6,
      customerName: 'Ada',
    })

    expect(await pulsesOf(owner.id)).toBe(4)
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row).toMatchObject({
      userId: owner.id,
      customerName: 'Ada',
      duration: 15,
      status: 'processing',
    })
    expect(row.audioKey).toBe(`test/feedback/${owner.id}/${feedbackId}.m4a`)
    expect(storage.uploadAudio).toHaveBeenCalledWith(
      row.audioKey,
      expect.any(Buffer),
      'audio/mp4',
    )
  })

  it('keeps the work to process when the commit reply is lost', async () => {
    const owner = await createBusiness()
    const transaction = db.transaction.bind(db)
    const reply = vi
      .spyOn(db, 'transaction')
      .mockImplementationOnce(async (run) => {
        await transaction(run)
        throw new Error('Connection lost after commit')
      })
    try {
      const result = await submitFeedback({
        code: owner.uniqueCode!,
        submissionId: crypto.randomUUID(),
        audio: recording(),
        durationSeconds: 1,
        customerName: null,
      })
      expect(result).toMatchObject({
        business: { id: owner.id },
        audio: { type: 'audio/mp4' },
      })
      expect(storage.deleteAudio).not.toHaveBeenCalled()
      expect(await pulsesOf(owner.id)).toBe(4)
    } finally {
      reply.mockRestore()
    }
  })

  it('caps the stored duration at two minutes', async () => {
    const owner = await createBusiness()
    const { feedbackId } = await submitFeedback({
      code: owner.uniqueCode!,
      audio: recording(),
      durationSeconds: 9999,
      customerName: null,
    })
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row.duration).toBe(120)
  })

  it.each([
    ['an unsupported type', recording('video/quicktime'), 415],
    ['an empty file', recording('audio/webm', 0), 400],
    ['an oversized file', recording('audio/webm', MAX_AUDIO_BYTES + 1), 413],
  ])('rejects %s without spending a pulse', async (_, audio, status) => {
    const owner = await createBusiness({ pulsesRemaining: 5 })
    const error = await submitFeedback({
      code: owner.uniqueCode!,
      audio,
      durationSeconds: 5,
      customerName: null,
    }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SubmissionError)
    expect((error as SubmissionError).status).toBe(status)
    expect(await pulsesOf(owner.id)).toBe(5)
  })

  it('refuses with 402 when the business is out of pulses', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const error = await submitFeedback({
      code: owner.uniqueCode!,
      audio: recording(),
      durationSeconds: 5,
      customerName: null,
    }).catch((e: unknown) => e)
    expect((error as SubmissionError).status).toBe(402)
    expect(storage.uploadAudio).not.toHaveBeenCalled()
  })

  it('gives the pulse back and stores nothing if the upload fails', async () => {
    const owner = await createBusiness({ pulsesRemaining: 5 })
    storage.uploadAudio.mockRejectedValueOnce(new Error('R2 down'))
    await expect(
      submitFeedback({
        code: owner.uniqueCode!,
        audio: recording(),
        durationSeconds: 5,
        customerName: null,
      }),
    ).rejects.toThrow('R2 down')
    expect(await pulsesOf(owner.id)).toBe(5)
    expect(await db.select().from(feedback)).toHaveLength(0)
  })
})

describe('processing', () => {
  const submitted = async (pulses = 5) => {
    const owner = await createBusiness({ pulsesRemaining: pulses })
    const result = await submitFeedback({
      code: owner.uniqueCode!,
      audio: recording(),
      durationSeconds: 8,
      loudness: [-22, -14],
      customerName: null,
    })
    if (!('business' in result)) throw new Error('Unexpected replay')
    return { owner, feedbackId: result.feedbackId }
  }
  const audio = { buffer: Buffer.from('x'), type: 'audio/mp4' }

  it('makes speech readable before analysis and reuses it after interruption', async () => {
    const { feedbackId } = await submitted()
    let intermediate
    ai.analyse.mockImplementationOnce(async () => {
      const [row] = await db
        .select()
        .from(feedback)
        .where(eq(feedback.id, feedbackId))
      intermediate = row
      return null
    })
    await analyseFeedback(feedbackId, { audio })
    expect(intermediate).toMatchObject({
      transcript: 'Hi, I am Sam. The coffee was great.',
      status: 'processing',
      summary: null,
    })
    await db
      .update(feedback)
      .set({ status: 'processing', analysisStartedAt: new Date(0) })
      .where(eq(feedback.id, feedbackId))
    await retryAnalysis(feedbackId)
    expect(storage.downloadAudio).not.toHaveBeenCalled()
    expect(ai.transcribe).toHaveBeenCalledTimes(1)
    expect(ai.analyse).toHaveBeenCalledTimes(2)
    const [saved] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(saved).toMatchObject({
      status: 'ready',
      summary: 'Sam loved the coffee.',
    })
  })

  it('saves the transcript and its analysis, then emails the owner', async () => {
    const { owner, feedbackId } = await submitted()
    await processFeedback(feedbackId, { audio })

    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row).toMatchObject({
      transcript: 'Hi, I am Sam. The coffee was great.',
      sentiment: 'positive',
      customerName: 'Sam',
      summary: 'Sam loved the coffee.',
      themes: ['food quality'],
      translation: null,
      status: 'ready',
    })
    expect(emails.received).toHaveBeenCalledWith(
      expect.objectContaining({
        to: owner.email,
        sentiment: 'positive',
        summary: 'Sam loved the coffee.',
        language: null,
      }),
    )
  })

  it('emails the English translation of feedback in another language', async () => {
    const { feedbackId } = await submitted()
    ai.transcribe.mockResolvedValueOnce('Le service était trop lent.')
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'negative',
      customerName: null,
      language: 'French',
      translation: 'The service was too slow.',
      summary: 'Service was too slow.',
      themes: ['wait time'],
    })
    await processFeedback(feedbackId, { audio })

    expect(ai.analyse).toHaveBeenCalledWith('Le service était trop lent.', 'en')
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row).toMatchObject({
      transcript: 'Le service était trop lent.',
      language: 'French',
      translation: 'The service was too slow.',
      translationLanguage: 'en',
    })
    expect(emails.received).toHaveBeenCalledWith(
      expect.objectContaining({
        sentiment: 'negative',
        transcript: 'The service was too slow.',
        language: 'French',
      }),
    )
  })

  it("translates into a German owner's language, whatever the customer spoke", async () => {
    const { owner, feedbackId } = await submitted()
    await db
      .update(users)
      .set({ summaryLanguage: 'de' })
      .where(eq(users.id, owner.id))
    ai.transcribe.mockResolvedValueOnce('The service was too slow.')
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'negative',
      customerName: null,
      language: 'English',
      translation: 'Der Service war zu langsam.',
      summary: 'Der Service war zu langsam.',
      themes: ['Wartezeit'],
    })
    await processFeedback(feedbackId, { audio })

    expect(ai.analyse).toHaveBeenCalledWith('The service was too slow.', 'de')
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row).toMatchObject({
      language: 'English',
      translation: 'Der Service war zu langsam.',
      translationLanguage: 'de',
      themes: ['wartezeit'],
    })
    expect(emails.received).toHaveBeenCalledWith(
      expect.objectContaining({
        transcript: 'Der Service war zu langsam.',
        summary: 'Der Service war zu langsam.',
        language: 'English',
      }),
    )
  })

  it("keeps a German speaker's own words for a German owner", async () => {
    const { owner, feedbackId } = await submitted()
    await db
      .update(users)
      .set({ summaryLanguage: 'de' })
      .where(eq(users.id, owner.id))
    ai.transcribe.mockResolvedValueOnce('Der Kaffee war super.')
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'positive',
      customerName: null,
      language: 'German',
      translation: 'Der Kaffee war wirklich super.',
      summary: 'Der Kaffee war super.',
      themes: ['essensqualität'],
    })
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(saved).toMatchObject({
      transcript: 'Der Kaffee war super.',
      translation: null,
      translationLanguage: 'de',
    })
  })

  it("translates a language whose name starts with the owner's, such as Malayalam for a Malay owner", async () => {
    const { owner, feedbackId } = await submitted()
    await db
      .update(users)
      .set({ summaryLanguage: 'ms' })
      .where(eq(users.id, owner.id))
    ai.transcribe.mockResolvedValueOnce('ഭക്ഷണം നല്ലതായിരുന്നു.')
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'positive',
      customerName: null,
      language: 'Malayalam',
      translation: 'Makanan itu sedap.',
      summary: 'Pelanggan suka makanan.',
      themes: ['kualiti makanan'],
    })
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(ai.analyse).toHaveBeenCalledWith('ഭക്ഷണം നല്ലതായിരുന്നു.', 'ms')
    expect(saved).toMatchObject({
      language: 'Malayalam',
      translation: 'Makanan itu sedap.',
      translationLanguage: 'ms',
    })
  })

  it("lowercases a Turkish owner's themes with Turkish rules", async () => {
    const { owner, feedbackId } = await submitted()
    await db
      .update(users)
      .set({ summaryLanguage: 'tr' })
      .where(eq(users.id, owner.id))
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'positive',
      customerName: null,
      language: 'English',
      translation: 'Kahve harikaydı.',
      summary: 'Müşteri kahveyi sevdi.',
      themes: ['İkram', 'ikram'],
    })
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(saved?.themes).toEqual(['ikram'])
  })

  it('keeps the transcript when analysis fails', async () => {
    const { feedbackId } = await submitted()
    ai.analyse.mockRejectedValueOnce(new Error('LLM down'))
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(saved).toMatchObject({
      transcript: 'Hi, I am Sam. The coffee was great.',
      sentiment: null,
      summary: null,
      translation: null,
      language: null,
      themes: [],
      status: 'ready',
    })
  })

  it('keeps a translation of Pidgin, which speech-to-text hears as English', async () => {
    const { feedbackId } = await submitted()
    ai.transcribe.mockResolvedValueOnce(
      'Abeg, una food sweet but the place hot.',
    )
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'negative',
      customerName: null,
      language: 'Nigerian Pidgin',
      translation: 'Please, your food is tasty but the place is hot.',
      summary: 'Food is good but the room is too hot.',
      themes: ['atmosphere'],
    })
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(saved).toMatchObject({
      language: 'Nigerian Pidgin',
      translation: 'Please, your food is tasty but the place is hot.',
    })
  })

  it("keeps an English speaker's own words, and tidies the themes", async () => {
    const { feedbackId } = await submitted()
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'positive',
      customerName: 'Sam',
      language: 'English (US)',
      translation: 'I am Sam; the coffee was great.',
      summary: 'Sam loved the coffee.',
      themes: [
        'Service',
        'service ',
        'price',
        'food quality',
        'atmosphere',
        'wait time',
      ],
    })
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(saved).toMatchObject({
      translation: null,
      themes: ['service', 'price', 'food quality', 'atmosphere'],
    })
  })

  it('keeps what the guest liked and disliked, tidied', async () => {
    const { feedbackId } = await submitted()
    ai.analyse.mockResolvedValueOnce({
      sentiment: 'negative',
      customerName: null,
      language: 'English',
      translation: null,
      summary: 'Good jollof, slow bill.',
      themes: ['food quality', 'wait time'],
      likes: ['jollof rice ', 'jollof rice', ''],
      dislikes: [
        'small portion',
        'slow bill',
        'loud music',
        'cold room',
        'price',
        'parking',
      ],
    })
    const saved = await analyseFeedback(feedbackId, { audio })
    expect(saved).toMatchObject({
      likes: ['jollof rice'],
      dislikes: [
        'small portion',
        'slow bill',
        'loud music',
        'cold room',
        'price',
      ],
    })
  })

  const sweep = () =>
    recover(
      new Request('https://pulse.test/api/cron/feedback', {
        headers: { authorization: 'Bearer test-cron-secret' },
      }),
    )

  it('recovers interrupted work without a page visit or duplicate spend', async () => {
    expect(
      (await recover(new Request('https://pulse.test/api/cron/feedback')))
        .status,
    ).toBe(401)
    const { owner, feedbackId } = await submitted(5)
    await db
      .update(feedback)
      .set({ analysisStartedAt: new Date(0) })
      .where(eq(feedback.id, feedbackId))
    storage.downloadAudio.mockResolvedValue(audio)
    await Promise.all([sweep(), sweep()])
    expect(storage.downloadAudio).toHaveBeenCalledTimes(1)
    expect(ai.transcribe).toHaveBeenCalledWith(
      audio.buffer,
      audio.type,
      [-22, -14],
    )
    expect(emails.low).toHaveBeenCalledTimes(1)
    expect(emails.received).toHaveBeenCalledTimes(1)
    expect(await pulsesOf(owner.id)).toBe(4)
    const [saved] = await db.select().from(feedback)
    expect(saved).toMatchObject({
      status: 'ready',
      creationPending: false,
      analysisAttempts: 1,
    })
  })

  it('finalizes expired and exhausted recordings without blocking later jobs', async () => {
    const { feedbackId } = await submitted()
    await db
      .update(feedback)
      .set({ analysisStartedAt: new Date(0), audioKey: null })
      .where(eq(feedback.id, feedbackId))
    const other = await submitted()
    await db
      .update(feedback)
      .set({ analysisStartedAt: new Date(0), analysisAttempts: 2 })
      .where(eq(feedback.id, other.feedbackId))
    storage.downloadAudio.mockRejectedValueOnce(new Error('unavailable'))
    await sweep()
    expect(await db.select().from(feedback)).toMatchObject(
      Array.from({ length: 2 }, () => ({
        status: 'failed',
        creationPending: false,
        recordingLevels: null,
      })),
    )
    expect(await (await sweep()).json()).toEqual({ checked: 0, errors: 0 })
  })

  it('retries a provider outage from the transcript but leaves silence alone', async () => {
    const first = await submitted()
    ai.analyse.mockRejectedValueOnce(new Error('provider unavailable'))
    await processFeedback(first.feedbackId, { audio })
    const second = await submitted()
    ai.transcribe.mockResolvedValueOnce('')
    await processFeedback(second.feedbackId, { audio })
    expect(await (await sweep()).json()).toEqual({ checked: 0, errors: 0 })
    await db.execute(
      sql`update feedback set analysis_retry_at=now() where analysis_retry_at is not null`,
    )
    expect(await (await sweep()).json()).toEqual({ checked: 1, errors: 0 })
    expect(ai.transcribe).toHaveBeenCalledTimes(2)
    expect(ai.analyse).toHaveBeenCalledTimes(2)
    expect(emails.received).toHaveBeenCalledTimes(2)
    const [saved] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, first.feedbackId))
    expect(saved).toMatchObject({
      analysisRetryAt: null,
      summary: 'Sam loved the coffee.',
    })
  })

  it('marks the feedback failed when transcription fails, and still emails', async () => {
    const { feedbackId } = await submitted()
    ai.transcribe.mockRejectedValueOnce(new Error('ElevenLabs down'))
    await processFeedback(feedbackId, { audio })
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row.status).toBe('failed')
    expect(emails.received).toHaveBeenCalled()
  })

  it('sends a low-balance email only when the balance first reaches 9, 4 or 0', async () => {
    for (const [start, shouldEmail] of [
      [10, true],
      [9, false],
      [5, true],
      [2, false],
      [1, true],
    ] as const) {
      emails.low.mockClear()
      const { feedbackId } = await submitted(start)
      await processFeedback(feedbackId, { audio })
      expect(emails.low.mock.calls.length > 0).toBe(shouldEmail)
    }
  })

  it('retries a failed recording once, even if asked twice at the same time', async () => {
    const { feedbackId } = await submitted()
    await db
      .update(feedback)
      .set({ status: 'failed' })
      .where(eq(feedback.id, feedbackId))
    storage.downloadAudio.mockResolvedValue(audio)

    await Promise.all([retryAnalysis(feedbackId), retryAnalysis(feedbackId)])
    expect(ai.transcribe).toHaveBeenCalledTimes(1)
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row.status).toBe('ready')
  })

  it('takes over a run stuck in processing for over 10 minutes', async () => {
    const { feedbackId } = await submitted()
    storage.downloadAudio.mockResolvedValue(audio)

    await retryAnalysis(feedbackId)
    expect(ai.transcribe).not.toHaveBeenCalled()

    await db.execute(
      sql`update feedback set analysis_started_at = now() - interval '11 minutes' where id = ${feedbackId}`,
    )
    await retryAnalysis(feedbackId)
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row.status).toBe('ready')
  })

  it('stops retrying after three failed attempts', async () => {
    const { feedbackId } = await submitted()
    await db
      .update(feedback)
      .set({ status: 'failed' })
      .where(eq(feedback.id, feedbackId))
    storage.downloadAudio.mockResolvedValue(audio)
    ai.transcribe.mockRejectedValue(new Error('ElevenLabs down'))

    for (let i = 0; i < 5; i++) await retryAnalysis(feedbackId)
    expect(ai.transcribe).toHaveBeenCalledTimes(MAX_ANALYSIS_RETRIES)
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row.status).toBe('failed')
  })

  it('marks a recording failed when its last allowed run died', async () => {
    const { feedbackId } = await submitted()
    await db.execute(
      sql`update feedback set analysis_attempts = ${MAX_ANALYSIS_RETRIES},
        analysis_started_at = now() - interval '11 minutes' where id = ${feedbackId}`,
    )
    await retryAnalysis(feedbackId)
    expect(ai.transcribe).not.toHaveBeenCalled()
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row.status).toBe('failed')
  })

  it('does not retry a recording that already has a transcript', async () => {
    const { feedbackId } = await submitted()
    await db
      .update(feedback)
      .set({ transcript: 'done', status: 'ready' })
      .where(eq(feedback.id, feedbackId))
    await retryAnalysis(feedbackId)
    expect(storage.downloadAudio).not.toHaveBeenCalled()
  })
})

describe('typed feedback', () => {
  const typed = (code: string, text: string) =>
    submitTypedFeedback({ code, text, customerName: null })

  it('stores the text straight away, spends a pulse and analyses it without transcribing', async () => {
    const owner = await createBusiness({ pulsesRemaining: 3 })
    const { feedbackId } = await typed(
      owner.uniqueCode!,
      '  The room was too cold.  ',
    )
    expect(await pulsesOf(owner.id)).toBe(2)
    const [stored] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(stored).toMatchObject({
      transcript: 'The room was too cold.',
      audioKey: null,
      status: 'processing',
    })

    await processFeedback(feedbackId, { typed: true })
    expect(ai.transcribe).not.toHaveBeenCalled()
    expect(ai.analyse).toHaveBeenCalledWith('The room was too cold.', 'en')
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row).toMatchObject({
      status: 'ready',
      summary: 'Sam loved the coffee.',
    })
    expect(emails.received).toHaveBeenCalledWith(
      expect.objectContaining({
        transcript: 'The room was too cold.',
        duration: null,
      }),
    )
  })

  it.each([
    ['too short', 'ok', 400],
    ['too long', 'x'.repeat(2001), 413],
  ])(
    'refuses text that is %s without spending a pulse',
    async (_, text, status) => {
      const owner = await createBusiness({ pulsesRemaining: 3 })
      await expect(typed(owner.uniqueCode!, text)).rejects.toMatchObject({
        status,
      })
      expect(await pulsesOf(owner.id)).toBe(3)
    },
  )

  it('refuses with 402 when the business is out of pulses', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    await expect(
      typed(owner.uniqueCode!, 'Lovely service.'),
    ).rejects.toMatchObject({
      status: 402,
    })
  })

  it('does not analyse typed feedback again once it is ready', async () => {
    const owner = await createBusiness()
    const { feedbackId } = await typed(owner.uniqueCode!, 'Lovely service.')
    await processFeedback(feedbackId, { typed: true })
    ai.analyse.mockClear()
    await retryAnalysis(feedbackId)
    expect(ai.analyse).not.toHaveBeenCalled()
  })

  it('still retries an old recording that never got a transcript', async () => {
    const owner = await createBusiness()
    // Rows from before statuses existed default to 'ready'.
    const [old] = await db
      .insert(feedback)
      .values({ userId: owner.id, audioKey: 'test/old.webm', status: 'ready' })
      .returning()
    storage.downloadAudio.mockResolvedValue({
      buffer: Buffer.from('x'),
      type: 'audio/webm',
    })
    await retryAnalysis(old.id)
    expect(ai.transcribe).toHaveBeenCalledTimes(1)
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, old.id))
    expect(row.transcript).toBe('Hi, I am Sam. The coffee was great.')
  })

  it('analyses typed feedback whose first run died', async () => {
    const owner = await createBusiness()
    const { feedbackId } = await typed(owner.uniqueCode!, 'Lovely service.')
    await db
      .update(feedback)
      .set({ analysisStartedAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(feedback.id, feedbackId))

    await retryAnalysis(feedbackId)
    expect(storage.downloadAudio).not.toHaveBeenCalled()
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, feedbackId))
    expect(row).toMatchObject({
      status: 'ready',
      transcript: 'Lovely service.',
    })
  })
})

describe('retryStuckAnalyses', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000)

  beforeEach(() => {
    storage.downloadAudio.mockResolvedValue({
      buffer: Buffer.from('x'),
      type: 'audio/webm',
    })
  })

  it("retries the owner's newest stuck note, one per call", async () => {
    const owner = await createBusiness()
    const other = await createBusiness()
    await db.insert(feedback).values([
      // An old recording that never got a transcript.
      {
        userId: owner.id,
        audioKey: 'test/old.webm',
        status: 'ready',
        createdAt: minutesAgo(60),
      },
      // A run that died 20 minutes ago: newer, so it goes first.
      {
        userId: owner.id,
        audioKey: 'test/died.webm',
        status: 'processing',
        analysisStartedAt: minutesAgo(20),
        createdAt: minutesAgo(20),
      },
      // Still running: left alone.
      {
        userId: owner.id,
        audioKey: 'test/fresh.webm',
        status: 'processing',
        createdAt: minutesAgo(1),
      },
      // Failed outright, often silence: not paid for again from here.
      {
        userId: owner.id,
        audioKey: 'test/silent.webm',
        status: 'failed',
        createdAt: minutesAgo(2),
      },
      { userId: other.id, audioKey: 'test/other.webm', status: 'ready' },
    ])

    await retryStuckAnalyses(owner.id)
    expect(storage.downloadAudio.mock.calls).toEqual([['test/died.webm']])

    await retryStuckAnalyses(owner.id)
    expect(storage.downloadAudio.mock.calls).toEqual([
      ['test/died.webm'],
      ['test/old.webm'],
    ])

    await retryStuckAnalyses(owner.id)
    expect(storage.downloadAudio).toHaveBeenCalledTimes(2)
  })

  it('marks a dead run with no retries left as failed', async () => {
    const owner = await createBusiness()
    const [dead] = await db
      .insert(feedback)
      .values({
        userId: owner.id,
        audioKey: 'test/dead.webm',
        status: 'processing',
        analysisAttempts: MAX_ANALYSIS_RETRIES,
        analysisStartedAt: minutesAgo(20),
      })
      .returning()

    await retryStuckAnalyses(owner.id)

    expect(storage.downloadAudio).not.toHaveBeenCalled()
    const [row] = await db
      .select()
      .from(feedback)
      .where(eq(feedback.id, dead.id))
    expect(row.status).toBe('failed')
  })
})
