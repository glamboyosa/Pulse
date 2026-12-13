import { createHash, randomBytes } from 'node:crypto'
import { and, asc, count, desc, eq, gt, gte, isNull, sql } from 'drizzle-orm'

import type { BadgeMode, Partner } from '@/db/schema'
import type { BrandingPatch } from '@/server/branding'
import type { SummaryLanguage } from '@/lib/summary-language'
import { db, testingPartner } from '@/db/partner-context'
import {
  feedback,
  partnerApiKeys,
  partnerCredits,
  partnerPulseUsage,
  partners,
  spots,
  users,
} from '@/db/schema'
import { env } from '@/env'
import { SUMMARY_LANGUAGES } from '@/lib/summary-language'
import { LIMITS } from '@/lib/branding-options'
import { accentOrNull, brandingChanges, logoPathFor } from '@/server/branding'
import { MAX_SPOT_NAME, SpotError, insertSpot, slugify } from '@/server/spots'
import { WidgetError, newWidgetKey, parseOrigins } from '@/server/widget'

/** An error the partner API returns as `{ error: { code, message } }`. */
export class PartnerApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const appUrl = () => env.SERVER_URL || 'http://localhost:3000'

// Partner accounts hold every table of a venue, so more than an owner's 50.
export const PARTNER_MAX_SPOTS = 500

// IDs partners send for their own records: their location or table IDs.
const EXTERNAL_ID_RE = /^[A-Za-z0-9._:-]{1,100}$/

export const checkExternalId = (value: string, what: string) => {
  if (!EXTERNAL_ID_RE.test(value)) {
    throw new PartnerApiError(
      422,
      'invalid_external_id',
      `The ${what} ID must be 1 to 100 letters, digits, dots, colons, underscores or hyphens`,
    )
  }
  return value
}

const isSummaryLanguage = (value: string): value is SummaryLanguage =>
  Object.hasOwn(SUMMARY_LANGUAGES, value)

const summaryLanguage = (value: string) => {
  if (!isSummaryLanguage(value)) {
    throw new PartnerApiError(
      422,
      'invalid_language',
      `Use one of: ${Object.keys(SUMMARY_LANGUAGES).join(', ')}`,
    )
  }
  return value
}

const httpsUrl = (value: string | null, field: string) => {
  if (value === null || value === '') return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new PartnerApiError(422, 'invalid_url', `${field} must be a URL`)
  }
  if (url.protocol !== 'https:') {
    throw new PartnerApiError(
      422,
      'invalid_url',
      `${field} must start with https://`,
    )
  }
  return url.toString()
}

// --- Partners and keys (used by scripts/partners.ts and the API) ---

export const KEY_PREFIX = 'pk_live_'

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex')

/** What a new partner gets to try Pulse before buying. */
export const PILOT_PULSES = 30

/** Creates a partner, with `pilotPulses` free in its pool (none by default). */
export const createPartner = async (input: {
  slug: string
  name: string
  contactEmail: string
  pilotPulses?: number
}) => {
  const [partner] = await db
    .insert(partners)
    .values({
      slug: input.slug,
      name: input.name,
      contactEmail: input.contactEmail.toLowerCase(),
    })
    .returning()
  if (!input.pilotPulses) return partner
  await creditPartner({
    partnerId: partner.id,
    pulses: input.pilotPulses,
    reference: `pilot:${partner.id}`,
    priceCents: 0,
    note: 'Pilot pulses',
  })
  const [withPilot] = await db
    .select()
    .from(partners)
    .where(eq(partners.id, partner.id))
  return withPilot
}

export const partnerById = async (id: string) =>
  (await db.select().from(partners).where(eq(partners.id, id)).limit(1)).at(
    0,
  ) ?? null

/** The oldest partner with this contact email, for the partner sign-in. */
export const partnerByContactEmail = async (email: string) =>
  (
    await db
      .select()
      .from(partners)
      .where(eq(partners.contactEmail, email.toLowerCase()))
      .orderBy(asc(partners.createdAt))
      .limit(1)
  ).at(0) ?? null

export const partnerBySlug = async (slug: string) =>
  (await db.select().from(partners).where(eq(partners.slug, slug)).limit(1)).at(
    0,
  ) ?? null

/** Makes a key and returns it in full. Only its hash is kept. */
/** The part of a key Pulse stores in the clear, to show and revoke it by. */
export const keyPrefixOf = (key: string) => key.slice(0, KEY_PREFIX.length + 6)

