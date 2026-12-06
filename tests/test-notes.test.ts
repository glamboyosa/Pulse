import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { encrypt } from '../lib/session'
import { GET, POST } from '../app/api/[[...slugs]]/route'
import CustomerPage from '../app/f/[id]/page'
import { createBusiness, pulsesOf, resetDatabase } from './support/db'
import { db } from '@/db/index'
import { feedback, partners } from '@/db/schema'
import { FeedbackForm } from '@/components/feedback-form'
import { uploadAudio } from '@/lib/storage/r2'
import { TEST_NOTE_LIMIT, testNoteToken } from '@/server/test-notes'

const background = vi.hoisted(() => ({ tasks: [] as Array<() => unknown> }))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  after: (task: () => unknown) => background.tasks.push(task),
}))
vi.mock('@/lib/storage/r2', () => ({
  AUDIO_KEY_PREFIX: 'test/',
  uploadAudio: vi.fn().mockResolvedValue(undefined),
  deleteAudio: vi.fn().mockResolvedValue(undefined),
  downloadAudio: vi.fn(),
  getAudioUrl: vi.fn((key: string) =>
    Promise.resolve(`https://r2.test/${key}`),
  ),
}))
vi.mock('@/lib/ai/text-analysis', () => ({
  analyseTranscript: vi.fn().mockResolvedValue({
    sentiment: 'negative',
    customerName: null,
    language: 'English',
    translation: null,
    summary: 'The soup was cold.',
    themes: ['food'],
  }),
}))
const emails = vi.hoisted(() => ({ received: vi.fn(), low: vi.fn() }))
vi.mock('@/lib/email/feedback-received', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendFeedbackReceivedEmail: emails.received,
}))
vi.mock('@/lib/email/low-pulse', () => ({ sendLowPulseEmail: emails.low }))
vi.mock('@/server/turnstile', () => ({
  passesTurnstile: vi.fn().mockResolvedValue(true),
}))

const base = 'https://pulse.test/api'

