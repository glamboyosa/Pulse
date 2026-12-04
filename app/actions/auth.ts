'use server'

import { after } from 'next/server'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { and, desc, eq, gt, lt, sql } from 'drizzle-orm'

import { createSession, deleteSession, getSession } from '../../lib/session'
import { db } from '@/db/index'
import { env } from '@/env'
import { sendSignupAlert } from '@/lib/email/signup-alert'
import { otpCodes, partners, users } from '@/db/schema'
import { OTP_MAX_ATTEMPTS } from '@/lib/otp'
import { getUserById } from '@/lib/auth-helpers'
import { dashboardReturnPath } from '@/lib/return-path'
import { SIGNUP_SOURCE_COOKIE, parseSignupSource } from '@/lib/signup-source'
import { summaryLanguageForCountry } from '@/lib/summary-language'
import { deleteAccount } from '@/server/account-data'
import { freePulsesFor } from '@/server/free-pulses'
import { ipFromHeaders } from '@/server/rate-limit'

export async function loginAction(
  prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error: string }> {
  const email = formData.get('email') as string
  const otpCode = formData.get('otpCode') as string

  if (!email || !otpCode) {
    return { error: 'Email and OTP code are required' }
  }

  const latest = (
    await db
      .select({ id: otpCodes.id })
      .from(otpCodes)
      .where(
        and(eq(otpCodes.email, email.toLowerCase()), eq(otpCodes.used, false)),
      )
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
    return { error: 'Invalid or expired code. Please request a new one.' }
  }

  if (otpRecord.code !== otpCode.trim()) {
    return { error: 'That code is not right. Check the email and try again.' }
  }

  // Mark the code used; the condition makes a second use of the same code fail.
  const consumed = await db
    .update(otpCodes)
    .set({ used: true })
    .where(and(eq(otpCodes.id, otpRecord.id), eq(otpCodes.used, false)))
    .returning({ id: otpCodes.id })
  if (consumed.length === 0) {
    return { error: 'Invalid or expired code. Please request a new one.' }
  }

  const normalizedEmail = email.toLowerCase()
  let user = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1)

  if (user.length === 0) {
    const requestHeaders = await headers()
    const ip = ipFromHeaders(requestHeaders)
    // The same country Vercel gives the pricing page for local currency.
    const summaryLanguage = summaryLanguageForCountry(
      requestHeaders.get('x-vercel-ip-country'),
    )
    const signupSource = parseSignupSource(
      (await cookies()).get(SIGNUP_SOURCE_COOKIE)?.value,
    )
    // One transaction, so free pulses are only marked as given once the
    // account really exists.
    const { account, created, freePulses } = await db.transaction(
      async (tx) => {
        await tx.execute(sql`savepoint signup_grant`)
        const free = await freePulsesFor(normalizedEmail, ip, tx)
        const inserted = (
          await tx
            .insert(users)
            .values({
              email: normalizedEmail,
              isVerified: false,
              pulsesRemaining: free.pulses,
              freePulsesWithheld: free.reason,
              signupSource,
              summaryLanguage,
            })
            .onConflictDoNothing({ target: users.email })
            .returning()
        ).at(0)

        if (inserted) {
          return { account: inserted, created: true, freePulses: free }
        }

        await tx.execute(sql`rollback to savepoint signup_grant`)
        const [existing] = await tx
          .select()
          .from(users)
          .where(eq(users.email, normalizedEmail))
          .limit(1)
        return { account: existing, created: false, freePulses: free }
      },
    )

    user = [account]
    const alertTo = env.SIGNUP_ALERT_EMAIL
    if (created && alertTo) {
      // After the response, so a slow or failed alert never holds up a login.
      after(() =>
        sendSignupAlert({
          to: alertTo,
          email: account.email,
          source: account.signupSource,
          noFreePulses: freePulses.reason,
        }).catch((error: unknown) => {
          console.error('[signup alert]', error)
        }),
      )
    }
  }

  const userData = user[0]

  await createSession(userData.id, userData.email)

  if (!userData.uniqueCode) {
    redirect('/onboarding')
  }

  redirect(dashboardReturnPath(formData.get('next')))
}

/**
 * Deletes the signed-in owner's account after they type their feedback code
 * to confirm, then signs them out.
 */
export async function deleteAccountAction(
  _prev: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error: string }> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const typed = formData.get('confirm')
  // An owner who never finished onboarding has no code to type.
  const expected = user.uniqueCode ?? 'DELETE'
  if (typeof typed !== 'string' || typed.trim() !== expected) {
    return { error: 'Type your feedback code exactly to confirm.' }
  }
  await deleteAccount(user.id)
  await deleteSession()
  redirect('/')
}

export async function logoutAction() {
  await deleteSession()
  redirect('/')
}

export async function getCurrentUser() {
  const session = await getSession()

  if (!session) {
    return null
  }

  const user = await getUserById(session.userId)

  if (!user) {
    return null
  }

  // A partner's account gets its pulses from the partner, not from buying.
  const partner = user.partnerId
    ? (
        await db
          .select({ name: partners.name })
          .from(partners)
          .where(eq(partners.id, user.partnerId))
      ).at(0)
    : undefined

  return {
    id: user.id,
    email: user.email,
    name: user.businessName || user.email.split('@')[0] || 'User',
    businessName: user.businessName || null,
    businessType: user.businessType || null,
    uniqueCode: user.uniqueCode || null,
    isVerified: user.isVerified,
    pulsesRemaining: Math.max(0, user.pulsesRemaining),
    freePulsesWithheld: user.freePulsesWithheld,
    partnerName: partner?.name ?? null,
  }
}
