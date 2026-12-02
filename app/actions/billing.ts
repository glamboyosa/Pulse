'use server'

import { redirect } from 'next/navigation'

import { getCurrentUser } from './auth'
import { customerPortalUrl } from '@/server/billing'

/** Sends the owner to Polar's customer portal for receipts and invoices. */
export async function openCustomerPortalAction() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=/dashboard/billing')

  let url: string
  try {
    url = await customerPortalUrl(user)
  } catch (error) {
    console.error('[polar] could not open customer portal', { error })
    redirect('/dashboard/billing?portal=unavailable')
  }
  redirect(url)
}
