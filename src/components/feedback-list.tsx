'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowRight, FileText, Languages, Mic, Pause, Play } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'

import { NowPlaying, useThemePlaylist } from '@/components/theme-player'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Card } from '@/components/ui/card'
import { Tooltip } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/empty-state'
import { LikesDislikes } from '@/components/likes-dislikes'
import { SENTIMENT_STYLE } from '@/lib/sentiment'
import type { SummaryLanguage } from '@/lib/summary-language'
import { SUMMARY_LANGUAGES } from '@/lib/summary-language'

export interface Feedback {
  id: string
  customerName: string | null
  /** The spot whose QR code the customer scanned, if any. */
  spot: { id: string; name: string; removed: boolean } | null
  duration: number // seconds
  /** Typed rather than recorded: no audio, no duration. */
  typed: boolean
  /** Left through the website widget: the page it was on (path only). */
  widgetPage: string | null
  /** The owner's own free test note from the walkthrough. */
  test: boolean
  /** 'wanted' when the customer left an address for a reply. */
  reply: 'wanted' | 'sent' | null
  transcript: string
  sentiment: 'positive' | 'neutral' | 'negative' | null
  summary: string | null
  themes: Array<string>
  likes: Array<string>
  dislikes: Array<string>
  // Set only when the customer spoke a language other than the owner's.
  language: string | null
  translation: string | null
  /** What the translation and summary are written in. */
  translationLanguage: SummaryLanguage
  status: string
  // Presigned, valid for an hour; the list refetches before it expires.
  audioUrl: string | null
  createdAt: string
}

interface FeedbackListProps {
  initialData?: Array<Feedback>
}

export const fetchFeedback = async () => {
  const response = await fetch('/api/feedback')
  if (!response.ok) throw new Error('Failed to load feedback')
  return (await response.json()) as { feedback: Array<Feedback> }
}

const plain = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s.!?…]+$/, '')
    .replace(/\s+/g, ' ')

/** Equal apart from case, spacing and end punctuation. */
const sameText = (a: string, b: string | null) =>
  b !== null && plain(a) === plain(b)

const formatDuration = (seconds: number): string => {
  if (!seconds) return '0 secs'
  if (seconds < 60) return `${seconds} sec${seconds === 1 ? '' : 's'}`
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  if (secs === 0) return `${mins} min${mins === 1 ? '' : 's'}`
  return `${mins} min${mins === 1 ? '' : 's'} ${secs} sec${secs === 1 ? '' : 's'}`
}

