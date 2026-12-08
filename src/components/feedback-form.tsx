'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Check, Mic, MicOff, RotateCcw, Send, Square } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CustomerVoucher } from '@/components/customer-voucher'
import { TurnstileWidget } from '@/components/turnstile-widget'
import { RECORDER_COPY, type RecorderLanguage } from '@/lib/recorder-copy'
import { MAX_CONTEXT_LENGTH } from '@/lib/widget-limits'
import { encodeLoudness, loudnessFromPcm } from '@/lib/audio-loudness'
import { ROOM_WINDOW, drownedOut } from '@/lib/room-level'

const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY

const MAX_SECONDS = 120

// Safari and newer Chrome record mp4; older Android Chrome only webm;
// Firefox ogg. The first one this browser supports wins.
const RECORDING_TYPES = [
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
]

type Stage =
  | { name: 'loading' }
  | { name: 'not-accepting' }
  | { name: 'idle' }
  | { name: 'asking' }
  | { name: 'denied' }
  | { name: 'recording'; stream: MediaStream }
  | { name: 'recorded'; audio: Blob; url: string; seconds: number }
  | { name: 'sending'; audio: Blob; url: string; seconds: number }
  | { name: 'sent'; feedbackId: string | null }

const sentId = async (response: Response) =>
  (
    (await response.json().catch(() => ({}))) as {
      feedbackId?: string
    }
  ).feedbackId ?? null

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void }
  }
}

/**
 * Tells whatever shows the widget what happened: the website widget's frame
 * parent, or a React Native app's WebView (see the docs' Mobile apps section).
 */
const tellHost = (message: { type: string }) => {
  // Framed, the bridge may belong to an app showing the owner's website.
  if (window.parent !== window) window.parent.postMessage(message, '*')
  else window.ReactNativeWebView?.postMessage(JSON.stringify(message))
}

const formatTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

const cardClass = 'p-8 border-2 border-foreground shadow-brutal-lg bg-card'
const primaryButton =
  'flex-1 text-lg font-bold border-2 border-foreground shadow-brutal hover:shadow-brutal-lg hover:-translate-x-0.5 hover:-translate-y-0.5 hover:before:translate-x-0.5 hover:before:translate-y-0.5 transition-[transform,box-shadow]'

const LEVEL_BARS = 16
const LEVEL_BAR_IDS = Array.from({ length: LEVEL_BARS }, (_, n) => `bar-${n}`)
const subscribeBrowserCapability = () => () => {}

/**
 * Decodes the finished recording into a 50 ms dBFS loudness envelope so the
 * server can keep only the loudest speaker when nearby tables bleed in.
 * Returns null if this browser can't decode the blob; the server then falls
 * back to the full transcript.
 */
const measureBlobLoudness = async (audio: Blob): Promise<string | null> => {
  if (typeof AudioContext === 'undefined') return null
  let context: AudioContext | null = null
  try {
    context = new AudioContext()
    const decoded = await context.decodeAudioData(await audio.arrayBuffer())
    let mono: Float32Array
    if (decoded.numberOfChannels <= 1) {
      mono = decoded.getChannelData(0)
    } else {
      mono = new Float32Array(decoded.length)
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const data = decoded.getChannelData(ch)
        for (let i = 0; i < decoded.length; i++) mono[i] += data[i]
      }
      const scale = 1 / decoded.numberOfChannels
      for (let i = 0; i < decoded.length; i++) mono[i] *= scale
    }
    const frames = loudnessFromPcm(mono, decoded.sampleRate)
    return frames.length > 0 ? encodeLoudness(frames) : null
  } catch {
    return null
  } finally {
    await context?.close().catch(() => undefined)
  }
}

/**
 * Live bars that move with the customer's voice, so they know it's working.
 * Also tells the form when a loud room is drowning the voice out.
 */