export const issueApiKey = async (partnerId: string, name: string) => {
  const key = `${testingPartner() ? 'pk_test_' : KEY_PREFIX}${randomBytes(24).toString('base64url')}`
  await db.insert(partnerApiKeys).values({
    partnerId,
    name,
    prefix: keyPrefixOf(key),
    keyHash: hashKey(key),
  })
  return key
}

export const revokeApiKey = async (partnerId: string, prefix: string) =>
  (
    await db
      .update(partnerApiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(partnerApiKeys.partnerId, partnerId),
          eq(partnerApiKeys.prefix, prefix),
          isNull(partnerApiKeys.revokedAt),
        ),
      )
      .returning({ id: partnerApiKeys.id })
  ).length

/** The partner a `Bearer API key` header belongs to, or null. */
export const partnerForAuthorization = async (
  authorization: string | null,
): Promise<Partner | null> => {
  const key = authorization?.match(
    /^Bearer (pk_(?:live|test)_[A-Za-z0-9_-]+)$/,
  )?.[1]
  if (!key?.startsWith(testingPartner() ? 'pk_test_' : KEY_PREFIX)) return null
  const row = (
    await db
      .select({ partner: partners, keyId: partnerApiKeys.id })
      .from(partnerApiKeys)
      .innerJoin(partners, eq(partners.id, partnerApiKeys.partnerId))
      .where(
        and(
          eq(partnerApiKeys.keyHash, hashKey(key)),
          isNull(partnerApiKeys.revokedAt),
        ),
      )
      .limit(1)
  ).at(0)
  if (
    !row ||
    (testingPartner() &&
      row.partner.createdAt.getTime() <= Date.now() - 30 * 86400000)
  )
    return null
  // At most one write a minute per key, not one per request.
  await db.execute(sql`
    update partner_api_keys set last_used_at = now()
    where id = ${row.keyId}
      and (last_used_at is null or last_used_at < now() - interval '1 minute')
  `)
  return row.partner
}

/**
 * Adds pulses to a partner's pool, once per reference (an invoice number):
 * the ledger insert and the balance update are one statement, as for Polar
 * orders. Returns false if that reference was already credited.
 */
export const creditPartner = async (input: {
  partnerId: string
  pulses: number
  reference: string
  priceCents?: number | null
  currency?: string | null
  note?: string | null
}) => {
  if (!Number.isInteger(input.pulses) || input.pulses <= 0) {
    throw new Error('Credit a whole number of pulses above zero')
  }
  const result = await db.execute(sql`
    with credit as (
      insert into partner_credits (partner_id, pulses, price_cents, currency, reference, note)
      values (${input.partnerId}, ${input.pulses}, ${input.priceCents ?? null},
        ${input.currency ?? null}, ${input.reference}, ${input.note ?? null})
      on conflict (reference) do nothing
      returning partner_id, pulses
    )
    update partners set pulses_remaining = partners.pulses_remaining + credit.pulses,
      updated_at = now()
    from credit where partners.id = credit.partner_id
    returning partners.id
  `)
  return result.rows.length === 1
}

export const setBadge = async (
  partnerId: string,
  mode: BadgeMode,
  privacyUrl?: string | null,
) => {
  const [partner] = await db
    .select()
    .from(partners)
    .where(eq(partners.id, partnerId))
  const privacy =
    privacyUrl === undefined
      ? partner.privacyUrl
      : httpsUrl(privacyUrl, 'The privacy link')
  // Guests must always be able to find who handles their data.
  if (mode === 'none' && !privacy) {
    throw new Error('Set a privacy link before turning the badge off')
  }
  await db
    .update(partners)
    .set({ badgeMode: mode, privacyUrl: privacy, updatedAt: new Date() })
    .where(eq(partners.id, partnerId))
}

// --- Partner settings ---

export type PartnerSettingsInput = {
  contact_email?: string
  low_balance_at?: number
  default_question?: string | null
  default_accent?: string | null
  default_thank_you_message?: string | null
  default_summary_language?: string | null
  badge_label?: string | null
  badge_url?: string | null
  privacy_url?: string | null
}

const trimmed = (value: string | null, max: number, field: string) => {
  const text = value?.trim().replace(/\s+/g, ' ') ?? ''
  if (text.length > max) {
    throw new PartnerApiError(
      422,
      'too_long',
      `${field} must be under ${max} characters`,
    )
  }
  return text || null
}

