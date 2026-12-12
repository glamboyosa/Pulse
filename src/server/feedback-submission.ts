import { and, eq, sql } from 'drizzle-orm'

import type { WidgetContext } from '@/server/widget'
import { db } from '@/db/index'
import { feedback, partners, users } from '@/db/schema'
import { transcribeAudioWithElevenLabs } from '@/lib/ai/elevenlabs'
import { analyseTranscript } from '@/lib/ai/text-analysis'
import { SUMMARY_LANGUAGES } from '@/lib/summary-language'
import {
  feedbackEmailParams,
  sendFeedbackReceivedEmail,
} from '@/lib/email/feedback-received'
import { sendLowPulseEmail } from '@/lib/email/low-pulse'
import { findSpot } from '@/server/spots'
import { TEST_NOTE_LIMIT } from '@/server/test-notes'
import { sendPartnerLowPulseEmail } from '@/lib/email/partner-low-pulse'
import { queuePartnerBalance } from '@/server/partner-events'
import { feedbackForEvent } from '@/server/partners'
import { deliverDue, enqueueEvent } from '@/server/webhooks'
import {
  AUDIO_KEY_PREFIX,
  deleteAudio,
  downloadAudio,
  uploadAudio,
} from '@/lib/storage/r2'

export const MAX_RECORDING_SECONDS = 120
// Two minutes of browser audio is well under 3 MB; this leaves headroom for
// high-bitrate recorders while capping what one request can store.
export const MAX_AUDIO_BYTES = 8 * 1024 * 1024

/** Likes or dislikes as stored: trimmed, no blanks or repeats, five at most. */
export const tidyPhrases = (list: Array<string>) =>
  [...new Set(list.map((phrase) => phrase.trim()))].filter(Boolean).slice(0, 5)

// Browsers record in one of these containers. Anything else is rejected.
const AUDIO_EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
}

// Owners get a low-balance email when the balance first drops to one of these.
const LOW_BALANCE_THRESHOLDS = new Set([9, 4, 0])

export class SubmissionError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

export const normaliseAudioType = (type: string): string | null => {
  const base = type.split(';')[0].trim().toLowerCase()
  return base in AUDIO_EXTENSIONS ? base : null
}

type Business = {
  id: string
  email: string
  businessName: string | null
  /** What is left in the pool the pulse came from. */
  pulsesRemaining: number
  /** Set when the pulse came from a partner's pool rather than the account's. */
  partnerId: string | null
  /** The owner's own free test note: no pulse was spent. */
  test: boolean
}

type Connection = Pick<typeof db, 'execute'>

const claimOwnPulse = async (
  code: string,
  connection: Connection,
): Promise<Business | null> => {
  const result = await connection.execute<{
    id: string
    email: string
    business_name: string | null
    pulses_remaining: number
  }>(sql`
    update users set pulses_remaining = pulses_remaining - 1, updated_at = now()
    where unique_code = ${code} and pulses_remaining > 0
    returning id, email, business_name, pulses_remaining
  `)
  const row = result.rows.at(0)
  return row
    ? {
        id: row.id,
        email: row.email,
        businessName: row.business_name,
        pulsesRemaining: row.pulses_remaining,
        partnerId: null,
        test: false,
      }
    : null
}

const claimPartnerPulse = async (
  code: string,
  connection: Connection,
): Promise<Business | null> => {
  const result = await connection.execute<{
    id: string
    email: string
    business_name: string | null
    partner_id: string
    pulses_remaining: number
  }>(sql`
    with month as (
      select to_char(now() at time zone 'utc', 'YYYY-MM') as month
    ), draw as (
      update partners set pulses_remaining = partners.pulses_remaining - 1, updated_at = now()
      from users
      where users.unique_code = ${code} and users.partner_id = partners.id
        and partners.pulses_remaining > 0
      returning users.id, users.email, users.business_name, users.partner_external_id,
        partners.id as partner_id, partners.pulses_remaining
    ), usage as (
      insert into partner_pulse_usage
        (partner_id, account_id, account_external_id, account_name, month, pulses)
      select partner_id, id, partner_external_id, business_name, month.month, 1
      from draw, month
      on conflict (partner_id, month, account_id) do update set
        pulses = partner_pulse_usage.pulses + 1,
        account_external_id = excluded.account_external_id,
        account_name = excluded.account_name
    )
    select id, email, business_name, partner_id, pulses_remaining
    from draw
  `)
  const row = result.rows.at(0)
  return row
    ? {
        id: row.id,
        email: row.email,
        businessName: row.business_name,
        pulsesRemaining: row.pulses_remaining,
        partnerId: row.partner_id,
        test: false,
      }
    : null
}

