import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { and, eq } from 'drizzle-orm'
import { after } from 'next/server'

import { getCurrentUser } from '../../actions/auth'
import { WidgetContextDetails } from '@/components/widget-context-details'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { AudioPlayer } from '@/components/audio-player'
import { FeedbackTranscript } from '@/components/feedback-transcript'
import { db } from '@/db/index'
import { feedback, spots } from '@/db/schema'
import { retryAnalysis } from '@/server/feedback-submission'
import { ReplyBox } from '@/components/reply-box'
import { SENTIMENT_STYLE, isSentiment } from '@/lib/sentiment'
import { SUMMARY_LANGUAGES } from '@/lib/summary-language'
import { isUuid } from '@/lib/uuid'
import { DeleteFeedbackButton } from '@/components/delete-feedback-button'
import { LikesDislikes } from '@/components/likes-dislikes'

interface FeedbackPageProps {
  params: Promise<{ id: string }>
}

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)

const moods = {
  positive: { color: 'bg-[#acf0bc]', mouth: 'M15 27 Q24 39 33 27' },
  neutral: { color: 'bg-accent', mouth: 'M16 30 H32' },
  negative: { color: 'bg-[#ffac83]', mouth: 'M15 33 Q24 22 33 33' },
}

export default async function FeedbackPage({ params }: FeedbackPageProps) {
  const { id: feedbackId } = await params
  const user = await getCurrentUser()

  if (!user) {
    redirect('/login')
  }

  if (!isUuid(feedbackId)) {
    notFound()
  }

  const feedbackRecord = await db
    .select({ note: feedback, spot: spots.name })
    .from(feedback)
    .leftJoin(
      spots,
      and(eq(feedback.spotId, spots.id), eq(spots.userId, user.id)),
    )
    .where(and(eq(feedback.id, feedbackId), eq(feedback.userId, user.id)))
    .limit(1)

  if (feedbackRecord.length === 0) {
    notFound()
  }

  const { note: feedbackData, spot } = feedbackRecord[0]
  const transcript = feedbackData.transcript
  const sentiment = feedbackData.sentiment
  const mood = isSentiment(sentiment) ? moods[sentiment] : null
  const customerName = feedbackData.customerName

  // retryAnalysis decides whether this recording gets another try.
  if (
    feedbackData.status !== 'ready' ||
    (!transcript && feedbackData.audioKey)
  ) {
    after(() => retryAnalysis(feedbackId))
  }

  return (
    <main id="main" className="min-h-screen bg-secondary">
      <div className="mx-auto max-w-3xl px-4 py-8">
        <Button
          asChild
          variant="outline"
          className="mb-6 font-bold border-2 border-foreground shadow-brutal-sm"
        >
          <Link href="/dashboard">← Back to Dashboard</Link>
        </Button>

        <Card className="gap-5 border-2 border-foreground p-5 shadow-[5px_5px_0_var(--ink)] [overflow-wrap:anywhere] sm:gap-6 sm:p-9">
          <header>
            <div className="flex flex-wrap items-center gap-3">
              {mood && (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 48 48"
                  className={`size-11 shrink-0 -rotate-12 rounded-full border-2 border-foreground sm:size-14 text-black ${mood.color}`}
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                >
                  <path d="M17 14 V20 M31 14 V20" strokeWidth="4" />
                  <path d={mood.mouth} strokeWidth="2.5" />
                </svg>
              )}
              <h1
                dir="auto"
                className="min-w-20 flex-1 text-2xl font-black tracking-tight sm:text-3xl"
              >
                {customerName || 'Anonymous'}
              </h1>
              {mood && isSentiment(sentiment) && (
                <span
                  className={`rounded-full border-2 border-foreground px-2.5 py-1 font-mono text-xs font-bold uppercase tracking-wide text-black ${mood.color}`}
                >
                  {SENTIMENT_STYLE[sentiment].label}
                </span>
              )}
            </div>
            <p className="mt-3 text-sm font-semibold text-muted-foreground text-balance">
              {[
                spot,
                feedbackData.language,
                feedbackData.source === 'text' && 'Typed',
                feedbackData.source === 'voice' &&
                  !feedbackData.audioKey &&
                  feedbackData.duration &&
                  `${feedbackData.duration} sec`,
                formatDate(feedbackData.createdAt),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </header>
          {feedbackData.summary && (
            <p
              dir="auto"
              className="text-2xl font-black leading-[1.15] tracking-tight text-balance sm:text-[2rem]"
            >
              {feedbackData.summary}
            </p>
          )}
          {feedbackData.audioKey && (
            <AudioPlayer
              feedbackId={feedbackId}
              audioKey={feedbackData.audioKey}
              initialAudioUrl={feedbackData.audioUrl}
              duration={feedbackData.duration}
            />
          )}
          <div className="space-y-5">
            <LikesDislikes
              likes={feedbackData.likes}
              dislikes={feedbackData.dislikes}
              feedbackId={feedbackData.id}
              addWhenEmpty={feedbackData.status === 'ready'}
              className="text-sm sm:text-base"
            />

            {feedbackData.channel === 'widget' && (
              <WidgetContextDetails context={feedbackData.context} />
            )}

            {feedbackData.translation && (
              <div className="rounded-lg bg-secondary p-4">
                <h2 className="text-xl font-black mb-4">
                  In {SUMMARY_LANGUAGES[feedbackData.translationLanguage].name}
                </h2>
                <p
                  dir="auto"
                  className="font-semibold leading-relaxed whitespace-pre-wrap"
                >
                  {feedbackData.translation}
                </p>
              </div>
            )}

            <FeedbackTranscript
              feedbackId={feedbackId}
              processing={feedbackData.status === 'processing'}
              initialTranscript={transcript}
              language={feedbackData.translation ? feedbackData.language : null}
            />

            <ReplyBox
              feedbackId={feedbackId}
              customerName={customerName}
              reply={
                feedbackData.repliedAt && feedbackData.replyText
                  ? {
                      state: 'sent',
                      text: feedbackData.replyText,
                      sentOn: new Intl.DateTimeFormat('en-GB', {
                        day: 'numeric',
                        month: 'long',
                        timeZone: 'UTC',
                      }).format(feedbackData.repliedAt),
                    }
                  : feedbackData.contactEmail
                    ? { state: 'wanted' }
                    : { state: 'none' }
              }
            />

            {feedbackData.themes.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {feedbackData.themes.map((theme) => (
                  <li
                    key={theme}
                    className="rounded-full border border-foreground bg-secondary px-3 py-1 text-sm font-semibold"
                  >
                    {theme}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
        <div className="mt-7">
          <DeleteFeedbackButton feedbackId={feedbackId} />
        </div>
      </div>
    </main>
  )
}