export const partnerView = (partner: Partner) => ({
  id: partner.id,
  slug: partner.slug,
  name: partner.name,
  contact_email: partner.contactEmail,
  pulses_remaining: partner.pulsesRemaining,
  low_balance_at: partner.lowBalanceAt,
  theme: {
    default_question: partner.defaultQuestion,
    default_accent: partner.defaultAccent,
    default_thank_you_message: partner.defaultThankYouMessage,
    default_summary_language: partner.defaultSummaryLanguage,
  },
  badge: {
    mode: partner.badgeMode,
    label: partner.badgeLabel,
    url: partner.badgeUrl,
    privacy_url: partner.privacyUrl,
  },
})

/** The settings a partner may change itself. The badge mode is Pulse's call. */
export const updatePartnerSettings = async (
  partner: Partner,
  input: PartnerSettingsInput,
) => {
  const changes: Partial<typeof partners.$inferInsert> = {}
  if (input.contact_email !== undefined) {
    changes.contactEmail = input.contact_email.toLowerCase()
  }
  if (input.low_balance_at !== undefined) {
    changes.lowBalanceAt = input.low_balance_at
  }
  if (input.default_question !== undefined) {
    changes.defaultQuestion = trimmed(
      input.default_question,
      LIMITS.question,
      'The question',
    )
  }
  if (input.default_accent !== undefined) {
    changes.defaultAccent = accentOrNull(input.default_accent)
  }
  if (input.default_thank_you_message !== undefined) {
    changes.defaultThankYouMessage = trimmed(
      input.default_thank_you_message,
      LIMITS.thankYou,
      'The thank-you message',
    )
  }
  if (input.default_summary_language !== undefined) {
    changes.defaultSummaryLanguage =
      input.default_summary_language === null
        ? null
        : summaryLanguage(input.default_summary_language)
  }
  if (input.badge_label !== undefined) {
    changes.badgeLabel = trimmed(input.badge_label, 60, 'The badge label')
  }
  if (input.badge_url !== undefined) {
    changes.badgeUrl = httpsUrl(input.badge_url, 'The badge link')
  }
  if (input.privacy_url !== undefined) {
    changes.privacyUrl = httpsUrl(input.privacy_url, 'The privacy link')
    if (!changes.privacyUrl && partner.badgeMode === 'none') {
      throw new PartnerApiError(
        422,
        'privacy_url_required',
        'Your feedback pages show no Pulse badge, so they need a privacy link',
      )
    }
  }
  const [updated] = await db
    .update(partners)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(partners.id, partner.id))
    .returning()
  return updated
}

// --- Accounts ---

type AccountRow = typeof users.$inferSelect

export const accountView = (account: AccountRow) => ({
  id: account.id,
  external_id: account.partnerExternalId,
  name: account.businessName,
  email: account.email,
  code: account.uniqueCode,
  feedback_url: `${appUrl()}/${testingPartner() ? 'partners/sample' : 'f'}/${account.uniqueCode}`,
  summary_language: account.summaryLanguage,
  email_alerts: account.emailAlerts,
  branding: {
    question: account.feedbackQuestion,
    accent: account.accentColor,
    thank_you_message: account.thankYouMessage,
    google_review_url: account.googleReviewUrl,
    logo_url: logoPathFor(account.uniqueCode, account.logoKey),
  },
  widget: { key: account.widgetKey, sites: account.widgetOrigins },
  created_at: account.createdAt.toISOString(),
})

export type AccountInput = {
  name?: string
  email?: string
  summary_language?: string
  email_alerts?: boolean
  /** The partner's sites that may show this account's widget. */
  widget_sites?: Array<string> | null
  branding?: {
    question?: string | null
    accent?: string | null
    thank_you_message?: string | null
    google_review_url?: string | null
  }
}

export const findAccount = async (partnerId: string, externalId: string) =>
  (
    await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.partnerId, partnerId),
          eq(users.partnerExternalId, externalId),
        ),
      )
      .limit(1)
  ).at(0) ?? null

export const requireAccount = async (partnerId: string, externalId: string) => {
  const account = await findAccount(partnerId, externalId)
  if (!account) {
    throw new PartnerApiError(404, 'not_found', 'No account with that ID')
  }
  return account
}

const accountName = (value: string) => {
  const name = value.trim().replace(/\s+/g, ' ')
  if (!name || name.length > 100) {
    throw new PartnerApiError(
      422,
      'invalid_name',
      'Give the account a name of up to 100 characters',
    )
  }
  return name
}