function LevelMeter({
  stream,
  onDrownedOut,
}: {
  stream: MediaStream | null
  onDrownedOut: (drowned: boolean) => void
}) {
  const [levels, setLevels] = useState<Array<number>>(() =>
    Array.from({ length: LEVEL_BARS }, () => 0),
  )

  useEffect(() => {
    if (!stream) return
    const audio = new AudioContext()
    // Safari starts a context made outside the tap suspended; resume it so
    // the bars actually move.
    void audio.resume()
    const source = audio.createMediaStreamSource(stream)
    const analyser = audio.createAnalyser()
    analyser.fftSize = 64
    source.connect(analyser)
    const data = new Uint8Array(analyser.frequencyBinCount)
    // A longer window for loudness, about 40 ms of samples.
    const loudness = audio.createAnalyser()
    loudness.fftSize = 2048
    source.connect(loudness)
    const samples = new Float32Array(loudness.fftSize)
    const recent: Array<number> = []
    let drowned = false
    let frame = 0
    let last = 0
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (now - last < 50) return
      last = now
      analyser.getByteFrequencyData(data)
      setLevels(Array.from({ length: LEVEL_BARS }, (_, i) => data[i + 1] / 255))

      loudness.getFloatTimeDomainData(samples)
      const power =
        samples.reduce((total, sample) => total + sample * sample, 0) /
        samples.length
      recent.push(Math.max(-100, 10 * Math.log10(power)))
      if (recent.length > ROOM_WINDOW) recent.shift()
      const next = drownedOut(recent, drowned)
      if (next !== drowned) {
        drowned = next
        onDrownedOut(next)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      void audio.close()
      onDrownedOut(false)
    }
  }, [stream, onDrownedOut])

  // Kept under reduced motion: it is the customer's only sign the microphone
  // is hearing them. It scales, so nothing around it reflows.
  return (
    <div
      aria-hidden="true"
      className="mt-6 mb-4 flex h-10 items-center justify-center gap-1"
    >
      {LEVEL_BAR_IDS.map((id, i) => (
        <span
          key={id}
          className="h-full w-1.5 origin-center rounded-full bg-foreground"
          style={{ transform: `scaleY(${Math.max(0.12, levels[i])})` }}
        />
      ))}
    </div>
  )
}

