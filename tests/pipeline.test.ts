import { setTimeout as delay } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { createBusiness, pulsesOf, resetDatabase } from './support/db'
import { processFeedback, submitFeedback } from '@/server/feedback-submission'

const events = vi.hoisted(() => new Map<string, number>())
vi.mock('@/lib/storage/r2', () => ({
  AUDIO_KEY_PREFIX: 'test/',
  uploadAudio: () => delay(20),
}))
vi.mock('@/lib/ai/elevenlabs', () => ({
  transcribeAudioWithElevenLabs: () => delay(30, 'Good coffee'),
}))
vi.mock('@/lib/ai/text-analysis', () => ({
  analyseTranscript: () =>
    delay(20, {
      language: 'English',
      themes: [],
      sentiment: 'positive',
      summary: 'Good coffee',
    }),
}))
vi.mock('@/lib/email/feedback-received', () => ({
  feedbackEmailParams: () => ({}),
  sendFeedbackReceivedEmail: () => delay(40),
}))
vi.mock('@/server/partners', () => ({
  feedbackForEvent: async (id: string) => ({
    partnerId: 'test',
    feedback: { id },
  }),
}))
vi.mock('@/server/webhooks', () => ({
  enqueueEvent: async (
    _partner: string,
    _type: string,
    _data: unknown,
    { feedbackId }: { feedbackId: string },
  ) => [feedbackId],
  deliverDue: async ({ ids }: { ids?: string[] }) => {
    if (!ids) return
    events.set(ids[0], performance.now())
    await delay(30)
  },
}))

it.runIf(process.env.PULSE_BENCH === '1')(
  'times 100 notes in batches of five against local Postgres',
  async () => {
    await resetDatabase()
    const owner = await createBusiness({ pulsesRemaining: 200 })
    const audio = new Blob([new Uint8Array(256000)], { type: 'audio/mp4' })
    const run = async () => {
      const start = performance.now()
      const result = await submitFeedback({
        code: owner.uniqueCode!,
        audio,
        customerName: null,
        durationSeconds: 15,
      })
      const accepted = performance.now() - start
      if (!('business' in result)) throw new Error('Unexpected replay')
      await processFeedback(result.feedbackId, {
        audio: result.audio,
      })
      return {
        accepted,
        event: events.get(result.feedbackId)! - start,
        complete: performance.now() - start,
      }
    }
    const samples = []
    const start = performance.now()
    for (let batch = 0; batch < 20; batch++)
      samples.push(...(await Promise.all(Array.from({ length: 5 }, run))))
    console.log('notes/s', 100000 / (performance.now() - start))
    for (const key of ['accepted', 'event', 'complete'] as const) {
      const sorted = samples.map((s) => s[key]).sort((a, b) => a - b)
      console.log(key, 'p50/p95/p99 ms', sorted[49], sorted[94], sorted[98])
    }
    expect(events.size).toBe(100)
    expect(await pulsesOf(owner.id)).toBe(100)
  },
)