const widgetSites = (sites: Array<string> | null) => {
  try {
    return parseOrigins(sites ?? [])
  } catch (error) {
    if (error instanceof WidgetError) {
      throw new PartnerApiError(422, 'invalid_widget_sites', error.message)
    }
    throw error
  }
}

const toBrandingPatch = (
  branding: AccountInput['branding'],
): Partial<typeof users.$inferInsert> => {
  if (!branding) return {}
  const patch: BrandingPatch = {
    feedbackQuestion: branding.question,
    accentColor: branding.accent,
    thankYouMessage: branding.thank_you_message,
    googleReviewUrl: branding.google_review_url,
  }
  return brandingChanges(patch)
}

/**
 * Creates the partner's account with this external ID, or updates it. The
 * login email is set once: changing it would hand the owner's login to
 * someone else, so a different email is refused rather than ignored.
 */
export const putAccount = async (
  partner: Partner,
  externalId: string,
  input: AccountInput,
): Promise<{ created: boolean; account: AccountRow }> => {
  checkExternalId(externalId, 'account')
  const fields: Partial<typeof users.$inferInsert> = {
    ...toBrandingPatch(input.branding),
    ...(input.name !== undefined && { businessName: accountName(input.name) }),
    ...(input.summary_language !== undefined && {
      summaryLanguage: summaryLanguage(input.summary_language),
    }),
    ...(input.email_alerts !== undefined && {
      emailAlerts: input.email_alerts,
    }),
    ...(input.widget_sites !== undefined && {
      widgetOrigins: widgetSites(input.widget_sites),
    }),
  }
  // Listing sites turns the widget on; the key then stays, so code already
  // on those sites keeps working.
  const needsKey = (fields.widgetOrigins?.length ?? 0) > 0
  const email = input.email?.trim().toLowerCase()

  const existing = await findAccount(partner.id, externalId)
  if (existing) {
    if (email && email !== existing.email) {
      throw new PartnerApiError(
        409,
        'email_cannot_change',
        "An account's login email can't be changed through the API",
      )
    }
    const [account] = await db
      .update(users)
      .set({
        ...fields,
        // Keeps a key another request has just set, so callers agree on it.
        ...(needsKey && {
          widgetKey: sql`coalesce(${users.widgetKey}, ${newWidgetKey()})`,
        }),
        updatedAt: new Date(),
      })
      .where(eq(users.id, existing.id))
      .returning()
    return { created: false, account }
  }

  if (!email || !fields.businessName) {
    throw new PartnerApiError(
      422,
      'missing_fields',
      'A new account needs a name and an email',
    )
  }
  const slug = testingPartner()
    ? randomBytes(18).toString('hex')
    : slugify(fields.businessName)
  const base = slug.length >= 2 ? slug : `${slug}-feedback`
  for (let n = 1; n <= 100; n++) {
    const created = (
      await db
        .insert(users)
        .values({
          summaryLanguage: partner.defaultSummaryLanguage ?? 'en',
          ...fields,
          ...(needsKey && { widgetKey: newWidgetKey() }),
          email,
          uniqueCode: n === 1 ? base : `${base}-${n}`,
          // The partner onboards the account, so there is no onboarding step.
          isVerified: true,
          partnerId: partner.id,
          partnerExternalId: externalId,
        })
        .onConflictDoNothing()
        .returning()
    ).at(0)
    if (created) return { created: true, account: created }

    // Another request made it first, or the email or code is taken.
    const raced = await findAccount(partner.id, externalId)
    if (raced) return putAccount(partner, externalId, input)
    const emailTaken = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.email, email),
          testingPartner() ? eq(users.partnerId, partner.id) : undefined,
        ),
      )
      .limit(1)
    if (emailTaken.length > 0) {
      throw new PartnerApiError(
        409,
        'email_in_use',
        'That email already has a Pulse account. Ask Pulse to link it.',
      )
    }
  }
  throw new PartnerApiError(409, 'code_unavailable', 'Try a different name')
}

const encodeCursor = (at: string, id: string) =>
  Buffer.from(JSON.stringify([at, id])).toString('base64url')

const decodeCursor = (cursor: string): [string, string] => {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(cursor, 'base64url').toString(),
    )
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      typeof value[1] === 'string' &&
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?$/.test(value[0]) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value[1],
      )
    ) {
      return [value[0], value[1]]
    }
  } catch {
    // Falls through to the error below.
  }
  throw new PartnerApiError(422, 'invalid_cursor', 'That cursor is not valid')
}

