'use server'

import { redirect } from 'next/navigation'

import {
  createPartnerSession,
  deletePartnerSession,
  getPartnerSession,
} from '../../lib/session'
import { createPartnerCheckout } from '@/server/billing'
import { consumeOtp } from '@/server/otp'
import { partnerByContactEmail, partnerById } from '@/server/partners'

/**
 * Signs in a partner's contact with an emailed code, the same codes owners
 * use. Only the partner's contact email gets in.
 */
export async function partnerLoginAction(
  _prev: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error: string }> {
  const email = formData.get('email')
  const otpCode = formData.get('otpCode')
  if (typeof email !== 'string' || typeof otpCode !== 'string') {
    return { error: 'Email and code are required' }
  }

  const normalizedEmail = email.trim().toLowerCase()
  const otpError = await consumeOtp(normalizedEmail, otpCode)
  if (otpError) return { error: otpError }

  const partner = await partnerByContactEmail(normalizedEmail)
  if (!partner) {
    return {
      error:
        'This email is not a partner contact. Email support@pulseapp.click to get access.',
    }
  }
  await createPartnerSession(partner.id, partner.contactEmail)
  redirect('/partner')
}

export async function partnerLogoutAction() {
  await deletePartnerSession()
  redirect('/partner/login')
}

/**
 * The signed-in partner, or null. Changing the contact email ends the old
 * contact's session.
 */
export async function getCurrentPartner() {
  const session = await getPartnerSession()
  if (!session) return null
  const partner = await partnerById(session.partnerId)
  return partner?.contactEmail === session.email ? partner : null
}

/** Sends the signed-in partner to checkout for one of the top-up sizes. */
export async function buyPartnerPulsesAction(
  _prev: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error: string }> {
  const partner = await getCurrentPartner()
  if (!partner) redirect('/partner/login')

  let url: string
  try {
    const pulses = Number(formData.get('pulses'))
    url = (await createPartnerCheckout(partner, pulses)).url
  } catch (error) {
    // The buttons only offer valid sizes, so any failure is ours to log.
    console.error('[partner checkout] could not start', error)
    return { error: "Checkout didn't start. Please try again." }
  }
  redirect(url)
}
