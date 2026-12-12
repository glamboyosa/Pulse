import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'

import type { DigestContent } from '@/server/digest'
import type { SummaryLanguage } from '@/lib/summary-language'
import type { WidgetContext } from '@/server/widget'

// A company that offers Pulse to its own customers, such as a restaurant POS.
// It owns many accounts, pays for their pulses from one pool, and sets the
// theme and badge their feedback pages start from. See src/server/partners.ts.
export const partners = pgTable('partners', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  // Gets low-balance and webhook-trouble emails.
  contactEmail: text('contact_email').notNull(),
  // Shared by every account the partner owns. See claimPulse.
  pulsesRemaining: integer('pulses_remaining').default(0).notNull(),
  // A low-balance email and a pulses.low event when the pool reaches this.
  lowBalanceAt: integer('low_balance_at').default(50).notNull(),
  // Defaults for the partner's accounts. An account's own setting wins.
  defaultQuestion: text('default_question'),
  defaultAccent: text('default_accent'),
  defaultThankYouMessage: text('default_thank_you_message'),
  defaultSummaryLanguage: text(
    'default_summary_language',
  ).$type<SummaryLanguage>(),
  // The footer on feedback pages: 'pulse' (Powered by Pulse), 'cobrand' (the
  // partner's label next to Pulse's) or 'none'. Set by Pulse, not the partner,
  // because it is part of the deal.
  badgeMode: text('badge_mode').$type<BadgeMode>().default('pulse').notNull(),
  badgeLabel: text('badge_label'),
  badgeUrl: text('badge_url'),
  // Shown on feedback pages when the badge is 'none', so guests can still
  // find who handles their data.
  privacyUrl: text('privacy_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export type BadgeMode = 'pulse' | 'cobrand' | 'none'

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash'), // Optional - using OTP auth
    businessName: text('business_name'),
    businessType: text('business_type'),
    uniqueCode: text('unique_code').unique(), // Unique code for QR/link (e.g., "acme-cafe")
    isVerified: boolean('is_verified').default(false).notNull(),
    pulsesRemaining: integer('pulses_remaining').default(0).notNull(),
    // Why a new account got no free pulses ('inbox' or 'connection'), so the
    // dashboard can say so and point to support.
    freePulsesWithheld: text('free_pulses_withheld'),
    // Branding on the customer page, all optional. See src/server/branding.ts.
    feedbackQuestion: text('feedback_question'),
    accentColor: text('accent_color'),
    logoKey: text('logo_key'),
    googleReviewUrl: text('google_review_url'),
    thankYouMessage: text('thank_you_message'),
    // The website widget, off until the owner creates a key. The key is public;
    // only pages on the listed origins may use it. See src/server/widget.ts.
    widgetKey: text('widget_key').unique(),
    widgetOrigins: text('widget_origins').array().default([]).notNull(),
    // A reward for leaving feedback, whatever it says. See src/server/vouchers.ts.
    voucherEnabled: boolean('voucher_enabled').default(false).notNull(),
    voucherOffer: text('voucher_offer'),
    voucherExpiryDays: integer('voucher_expiry_days').default(30).notNull(),
    voucherMonthlyCap: integer('voucher_monthly_cap').default(50).notNull(),
    // The tagged link the owner first arrived from. See src/lib/signup-source.ts.
    signupSource: text('signup_source'),
    // What translations, summaries, themes and digests are written in. Guessed
    // from the signup country. See src/lib/summary-language.ts.
    summaryLanguage: text('summary_language')
      .$type<SummaryLanguage>()
      .default('en')
      .notNull(),
    // Emails the owner about each new note. Partners may turn it off when they
    // show feedback in their own product instead.
    emailAlerts: boolean('email_alerts').default(true).notNull(),
    // Set for an account a partner made. Its pulses come from the partner's pool.
    partnerId: uuid('partner_id').references(() => partners.id),
    // The partner's own ID for this account, such as its location ID.
    partnerExternalId: text('partner_external_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [unique().on(table.partnerId, table.partnerExternalId)],
)

// A place a QR code points to: a branch, a table, an event. Owners archive
// rather than delete, so old feedback keeps its label.
export const spots = pgTable(
  'spots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    name: text('name').notNull(),
    // In the QR link: /f/<business code>?spot=<slug>
    slug: text('slug').notNull(),
    // A partner's own ID for the place, such as its table ID.
    externalId: text('external_id'),
    archivedAt: timestamp('archived_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique().on(table.userId, table.slug),
    unique().on(table.userId, table.externalId),
  ],
)

export const feedback = pgTable('feedback', {
  submissionKey: text('submission_key').unique(),
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  spotId: uuid('spot_id').references(() => spots.id),
  // The partner whose pool paid for this note, for usage reports.
  partnerId: uuid('partner_id').references(() => partners.id),
  // 'voice' for recordings; 'text' when the customer couldn't record and typed.
  source: text('source').default('voice').notNull(),
  // Where it was left: 'qr' (the feedback page), 'widget' (a website) or
  // 'test' (the owner's free test note from the walkthrough).
  channel: text('channel').default('qr').notNull(),
  // For the widget: the page, browser and user it came from. Untrusted: it
  // was sent by the host website. See WidgetContext in src/server/widget.ts.
  context: jsonb('context').$type<WidgetContext>(),
  // Close the loop: an address the customer chose to leave for one reply.
  // Never shown to the owner; Pulse sends the reply.
  contactEmail: text('contact_email'),
  replyText: text('reply_text'),
  repliedAt: timestamp('replied_at'),
  customerName: text('customer_name'),
  audioUrl: text('audio_url'), // Presigned URL to stored audio file (expires)
  audioKey: text('audio_key'), // R2 key for the audio file (permanent, can regenerate URLs)
  transcript: text('transcript'),
  sentiment: text('sentiment'), // 'positive', 'neutral', 'negative'
  language: text('language'), // as spoken, in English: 'French', 'Nigerian Pidgin'
  // Into the owner's summary language; null when spoken in it.
  translation: text('translation'),
  // The owner's summary language when this note was analysed, which the
  // translation, summary and themes are written in.
  translationLanguage: text('translation_language')
    .$type<SummaryLanguage>()
    .default('en')
    .notNull(),
  summary: text('summary'),
  themes: text('themes').array().default([]).notNull(),
  // Short phrases in the owner's summary language, e.g. "spicy jollof rice".
  likes: text('likes').array().default([]).notNull(),
  dislikes: text('dislikes').array().default([]).notNull(),
  duration: integer('duration'), // Duration in seconds
  // 'processing' until transcription and analysis finish, then 'ready' or 'failed'
  status: text('status').default('ready').notNull(),
  // A null deadline distinguishes silence from a provider outage.
  recordingLevels: integer('recording_levels').array(),
  balanceAfter: integer('balance_after'),
  analysisRetryAt: timestamp('analysis_retry_at'),
  creationPending: boolean('creation_pending').default(false).notNull(),
  analysisAttempts: integer('analysis_attempts').default(0).notNull(),
  analysisStartedAt: timestamp('analysis_started_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// One voucher per feedback. The offer is copied, so later edits to the
// owner's offer don't change vouchers already issued.
export const vouchers = pgTable(
  'vouchers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    feedbackId: uuid('feedback_id')
      .references(() => feedback.id, { onDelete: 'set null' })
      .unique(),
    code: text('code').notNull(),
    offer: text('offer').notNull(),
    // HMAC of the customer's IP, to limit vouchers per connection.
    ipHash: text('ip_hash'),
    expiresAt: timestamp('expires_at').notNull(),
    redeemedAt: timestamp('redeemed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [unique().on(table.userId, table.code)],
)

export const pulsePurchases = pgTable('pulse_purchases', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  amount: integer('amount').notNull(),
  price: integer('price').notNull(), // Price in cents
  // Polar order id. Unique so a redelivered webhook can't credit the same order twice.
  stripePaymentId: text('stripe_payment_id').unique(),
  refundedPulses: integer('refunded_pulses').default(0).notNull(),
  status: text('status').default('completed').notNull(), // 'completed', 'partially_refunded', 'refunded'
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const otpCodes = pgTable('otp_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  code: text('code').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  used: boolean('used').default(false).notNull(),
  attempts: integer('attempts').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Rate limiting table (simple fixed-window counters)
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').default(0).notNull(),
  resetAt: timestamp('reset_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Inboxes that have had free pulses, as keyed fingerprints. Kept when an
// account is deleted, so deleting and signing up again doesn't refill them.
export const freePulseGrants = pgTable('free_pulse_grants', {
  mailboxHash: text('mailbox_hash').primaryKey(),
  grantedAt: timestamp('granted_at').defaultNow().notNull(),
})

// One AI digest per owner per week (weeks start Monday, UTC). An owner can
// rewrite the current week's from the Insights tab; the Monday cron claims the
// week that just ended by setting sendingAt, so nobody is emailed twice.
export const weeklyDigests = pgTable(
  'weekly_digests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    weekStart: date('week_start').notNull(),
    content: jsonb('content').$type<DigestContent>(),
    sendingAt: timestamp('sending_at'),
    emailedAt: timestamp('emailed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [unique().on(table.userId, table.weekStart)],
)

// Keys a partner's server uses for the partner API. Only a hash is stored.
export const partnerApiKeys = pgTable('partner_api_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  partnerId: uuid('partner_id')
    .references(() => partners.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  // The first characters, so a partner can tell keys apart.
  prefix: text('prefix').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  lastUsedAt: timestamp('last_used_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Pulses added to a partner's pool, usually against an invoice. The reference
// is unique, so the same invoice can't be credited twice.
export const partnerCredits = pgTable('partner_credits', {
  id: uuid('id').primaryKey().defaultRandom(),
  partnerId: uuid('partner_id')
    .references(() => partners.id, { onDelete: 'cascade' })
    .notNull(),
  pulses: integer('pulses').notNull(),
  priceCents: integer('price_cents'),
  currency: text('currency'),
  reference: text('reference').notNull().unique(),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Pulses each account drew from its partner's pool, per calendar month (UTC).
// Kept apart from feedback so deleting a note or an account never lowers what
// the partner used; the account's IDs and name are copied for the same reason.
export const partnerPulseUsage = pgTable(
  'partner_pulse_usage',
  {
    partnerId: uuid('partner_id')
      .references(() => partners.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: uuid('account_id').notNull(),
    accountExternalId: text('account_external_id'),
    accountName: text('account_name'),
    // 'YYYY-MM'
    month: text('month').notNull(),
    pulses: integer('pulses').default(0).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.partnerId, table.month, table.accountId] }),
  ],
)

// Where a partner wants events sent. No events listed means all of them.
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  partnerId: uuid('partner_id')
    .references(() => partners.id, { onDelete: 'cascade' })
    .notNull(),
  url: text('url').notNull(),
  description: text('description'),
  events: text('events').array().default([]).notNull(),
  // Signs each delivery (Standard Webhooks). Stored as is: it must be
  // readable to sign, like the other secrets this database holds.
  secret: text('secret').notNull(),
  // Since the first failure in a row; cleared by a success.
  failingSince: timestamp('failing_since'),
  disabledAt: timestamp('disabled_at'),
  disabledReason: text('disabled_reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// One event for one endpoint, and the log of trying to send it. Payloads can
// hold transcripts, so rows go when their note or account does, and after
// WEBHOOK_LOG_DAYS. feedback_id has no foreign key so a deleted note leaves
// nothing behind to block it.
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    endpointId: uuid('endpoint_id')
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' })
      .notNull(),
    partnerId: uuid('partner_id')
      .references(() => partners.id, { onDelete: 'cascade' })
      .notNull(),
    // The same for every endpoint and every retry: receivers dedupe on it.
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    feedbackId: uuid('feedback_id'),
    payload: jsonb('payload').notNull(),
    // 'pending' until a 2xx ('delivered') or the last retry ('failed').
    status: text('status').default('pending').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    nextAttemptAt: timestamp('next_attempt_at').defaultNow().notNull(),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    deliveredAt: timestamp('delivered_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('webhook_deliveries_due_idx').on(table.status, table.nextAttemptAt),
    index('webhook_deliveries_feedback_idx').on(table.feedbackId),
    index('webhook_deliveries_partner_idx').on(
      table.partnerId,
      table.createdAt,
      table.id,
    ),
  ],
)

export type Partner = typeof partners.$inferSelect
export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Feedback = typeof feedback.$inferSelect
export type NewFeedback = typeof feedback.$inferInsert
export type PulsePurchase = typeof pulsePurchases.$inferSelect
export type NewPulsePurchase = typeof pulsePurchases.$inferInsert
export type OtpCode = typeof otpCodes.$inferSelect
export type NewOtpCode = typeof otpCodes.$inferInsert
export type RateLimit = typeof rateLimits.$inferSelect
export type NewRateLimit = typeof rateLimits.$inferInsert
