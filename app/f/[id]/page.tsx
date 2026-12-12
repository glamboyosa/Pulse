import { notFound } from 'next/navigation'

import { FeedbackForm } from '@/components/feedback-form'
import { PageBadge } from '@/components/page-badge'
import { brandingFor } from '@/server/branding'
import { findSpot } from '@/server/spots'
import { isTestNoteToken, testNotesLeft } from '@/server/test-notes'

interface FeedbackPageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    spot?: string | Array<string>
    test?: string | Array<string>
  }>
}

// Each business's own feedback page: for its customers, not for search.
export const metadata = { title: 'Leave feedback', robots: { index: false } }

export default async function FeedbackPage({
  params,
  searchParams,
}: FeedbackPageProps) {
  const { id } = await params
  const { spot: spotParam, test: testParam } = await searchParams

  const branding = await brandingFor(id, { includeOffer: true })
  if (!branding) {
    notFound()
  }
  const spot = await findSpot(
    branding.userId,
    typeof spotParam === 'string' ? spotParam : null,
  )
  // The owner trying their own page from the dashboard walkthrough.
  const testLink = typeof testParam === 'string' ? testParam : null
  const validLink = testLink !== null && isTestNoteToken(id, testLink)
  // Once the free notes are used up, the link works like any other.
  const testNote =
    validLink && (await testNotesLeft(branding.userId)) > 0
      ? testLink
      : undefined

  return (
    <main
      id="main"
      className="min-h-dvh bg-secondary flex flex-col items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-3 mb-6">
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt=""
                className="size-14 border-2 border-foreground bg-card object-contain"
              />
            ) : null}
            <span className="text-2xl font-black tracking-tight">
              {branding.businessName}
            </span>
          </div>
          <h1 className="text-4xl md:text-5xl font-black mb-4 text-balance">
            {branding.question ?? 'How did we do?'}
          </h1>
          <p className="text-lg md:text-xl font-semibold leading-relaxed text-balance">
            Record a quick voice note. It goes straight to the team.
          </p>
          {testLink && (
            <p className="mt-4 border-2 border-foreground bg-accent px-3 py-2 font-bold text-balance">
              {testNote
                ? "Test note. It won't use a pulse."
                : validLink
                  ? 'Your free test notes are used up. This note will use a pulse.'
                  : 'This test link has expired. Open a new one from your dashboard.'}
            </p>
          )}
          {spot && (
            <p className="mt-4 inline-block border-2 border-foreground bg-card px-3 py-1 text-sm font-bold uppercase">
              {spot.name}
            </p>
          )}
        </div>
        <FeedbackForm
          key={id}
          accepting={branding.accepting}
          offer={testNote ? null : branding.offer}
          businessId={id}
          spot={spot?.slug ?? null}
          accent={branding.accent}
          thankYouMessage={branding.thankYouMessage}
          googleReviewUrl={branding.googleReviewUrl}
          test={testNote}
        />
      </div>
      <PageBadge
        badge={branding.badge}
        className="mt-10 inline-flex items-center gap-2 text-sm font-bold text-muted-foreground"
        logoClassName="size-5"
      />
    </main>
  )
}
