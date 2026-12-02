'use server'

import { redirect } from 'next/navigation'

import { getCurrentUser } from './auth'
import {
  PUBLIC_PORTAL,
  customerPortalUrl,
  polarEnvironment,
} from '@/server/billing'

/** Sends the owner to Polar's customer portal for receipts and invoices. */
export async function openCustomerPortalAction() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=/dashboard/billing')

  let url: string
  try {
    url = await customerPortalUrl(user.id)
  } catch (error) {
    // Any failure, such as an owner Polar only knows by email, falls back to
    // the public portal, where owners sign in by email.
    console.error('[polar] could not open customer portal', { error })
    url = PUBLIC_PORTAL[polarEnvironment()]
  }
  redirect(url)
}
