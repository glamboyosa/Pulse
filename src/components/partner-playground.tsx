'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import QRCode from 'react-qr-code'
import {
  Braces,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  QrCode,
  Radio,
  RotateCcw,
  Send,
  Terminal,
  Webhook,
} from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'

import { CopyButton } from '@/components/copy-button'
import { PulseLogo } from '@/components/pulse-logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const DEFAULT_RESTAURANT = 'Test Café 130'
const DEFAULT_TABLE = 'Table 6'
const POLL_INTERVAL_MS = 4000

type PlaygroundAccount = {
  external_id: string
  name: string
  feedback_url: string
  [key: string]: unknown
}

type PlaygroundSpot = {
  external_id: string
  name: string
  feedback_url: string
  [key: string]: unknown
}

type PlaygroundSession = {
  token: string
  account: PlaygroundAccount
  spot: PlaygroundSpot
  expiresAt: string
}

type PlaygroundFeedback = {
  transcript: string
  summary: string | null
  [key: string]: unknown
}

type PlaygroundEvent = {
  id: string
  type: 'feedback.created'
  created_at: string
  data: {
    feedback: PlaygroundFeedback
    [key: string]: unknown
  }
  [key: string]: unknown
}

type InspectorTab = 'curl' | 'response'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPlaygroundAccount(value: unknown): value is PlaygroundAccount {
  return (
    isRecord(value) &&
    typeof value.external_id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.feedback_url === 'string'
  )
}

function isPlaygroundSpot(value: unknown): value is PlaygroundSpot {
  return (
    isRecord(value) &&
    typeof value.external_id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.feedback_url === 'string'
  )
}

function isPlaygroundSession(value: unknown): value is PlaygroundSession {
  return (
    isRecord(value) &&
    typeof value.token === 'string' &&
    typeof value.expiresAt === 'string' &&
    isPlaygroundAccount(value.account) &&
    isPlaygroundSpot(value.spot)
  )
}

function isPlaygroundEvent(value: unknown): value is PlaygroundEvent {
  if (!isRecord(value)) return false
  if (
    typeof value.id !== 'string' ||
    value.type !== 'feedback.created' ||
    typeof value.created_at !== 'string'
  ) {
    return false
  }
  if (!isRecord(value.data) || !isRecord(value.data.feedback)) return false
  const { transcript, summary } = value.data.feedback
  return (
    typeof transcript === 'string' &&
    (typeof summary === 'string' || summary === null)
  )
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function readError(body: unknown, fallback: string): string {
  if (isRecord(body) && typeof body.error === 'string' && body.error.trim()) {
    return body.error
  }
  return fallback
}

function looksExpired(status: number, message: string): boolean {
  return status === 404 || status === 410 || /expir/i.test(message)
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

function buildSampleEndpoint(feedbackUrl: string, origin: string): string {
  const parsed = new URL(feedbackUrl, origin || 'http://localhost')
  const pathname = parsed.pathname.replace(
    '/partners/sample/',
    '/api/playground/sample/',
  )
  return `${pathname}${parsed.search}`
}

function buildAccountCurl(origin: string, account: PlaygroundAccount): string {
  const body = JSON.stringify({
    name: account.name,
    email: account.email,
  })
  const url = `${origin}/api/partner/v1/accounts/${encodeURIComponent(account.external_id)}`
  return [
    `curl -X PUT ${shellSingleQuote(url)} \\`,
    `  -H "Authorization: Bearer $PULSE_KEY" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d ${shellSingleQuote(body)}`,
  ].join('\n')
}

function buildSpotCurl(
  origin: string,
  account: PlaygroundAccount,
  spot: PlaygroundSpot,
): string {
  const body = JSON.stringify({ name: spot.name })
  const url = `${origin}/api/partner/v1/accounts/${encodeURIComponent(account.external_id)}/spots/${encodeURIComponent(spot.external_id)}`
  return [
    `curl -X PUT ${shellSingleQuote(url)} \\`,
    `  -H "Authorization: Bearer $PULSE_KEY" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d ${shellSingleQuote(body)}`,
  ].join('\n')
}

function formatRemaining(
  expiresAtMs: number,
  nowMs: number,
  authenticated: boolean,
): string {
  const remainingMs = Math.max(0, expiresAtMs - nowMs)
  if (remainingMs === 0) return 'Expired'

  const totalSeconds = Math.ceil(remainingMs / 1000)
  if (authenticated && totalSeconds >= 86400) {
    const days = Math.ceil(totalSeconds / 86400)
    return `${days} ${days === 1 ? 'day' : 'days'} left`
  }

  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m left`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')} left`
}

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(parsed)
}

function highlightCode(code: string): Array<ReactNode> {
  const tokens: Array<ReactNode> = []
  let start = 0
  for (const match of code.matchAll(/"[^"]*"|\bcurl\b/g)) {
    const [token] = match
    const index = match.index
    tokens.push(code.slice(start, index))
    start = index + token.length
    const isStringValue = token.startsWith('"') && code[start] !== ':'
    tokens.push(
      <span
        key={index}
        className={
          isStringValue ? 'text-[#bce5bf]' : 'font-bold text-[#ffe356]'
        }
      >
        {token}
      </span>,
    )
  }
  tokens.push(code.slice(start))
  return tokens
}

function CodeBlock({
  code,
  label,
  title,
  icon,
}: {
  code: string
  label: string
  title: string
  icon: ReactNode
}) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border-2 border-foreground bg-card">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-foreground bg-secondary/70 px-3 py-2 sm:px-4">
        <span className="inline-flex min-w-0 items-center gap-2 font-mono text-xs font-bold sm:text-sm">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        <CopyButton text={code} label="Copy" describes={label} />
      </figcaption>
      <pre
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto bg-[#191713] p-3.5 font-mono text-xs leading-6 text-[#faf7ed] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-accent sm:p-4 sm:text-[13px]"
      >
        <code>{highlightCode(code)}</code>
      </pre>
    </figure>
  )
}