export function FeedbackForm({
  businessId,
  spot,
  accent,
  thankYouMessage,
  googleReviewUrl,
  widget,
  test,
  language = 'en',
}: {
  businessId: string
  /** The spot slug from the QR link, sent with the recording. */
  spot: string | null
  /** The owner's accent colour, used on the main button. */
  accent: string
  thankYouMessage: string | null
  googleReviewUrl: string | null
  /** Set inside the website widget: its key. */
  widget?: { key: string }
  /** The owner's test link: the note is free, even with no pulses left. */
  test?: string
  language?: RecorderLanguage
}) {
  const copy = RECORDER_COPY[language]
  const accentStyle = { backgroundColor: accent, color: '#ffffff' }
  const [stage, setStage] = useState<Stage>({ name: 'loading' })
  // The owner's voucher offer, if they give one. Not in the widget.
  const [offer, setOffer] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  // The room is louder than the customer's voice at the microphone.
  const [roomTooLoud, setRoomTooLoud] = useState(false)
  const [name, setName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Pulse is voice first. Typing appears only when voice can't work: the
  // browser can't record, or the customer blocked the microphone.
  const browserCanRecord = useSyncExternalStore(
    subscribeBrowserCapability,
    () => typeof MediaRecorder !== 'undefined' && 'mediaDevices' in navigator,
    () => true,
  )
  const [recordFailed, setRecordFailed] = useState(false)
  const canRecord = browserCanRecord && !recordFailed
  const [typingOverride, setTypingOverride] = useState<boolean | null>(null)
  const typing = typingOverride ?? !canRecord
  const [text, setText] = useState('')
  const [sendingText, setSendingText] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  // Each token works once, so a fresh widget follows every send.
  const [turnstileKey, setTurnstileKey] = useState(0)
  const [turnstileFailed, setTurnstileFailed] = useState(false)
  const freshTurnstile = () => {
    setTurnstileToken('')
    setTurnstileKey((key) => key + 1)
  }
  // Page context from the host website (JSON), sent with the feedback.
  const [widgetContext, setWidgetContext] = useState('')

  // The host page sends its context once the widget says it's ready. Only
  // the parent window counts: frame-ancestors already limits it to the
  // owner's listed sites. In a React Native WebView there is no parent, and
  // the app posts to this window itself.
  useEffect(() => {
    if (!widget) return
    const receive = (event: MessageEvent) => {
      if (event.source !== window.parent) return
      const data = event.data as { type?: unknown; context?: unknown } | null
      if (data?.type !== 'pulse:context') return
      try {
        const json = JSON.stringify(data.context ?? {})
        // Over the server's limit it would be dropped anyway.
        setWidgetContext(json.length <= MAX_CONTEXT_LENGTH ? json : '')
      } catch {
        setWidgetContext('')
      }
    }
    // Escape inside the widget never reaches the host page, so pass it on.
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        tellHost({ type: 'pulse:close' })
      }
    }
    window.addEventListener('message', receive)
    window.addEventListener('keydown', escape)
    tellHost({ type: 'pulse:ready' })
    return () => {
      window.removeEventListener('message', receive)
      window.removeEventListener('keydown', escape)
    }
  }, [widget])

  useEffect(() => {
    if (widget && stage.name === 'sent') {
      tellHost({ type: 'pulse:sent' })
    }
  }, [widget, stage.name])

  // Stop unmounts the record button; focus moves here instead of the page.
  const listenBackRef = useRef<HTMLParagraphElement>(null)
  // The thank-you or not-accepting heading, which replaces the whole form.
  const outcomeRef = useRef<HTMLHeadingElement>(null)
  const recordButtonRef = useRef<HTMLButtonElement>(null)
  const typedRef = useRef<HTMLTextAreaElement>(null)
  const switchedInput = useRef(false)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const startedAtRef = useRef(0)

  useEffect(() => {
    const checkStatus = async () => {
      try {
        const response = await fetch(
          `/api/businesses/${encodeURIComponent(businessId)}/status`,
        )
        const data: { accepting: boolean; offer?: string | null } = response.ok
          ? await response.json()
          : { accepting: true }
        // The owner trying their page doesn't get their own voucher.
        if (!widget && !test) setOffer(data.offer ?? null)
        setStage(
          data.accepting || test ? { name: 'idle' } : { name: 'not-accepting' },
        )
      } catch {
        // If the check fails, let them record; the submit will say if it can't.
        setStage({ name: 'idle' })
      }
    }
    void checkStatus()
  }, [businessId, widget, test])

  const releaseMicrophone = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }

  useEffect(() => releaseMicrophone, [])

  // Only right after Stop: a failed send also returns to 'recorded', and
  // focus should then stay on the Send button.
  const previousStage = useRef(stage.name)
  useEffect(() => {
    if (stage.name === 'recorded' && previousStage.current === 'recording') {
      listenBackRef.current?.focus()
    }
    // Not on page load, when "not accepting" is simply what the page says.
    if (
      stage.name === 'sent' ||
      (stage.name === 'not-accepting' && previousStage.current !== 'loading')
    ) {
      outcomeRef.current?.focus()
    }
    previousStage.current = stage.name
  }, [stage.name])

  // Only after the customer switches, not when typing is the only option.
  useEffect(() => {
    if (!switchedInput.current) return
    switchedInput.current = false
    if (typing) typedRef.current?.focus()
    else recordButtonRef.current?.focus()
  }, [typing])

  const stopRecording = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }, [])

  // Ticks the timer and stops at the limit. Reads the recorder through a ref,
  // so the stop always reaches the live recording.
  useEffect(() => {
    if (stage.name !== 'recording') return
    const tick = setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAtRef.current) / 1000)
      setElapsed(seconds)
      if (seconds >= MAX_SECONDS) stopRecording()
    }, 250)
    return () => clearInterval(tick)
  }, [stage.name, stopRecording])

  const startRecording = async () => {
    setError(null)
    setStage({ name: 'asking' })
    let stream: MediaStream
    try {
      // Nothing plays while recording, so echo cancellation only adds warmup
      // clipping on Android Chrome.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false },
      })
    } catch {
      setStage({ name: 'denied' })
      return
    }
    streamRef.current = stream

    const fallbackToTyping = (message: string) => {
      releaseMicrophone()
      setRecordFailed(true)
      // The record button goes; focus follows to the text box.
      switchedInput.current = true
      setTypingOverride(true)
      setError(message)
      setStage({ name: 'idle' })
    }

    const mimeType = RECORDING_TYPES.find((type) =>
      MediaRecorder.isTypeSupported(type),
    )
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {})
    } catch {
      fallbackToTyping(copy.cantRecord)
      return
    }
    const chunks: Array<Blob> = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onstop = () => {
      releaseMicrophone()
      const seconds = Math.min(
        MAX_SECONDS,
        Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)),
      )
      const audio = new Blob(chunks, {
        type: (recorder.mimeType || mimeType || 'audio/webm').split(';')[0],
      })
      setStage({
        name: 'recorded',
        audio,
        url: URL.createObjectURL(audio),
        seconds,
      })
    }

    recorderRef.current = recorder
    startedAtRef.current = Date.now()
    setElapsed(0)
    try {
      recorder.start()
    } catch {
      fallbackToTyping(copy.couldntStart)
      return
    }
    setStage({ name: 'recording', stream })
  }

  const recordAgain = () => {
    if (stage.name === 'recorded') URL.revokeObjectURL(stage.url)
    setError(null)
    setStage({ name: 'idle' })
  }

  const submitText = async () => {
    if (text.trim().length < 3 || sendingText) return
    if (turnstileSiteKey && !turnstileToken) {
      setError(turnstileFailed ? copy.checkFailed : copy.stillChecking)
      return
    }
    setError(null)
    setSendingText(true)
    const response = await fetch('/api/feedback/submit-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: businessId,
        text,
        ...(name.trim() && { customerName: name.trim() }),
        ...(spot && { spot }),
        ...(contactEmail.trim() && { contactEmail: contactEmail.trim() }),
        ...(turnstileToken && { turnstileToken }),
        ...(widget && { widgetKey: widget.key }),
        ...(widget && widgetContext && { context: widgetContext }),
        ...(test && { test }),
      }),
    }).catch(() => null)
    freshTurnstile()
    if (response?.ok) {
      setStage({ name: 'sent', feedbackId: await sentId(response) })
      return
    }
    if (response?.status === 402) {
      setStage({ name: 'not-accepting' })
      return
    }
    const { error: reason } = ((await response?.json().catch(() => ({}))) ??
      {}) as { error?: string }
    // The server's reasons are in English: elsewhere, the general message.
    setError(
      response?.status === 429
        ? copy.tooMany
        : response?.status === 400 && reason && language === 'en'
          ? reason
          : copy.textNotSent,
    )
    // Leave the stage as it was, so a refused microphone keeps the toggle.
    setSendingText(false)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (typing) {
      await submitText()
      return
    }
    if (stage.name !== 'recorded') return
    if (turnstileSiteKey && !turnstileToken) {
      setError(turnstileFailed ? copy.checkFailed : copy.stillChecking)
      return
    }
    setError(null)
    setStage({ ...stage, name: 'sending' })

    const loudness = await measureBlobLoudness(stage.audio)
    const extension = stage.audio.type.split('/')[1] || 'webm'
    const form = new FormData()
    form.append('code', businessId)
    form.append('audio', stage.audio, `feedback.${extension}`)
    form.append('duration', String(stage.seconds))
    if (loudness) form.append('loudness', loudness)
    if (name.trim()) form.append('customerName', name.trim())
    if (spot) form.append('spot', spot)
    if (contactEmail.trim()) form.append('contactEmail', contactEmail.trim())
    if (turnstileToken) form.append('turnstileToken', turnstileToken)
    if (widget) form.append('widgetKey', widget.key)
    if (widget && widgetContext) form.append('context', widgetContext)
    if (test) form.append('test', test)

    try {
      const response = await fetch('/api/feedback/submit', {
        method: 'POST',
        body: form,
      }).finally(freshTurnstile)
      if (response.ok) {
        URL.revokeObjectURL(stage.url)
        setStage({ name: 'sent', feedbackId: await sentId(response) })
        return
      }
      if (response.status === 402) {
        setStage({ name: 'not-accepting' })
        return
      }
      const { error: reason } = (await response.json().catch(() => ({}))) as {
        error?: string
      }
      setError(
        response.status === 429
          ? copy.tooMany
          : response.status === 400 && reason && language === 'en'
            ? reason
            : copy.recordingNotSent,
      )
    } catch {
      setError(copy.offline)
    }
    setStage({ ...stage, name: 'recorded' })
  }

  if (stage.name === 'sent') {
    return (
      <Card className={`${cardClass} text-center`}>
        <div className="w-20 h-20 bg-primary text-primary-foreground rounded-full flex items-center justify-center mx-auto mb-6 border-2 border-foreground">
          <Check className="w-10 h-10" strokeWidth={3} />
        </div>
        <h2 ref={outcomeRef} tabIndex={-1} className="text-3xl font-black mb-4">
          {copy.thanks}
        </h2>
        <p className="text-lg font-semibold leading-relaxed">{copy.onItsWay}</p>
        {thankYouMessage && (
          <p className="mt-6 border-2 border-dashed border-foreground p-4 text-xl font-black">
            {thankYouMessage}
          </p>
        )}
        {offer && stage.feedbackId && (
          <CustomerVoucher feedbackId={stage.feedbackId} />
        )}
        {googleReviewUrl && (
          <a
            href={googleReviewUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-6 inline-flex items-center gap-2 border-2 border-foreground bg-card px-5 py-3 font-bold shadow-brutal-sm"
          >
            {copy.googleReview}
          </a>
        )}
      </Card>
    )
  }

  if (stage.name === 'not-accepting') {
    return (
      <Card className={`${cardClass} text-center`}>
        <h2 ref={outcomeRef} tabIndex={-1} className="text-2xl font-black mb-3">
          {copy.notAcceptingTitle}
        </h2>
        <p className="font-semibold text-muted-foreground">
          {copy.notAcceptingBody}
        </p>
      </Card>
    )
  }

  // Name and reply address come after recording, so the first screen is just
  // the record button.
  const nameField = (
    <div className="space-y-2">
      <Label htmlFor="name" className="text-sm font-bold uppercase">
        {copy.nameLabel}
      </Label>
      <Input
        id="name"
        type="text"
        autoComplete="given-name"
        maxLength={80}
        placeholder={copy.namePlaceholder}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="border-2 border-foreground font-semibold text-base"
      />
    </div>
  )

  // Offered once there is something to send, so the first screen stays simple.
  const contactField = (
    <div className="space-y-2">
      <Label htmlFor="contact" className="text-sm font-bold uppercase">
        {copy.contactLabel}
      </Label>
      <Input
        id="contact"
        type="email"
        autoComplete="email"
        inputMode="email"
        maxLength={254}
        placeholder="you@example.com"
        value={contactEmail}
        onChange={(e) => setContactEmail(e.target.value)}
        aria-describedby="contact-hint"
        className="border-2 border-foreground font-semibold text-base"
      />
      <p
        id="contact-hint"
        className="text-sm font-semibold text-muted-foreground"
      >
        {copy.contactHint}
      </p>
    </div>
  )

  const recorded = stage.name === 'recorded' || stage.name === 'sending'

  // Read out once per change. The clock itself stays silent, apart from a
  // warning near the limit. An error speaks for itself, and once typing the
  // microphone no longer matters.
  const announcement = error
    ? ''
    : typing
      ? sendingText
        ? copy.sending
        : ''
      : stage.name === 'asking'
        ? `${copy.allowMicrophone}.`
        : stage.name === 'recording'
          ? MAX_SECONDS - elapsed <= 30
            ? copy.secondsLeft
            : copy.recordingStarted(formatTime(MAX_SECONDS))
          : stage.name === 'recorded'
            ? copy.recorded(formatTime(stage.seconds))
            : stage.name === 'sending'
              ? copy.sending
              : stage.name === 'denied'
                ? `${copy.blockedTitle}.`
                : ''

  return (
    <form onSubmit={submit}>
      <Card className={cardClass}>
        <div className="space-y-6">
          {offer && (
            <p className="border-2 border-dashed border-foreground px-4 py-3 text-center">
              <span className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {copy.offerLabel}
              </span>
              <span className="text-lg font-black">{offer}</span>
            </p>
          )}
          {typing ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="typed" className="text-sm font-bold uppercase">
                  {copy.typedLabel}
                </Label>
                <textarea
                  ref={typedRef}
                  id="typed"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={2000}
                  rows={6}
                  placeholder={copy.typedPlaceholder}
                  aria-describedby={
                    error ? 'typed-hint feedback-error' : 'typed-hint'
                  }
                  aria-invalid={error ? true : undefined}
                  className="w-full border-2 border-foreground bg-background p-3 text-base font-semibold"
                />
              </div>
              <p
                id="typed-hint"
                className="text-sm font-semibold text-muted-foreground"
              >
                {copy.typedHint}
              </p>
              {nameField}
              {contactField}
              <Button
                type="submit"
                disabled={
                  sendingText ||
                  stage.name === 'loading' ||
                  text.trim().length < 3
                }
                className={`w-full ${primaryButton}`}
                style={accentStyle}
              >
                <Send className="w-5 h-5 mr-2" />
                {sendingText ? copy.sendingButton : copy.send}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center rounded-md bg-secondary px-6 py-8 text-center">
                {recorded ? (
                  <>
                    <p
                      ref={listenBackRef}
                      tabIndex={-1}
                      className="mb-3 text-sm font-bold uppercase tracking-wider"
                    >
                      {copy.listenBack}
                    </p>
                    <audio
                      src={stage.url}
                      controls
                      className="w-full"
                      aria-label={copy.yourRecording}
                    />
                    <Button
                      type="button"
                      onClick={recordAgain}
                      variant="ghost"
                      disabled={stage.name === 'sending'}
                      className="mt-3 font-bold"
                    >
                      <RotateCcw className="size-4" />
                      {copy.recordAgain}
                    </Button>
                  </>
                ) : (
                  <>
                    <button
                      ref={recordButtonRef}
                      type="button"
                      onClick={
                        stage.name === 'recording'
                          ? stopRecording
                          : stage.name === 'asking'
                            ? undefined
                            : startRecording
                      }
                      disabled={stage.name === 'loading'}
                      // Not disabled while the browser asks: that would drop
                      // keyboard focus, and Enter couldn't then stop it.
                      aria-disabled={stage.name === 'asking' || undefined}
                      aria-label={
                        stage.name === 'recording'
                          ? copy.stopRecording
                          : stage.name === 'denied'
                            ? copy.retryRecording
                            : copy.startRecording
                      }
                      className="relative flex size-28 cursor-pointer items-center justify-center rounded-full border-2 border-foreground shadow-brutal transition-transform duration-150 ease-out active:translate-x-[3px] active:translate-y-[3px] active:shadow-none before:absolute before:-inset-0.5 before:rounded-full active:before:-translate-x-[3px] active:before:-translate-y-[3px] disabled:cursor-wait disabled:opacity-60 aria-disabled:cursor-wait aria-disabled:opacity-60"
                      style={
                        stage.name === 'recording'
                          ? {
                              backgroundColor: 'var(--ink)',
                              color: 'var(--paper)',
                            }
                          : accentStyle
                      }
                    >
                      {stage.name === 'recording' ? (
                        <>
                          <span
                            aria-hidden="true"
                            className="absolute inset-0 animate-ping rounded-full border-2 border-foreground opacity-30 motion-reduce:hidden"
                          />
                          <Square className="size-9" fill="currentColor" />
                        </>
                      ) : stage.name === 'denied' ? (
                        <MicOff className="size-11" strokeWidth={2.25} />
                      ) : (
                        <Mic className="size-11" strokeWidth={2.25} />
                      )}
                    </button>

                    {stage.name === 'recording' ? (
                      <>
                        <LevelMeter
                          stream={stage.stream}
                          onDrownedOut={setRoomTooLoud}
                        />
                        <p
                          role="timer"
                          className="font-display text-4xl font-extrabold tabular-nums"
                        >
                          {formatTime(elapsed)}
                        </p>
                        <p
                          aria-live="polite"
                          className={`mt-1 text-sm font-semibold ${roomTooLoud ? 'text-foreground' : 'text-muted-foreground'}`}
                        >
                          {roomTooLoud
                            ? copy.holdCloser
                            : copy.recordingHint(formatTime(MAX_SECONDS))}
                        </p>
                      </>
                    ) : stage.name === 'denied' ? (
                      <>
                        <p className="mt-5 text-lg font-bold">
                          {copy.blockedTitle}
                        </p>
                        <p className="mt-1 max-w-[36ch] text-sm font-semibold text-muted-foreground">
                          {copy.blockedBody}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="mt-5 text-lg font-bold">
                          {stage.name === 'asking'
                            ? copy.allowMicrophone
                            : copy.tapToRecord}
                        </p>
                        <p className="mt-1 text-sm font-semibold text-muted-foreground">
                          {copy.limits(MAX_SECONDS / 60)}
                        </p>
                      </>
                    )}
                  </>
                )}
              </div>

              {recorded && nameField}
              {recorded && contactField}
              {recorded && (
                <Button
                  type="submit"
                  disabled={stage.name === 'sending'}
                  className={`w-full ${primaryButton}`}
                  style={accentStyle}
                >
                  <Send className="w-5 h-5 mr-2" />
                  {stage.name === 'sending' ? copy.sendingButton : copy.send}
                </Button>
              )}
            </>
          )}

          {canRecord && (typing || stage.name === 'denied') && (
            <button
              type="button"
              onClick={() => {
                switchedInput.current = true
                setTypingOverride(!typing)
                setError(null)
              }}
              className="w-full text-center font-bold underline underline-offset-4"
            >
              {typing ? copy.switchToVoice : copy.switchToTyping}
            </button>
          )}

          {turnstileSiteKey && (
            <TurnstileWidget
              key={turnstileKey}
              siteKey={turnstileSiteKey}
              onToken={(token) => {
                setTurnstileToken(token)
                if (!token) return
                setTurnstileFailed(false)
                setError((current) =>
                  current === copy.stillChecking || current === copy.checkFailed
                    ? null
                    : current,
                )
              }}
              // Cloudflare often retries and passes on its own, so say
              // nothing until the visitor tries to send.
              onError={() => setTurnstileFailed(true)}
            />
          )}

          {error && (
            <p
              id="feedback-error"
              role="alert"
              className="font-bold text-destructive"
            >
              {error}
            </p>
          )}
          {error === copy.checkFailed && (
            <button
              type="button"
              onClick={(event) => {
                // This button goes away: keep focus on the form's send button.
                event.currentTarget.form
                  ?.querySelector<HTMLButtonElement>('button[type="submit"]')
                  ?.focus()
                setTurnstileFailed(false)
                setError(null)
                freshTurnstile()
              }}
              className="font-bold underline underline-offset-4"
            >
              {copy.tryCheckAgain}
            </button>
          )}
          <p role="status" className="sr-only">
            {announcement}
          </p>
        </div>
      </Card>
      <p className="text-center text-sm font-semibold text-muted-foreground mt-6">
        {copy.privacyNote}{' '}
        {/* Full document navigation so WebView/iframe embeds hand off /privacy cleanly. */}
        {/* oxlint-disable-next-line nextjs/no-html-link-for-pages */}
        <a href="/privacy#customers" className="underline underline-offset-4">
          {copy.privacy}
        </a>
      </p>
    </form>
  )
}
