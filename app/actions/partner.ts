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
import { PartnerApprovalError, approvePartner } from '@/server/partner-approval'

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
        'This email is not a partner contact. Email support@pulseapp.click to get set up, usually within one business day.',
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

/**
 * Approves a partner request from the link in a forwarded email. The signed
 * link is the credential; the page only asks for a click so link scanners
 * that open emails can't approve anyone.
 */
export async function approvePartnerAction(formData: FormData) {
  const email = formData.get('email')
  const name = formData.get('name')
  const token = formData.get('token')
  if (
    typeof email !== 'string' ||
    typeof name !== 'string' ||
    typeof token !== 'string'
  ) {
    redirect('/partner/approve?error=invalid')
  }

  let outcome: string
  try {
    const { created } = await approvePartner({ email, name, token })
    outcome = created ? 'approved' : 'exists'
  } catch (error) {
    if (!(error instanceof PartnerApprovalError)) throw error
    const back = new URLSearchParams({
      email,
      name,
      token,
      error: error.message,
    })
    redirect(`/partner/approve?${back}`)
  }
  redirect(`/partner/approve?${new URLSearchParams({ email, outcome })}`)
}