/**
 * Takes one pulse for the business, or returns null if there is none. The
 * account's own balance goes first, exactly as for any account; only an
 * account a partner owns then draws on the partner's pool. Each draw is one
 * statement, so two submissions can't both spend the last pulse.
 */
export const claimPulse = async (
  code: string,
  connection: Connection = db,
): Promise<Business | null> =>
  (await claimOwnPulse(code, connection)) ??
  (await claimPartnerPulse(code, connection))

/**
 * Counts one of the owner's free test notes, or returns null when they are
 * used up. Partners' accounts don't get them. One statement, so two notes sent
 * at once can't pass the limit.
 */
const claimTestNote = async (
  code: string,
  connection: Connection,
): Promise<Business | null> => {
  const result = await connection.execute<{
    id: string
    email: string
    business_name: string | null
    pulses_remaining: number
  }>(sql`
    with owner as (
      select id, email, business_name, pulses_remaining from users
      where unique_code = ${code} and partner_id is null
    ), claim as (
      insert into rate_limits (key, count, reset_at, created_at, updated_at)
      select 'test-note:' || id, 1, 'infinity', now(), now() from owner
      on conflict (key) do update set
        count = rate_limits.count + 1, updated_at = now()
      where rate_limits.count < ${TEST_NOTE_LIMIT}
      returning key
    )
    select owner.* from owner, claim
  `)
  const row = result.rows.at(0)
  return row
    ? {
        id: row.id,
        email: row.email,
        businessName: row.business_name,
        pulsesRemaining: row.pulses_remaining,
        partnerId: null,
        test: true,
      }
    : null
}

const spend = async (code: string, test: boolean, connection: Connection) => {
  if (!test) {
    const business = await claimPulse(code, connection)
    if (!business) {
      throw new SubmissionError('This business is not accepting feedback', 402)
    }
    return business
  }
  const business = await claimTestNote(code, connection)
  if (!business) {
    throw new SubmissionError(
      `You've used your ${TEST_NOTE_LIMIT} free test notes. Reload the page to leave one that uses a pulse.`,
      400,
    )
  }
  return business
}

export type SubmissionInput = {
  loudness?: number[] | null
  submissionId?: string
  code: string
  audio: Blob
  durationSeconds: number
  customerName: string | null
  /** The spot slug from the QR link, if any. */
  spot?: string | null
  /** An address the customer left for a reply, already validated. */
  contactEmail?: string | null
  /** Set for notes left through the website widget. */
  widget?: { context: WidgetContext | null }
  /** The owner's own test note, from a checked test link. */
  test?: boolean
}

const channelFields = (input: {
  widget?: { context: WidgetContext | null }
  test?: boolean
}) =>
  input.test
    ? { channel: 'test' }
    : input.widget
      ? { channel: 'widget', context: input.widget.context }
      : {}

export const MIN_TYPED_LENGTH = 3
export const MAX_TYPED_LENGTH = 2000

/**
 * Stores typed feedback, spending one pulse or test note. The text is saved straight away;
 * analysis runs afterwards in `processFeedback`.
 */
