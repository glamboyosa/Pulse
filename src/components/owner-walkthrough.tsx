'use client'

import { useRef, useState, useSyncExternalStore } from 'react'
import {
  ExternalLink,
  Loader2,
  Printer,
  RotateCcw,
  Settings,
} from 'lucide-react'
import Link from 'next/link'
import QRCodeSVG from 'react-qr-code'
import { useQuery } from '@tanstack/react-query'

import type { Feedback } from '@/components/feedback-list'
import { fetchFeedback } from '@/components/feedback-list'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { SENTIMENT_STYLE } from '@/lib/sentiment'
import { walkthroughCookie } from '@/lib/walkthrough'

const STEPS = [
  'Set your question and logo',
  'Leave yourself a test note',
  'Watch it arrive',
  'See the unhappy-customer alert',
  'Print a table tent',
]

/** Open at a step, with the test notes that existed when step 2 began. */
type Progress = { step: number; seen: Array<string> }

// Kept on this device in a cookie, so the server renders the right step:
// 'done' once finished or skipped.
const CHANGED = 'pulse:walkthrough'
const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange)
  return () => window.removeEventListener(CHANGED, onChange)
}
// Used when cookies are blocked: progress lasts until the page reloads.
const unsaved = new Map<string, string>()
const readCookie = (name: string) => {
  const pair = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith(`${name}=`))
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : null
}
const read = (name: string) => readCookie(name) ?? unsaved.get(name) ?? null
const save = (name: string, value: Progress | 'done') => {
  const raw = value === 'done' ? value : JSON.stringify(value)
  document.cookie = `${name}=${encodeURIComponent(raw)}; path=/; max-age=31536000; samesite=lax`
  if (readCookie(name) !== raw) unsaved.set(name, raw)
  window.dispatchEvent(new Event(CHANGED))
}

const parse = (raw: string): Progress | null => {
  try {
    const value: unknown = JSON.parse(raw)
    const { step, seen } = value as Partial<Progress>
    return typeof step === 'number' && Array.isArray(seen)
      ? { step: Math.min(Math.max(1, step), STEPS.length), seen }
      : null
  } catch {
    return null
  }
}

type ProgressProps = {
  userId: string
  /** Opens by itself the first time: the owner has no notes yet. */
  autoStart: boolean
  /** The cookie as the server read it. */
  saved: string | null
}

/**
 * The walkthrough's place: null while closed. Before the owner has done
 * anything with it, it opens by itself only on a dashboard with no notes.
 */
const useProgress = ({ userId, autoStart, saved }: ProgressProps) => {
  const name = walkthroughCookie(userId)
  // As it was on arrival: a note coming in mid-read mustn't close it.
  const [startOpen] = useState(autoStart)
  const raw = useSyncExternalStore(
    subscribe,
    () => read(name),
    () => saved,
  )
  const progress =
    raw === null
      ? startOpen
        ? { step: 1, seen: [] }
        : null
      : raw === 'done'
        ? null
        : parse(raw)
  return {
    progress,
    go: (next: Progress) => save(name, next),
    close: () => save(name, 'done'),
  }
}

const testIds = (notes: Array<Feedback> | undefined) =>
  (notes ?? []).filter((note) => note.test).map((note) => note.id)

type WalkthroughProps = ProgressProps & {
  email: string
  question: string | null
  logoUrl: string | null
  /** The owner's own page, with the test link's token. */
  testPath: string
  testNotesLeft: number
}

