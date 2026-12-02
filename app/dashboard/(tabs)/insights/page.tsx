import { redirect } from 'next/navigation'
import { after } from 'next/server'

import { getCurrentUser } from '../../../actions/auth'
import { InsightsPanel } from '@/components/insights-panel'
import {
  MIN_FEEDBACK_FOR_DIGEST,
  countReadyFeedback,
  currentWeek,
  latestDigest,
} from '@/server/digest'
import { retryStuckAnalyses } from '@/server/feedback-submission'
import { getInsights, themeTracks } from '@/server/insights'

export default async function InsightsTab() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  after(() => retryStuckAnalyses(user.id))

  const [insights, digest, canWriteDigest] = await Promise.all([
    getInsights(user.id),
    latestDigest(user.id),
    countReadyFeedback(user.id, currentWeek()).then(
      (n) => n >= MIN_FEEDBACK_FOR_DIGEST,
    ),
  ])
  // Each theme's recordings, for "Play all", from the same period.
  const tracks = await themeTracks(
    user.id,
    insights.themes.map((theme) => theme.theme),
    insights.days,
  )

  return (
    <InsightsPanel
      insights={insights}
      tracks={tracks}
      digest={digest}
      canWriteDigest={canWriteDigest}
    />
  )
}