export const submitTypedFeedback = async (input: {
  code: string
  text: string
  customerName: string | null
  spot?: string | null
  contactEmail?: string | null
  widget?: { context: WidgetContext | null }
  test?: boolean
}): Promise<{ feedbackId: string; business: Business }> => {
  const text = input.text.trim()
  if (text.length < MIN_TYPED_LENGTH) {
    throw new SubmissionError('Write a little more first', 400)
  }
  if (text.length > MAX_TYPED_LENGTH) {
    throw new SubmissionError(
      `Keep it under ${MAX_TYPED_LENGTH} characters`,
      413,
    )
  }

  return db.transaction(async (tx) => {
    const business = await spend(input.code, input.test ?? false, tx)

    const feedbackId = crypto.randomUUID()
    const spot = await findSpot(business.id, input.spot, tx)
    await tx.insert(feedback).values({
      id: feedbackId,
      userId: business.id,
      spotId: spot?.id ?? null,
      partnerId: business.partnerId,
      balanceAfter: business.pulsesRemaining,
      customerName: input.customerName,
      contactEmail: input.contactEmail ?? null,
      source: 'text',
      ...channelFields(input),
      transcript: text,
      status: 'processing',
      creationPending: true,
    })
    return { feedbackId, business }
  })
}

/**
 * Stores a recording and its feedback row, spending one pulse or test note.
 * Transcription runs afterwards in `processFeedback`; the row stays
 * 'processing' until then.
 */
export const submitFeedback = async (
  input: SubmissionInput,
): Promise<
  | { feedbackId: string }
  | {
      feedbackId: string
      business: Business
      audio: { buffer: Buffer; type: string }
    }
> => {
  const audioType = normaliseAudioType(input.audio.type)
  if (!audioType) throw new SubmissionError('Unsupported audio format', 415)
  if (input.audio.size === 0) throw new SubmissionError('Empty recording', 400)
  if (input.audio.size > MAX_AUDIO_BYTES) {
    throw new SubmissionError('Recording is too large', 413)
  }

  // Reject closed accounts before uploading. The transaction checks the
  // balance again because another guest may spend the last pulse meanwhile.
  const [owner] = await db
    .select({
      id: users.id,
      own: users.pulsesRemaining,
      pool: partners.pulsesRemaining,
      previous: input.submissionId
        ? sql<
            string | null
          >`(select id from feedback where submission_key = ${users.id}::text || ':' || ${input.submissionId})`
        : sql<null>`null`,
    })
    .from(users)
    .leftJoin(partners, eq(users.partnerId, partners.id))
    .where(eq(users.uniqueCode, input.code))
  if (!owner)
    throw new SubmissionError('This business is not accepting feedback', 402)

  const submissionKey = input.submissionId
    ? `${owner.id}:${input.submissionId}`
    : null
  if (owner.previous) return { feedbackId: owner.previous }
  if (!input.test && owner.own <= 0 && !owner.pool)
    throw new SubmissionError('This business is not accepting feedback', 402)

  const feedbackId = crypto.randomUUID()
  const audioKey = `${AUDIO_KEY_PREFIX}feedback/${owner.id}/${feedbackId}.${AUDIO_EXTENSIONS[audioType]}`
  const buffer = Buffer.from(await input.audio.arrayBuffer())
  let pendingCommit: Business | undefined
  try {
    // Wait for the write even if the lookup fails so cleanup cannot race it.
    const [uploaded, location] = await Promise.allSettled([
      uploadAudio(audioKey, buffer, audioType),
      findSpot(owner.id, input.spot),
    ])
    if (uploaded.status === 'rejected') throw uploaded.reason
    if (location.status === 'rejected') throw location.reason
    const business = await db.transaction(async (tx) => {
      const claim = await spend(input.code, input.test ?? false, tx)
      if (claim.id !== owner.id)
        throw new SubmissionError('Business changed. Reload the page.', 409)
      await tx.insert(feedback).values({
        id: feedbackId,
        submissionKey,
        userId: owner.id,
        spotId: location.value?.id ?? null,
        partnerId: claim.partnerId,
        recordingLevels: input.loudness,
        balanceAfter: claim.pulsesRemaining,
        customerName: input.customerName,
        contactEmail: input.contactEmail ?? null,
        ...channelFields(input),
        audioKey,
        duration: Math.min(
          MAX_RECORDING_SECONDS,
          Math.max(0, Math.round(input.durationSeconds)),
        ),
        status: 'processing',
        creationPending: true,
      })
      pendingCommit = claim
      return claim
    })
    return { feedbackId, business, audio: { buffer, type: audioType } }
  } catch (error) {
    // A concurrent retry can win even when it takes the last credit.
    const [winner] = await db
      .select({ feedbackId: feedback.id })
      .from(feedback)
      .where(
        submissionKey
          ? eq(feedback.submissionKey, submissionKey)
          : eq(feedback.id, feedbackId),
      )
    // A lost COMMIT reply still leaves this request responsible for analysis.
    if (winner?.feedbackId === feedbackId && pendingCommit) {
      return {
        feedbackId,
        business: pendingCommit,
        audio: { buffer, type: audioType },
      }
    }
    await deleteAudio(audioKey).catch(() => undefined)
    if (winner) return winner
    throw error
  }
}