export const OwnerWalkthrough = ({
  email,
  question,
  logoUrl,
  testPath,
  testNotesLeft,
  ...progressProps
}: WalkthroughProps) => {
  const { progress, go, close } = useProgress(progressProps)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const origin = useSyncExternalStore(
    subscribeNothing,
    () => window.location.origin,
    () => '',
  )

  const step = progress?.step ?? 0
  const seen = progress?.seen ?? []
  const newTestNote = (notes: Array<Feedback> | undefined) =>
    notes?.find((item) => item.test && !seen.includes(item.id))
  const { data } = useQuery({
    queryKey: ['feedback'],
    queryFn: fetchFeedback,
    enabled: progress !== null,
    // Quick checks while the owner waits for their note and its analysis.
    refetchInterval: (query) => {
      const waitingFor = newTestNote(query.state.data?.feedback)
      return step >= 2 &&
        step <= 4 &&
        (!waitingFor || waitingFor.status === 'processing')
        ? 3000
        : false
    },
  })
  const notes = data?.feedback
  const note = newTestNote(notes)

  const negative = note?.sentiment === 'negative' && note.status === 'ready'
  const { data: alert } = useQuery({
    queryKey: ['feedback-email', note?.id],
    queryFn: async () => {
      const response = await fetch(`/api/feedback/${note?.id}/email`)
      if (!response.ok) throw new Error('Failed to load the email')
      return (await response.json()) as { subject: string; html: string }
    },
    enabled: step === 4 && negative,
  })

  if (!progress) return null

  const goTo = (next: number) => {
    go({
      step: next,
      // A fresh test note is whichever wasn't there when step 2 began.
      seen: next === 2 ? testIds(notes) : seen,
    })
    headingRef.current?.focus()
  }

  return (
    <Card
      aria-labelledby="walkthrough-heading"
      className="gap-0 border-2 border-foreground bg-card p-5 shadow-brutal-lg md:p-6 lg:col-span-3"
      role="region"
    >
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm font-bold uppercase tracking-wider text-muted-foreground tabular-nums">
          Step {step} of {STEPS.length}
        </p>
        <Button
          variant="ghost"
          onClick={close}
          className="-mr-3 font-bold underline-offset-4 hover:underline"
        >
          Skip
        </Button>
      </div>
      <ol aria-hidden="true" className="mt-2 flex gap-1.5">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={`h-1.5 flex-1 border border-foreground transition-colors duration-200 ${
              index < step ? 'bg-foreground' : 'bg-background'
            }`}
          />
        ))}
      </ol>
      <h2
        id="walkthrough-heading"
        ref={headingRef}
        tabIndex={-1}
        className="mt-5 text-2xl font-extrabold tracking-tight text-balance outline-none md:text-3xl"
      >
        {STEPS[step - 1]}
      </h2>

      <div
        key={step}
        className="mt-3 animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none"
      >
        {step === 1 && (
          <div className="flex flex-wrap items-center gap-4">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Your logo"
                className="size-14 border-2 border-foreground bg-background object-contain"
              />
            ) : (
              <span className="flex size-14 items-center justify-center border-2 border-dashed border-foreground text-xs font-bold text-muted-foreground">
                No logo
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold uppercase text-muted-foreground">
                Your page asks
              </p>
              <p className="font-display text-xl font-bold text-balance">
                {question ?? 'How did we do?'}
              </p>
            </div>
            <Button
              asChild
              variant="outline"
              className="border-2 border-foreground font-bold shadow-brutal-sm"
            >
              <Link href="/settings">
                <Settings aria-hidden="true" className="size-4" />
                Change them
              </Link>
            </Button>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="w-40 shrink-0 border-2 border-foreground bg-background p-2">
              <QRCodeSVG
                value={`${origin}${testPath}`}
                size={144}
                style={{ height: 'auto', width: '100%' }}
                title="QR code for a test note"
              />
            </div>
            <div className="space-y-3">
              <p className="font-semibold leading-relaxed text-pretty">
                Scan it with your phone and say what a customer might. Try a
                complaint to see the alert.
              </p>
              <p className="text-sm font-bold tabular-nums">
                {testNotesLeft > 0
                  ? `Free: ${testNotesLeft} test ${testNotesLeft === 1 ? 'note' : 'notes'} left.`
                  : 'Your free test notes are used up. A note now uses a pulse.'}
              </p>
              <Button
                asChild
                variant="outline"
                className="border-2 border-foreground font-bold shadow-brutal-sm"
              >
                <a href={testPath} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden="true" className="size-4" />
                  Open it here
                </a>
              </Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div role="status">
            {!note ? (
              <p className="flex items-center gap-2 font-semibold">
                <Loader2
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin"
                />
                Waiting for your note. It shows up below too, no refresh needed.
              </p>
            ) : (
              <div className="border-2 border-foreground bg-secondary p-4">
                <p className="text-sm font-bold uppercase">It&apos;s here</p>
                <p className="mt-1 font-display text-xl font-bold text-pretty">
                  {note.summary ??
                    (note.status === 'processing'
                      ? 'Transcribing…'
                      : note.transcript || 'Your test note')}
                </p>
              </div>
            )}
          </div>
        )}

        {step === 4 && (
          <div role="status" className="space-y-4">
            {!note ? (
              <p className="font-semibold leading-relaxed text-pretty">
                When a customer is unhappy, Pulse emails {email} an
                &ldquo;Unhappy customer&rdquo; alert straight away.
              </p>
            ) : note.status === 'processing' ? (
              <p className="flex items-center gap-2 font-semibold">
                <Loader2
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin"
                />
                Reading your note…
              </p>
            ) : negative ? (
              <>
                <p className="font-semibold">
                  This went to {email} the moment your note came in.
                </p>
                {alert && (
                  <div className="border-2 border-foreground bg-background">
                    <p className="border-b-2 border-foreground p-3 text-sm font-bold break-words">
                      {alert.subject}
                    </p>
                    <iframe
                      title="The unhappy-customer alert email"
                      srcDoc={alert.html}
                      sandbox=""
                      className="h-96 w-full bg-white"
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="font-semibold leading-relaxed text-pretty">
                  {note.sentiment ? (
                    <>
                      Your note came across as{' '}
                      <span
                        className={`rounded-md border-2 border-foreground px-1.5 text-xs font-bold uppercase ${SENTIMENT_STYLE[note.sentiment].className}`}
                      >
                        {SENTIMENT_STYLE[note.sentiment].label}
                      </span>
                      , so {email} got a regular email.
                    </>
                  ) : (
                    `Pulse couldn't tell how this note felt, so ${email} got a regular email.`
                  )}{' '}
                  Complaints arrive as an &ldquo;Unhappy customer&rdquo; alert.
                </p>
                {testNotesLeft > 0 && (
                  <Button
                    variant="outline"
                    onClick={() => goTo(2)}
                    className="border-2 border-foreground font-bold shadow-brutal-sm"
                  >
                    Try a complaint
                  </Button>
                )}
              </>
            )}
          </div>
        )}

        {step === 5 && (
          <div className="flex flex-wrap items-center gap-4">
            <p className="font-semibold leading-relaxed text-pretty">
              Fold one for each table, so every customer can find your page.
            </p>
            <Button
              asChild
              variant="outline"
              className="border-2 border-foreground font-bold shadow-brutal-sm"
            >
              <Link href="/print">
                <Printer aria-hidden="true" className="size-4" />
                Print table tents
              </Link>
            </Button>
          </div>
        )}
      </div>

      <div className="mt-6 flex items-center justify-end gap-3">
        {step > 1 && (
          <Button
            variant="ghost"
            onClick={() => goTo(step - 1)}
            className="font-bold"
          >
            Back
          </Button>
        )}
        <Button
          onClick={() => (step === STEPS.length ? close() : goTo(step + 1))}
          className="border-2 border-foreground font-bold shadow-brutal-sm transition-transform active:scale-[0.96]"
        >
          {step === STEPS.length ? 'Finish' : 'Next'}
        </Button>
      </div>
    </Card>
  )
}

const subscribeNothing = () => () => {}

/** Opens the walkthrough again from its first step. */
export const ReplayWalkthrough = (props: ProgressProps) => {
  const { progress, go } = useProgress(props)
  if (progress) return null
  return (
    <Button
      variant="outline"
      onClick={() => go({ step: 1, seen: [] })}
      className="w-full border-2 border-foreground bg-background font-bold shadow-brutal-sm"
    >
      <RotateCcw aria-hidden="true" className="size-4" />
      Replay the walkthrough
    </Button>
  )
}