export type PartnerPlaygroundProps = {
  authenticated?: boolean
}

export function PartnerPlayground({
  authenticated = false,
}: PartnerPlaygroundProps) {
  const restaurantInputId = useId()
  const tableInputId = useId()
  const tabBaseId = useId()

  const [name, setName] = useState(DEFAULT_RESTAURANT)
  const [table, setTable] = useState(DEFAULT_TABLE)
  const [origin, setOrigin] = useState('')

  const [paused, setPaused] = useState(false)
  const [session, setSession] = useState<PlaygroundSession | null>(null)
  const [event, setEvent] = useState<PlaygroundEvent | null>(null)
  const [expired, setExpired] = useState(false)
  const [nowMs, setNowMs] = useState(0)

  const [creating, setCreating] = useState(false)
  const [sendingSample, setSendingSample] = useState(false)
  const [sampleSent, setSampleSent] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [sampleError, setSampleError] = useState<string | null>(null)
  const [pollError, setPollError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<InspectorTab>('curl')

  const activeTokenRef = useRef<string | null>(null)
  const pollInFlightRef = useRef(false)
  const pollQueuedRef = useRef(false)
  const nameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const expiresAtMs = session ? Date.parse(session.expiresAt) : Number.NaN
  const hasValidExpiry = Number.isFinite(expiresAtMs)
  const isExpired =
    expired || (session !== null && hasValidExpiry && nowMs >= expiresAtMs)

  const pollOnce = useCallback(async (token: string, force = false) => {
    if (activeTokenRef.current !== token) return
    if (pollInFlightRef.current) {
      if (force) {
        pollQueuedRef.current = true
      }
      return
    }
    pollInFlightRef.current = true
    try {
      const response = await fetch(
        `/api/playground?token=${encodeURIComponent(token)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        },
      )
      const body = await readJson(response)
      if (activeTokenRef.current !== token) return

      if (!response.ok) {
        const message = readError(body, 'Could not check for feedback.')
        if (looksExpired(response.status, message)) {
          setExpired(true)
          setPollError(null)
        } else {
          setPollError(message)
        }
        return
      }

      setPollError(null)
      if (
        isRecord(body) &&
        body.event !== null &&
        isPlaygroundEvent(body.event)
      ) {
        setEvent(body.event)
      }
    } catch {
      if (activeTokenRef.current === token) {
        setPollError('Connection interrupted. Retrying…')
      }
    } finally {
      pollInFlightRef.current = false
      if (pollQueuedRef.current && activeTokenRef.current === token) {
        pollQueuedRef.current = false
        void pollOnce(token)
      }
    }
  }, [])

  // Countdown tick while a session is active.
  useEffect(() => {
    if (!session || isExpired || !hasValidExpiry) return
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNowMs(current)
      if (current >= expiresAtMs) {
        setExpired(true)
      }
    }, 10000)
    return () => window.clearInterval(timer)
  }, [session, isExpired, hasValidExpiry, expiresAtMs])

  // Automatic polling while waiting for feedback, plus immediate refresh on tab return.
  useEffect(() => {
    if (!session || isExpired) return
    const token = session.token

    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce(token)
      }
    }

    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)

    if (event !== null) {
      return () => {
        window.removeEventListener('focus', onReturn)
        document.removeEventListener('visibilitychange', onReturn)
      }
    }

    setPaused(false)
    const until = Date.now() + 120000
    const interval = window.setInterval(() => {
      if (Date.now() > until) {
        setPaused(true)
        return window.clearInterval(interval)
      }
      if (!document.hidden) void pollOnce(token)
    }, POLL_INTERVAL_MS)

    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [session, event, isExpired, pollOnce])

  const handleCreate = async (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault()
    if (creating) return

    const trimmedName = name.trim()
    const trimmedTable = table.trim()
    if (!trimmedName || !trimmedTable) {
      setCreateError('Enter both a restaurant name and a table name.')
      return
    }

    setCreating(true)
    setCreateError(null)
    setSampleError(null)
    setPollError(null)

    try {
      const response = await fetch('/api/playground', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          table: trimmedTable,
          authenticated,
        }),
      })
      const body = await readJson(response)

      if (!response.ok) {
        setCreateError(readError(body, 'Could not create a playground link.'))
        return
      }

      if (!isPlaygroundSession(body)) {
        setCreateError('Unexpected response from playground server.')
        return
      }

      if (!origin) {
        setOrigin(window.location.origin)
      }
      activeTokenRef.current = body.token
      pollInFlightRef.current = false
      pollQueuedRef.current = false
      setNowMs(Date.now())
      setSession(body)
      setEvent(null)
      setExpired(false)
      setSampleSent(false)
      setActiveTab('curl')
    } catch {
      setCreateError('Could not reach the server. Try again.')
    } finally {
      setCreating(false)
    }
  }

  const handleSendSample = async () => {
    if (!session || isExpired || sendingSample) return

    setSendingSample(true)
    setSampleError(null)

    const token = session.token
    const currentOrigin = origin || window.location.origin

    try {
      const endpoint = buildSampleEndpoint(
        session.spot.feedback_url,
        currentOrigin,
      )
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sample: true }),
      })
      const body = await readJson(response)
      if (activeTokenRef.current !== token) return

      if (!response.ok) {
        const message = readError(body, 'Could not send the sample note.')
        if (looksExpired(response.status, message)) {
          setExpired(true)
        } else {
          setSampleError(message)
        }
        return
      }

      if (!isRecord(body) || body.ok !== true) {
        setSampleError('Unexpected response while sending sample.')
        return
      }

      setSampleSent(true)
      await pollOnce(token, true)
    } catch {
      if (activeTokenRef.current === token) {
        setSampleError('Could not send the sample note. Try again.')
      }
    } finally {
      setSendingSample(false)
    }
  }

  const handleRestart = () => {
    activeTokenRef.current = null
    pollInFlightRef.current = false
    pollQueuedRef.current = false
    setSession(null)
    setEvent(null)
    setExpired(false)
    setSampleSent(false)
    setCreateError(null)
    setSampleError(null)
    setPollError(null)
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus()
    })
  }

  const effectiveOrigin = origin || 'https://www.pulseapp.click'
  const accountCurl = session
    ? buildAccountCurl(effectiveOrigin, session.account)
    : ''
  const spotCurl = session
    ? buildSpotCurl(effectiveOrigin, session.account, session.spot)
    : ''
  const responseJson = session
    ? JSON.stringify(
        {
          account: session.account,
          spot: session.spot,
        },
        null,
        2,
      )
    : ''
  const webhookJson = event ? JSON.stringify(event, null, 2) : ''

  const expiryWindowLabel = authenticated ? '30 days' : '30 min'
  const remainingLabel =
    session && hasValidExpiry
      ? formatRemaining(expiresAtMs, nowMs, authenticated)
      : `Expires in ${expiryWindowLabel}`

  const playgroundContent = (
    <div className="space-y-6">
      {/* Setup card */}
      <section
        aria-label="Create playground link"
        className="rounded-xl border-2 border-foreground bg-card p-4 shadow-brutal sm:p-6"
      >
        <form
          onSubmit={handleCreate}
          className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end"
        >
          <div className="space-y-1.5">
            <Label
              htmlFor={restaurantInputId}
              className="text-xs font-bold tracking-wider text-muted-foreground uppercase"
            >
              Restaurant
            </Label>
            <Input
              ref={nameInputRef}
              id={restaurantInputId}
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={DEFAULT_RESTAURANT}
              disabled={creating}
              autoComplete="off"
              className="h-11 border-2 border-foreground bg-background px-3.5 text-base font-semibold shadow-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-foreground"
            />
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor={tableInputId}
              className="text-xs font-bold tracking-wider text-muted-foreground uppercase"
            >
              Table
            </Label>
            <Input
              id={tableInputId}
              name="table"
              value={table}
              onChange={(e) => setTable(e.target.value)}
              placeholder={DEFAULT_TABLE}
              disabled={creating}
              autoComplete="off"
              className="h-11 border-2 border-foreground bg-background px-3.5 text-base font-semibold shadow-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-foreground"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="submit"
              variant="accent"
              size="lg"
              disabled={creating}
              className="h-11 w-full md:w-auto"
            >
              {creating ? (
                <>
                  <Loader2
                    aria-hidden="true"
                    className="size-4 motion-safe:animate-spin"
                  />
                  Creating…
                </>
              ) : session && !isExpired ? (
                'Create new'
              ) : (
                'Create link'
              )}
            </Button>

            {session && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={handleRestart}
                disabled={creating}
                className="h-11 w-full md:w-auto"
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                Start over
              </Button>
            )}
          </div>
        </form>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t-2 border-foreground/10 pt-3 text-xs font-semibold text-muted-foreground">
          {session && !isExpired ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded border border-foreground/30 bg-secondary px-1.5 py-0.5 font-mono text-foreground">
                  {session.account.external_id}
                </code>
                <span aria-hidden="true">/</span>
                <code className="rounded border border-foreground/30 bg-secondary px-1.5 py-0.5 font-mono text-foreground">
                  {session.spot.external_id}
                </code>
              </div>
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Clock aria-hidden="true" className="size-3.5" />
                {remainingLabel}
              </span>
            </>
          ) : (
            <span>
              {authenticated
                ? `Test session stays active for ${expiryWindowLabel}.`
                : `Temporary session · expires in ${expiryWindowLabel}. No signup, no downloads.`}
            </span>
          )}
        </div>

        {createError && (
          <p
            role="alert"
            className="mt-3 rounded-md border-2 border-destructive bg-destructive/10 px-3.5 py-2.5 text-sm font-bold text-foreground"
          >
            {createError}
          </p>
        )}
      </section>

      {/* Pre-creation minimal preview */}
      {!session && (
        <section
          aria-label="How the playground works"
          className="grid gap-4 sm:grid-cols-3"
        >
          <div className="rounded-xl border-2 border-foreground bg-card p-5 shadow-brutal-sm">
            <div className="mb-3 inline-flex size-9 items-center justify-center rounded-md border-2 border-foreground bg-accent">
              <Terminal aria-hidden="true" className="size-4" />
            </div>
            <h2 className="mb-1 text-lg font-extrabold">1. Create</h2>
            <p className="text-sm font-medium text-muted-foreground">
              Generate a location, table link and ready-to-copy cURL calls.
            </p>
          </div>
          <div className="rounded-xl border-2 border-foreground bg-card p-5 shadow-brutal-sm">
            <div className="mb-3 inline-flex size-9 items-center justify-center rounded-md border-2 border-foreground bg-accent">
              <QrCode aria-hidden="true" className="size-4" />
            </div>
            <h2 className="mb-1 text-lg font-extrabold">2. Scan or send</h2>
            <p className="text-sm font-medium text-muted-foreground">
              Scan the QR on your phone, open the link, or send a sample here.
            </p>
          </div>
          <div className="rounded-xl border-2 border-foreground bg-card p-5 shadow-brutal-sm">
            <div className="mb-3 inline-flex size-9 items-center justify-center rounded-md border-2 border-foreground bg-accent">
              <Webhook aria-hidden="true" className="size-4" />
            </div>
            <h2 className="mb-1 text-lg font-extrabold">3. Inspect</h2>
            <p className="text-sm font-medium text-muted-foreground">
              Watch the{' '}
              <code className="text-xs font-bold">feedback.created</code> event
              land live.
            </p>
          </div>
        </section>
      )}

      {/* Expired session state */}
      {session && isExpired && (
        <section
          role="status"
          className="rounded-xl border-2 border-foreground bg-card p-6 shadow-brutal sm:p-8"
        >
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div className="space-y-1.5">
              <span className="inline-block rounded-md border-2 border-foreground bg-neutral px-2 py-0.5 text-xs font-bold uppercase">
                Session expired
              </span>
              <h2 className="text-2xl font-extrabold tracking-tight">
                This playground link has expired.
              </h2>
              <p className="text-sm font-medium text-muted-foreground">
                Sessions last {expiryWindowLabel}. Start a fresh one with the
                same or new names.
              </p>
            </div>
            <Button
              type="button"
              variant="accent"
              size="lg"
              onClick={handleRestart}
              className="h-11 shrink-0"
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              Start over
            </Button>
          </div>
        </section>
      )}

      {/* Active playground workspace */}
      {session && !isExpired && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
          {/* Left: QR + guest actions */}
          <section
            aria-label="Feedback link and QR code"
            className="min-w-0 space-y-5 rounded-xl border-2 border-foreground bg-card p-5 shadow-brutal"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-display text-2xl font-extrabold leading-tight">
                  {session.spot.name}
                </p>
                <p className="truncate text-sm font-semibold text-muted-foreground">
                  {session.account.name}
                </p>
              </div>
              {event ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border-2 border-foreground bg-positive px-2 py-0.5 text-xs font-bold text-white uppercase">
                  <CheckCircle2 aria-hidden="true" className="size-3.5" />
                  Received
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border-2 border-foreground bg-accent px-2 py-0.5 text-xs font-bold uppercase">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full bg-foreground motion-safe:animate-pulse"
                  />
                  Waiting
                </span>
              )}
            </div>

            <div className="flex flex-col items-center rounded-lg border-2 border-foreground bg-secondary/50 p-5">
              <div className="rounded-lg border-2 border-foreground bg-white p-3.5 shadow-brutal-sm">
                <QRCode
                  value={session.spot.feedback_url}
                  size={184}
                  bgColor="#ffffff"
                  fgColor="#191713"
                  level="M"
                  title={`QR code for ${session.account.name}, ${session.spot.name}`}
                  className="block h-auto w-full max-w-[184px]"
                />
              </div>
              <p className="mt-3 text-center text-xs font-bold text-muted-foreground">
                Scan with your phone to leave a note
              </p>
            </div>

            <div className="space-y-2.5">
              <Button
                type="button"
                variant="default"
                size="lg"
                onClick={handleSendSample}
                disabled={sendingSample}
                className="h-11 w-full"
              >
                {sendingSample ? (
                  <>
                    <Loader2
                      aria-hidden="true"
                      className="size-4 motion-safe:animate-spin"
                    />
                    Sending sample…
                  </>
                ) : sampleSent ? (
                  <>
                    <Send aria-hidden="true" className="size-4" />
                    Send sample again
                  </>
                ) : (
                  <>
                    <Send aria-hidden="true" className="size-4" />
                    Send sample here
                  </>
                )}
              </Button>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button asChild variant="outline" className="flex-1">
                  <a
                    href={session.spot.feedback_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink aria-hidden="true" className="size-4" />
                    Open link
                  </a>
                </Button>
                <CopyButton
                  text={session.spot.feedback_url}
                  label="Copy link"
                  describes={`${session.account.name}, ${session.spot.name} feedback link`}
                />
              </div>
            </div>

            {sampleError && (
              <p
                role="alert"
                className="rounded-md border-2 border-destructive bg-destructive/10 px-3 py-2 text-sm font-bold text-foreground"
              >
                {sampleError}
              </p>
            )}

            <div className="border-t-2 border-foreground/10 pt-3">
              <p className="mb-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                Feedback URL
              </p>
              <a
                href={session.spot.feedback_url}
                target="_blank"
                rel="noreferrer"
                className="block truncate font-mono text-xs font-semibold underline underline-offset-4"
              >
                {session.spot.feedback_url}
              </a>
            </div>
          </section>

          {/* Right: Live webhook event + API inspector */}
          <div className="min-w-0 space-y-6">
            {/* Webhook event inspector */}
            <section
              aria-label="Webhook event inspector"
              className="min-w-0 space-y-4 rounded-xl border-2 border-foreground bg-card p-5 shadow-brutal"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Webhook aria-hidden="true" className="size-5" />
                  <h2 className="text-xl font-extrabold tracking-tight">
                    Webhook event
                  </h2>
                  <code className="rounded border-2 border-foreground bg-secondary px-1.5 py-0.5 text-xs font-bold">
                    feedback.created
                  </code>
                </div>
                {event ? (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-positive tabular-nums"
                  >
                    <CheckCircle2 aria-hidden="true" className="size-4" />
                    {formatTimestamp(event.created_at)}
                  </span>
                ) : (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground"
                  >
                    <Radio
                      aria-hidden="true"
                      className="size-3.5 motion-safe:animate-pulse"
                    />
                    {paused ? (
                      <button
                        type="button"
                        className="underline"
                        onClick={() => void pollOnce(session.token, true)}
                      >
                        Paused · Refresh
                      </button>
                    ) : (
                      'Listening…'
                    )}
                  </span>
                )}
              </div>

              {pollError && !event && (
                <p
                  role="alert"
                  className="rounded-md border-2 border-destructive bg-destructive/10 px-3 py-2 text-xs font-bold"
                >
                  {pollError}
                </p>
              )}

              {event ? (
                <div className="space-y-4">
                  <div className="space-y-3 rounded-lg border-2 border-foreground bg-secondary p-4">
                    <div>
                      <p className="mb-1 text-xs font-bold tracking-wider text-muted-foreground uppercase">
                        Transcript
                      </p>
                      <p className="text-base font-semibold text-pretty">
                        {event.data.feedback.transcript}
                      </p>
                    </div>
                    {event.data.feedback.summary && (
                      <div className="border-t-2 border-foreground/10 pt-3">
                        <p className="mb-1 text-xs font-bold tracking-wider text-muted-foreground uppercase">
                          Summary
                        </p>
                        <p className="text-sm font-semibold text-pretty">
                          {event.data.feedback.summary}
                        </p>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t-2 border-foreground/10 pt-2.5 font-mono text-xs font-semibold text-muted-foreground">
                      <span>id: {event.id}</span>
                      <span>type: {event.type}</span>
                    </div>
                  </div>

                  <CodeBlock
                    code={webhookJson}
                    title="Event JSON"
                    label="Webhook event JSON payload"
                    icon={<Braces aria-hidden="true" className="size-4" />}
                  />
                </div>
              ) : (
                <div className="rounded-lg border-2 border-dashed border-foreground/35 bg-secondary/50 px-4 py-6 text-center">
                  <p className="text-sm font-bold">No event yet</p>
                  <p className="mt-1 text-xs font-medium text-muted-foreground">
                    Scan the QR code on your phone or click{' '}
                    <span className="font-bold text-foreground">
                      Send sample here
                    </span>
                    . Auto-refresh lasts two minutes.
                  </p>
                </div>
              )}
            </section>

            {/* Request cURL & Response JSON inspector */}
            <section
              aria-label="API requests and response"
              className="min-w-0 space-y-4 rounded-xl border-2 border-foreground bg-card p-5 shadow-brutal"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="API inspector"
                  className="inline-flex rounded-lg border-2 border-foreground bg-secondary p-1"
                >
                  <button
                    id={`${tabBaseId}-tab-curl`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'curl'}
                    aria-controls={`${tabBaseId}-panel-curl`}
                    onClick={() => setActiveTab('curl')}
                    className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-bold transition-colors ${
                      activeTab === 'curl'
                        ? 'border-2 border-foreground bg-accent text-foreground shadow-brutal-sm'
                        : 'border-2 border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Terminal aria-hidden="true" className="size-4" />
                    Requests (cURL)
                  </button>
                  <button
                    id={`${tabBaseId}-tab-response`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'response'}
                    aria-controls={`${tabBaseId}-panel-response`}
                    onClick={() => setActiveTab('response')}
                    className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-bold transition-colors ${
                      activeTab === 'response'
                        ? 'border-2 border-foreground bg-accent text-foreground shadow-brutal-sm'
                        : 'border-2 border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Braces aria-hidden="true" className="size-4" />
                    Response JSON
                  </button>
                </div>
                <span className="font-mono text-xs font-semibold text-muted-foreground">
                  $PULSE_KEY
                </span>
              </div>

              {activeTab === 'curl' ? (
                <div
                  id={`${tabBaseId}-panel-curl`}
                  role="tabpanel"
                  aria-labelledby={`${tabBaseId}-tab-curl`}
                  className="space-y-4"
                >
                  <CodeBlock
                    code={accountCurl}
                    title={`PUT /accounts/${session.account.external_id}`}
                    label="Create location cURL request"
                    icon={<Terminal aria-hidden="true" className="size-4" />}
                  />
                  <CodeBlock
                    code={spotCurl}
                    title={`PUT /accounts/${session.account.external_id}/spots/${session.spot.external_id}`}
                    label="Create table cURL request"
                    icon={<Terminal aria-hidden="true" className="size-4" />}
                  />
                </div>
              ) : (
                <div
                  id={`${tabBaseId}-panel-response`}
                  role="tabpanel"
                  aria-labelledby={`${tabBaseId}-tab-response`}
                >
                  <CodeBlock
                    code={responseJson}
                    title="account & spot"
                    label="Server response JSON"
                    icon={<Braces aria-hidden="true" className="size-4" />}
                  />
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  )

  if (authenticated) {
    return playgroundContent
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b-2 border-foreground bg-background">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4">
          <Link href="/partners" className="flex min-w-0 items-center gap-2.5">
            <PulseLogo className="size-8 shrink-0" />
            <span className="font-display text-2xl font-extrabold tracking-tight">
              Pulse
            </span>
            <span className="hidden rounded-md border-2 border-foreground bg-accent px-2 py-0.5 text-xs font-bold uppercase sm:inline-block">
              Playground
            </span>
          </Link>
          <nav aria-label="Main" className="flex items-center gap-3 sm:gap-5">
            <Link
              href="/partners"
              className="hidden text-sm font-bold underline-offset-4 hover:underline sm:inline"
            >
              Partners
            </Link>
            <Link
              href="/docs/partners"
              className="text-sm font-bold underline-offset-4 hover:underline"
            >
              <span className="sm:hidden">Docs</span>
              <span className="hidden sm:inline">API reference</span>
            </Link>
            <Link
              href="/partner/login"
              className="text-sm font-bold whitespace-nowrap underline-offset-4 hover:underline"
            >
              <span className="sm:hidden">Sign in</span>
              <span className="hidden sm:inline">Partner sign in</span>
            </Link>
          </nav>
        </div>
      </header>

      <main
        id="main"
        className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:py-12"
      >
        <div className="space-y-2">
          <h1 className="text-4xl leading-[0.98] font-extrabold tracking-tight sm:text-5xl">
            Partner API playground
          </h1>
          <p className="max-w-[58ch] text-base font-medium text-muted-foreground sm:text-lg">
            Create a table link, scan or send a sample, and inspect the webhook.
          </p>
        </div>

        {playgroundContent}
      </main>
    </div>
  )
}
