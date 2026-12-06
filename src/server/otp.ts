import { and, desc, eq, gt, lt, sql } from 'drizzle-orm'

import { db } from '@/db/index'
import { otpCodes } from '@/db/schema'
import { OTP_MAX_ATTEMPTS } from '@/lib/otp'

/**
 * Spends the latest code sent to this (lowercase) email. Returns null when the
 * code is right, or the message to show when it isn't.
 */
export const consumeOtp = async (
  email: string,
  code: string,
): Promise<string | null> => {
  const latest = (
    await db
      .select({ id: otpCodes.id })
      .from(otpCodes)
      .where(and(eq(otpCodes.email, email), eq(otpCodes.used, false)))
      .orderBy(desc(otpCodes.createdAt))
      .limit(1)
  ).at(0)

  // Every guess is counted in the same statement that checks the limit, so
  // parallel requests can't get more than OTP_MAX_ATTEMPTS guesses at a code.
  const otpRecord = latest
    ? (
        await db
          .update(otpCodes)
          .set({ attempts: sql`${otpCodes.attempts} + 1` })
          .where(
            and(
              eq(otpCodes.id, latest.id),
              eq(otpCodes.used, false),
              lt(otpCodes.attempts, OTP_MAX_ATTEMPTS),
              gt(otpCodes.expiresAt, new Date()),
            ),
          )
          .returning({ id: otpCodes.id, code: otpCodes.code })
      ).at(0)
    : undefined

  if (!otpRecord) {
    return 'Invalid or expired code. Please request a new one.'
  }

  if (otpRecord.code !== code.trim()) {
    return 'That code is not right. Check the email and try again.'
  }

  // Mark the code used; the condition makes a second use of the same code fail.
  const consumed = await db
    .update(otpCodes)
    .set({ used: true })
    .where(and(eq(otpCodes.id, otpRecord.id), eq(otpCodes.used, false)))
    .returning({ id: otpCodes.id })
  if (consumed.length === 0) {
    return 'Invalid or expired code. Please request a new one.'
  }
  return null
}
