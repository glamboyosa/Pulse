import { redirect } from 'next/navigation'
import { getCurrentUser } from '../../actions/auth'
import type { ReactNode } from 'react'

import { DashboardHeader } from '@/components/dashboard-header'
import { DashboardStats } from '@/components/dashboard-stats'
import { DashboardTabs } from '@/components/dashboard-tabs'
import { getFeedbackStats } from '@/server/feedback-queries'

/**
 * The parts of the dashboard both tabs share. A layout stays put when the
 * owner switches tabs, so only the tab's own content loads.
 */
export default async function DashboardLayout({
  children,
}: {
  children: ReactNode
}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const stats = await getFeedbackStats(user.id)

  return (
    <div className="min-h-screen bg-background">
      <DashboardHeader user={user} />
      <main id="main" className="mx-auto max-w-7xl px-4 py-8">
        <div className="mb-6">
          <p className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
            Welcome back
          </p>
          <h1 className="text-4xl font-extrabold tracking-tighter md:text-6xl">
            {user.businessName ?? user.name}
          </h1>
        </div>
        {user.freePulsesWithheld && user.pulsesRemaining === 0 && (
          // A real owner caught by the free-pulse checks gets a way out.
          <p className="mb-6 rounded-lg border-2 border-foreground bg-card p-4 font-semibold">
            {user.freePulsesWithheld === 'inbox'
              ? 'This account started without free pulses because this email already had them on another Pulse account.'
              : 'This account started without free pulses because several new accounts were set up from this connection recently.'}{' '}
            If that&apos;s not right, email{' '}
            <a
              href="mailto:support@pulseapp.click?subject=Free%20pulses"
              className="underline underline-offset-4"
            >
              support@pulseapp.click
            </a>{' '}
            and we&apos;ll sort it out.
          </p>
        )}
        <DashboardStats
          pulsesRemaining={user.pulsesRemaining || 0}
          partnerName={user.partnerName}
          totalFeedback={stats.totalFeedback}
          avgDuration={stats.avgDuration}
          thisWeekCount={stats.thisWeekCount}
        />
        <DashboardTabs />
        <div className="mt-8">{children}</div>
      </main>
    </div>
  )
}
