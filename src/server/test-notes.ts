import { createHmac, timingSafeEqual } from 'node:crypto'
import { sql } from 'drizzle-orm'

import { db } from '@/db/index'
import { env } from '@/env'

// The walkthrough lets an owner try their own page without spending a pulse.
// The free notes are capped per account, for its whole life.
export const TEST_NOTE_LIMIT = 3
const LINK_TTL_MS = 24 * 60 * 60 * 1000

// The count lives in rate_limits as a counter that never resets.
export const testNoteKey = (userId: string) => `test-note:${userId}`

const sign = (code: string, expires: string) => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return createHmac('sha256', env.SESSION_SECRET)
    .update(`test-note:${code}:${expires}`)
    .digest('base64url')
    .slice(0, 22)
}

/**
 * The `test` value for an owner's own feedback link. Short, so the QR code
 * stays easy to scan, and tied to the business code.
 */
export const testNoteToken = (code: string, now = Date.now()) => {
  const expires = (now + LINK_TTL_MS).toString(36)
  return `${expires}.${sign(code, expires)}`
}

export const isTestNoteToken = (code: string, token: string) => {
  const [expires, signature = ''] = token.split('.')
  const expected = Buffer.from(sign(code, expires))
  const given = Buffer.from(signature)
  return (
    given.length === expected.length &&
    timingSafeEqual(given, expected) &&
    parseInt(expires, 36) > Date.now()
  )
}

export const testNotesLeft = async (userId: string) => {
  const result = await db.execute<{ count: number }>(
    sql`select count from rate_limits where key = ${testNoteKey(userId)}`,
  )
  return Math.max(0, TEST_NOTE_LIMIT - (result.rows.at(0)?.count ?? 0))
}