/** Accounts oldest first, a page at a time. */
export const listAccounts = async (
  partnerId: string,
  { limit, cursor }: { limit: number; cursor: string | null },
) => {
  const after = cursor ? decodeCursor(cursor) : null
  const rows = await db
    .select({ user: users, cursorAt: sql<string>`${users.createdAt}::text` })
    .from(users)
    .where(
      and(
        eq(users.partnerId, partnerId),
        after
          ? sql`(${users.createdAt}, ${users.id}) > (${after[0]}::timestamp, ${after[1]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(users.createdAt), asc(users.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    data: page.map((row) => accountView(row.user)),
    next_cursor:
      rows.length > limit && last
        ? encodeCursor(last.cursorAt, last.user.id)
        : null,
  }
}

// --- Spots ---

type SpotRow = typeof spots.$inferSelect

export const spotView = (
  account: Pick<AccountRow, 'uniqueCode'>,
  spot: Pick<SpotRow, 'id' | 'externalId' | 'name' | 'slug'>,
) => ({
  id: spot.id,
  external_id: spot.externalId,
  name: spot.name,
  slug: spot.slug,
  feedback_url: `${appUrl()}/${testingPartner() ? 'partners/sample' : 'f'}/${account.uniqueCode}?spot=${encodeURIComponent(spot.slug)}`,
})

export const listPartnerSpots = (userId: string) =>
  db
    .select()
    .from(spots)
    .where(and(eq(spots.userId, userId), isNull(spots.archivedAt)))
    .orderBy(asc(spots.createdAt))

/**
 * Creates or renames the spot with this external ID, and brings back one that
 * was archived. Its slug never changes, so printed QR codes keep working.
 */
export const putSpot = async (
  userId: string,
  externalId: string,
  rawName: string,
): Promise<{ created: boolean; spot: SpotRow }> => {
  checkExternalId(externalId, 'spot')
  const name = rawName.trim().replace(/\s+/g, ' ')
  if (!name || name.length > MAX_SPOT_NAME) {
    throw new SpotError(
      `Give it a name of up to ${MAX_SPOT_NAME} characters`,
      422,
    )
  }
  const updated = await db
    .update(spots)
    .set({ name, archivedAt: null })
    .where(and(eq(spots.userId, userId), eq(spots.externalId, externalId)))
    .returning()
  if (updated[0]) return { created: false, spot: updated[0] }

  // Counted before inserting, so two adds at once can pass the limit by one.
  const [{ active }] = await db
    .select({ active: count() })
    .from(spots)
    .where(and(eq(spots.userId, userId), isNull(spots.archivedAt)))
  if (active >= PARTNER_MAX_SPOTS) {
    throw new SpotError(`An account can have up to ${PARTNER_MAX_SPOTS}`, 422)
  }
  const created = await insertSpot(userId, name, externalId)
  // Null when a request with the same external ID won the race: update it.
  return created
    ? { created: true, spot: created }
    : putSpot(userId, externalId, rawName)
}

export const archivePartnerSpot = async (userId: string, externalId: string) =>
  (
    await db
      .update(spots)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(spots.userId, userId),
          eq(spots.externalId, externalId),
          isNull(spots.archivedAt),
        ),
      )
      .returning({ id: spots.id })
  ).length > 0

// --- Feedback ---

const feedbackColumns = {
  row: feedback,
  // As text, to the microsecond, so paging never skips or repeats a note.
  cursorAt: sql<string>`${feedback.createdAt}::text`,
  account: { id: users.id, externalId: users.partnerExternalId },
  spot: {
    id: spots.id,
    externalId: spots.externalId,
    name: spots.name,
    slug: spots.slug,
  },
}

type FeedbackRow = {
  row: typeof feedback.$inferSelect
  account: { id: string; externalId: string | null }
  spot: {
    id: string
    externalId: string | null
    name: string
    slug: string
  } | null
}

/**
 * A note as partners see it, in the API and in webhooks. The address a guest
 * left for a reply is never included: only Pulse uses it, once.
 */
export const feedbackView = ({ row, account, spot }: FeedbackRow) => ({
  id: row.id,
  account: { id: account.id, external_id: account.externalId },
  spot: spot
    ? {
        id: spot.id,
        external_id: spot.externalId,
        name: spot.name,
        slug: spot.slug,
      }
    : null,
  created_at: row.createdAt.toISOString(),
  status: row.status,
  source: row.source,
  channel: row.channel,
  duration: row.duration,
  has_audio: row.audioKey !== null,
  customer_name: row.customerName,
  sentiment: row.sentiment,
  language: row.language,
  transcript: row.transcript,
  translation: row.translation,
  translation_language: row.translationLanguage,
  summary: row.summary,
  themes: row.themes,
  likes: row.likes,
  dislikes: row.dislikes,
  context: row.context,
})

export type PartnerFeedback = ReturnType<typeof feedbackView>

const feedbackQuery = () =>
  db
    .select(feedbackColumns)
    .from(feedback)
    .innerJoin(users, eq(users.id, feedback.userId))
    .leftJoin(spots, eq(spots.id, feedback.spotId))

/** One note of one of the partner's accounts, or null. */
export const findPartnerFeedback = async (
  partnerId: string,
  feedbackId: string,
) => {
  const row = (
    await feedbackQuery()
      .where(and(eq(feedback.id, feedbackId), eq(users.partnerId, partnerId)))
      .limit(1)
  ).at(0)
  return row ? { view: feedbackView(row), audioKey: row.row.audioKey } : null
}

/** A note and its account's partner, for webhooks; null if no partner owns it. */
export const feedbackForEvent = async (
  feedbackId: string,
  connection: Pick<typeof db, 'select'> = db,
) => {
  const row = (
    await connection
      .select({ ...feedbackColumns, partnerId: users.partnerId })
      .from(feedback)
      .innerJoin(users, eq(users.id, feedback.userId))
      .leftJoin(spots, eq(spots.id, feedback.spotId))
      .where(eq(feedback.id, feedbackId))
      .limit(1)
  ).at(0)
  return row?.partnerId
    ? { partnerId: row.partnerId, feedback: feedbackView(row) }
    : null
}

/**
 * The partner's notes, oldest first, so a partner can sync by following
 * next_cursor until it is null. The since filter includes the boundary.
 */
export const listPartnerFeedback = async (
  partnerId: string,
  options: {
    limit: number
    cursor: string | null
    accountId: string | null
    since: Date | null
  },
) => {
  const after = options.cursor ? decodeCursor(options.cursor) : null
  const rows = await feedbackQuery()
    .where(
      and(
        eq(users.partnerId, partnerId),
        options.accountId ? eq(users.id, options.accountId) : undefined,
        options.since ? gte(feedback.createdAt, options.since) : undefined,
        after
          ? sql`(${feedback.createdAt}, ${feedback.id}) > (${after[0]}::timestamp, ${after[1]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(feedback.createdAt), asc(feedback.id))
    .limit(options.limit + 1)
  const page = rows.slice(0, options.limit)
  const last = page.at(-1)
  return {
    data: page.map(feedbackView),
    next_cursor:
      rows.length > options.limit && last
        ? encodeCursor(last.cursorAt, last.row.id)
        : null,
  }
}

/** The partner's newest notes, for its dashboard. */
export const recentPartnerFeedback = async (partnerId: string, limit: number) =>
  (
    await feedbackQuery()
      .where(eq(users.partnerId, partnerId))
      .orderBy(desc(feedback.createdAt), desc(feedback.id))
      .limit(limit)
  ).map(feedbackView)

// --- Usage ---

/** Pulses each account drew from the partner's pool in one calendar month (UTC). */
export const partnerUsage = async (partnerId: string, month: string) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new PartnerApiError(422, 'invalid_month', 'Use a month like 2026-12')
  }
  const rows = await db
    .select({
      id: partnerPulseUsage.accountId,
      externalId: partnerPulseUsage.accountExternalId,
      name: partnerPulseUsage.accountName,
      pulses: partnerPulseUsage.pulses,
    })
    .from(partnerPulseUsage)
    .where(
      and(
        eq(partnerPulseUsage.partnerId, partnerId),
        eq(partnerPulseUsage.month, month),
        gt(partnerPulseUsage.pulses, 0),
      ),
    )
    .orderBy(asc(partnerPulseUsage.accountExternalId))
  return {
    month,
    total: rows.reduce((sum, row) => sum + row.pulses, 0),
    accounts: rows.map((row) => ({
      id: row.id,
      external_id: row.externalId,
      name: row.name,
      pulses: row.pulses,
    })),
  }
}

export const creditsOf = (partnerId: string) =>
  db
    .select()
    .from(partnerCredits)
    .where(eq(partnerCredits.partnerId, partnerId))
    .orderBy(asc(partnerCredits.createdAt))