const formatRelativeTime = (isoString: string): string => {
  const diffMs = Date.now() - new Date(isoString).getTime()
  const mins = Math.floor(diffMs / 60000)
  const hours = Math.floor(diffMs / 3600000)
  const days = Math.floor(diffMs / 86400000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} minute${mins > 1 ? 's' : ''} ago`
  if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`
  if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`
  return new Date(isoString).toLocaleDateString()
}

const SENTIMENT_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'positive', label: 'Positive' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'negative', label: 'Negative' },
] as const

/**
 * The customer's words, and the owner's language under them when they spoke
 * another. Two lines each, with "Show more" only when something is cut off.
 */
const NoteText = ({
  original,
  translated,
}: {
  original: string
  translated: { text: string; language: SummaryLanguage } | null
}) => {
  const [expanded, setExpanded] = useState(false)
  const [clipped, setClipped] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = box.current
    if (!element || expanded) return
    const measure = () =>
      setClipped(
        [...element.querySelectorAll('[data-clamp]')].some(
          (line) => line.scrollHeight > line.clientHeight + 1,
        ),
      )
    measure()
    // Text can rewrap once the web font swaps in, without the box resizing.
    void document.fonts.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, original, translated?.text])

  const clamp = expanded ? '' : 'line-clamp-2'
  return (
    <div
      ref={box}
      className="rounded-md border-2 border-foreground bg-secondary p-3 leading-relaxed"
    >
      <p data-clamp className={`font-medium ${clamp}`}>
        {original}
      </p>
      {translated && (
        // The customer's own words with the translation right under them: the
        // "any language" promise, at a glance.
        <p className="mt-1.5 flex gap-2 text-muted-foreground">
          <Languages aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <span data-clamp className={clamp}>
            <span className="sr-only">
              In {SUMMARY_LANGUAGES[translated.language].name}:{' '}
            </span>
            <span dir="auto">{translated.text}</span>
          </span>
        </p>
      )}
      {(clipped || expanded) && (
        <button
          type="button"
          onClick={(event) => {
            // The card opens the note; this only expands the text.
            event.stopPropagation()
            setExpanded((open) => !open)
          }}
          className="relative mt-2 text-sm font-bold underline underline-offset-4 transition-transform duration-150 ease-out before:absolute before:-inset-x-2 before:-top-2 before:-bottom-3 active:scale-[0.96]"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

const EMPTY_FEEDBACK: Array<Feedback> = []

const FRESH_NOTE_MS = 5 * 60 * 1000

export const FeedbackList = ({
  initialData = EMPTY_FEEDBACK,
}: FeedbackListProps) => {
  const playlist = useThemePlaylist()
  return (
    <div>
      <FeedbackResults initialData={initialData} playlist={playlist} />
      <NowPlaying playlist={playlist} />
    </div>
  )
}

const FeedbackResults = ({
  initialData,
  playlist,
}: {
  initialData: Array<Feedback>
  playlist: ReturnType<typeof useThemePlaylist>
}) => {
  const router = useRouter()
  const { playing } = playlist
  const currentId = playing?.tracks[playing.index].id
  const playingId = playing?.paused ? null : currentId
  const [filter, setFilter] =
    useState<(typeof SENTIMENT_FILTERS)[number]['value']>('all')
  const [spotFilter, setSpotFilter] = useState('all')

  const { data: feedbackData, error: queryError } = useQuery({
    queryKey: ['feedback'],
    queryFn: fetchFeedback,
    initialData: { feedback: initialData },
    // Audio links last an hour; refresh well before then. Also picks up new
    // notes while the page is open. A note still being transcribed gets
    // checked every few seconds; one stuck in processing (say, killed by a
    // redeploy) stops counting after a few minutes.
    refetchInterval: (query) =>
      query.state.data?.feedback.some(
        (note) =>
          note.status === 'processing' &&
          Date.now() - new Date(note.createdAt).getTime() < FRESH_NOTE_MS,
      )
        ? 3_000
        : 30_000,
  })

  // The stats above the list live in the dashboard layout, which doesn't
  // re-render on its own: refresh it when the poll brings in new feedback.
  const count = feedbackData.feedback.length
  // Seeded from what the list first shows, which may come from the cache.
  const seenCount = useRef(count)
  useEffect(() => {
    if (count === seenCount.current) return
    seenCount.current = count
    router.refresh()
  }, [count, router])

  const feedbackList = feedbackData.feedback.map((f) =>
    Object.assign({}, f, {
      date: formatRelativeTime(f.createdAt),
      formattedDuration: f.typed ? null : formatDuration(f.duration),
      displayName: f.customerName || 'Anonymous',
    }),
  )

  const error = queryError ? 'Failed to load feedback' : null

  // By id: an archived spot and a new one can share a name.
  const spotOptions = [
    ...new Map(
      feedbackList.flatMap((f) =>
        f.spot
          ? [
              [
                f.spot.id,
                f.spot.removed ? `${f.spot.name} (removed)` : f.spot.name,
              ],
            ]
          : [],
      ),
    ),
  ].toSorted(([, a], [, b]) => a.localeCompare(b))
  // A place whose last note went away drops out of the list; show everything.
  const spotLabel = spotOptions.find(([id]) => id === spotFilter)?.[1]
  const activeSpot = spotLabel ? spotFilter : 'all'
  const filteredFeedback = feedbackList.filter(
    (f) =>
      (filter === 'all' || f.sentiment === filter) &&
      (activeSpot === 'all' || f.spot?.id === activeSpot),
  )

  const recordings = filteredFeedback.filter(
    (note) => !note.typed && note.audioUrl,
  )
  const queue = 'Feedback'
  const isQueue = playing?.theme === queue

  const handleViewFeedback = (feedbackId: string) => {
    router.push(`/feedback/${feedbackId}`)
  }

  if (error) {
    return (
      <div className="flex items-center justify-center py-12">
        <p className="text-destructive">{error}</p>
      </div>
    )
  }

  if (feedbackList.length === 0) {
    return (
      <div>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-3xl font-extrabold tracking-tight">
            Recent feedback
          </h2>
        </div>
        <EmptyState
          icon={Mic}
          title="No Feedback Yet"
          description="Share your QR code with customers to start collecting voice feedback. Each submission uses one pulse."
        />
      </div>
    )
  }

  // One set of filters for both the list and its empty state, so a filter
  // that matches nothing can still be changed back.
  const filters = (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-3xl font-extrabold tracking-tight">
          Recent feedback
        </h2>
        <div
          role="group"
          aria-label="Sentiment"
          className="flex flex-wrap gap-2"
        >
          {SENTIMENT_FILTERS.map(({ value, label }) => (
            <Button
              key={value}
              variant={filter === value ? 'default' : 'outline'}
              size="sm"
              aria-pressed={filter === value}
              onClick={() => {
                if (value !== filter) playlist.stop()
                setFilter(value)
              }}
              className="min-h-11 px-2 max-[360px]:text-xs font-bold border-2 border-foreground shadow-brutal-sm sm:px-3"
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      {(spotOptions.length > 0 || recordings.length > 0) && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          {spotOptions.length > 0 && (
            <div className="flex min-w-0 items-center gap-2">
              <label
                htmlFor="spot-filter"
                className="shrink-0 text-sm font-bold whitespace-nowrap uppercase"
              >
                Left at
              </label>
              <Select
                value={activeSpot}
                onValueChange={(value) => {
                  playlist.stop()
                  setSpotFilter(value)
                }}
              >
                <SelectTrigger id="spot-filter" className="min-w-0">
                  {/* Given directly, so the server-rendered page shows it too. */}
                  <SelectValue>{spotLabel ?? 'All Spots'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Spots</SelectItem>
                  {spotOptions.map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {recordings.length > 0 && (
            <Button
              variant="accent"
              className="min-h-11 rounded-full px-3"
              data-play-theme={queue}
              onClick={() =>
                isQueue
                  ? playlist.togglePause()
                  : playlist.start(queue, recordings)
              }
            >
              {isQueue && !playing.paused ? (
                <Pause fill="currentColor" />
              ) : (
                <Play fill="currentColor" />
              )}
              {isQueue
                ? playing.paused
                  ? 'Resume all'
                  : 'Pause all'
                : 'Play all'}
            </Button>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {filteredFeedback.length === 1
          ? '1 note'
          : `${filteredFeedback.length} notes`}
      </p>
    </>
  )

  if (filteredFeedback.length === 0) {
    return (
      <div>
        {filters}
        <EmptyState
          icon={Mic}
          title="No Feedback Found"
          description="No feedback matches your filters."
        />
      </div>
    )
  }

  return (
    <div>
      {filters}

      <div className="space-y-4">
        {filteredFeedback.map((item, index) => (
          <Card
            key={item.id}
            // New cards arrive with a short stagger; existing ones keep still.
            style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            className="group cursor-pointer gap-0 rounded-lg border-2 border-foreground bg-card p-5 shadow-brutal transition-[transform,box-shadow] duration-150 ease-out animate-in fade-in slide-in-from-bottom-2 fill-mode-both hover:-translate-y-0.5 hover:shadow-brutal-lg md:p-6 relative before:absolute before:-inset-0.5 before:-z-10 hover:before:translate-y-0.5"
            onClick={(event) => {
              // Editing likes happens in a form on the card; it doesn't open it.
              if (
                event.target instanceof Element &&
                event.target.closest('form')
              )
                return
              handleViewFeedback(item.id)
            }}
          >
            <div className="flex items-start gap-2 sm:gap-4">
              {!item.typed ? (
                <Tooltip content={playingId === item.id ? 'Pause' : 'Play'}>
                  <Button
                    size="icon"
                    variant="outline"
                    data-play-theme={
                      currentId === item.id && !isQueue
                        ? 'Voice note'
                        : undefined
                    }
                    disabled={!item.audioUrl}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (currentId === item.id) playlist.togglePause()
                      else playlist.start('Voice note', [item])
                    }}
                    aria-label={`${
                      playingId === item.id ? 'Pause' : 'Play'
                    } recording from ${item.displayName}`}
                    className="size-11 shrink-0 rounded-full border-2 border-foreground bg-accent shadow-brutal-sm hover:bg-accent md:size-12"
                  >
                    {playingId === item.id ? (
                      <Pause className="w-5 h-5" fill="currentColor" />
                    ) : (
                      <Play className="ml-0.5 w-5 h-5" fill="currentColor" />
                    )}
                  </Button>
                </Tooltip>
              ) : (
                <span
                  aria-hidden="true"
                  className="shrink-0 flex w-12 h-12 items-center justify-center border-2 border-foreground"
                >
                  <FileText className="w-5 h-5" />
                </span>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between mb-3">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                      <h3 className="text-lg font-bold">{item.displayName}</h3>
                      {item.sentiment && (
                        <span
                          className={`rounded-full border-2 border-foreground px-2 text-xs font-bold uppercase ${SENTIMENT_STYLE[item.sentiment].className}`}
                        >
                          {SENTIMENT_STYLE[item.sentiment].label}
                        </span>
                      )}
                    </div>
                    {/* Each dot travels with the item after it, so a wrapped line never ends on one. */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-muted-foreground">
                      <span className="whitespace-nowrap">{item.date}</span>
                      {item.formattedDuration && (
                        <span className="whitespace-nowrap">
                          • {item.formattedDuration}
                        </span>
                      )}
                      {item.language && <span>• {item.language}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {/* The keyboard and screen reader way in; the card's own
                        click is a larger target for the pointer. */}
                    <Tooltip content="View transcript">
                      <Button
                        asChild
                        size="icon"
                        variant="ghost"
                        className="border-2 border-transparent hover:border-foreground"
                      >
                        <Link
                          href={`/feedback/${item.id}`}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`View transcript from ${item.displayName}`}
                        >
                          <FileText className="w-5 h-5" />
                        </Link>
                      </Button>
                    </Tooltip>
                    <ArrowRight className="hidden size-5 text-muted-foreground sm:block group-hover:text-primary group-hover:translate-x-1 transition-transform" />
                  </div>
                </div>
                {item.summary && (
                  <p
                    dir="auto"
                    className="mb-3 font-display text-xl font-bold leading-snug"
                  >
                    {item.summary}
                  </p>
                )}
                <LikesDislikes
                  likes={item.likes}
                  dislikes={item.dislikes}
                  feedbackId={item.id}
                  className="mb-3 text-sm"
                />
                {item.transcript ? (
                  // Short notes often say the same as the summary; skip the
                  // repeat, unless it's in another language.
                  (item.translation ||
                    !sameText(item.transcript, item.summary)) && (
                    <NoteText
                      original={item.transcript}
                      translated={
                        // The summary above may already say the same thing.
                        item.translation &&
                        !sameText(item.translation, item.summary)
                          ? {
                              text: item.translation,
                              language: item.translationLanguage,
                            }
                          : null
                      }
                    />
                  )
                ) : (
                  <p className="rounded-md border-2 border-dashed border-foreground p-3 font-medium text-muted-foreground">
                    {item.status === 'processing'
                      ? 'Transcribing…'
                      : `No transcript for this one.${item.audioUrl ? ' Play it to listen.' : ''}`}
                  </p>
                )}
                {(item.themes.length > 0 ||
                  item.test ||
                  item.spot ||
                  item.typed ||
                  item.widgetPage !== null ||
                  item.reply) && (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {item.test && (
                      <li className="border-2 border-foreground bg-accent px-2 py-0.5 text-xs font-bold uppercase">
                        Test
                      </li>
                    )}
                    {item.reply === 'wanted' && (
                      <li className="border-2 border-foreground bg-foreground text-background px-2 py-0.5 text-xs font-bold uppercase">
                        Wants a reply
                      </li>
                    )}
                    {item.reply === 'sent' && (
                      <li className="border-2 border-foreground px-2 py-0.5 text-xs font-bold uppercase">
                        Replied
                      </li>
                    )}
                    {item.typed && (
                      <li className="border-2 border-foreground px-2 py-0.5 text-xs font-bold uppercase">
                        Typed
                      </li>
                    )}
                    {item.widgetPage !== null && (
                      <li className="max-w-full break-all border-2 border-foreground bg-foreground text-background px-2 py-0.5 text-xs font-bold normal-case">
                        Website{item.widgetPage ? ` · ${item.widgetPage}` : ''}
                      </li>
                    )}
                    {item.spot && (
                      <li className="border-2 border-foreground bg-foreground text-background px-2 py-0.5 text-xs font-bold uppercase">
                        {item.spot.removed
                          ? `${item.spot.name} (removed)`
                          : item.spot.name}
                      </li>
                    )}
                    {item.themes.map((theme) => (
                      <li
                        key={theme}
                        className="border-2 border-foreground px-2 py-0.5 text-xs font-bold uppercase"
                      >
                        {theme}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