/** A recording to transcribe, or feedback the customer typed (already stored). */
export type FeedbackSource =
  | {
      audio: {
        buffer: Buffer
        type: string
        loudness?: Array<number> | null
      }
    }
  | { typed: true }
  | { exhausted: true }

/**
 * Transcribes a recording, or takes the typed text, and analyses it. A
 * transcript is kept even if analysis fails, so the owner can still read it.
 * Returns the saved row, or null if it no longer exists.
 */
export const analyseFeedback = async (
  feedbackId: string,
  source: FeedbackSource,
  attempt = 0,
) => {
  const rows = await db
    .select({ row: feedback, summaryLanguage: users.summaryLanguage })
    .from(feedback)
    .innerJoin(users, eq(users.id, feedback.userId))
    .where(eq(feedback.id, feedbackId))
    .limit(1)
  const found = rows.at(0)
  if (!found) return null
  const { row, summaryLanguage } = found

  if (row.analysisAttempts !== attempt) return null
  const lease = and(
    eq(feedback.id, feedbackId),
    eq(feedback.analysisAttempts, attempt),
    eq(feedback.status, 'processing'),
  )
  let providerFailed = false
  let transcript: string | null = null
  if (!('audio' in source)) {
    transcript = row.transcript
  } else {
    try {
      transcript =
        (await transcribeAudioWithElevenLabs(
          source.audio.buffer,
          source.audio.type,
          source.audio.loudness,
        )) || null
    } catch (error) {
      providerFailed = true
      console.error('[feedback] transcription failed', { feedbackId, error })
    }
  }

  // Make speech readable while the model works and reuse it after a restart.
  if (transcript && 'audio' in source) {
    await db.update(feedback).set({ transcript }).where(lease)
  }

  const analysis =
    transcript && !('exhausted' in source)
      ? await analyseTranscript(transcript, summaryLanguage).catch(
          (error: unknown) => {
            providerFailed = true
            console.error('[feedback] analysis failed', { feedbackId, error })
            return null
          },
        )
      : null

  // Keep the customer's own words when they spoke the owner's language, even
  // if the model returned a cleaned-up "translation". The model decides, not
  // speech-to-text, which hears English-based creoles such as Pidgin as English.
  // Whole words only: "English (US)" is English, but Malayalam is not Malay.
  const spoken = analysis?.language.trim().toLowerCase() ?? ''
  const target = SUMMARY_LANGUAGES[summaryLanguage].name.toLowerCase()
  const sameLanguage = spoken === target || spoken.startsWith(`${target} `)
  const translation = sameLanguage ? null : (analysis?.translation ?? null)
  const themes = [
    ...new Set(
      // Turkish needs its own rules: "İ" is "i", not "i" plus a dot.
      analysis?.themes.map((theme) =>
        theme.trim().toLocaleLowerCase(summaryLanguage),
      ),
    ),
  ]
    .filter(Boolean)
    .slice(0, 4)
  // A crash after commit leaves deliveries available to the webhook worker.
  return db.transaction(async (tx) => {
    const [saved] = await tx
      .update(feedback)
      .set({
        transcript,
        sentiment: analysis?.sentiment ?? null,
        customerName: row.customerName ?? analysis?.customerName ?? null,
        language: analysis?.language ?? null,
        translation,
        translationLanguage: summaryLanguage,
        summary: analysis?.summary ?? null,
        themes,
        likes: tidyPhrases(analysis?.likes ?? []),
        dislikes: tidyPhrases(analysis?.dislikes ?? []),
        status: transcript ? 'ready' : 'failed',
        analysisRetryAt: providerFailed ? retryAt(attempt) : null,
        creationPending: false,
        recordingLevels:
          transcript || !providerFailed || attempt >= MAX_ANALYSIS_RETRIES
            ? null
            : row.recordingLevels,
        balanceAfter: null,
      })
      .where(lease)
      .returning()
    if (!saved) return null
    const found = await feedbackForEvent(feedbackId, tx)
    const deliveries = found
      ? await enqueueEvent(
          found.partnerId,
          row.creationPending ? 'feedback.created' : 'feedback.updated',
          { feedback: found.feedback },
          { feedbackId },
          tx,
        )
      : []
    const low =
      row.creationPending &&
      saved.partnerId &&
      row.balanceAfter !== null &&
      saved.channel !== 'test'
        ? await queuePartnerBalance(tx, saved.partnerId, row.balanceAfter)
        : undefined
    return {
      ...saved,
      created: row.creationPending,
      spentBalance: row.balanceAfter,
      deliveries: deliveries.concat(low?.deliveries ?? []),
      partnerEmail: low?.email,
      eventPartner: found?.partnerId ?? saved.partnerId,
    }
  })
}

