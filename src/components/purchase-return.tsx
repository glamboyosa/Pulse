'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'

const EVERY_MS = 3_000
const GIVE_UP_MS = 120_000

// Module state, not component state: the owner may leave for Billing before
// the purchase lands, and the dashboard they come back to is cached, so the
// refreshes keep going without this component. Polar's return is a full page
// load, which resets it for the next purchase.
let timer: ReturnType<typeof setInterval> | undefined

const stop = () => {
  clearInterval(timer)
  timer = undefined
}

/**
 * Polar sends the owner back to /dashboard?payment=success, possibly before
 * its webhook has credited the pulses. Refresh until it has, so the header
 * and stats show what they paid for without a reload.
 */
export const PurchaseReturn = ({ credited }: { credited: boolean }) => {
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (credited) {
      stop()
      router.replace(pathname, { scroll: false })
      return
    }
    if (timer) return
    timer = setInterval(() => router.refresh(), EVERY_MS)
    setTimeout(stop, GIVE_UP_MS)
  }, [credited, pathname, router])

  return null
}
