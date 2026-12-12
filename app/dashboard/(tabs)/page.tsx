import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'

import { getCurrentUser } from '../../actions/auth'
import { FeedbackList } from '@/components/feedback-list'
import {
  OwnerWalkthrough,
  ReplayWalkthrough,
} from '@/components/owner-walkthrough'
import { PurchaseReturn } from '@/components/purchase-return'
import { QRCodeSection } from '@/components/qr-code-section'
import { SpotsSection } from '@/components/spots-section'
import { VouchersCard } from '@/components/vouchers-card'
import { walkthroughCookie } from '@/lib/walkthrough'
import { purchasedSince } from '@/server/billing'
import { brandingFor } from '@/server/branding'
import { listFeedback } from '@/server/feedback-queries'
import { retryStuckAnalyses } from '@/server/feedback-submission'
import { listSpots } from '@/server/spots'
import { testNoteToken, testNotesLeft } from '@/server/test-notes'
import { monthlyVoucherStats, voucherSettings } from '@/server/vouchers'

export default async function FeedbackTab({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | Array<string>>>
}) {
  const params = await searchParams
  // A bare ?insights also means Insights. next.config.js redirects
  // ?tab=insights, but its rules can't match a query key with no value.
  if ('insights' in params) redirect('/dashboard/insights')
  const backFromCheckout = params.payment === 'success'
  // Checkouts started before `after` was added return without it; for those,
  // any purchase in the last ten minutes counts.
  const sentAt = new Date(Number(params.after))
  const checkoutStarted =
    typeof params.after === 'string' &&
    /^\d+$/.test(params.after) &&
    !Number.isNaN(sentAt.getTime())
      ? sentAt
      : new Date(Date.now() - 10 * 60_000)

  const user = await getCurrentUser()
  if (!user) redirect('/login')
  after(() => retryStuckAnalyses(user.id))

  // The walkthrough is for owners, not accounts a partner runs.
  const code = user.partnerName ? null : user.uniqueCode
  const [
    feedback,
    spots,
    voucherStats,
    vouchersOn,
    credited,
    branding,
    testNotes,
  ] = await Promise.all([
    listFeedback(user.id),
    listSpots(user.id),
    monthlyVoucherStats(user.id),
    voucherSettings(user.id).then((settings) => settings.enabled),
    backFromCheckout && purchasedSince(user.id, checkoutStarted),
    code ? brandingFor(code) : null,
    testNotesLeft(user.id),
  ])
  const progress = {
    userId: user.id,
    // It opens by itself while there are no notes yet.
    autoStart: feedback.length === 0,
    saved: (await cookies()).get(walkthroughCookie(user.id))?.value ?? null,
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
      {backFromCheckout && <PurchaseReturn credited={credited} />}
      {code && branding && (
        <OwnerWalkthrough
          {...progress}
          email={user.email}
          question={branding.question}
          logoUrl={branding.logoUrl}
          testPath={
            testNotes > 0
              ? `/f/${code}?test=${testNoteToken(code)}`
              : `/f/${code}`
          }
          testNotesLeft={testNotes}
        />
      )}
      <div className="min-w-0 lg:col-span-2">
        <nav
          aria-label="Share feedback links"
          className="mb-6 flex gap-3 lg:hidden"
        >
          <a
            href="#qr-code"
            className="flex min-h-11 items-center rounded-lg border-2 border-foreground bg-accent px-4 font-bold shadow-brutal-sm"
          >
            Your QR code
          </a>
          <a
            href="#spots"
            className="flex min-h-11 items-center rounded-lg border-2 border-foreground bg-card px-4 font-bold shadow-brutal-sm"
          >
            Spots
          </a>
        </nav>
        <FeedbackList initialData={feedback} />
      </div>
      <div className="min-w-0 space-y-8">
        <div id="qr-code" className="scroll-mt-4">
          <QRCodeSection uniqueCode={user.uniqueCode || ''} />
        </div>
        <div id="spots" className="scroll-mt-4">
          <SpotsSection code={user.uniqueCode || ''} initialSpots={spots} />
        </div>
        {code && <ReplayWalkthrough {...progress} />}
        {(vouchersOn || voucherStats.issued > 0) && (
          <VouchersCard {...voucherStats} />
        )}
      </div>
    </div>
  )
}