const notifyAnalysis = async (
  saved: NonNullable<Awaited<ReturnType<typeof analyseFeedback>>>,
) => {
  const deliver = async () => {
    if (!saved.eventPartner) return
    await deliverDue({ ids: saved.deliveries })
    await deliverDue({ partnerId: saved.eventPartner, limit: 10 })
  }
  const notify = async () => {
    if (!saved.created) return
    const [owner] = await db
      .select({
        email: users.email,
        name: users.businessName,
        alerts: users.emailAlerts,
        partnerId: users.partnerId,
      })
      .from(users)
      .where(eq(users.id, saved.userId))
    if (!owner) return
    const name = owner.name || owner.email.split('@')[0]
    const remaining = saved.spentBalance
    const balance = async () => {
      if (remaining === null || saved.channel === 'test') return
      if (saved.partnerEmail) await sendPartnerLowPulseEmail(saved.partnerEmail)
      else if (
        !saved.partnerId &&
        !owner.partnerId &&
        LOW_BALANCE_THRESHOLDS.has(remaining)
      )
        await sendLowPulseEmail({
          to: owner.email,
          userName: name,
          pulsesRemaining: remaining,
        })
    }
    await Promise.all([
      owner.alerts &&
        sendFeedbackReceivedEmail({
          to: owner.email,
          ...feedbackEmailParams(saved, name),
        }),
      balance(),
    ]).catch(() =>
      console.error('[feedback] notification failed', { feedbackId: saved.id }),
    )
  }
  await Promise.all([notify(), deliver()])
}

export const processFeedback = async (
  feedbackId: string,
  source: FeedbackSource,
): Promise<void> => {
  const saved = await analyseFeedback(feedbackId, source)
  if (saved) await notifyAnalysis(saved)
}

export const MAX_ANALYSIS_RETRIES = 3
const retryAt = (attempt: number) =>
  attempt >= MAX_ANALYSIS_RETRIES
    ? null
    : new Date(Date.now() + 60000 * 2 ** attempt * (1 + Math.random() * 0.25))
const STUCK_AFTER = sql`interval '10 minutes'`

/**
 * Re-runs analysis for feedback that isn't 'ready': a recording that failed,
 * or any submission stuck in 'processing' for over 10 minutes (for example a
 * run killed by a redeploy). Claiming the row and counting the attempt happen in one
 * statement, so page reloads can't start two runs, and retries stop after
 * MAX_ANALYSIS_RETRIES.
 */
