import { redirect } from 'next/navigation'
import { after } from 'next/server'

import { getCurrentUser } from '../../actions/auth'
import { FeedbackList } from '@/components/feedback-list'
import { PurchaseReturn } from '@/components/purchase-return'
import { QRCodeSection } from '@/components/qr-code-section'
import { SpotsSection } from '@/components/spots-section'
import { VouchersCard } from '@/components/vouchers-card'
import { purchasedSince } from '@/server/billing'
import { listFeedback } from '@/server/feedback-queries'
import { retryStuckAnalyses } from '@/server/feedback-submission'
import { listSpots } from '@/server/spots'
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

  const [feedback, spots, voucherStats, vouchersOn, credited] =
    await Promise.all([
      listFeedback(user.id),
      listSpots(user.id),
      monthlyVoucherStats(user.id),
      voucherSettings(user.id).then((settings) => settings.enabled),
      backFromCheckout && purchasedSince(user.id, checkoutStarted),
    ])

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
      {backFromCheckout && <PurchaseReturn credited={credited} />}
      <div className="lg:col-span-2">
        <FeedbackList
          hasFeedback={feedback.length > 0}
          initialData={feedback}
        />
      </div>
      <div className="space-y-8">
        {(vouchersOn || voucherStats.issued > 0) && (
          <VouchersCard {...voucherStats} />
        )}
        <QRCodeSection uniqueCode={user.uniqueCode || ''} />
        <SpotsSection code={user.uniqueCode || ''} initialSpots={spots} />
      </div>
    </div>
  )
}