const sendTestNote = async (code: string, test: string, ip = '10.9.0.1') =>
  POST(
    new Request(`${base}/feedback/submit-text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ code, text: 'The soup was cold.', test }),
    }),
  )

/** The test value the customer page hands its form, and its banner text. */
const openTestLink = async (code: string, test: string) => {
  const page = await CustomerPage({
    params: Promise.resolve({ id: code }),
    searchParams: Promise.resolve({ test }),
  })
  const found: { form?: { test?: string }; text: Array<string> } = { text: [] }
  const walk = (node: unknown) => {
    if (typeof node === 'string') found.text.push(node)
    if (Array.isArray(node)) node.forEach(walk)
    if (node && typeof node === 'object' && 'props' in node) {
      const element = node as {
        type: unknown
        props: { children?: unknown; test?: string }
      }
      if (element.type === FeedbackForm) found.form = element.props
      walk(element.props.children)
    }
  }
  walk(page)
  return { test: found.form?.test, text: found.text.join(' ') }
}

const notesOf = (userId: string) =>
  db.select().from(feedback).where(eq(feedback.userId, userId))

const asOwner = async (owner: { id: string; email: string }) => ({
  cookie: `session=${await encrypt({ userId: owner.id, email: owner.email, expiresAt: new Date(Date.now() + 3600_000) })}`,
})

const runBackground = async () => {
  for (const task of background.tasks.splice(0)) await task()
}

beforeEach(async () => {
  await resetDatabase()
  background.tasks.length = 0
  emails.received.mockReset().mockResolvedValue(undefined)
  emails.low.mockReset().mockResolvedValue(undefined)
})

describe('test notes', () => {
  it('are free, even with no pulses left, and marked as a test', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const code = owner.uniqueCode!

    const response = await sendTestNote(code, testNoteToken(code))
    expect(response.status).toBe(200)
    await runBackground()

    expect(await pulsesOf(owner.id)).toBe(0)
    const [note] = await notesOf(owner.id)
    expect(note.channel).toBe('test')
    // The owner still gets the alert they are trying out, and no low-balance
    // email for a pulse they didn't spend.
    expect(emails.received).toHaveBeenCalledOnce()
    expect(emails.low).not.toHaveBeenCalled()

    const listed = await GET(
      new Request(`${base}/feedback`, { headers: await asOwner(owner) }),
    )
    const { feedback: list } = (await listed.json()) as {
      feedback: Array<{ test: boolean }>
    }
    expect(list.map((item) => item.test)).toEqual([true])
  })

  it(`stop after ${TEST_NOTE_LIMIT} per account, even sent all at once`, async () => {
    const owner = await createBusiness({ pulsesRemaining: 5 })
    const code = owner.uniqueCode!
    const test = testNoteToken(code)

    const responses = await Promise.all(
      Array.from({ length: TEST_NOTE_LIMIT + 2 }, (_, i) =>
        sendTestNote(code, test, `10.9.1.${i}`),
      ),
    )
    const statuses = responses
      .map((response) => response.status)
      .toSorted((a, b) => a - b)
    expect(statuses).toEqual([
      ...Array<number>(TEST_NOTE_LIMIT).fill(200),
      400,
      400,
    ])
    const refused = responses.find((response) => response.status === 400)!
    expect(((await refused.json()) as { error: string }).error).toMatch(
      /used your 3 free test notes/,
    )
    expect(await notesOf(owner.id)).toHaveLength(TEST_NOTE_LIMIT)
    expect(await pulsesOf(owner.id)).toBe(5)
  })

  it('stay used up after the owner deletes them', async () => {
    const owner = await createBusiness()
    const code = owner.uniqueCode!
    for (let i = 0; i < TEST_NOTE_LIMIT; i++) {
      expect((await sendTestNote(code, testNoteToken(code))).status).toBe(200)
    }
    await db.delete(feedback).where(eq(feedback.userId, owner.id))

    expect((await sendTestNote(code, testNoteToken(code))).status).toBe(400)
  })

  it('turn the link into an ordinary one, spending a pulse, once used up', async () => {
    const owner = await createBusiness({ pulsesRemaining: 5 })
    const code = owner.uniqueCode!
    const test = testNoteToken(code)

    expect(await openTestLink(code, test)).toEqual({
      test,
      text: expect.stringContaining("Test note. It won't use a pulse."),
    })
    for (let i = 0; i < TEST_NOTE_LIMIT; i++) await sendTestNote(code, test)

    expect(await openTestLink(code, test)).toEqual({
      test: undefined,
      text: expect.stringContaining('This note will use a pulse.'),
    })
  })

  it('give the test note back when storing the recording fails', async () => {
    const owner = await createBusiness({ pulsesRemaining: 0 })
    const code = owner.uniqueCode!
    vi.mocked(uploadAudio).mockRejectedValueOnce(new Error('R2 down'))
    const form = new FormData()
    form.append('code', code)
    form.append('test', testNoteToken(code))
    form.append('audio', new Blob([new Uint8Array(64)], { type: 'audio/mp4' }))
    form.append('duration', '5')

    const failed = await POST(
      new Request(`${base}/feedback/submit`, { method: 'POST', body: form }),
    )
    expect(failed.status).toBe(500)
    for (let i = 0; i < TEST_NOTE_LIMIT; i++) {
      expect((await sendTestNote(code, testNoteToken(code))).status).toBe(200)
    }
  })

  it('refuse an expired link, or one made for another business', async () => {
    const owner = await createBusiness({ pulsesRemaining: 5 })
    const other = await createBusiness()
    const code = owner.uniqueCode!
    const dayAndAMinuteAgo = Date.now() - 24 * 60 * 60 * 1000 - 60_000

    for (const test of [
      testNoteToken(code, dayAndAMinuteAgo),
      testNoteToken(other.uniqueCode!),
      'not-a-token',
    ]) {
      const response = await sendTestNote(code, test)
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: string }).error).toMatch(
        /test link has expired/,
      )
    }
    expect(await notesOf(owner.id)).toHaveLength(0)
    expect(await pulsesOf(owner.id)).toBe(5)
  })

  it("aren't free for an account a partner runs", async () => {
    const [partner] = await db
      .insert(partners)
      .values({ slug: 'test-pos', name: 'Test POS', contactEmail: 'p@x.test' })
      .returning()
    const owner = await createBusiness({ partnerId: partner.id })
    const code = owner.uniqueCode!

    expect((await sendTestNote(code, testNoteToken(code))).status).toBe(400)
    expect(await notesOf(owner.id)).toHaveLength(0)
  })
})

describe('the alert email preview', () => {
  it("shows the owner the email about their note, and no one else's", async () => {
    const owner = await createBusiness()
    const stranger = await createBusiness()
    const code = owner.uniqueCode!
    await sendTestNote(code, testNoteToken(code))
    await runBackground()
    const [note] = await notesOf(owner.id)

    const preview = (headers: { cookie: string }) =>
      GET(new Request(`${base}/feedback/${note.id}/email`, { headers }))

    const response = await preview(await asOwner(owner))
    expect(response.status).toBe(200)
    const { subject, html } = (await response.json()) as {
      subject: string
      html: string
    }
    expect(subject).toBe('Unhappy customer: The soup was cold.')
    expect(html).toContain('An unhappy customer just left feedback')

    expect((await preview(await asOwner(stranger))).status).toBe(404)
  })
})