export const retryAnalysis = async (
  feedbackId: string,
  scheduled = false,
): Promise<void> => {
  const claimed = await db.execute<{
    audio_key: string | null
    analysis_attempts: number
    recording_levels: number[] | null
    exhausted: boolean
  }>(sql`
    update feedback set
      status = 'processing',
      analysis_attempts = least(analysis_attempts + 1, ${MAX_ANALYSIS_RETRIES + 1}),
      analysis_started_at = now(), analysis_retry_at=null
    where id = ${feedbackId}
      -- Not analysed yet, or a recording from before statuses existed that
      -- never got a transcript.
      and (status <> 'ready' or analysis_retry_at <= now() or (transcript is null and audio_key is not null))
      and (not ${scheduled} or status = 'processing' or analysis_retry_at <= now())
      and (status='processing' or analysis_attempts < ${MAX_ANALYSIS_RETRIES})
      and (status <> 'processing' or analysis_started_at < now() - ${STUCK_AFTER})
    returning analysis_attempts,recording_levels,analysis_attempts > ${MAX_ANALYSIS_RETRIES}
      or (audio_key is null and transcript is null) as exhausted,case when transcript is null then audio_key end as audio_key
  `)
  const claim = claimed.rows.at(0)
  if (!claim) return

  let saved
  try {
    saved = await analyseFeedback(
      feedbackId,
      claim.exhausted
        ? { exhausted: true }
        : claim.audio_key
          ? {
              audio: {
                ...(await downloadAudio(claim.audio_key)),
                loudness: claim.recording_levels,
              },
            }
          : { typed: true },
      claim.analysis_attempts,
    )
  } catch {
    console.error('[feedback] retry failed', { feedbackId })
    if (claim.analysis_attempts >= MAX_ANALYSIS_RETRIES) {
      saved = await analyseFeedback(
        feedbackId,
        { exhausted: true },
        claim.analysis_attempts,
      )
    } else {
      await db
        .update(feedback)
        .set({
          status: claim.audio_key ? 'failed' : 'ready',
          analysisRetryAt: retryAt(claim.analysis_attempts),
        })
        .where(
          and(
            eq(feedback.id, feedbackId),
            eq(feedback.analysisAttempts, claim.analysis_attempts),
            eq(feedback.status, 'processing'),
          ),
        )
      return
    }
  }
  if (saved) await notifyAnalysis(saved)
}

/** Cron reuses the page retry claim, so overlapping workers cannot spend another credit or process the same attempt twice. */
export const recoverFeedback = async () => {
  const due = await db.execute<{ id: string }>(sql`
    select id from feedback where
      (status = 'processing' and analysis_started_at < now() - ${STUCK_AFTER})
      or analysis_retry_at <= now()
    order by coalesce(analysis_retry_at, analysis_started_at)
    limit 10
  `)
  const start = Date.now()
  let errors = 0
  let checked = 0
  for (let i = 0; i < due.rows.length && Date.now() - start < 180000; i += 2) {
    const batch = due.rows.slice(i, i + 2)
    const results = await Promise.allSettled(
      batch.map((row) => retryAnalysis(row.id, true)),
    )
    errors += results.filter((result) => result.status === 'rejected').length
    checked += batch.length
  }
  return { checked, errors }
}

/**
 * Called on each dashboard load, so a stuck note doesn't wait for its owner to
 * open it. Runs that died with no retries left become 'failed', and the newest
 * stuck note gets one more try: a run that died over 10 minutes ago, or an old
 * recording that never got a transcript. Notes that failed outright (often
 * silence) are left alone, to avoid paying to transcribe them again; opening
 * one still retries it.
 */
export const retryStuckAnalyses = async (userId: string): Promise<void> => {
  const stuck = await db.execute<{ id: string }>(sql`
    select id from feedback
    where user_id = ${userId}
      and (
        (status = 'processing' and analysis_started_at < now() - ${STUCK_AFTER})
        or (status = 'ready' and analysis_attempts < ${MAX_ANALYSIS_RETRIES} and transcript is null and audio_key is not null)
      )
    order by created_at desc
    limit 1
  `)
  const next = stuck.rows.at(0)
  if (next) await retryAnalysis(next.id)
}
