'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

interface FeedbackTranscriptProps {
  feedbackId: string
  processing: boolean
  initialTranscript: string | null
  /** Set when the recording is not in the owner's language, e.g. "French". */
  language: string | null
}

type State = 'waiting' | 'ready' | 'failed' | 'timed-out'

const POLL_MS = 2000
const GIVE_UP_MS = 5 * 60 * 1000

export function FeedbackTranscript({
  feedbackId,
  processing,
  initialTranscript,
  language,
}: FeedbackTranscriptProps) {
  const router = useRouter()
  const [transcript, setTranscript] = useState(initialTranscript)
  const [state, setState] = useState<State>(
    initialTranscript && !processing ? 'ready' : 'waiting',
  )

  useEffect(() => {
    if (state !== 'waiting') return

    const check = async () => {
      const response = await fetch(`/api/feedback/${feedbackId}`).catch(
        () => null,
      )
      if (!response?.ok) return
      const data = (await response.json().catch(() => null)) as {
        transcript: string | null
        status: string
      } | null
      if (!data) return
      if (data.transcript) {
        setTranscript(data.transcript)
        if (data.status === 'processing') return
        setState('ready')
        // The summary, translation and sentiment around this are server-rendered.
        router.refresh()
      } else if (data.status === 'failed') {
        setState('failed')
      }
    }
    const poll = setInterval(() => {
      void check()
    }, POLL_MS)
    const giveUp = setTimeout(() => setState('timed-out'), GIVE_UP_MS)

    return () => {
      clearInterval(poll)
      clearTimeout(giveUp)
    }
  }, [feedbackId, state, router])

  return (
    <div className="bg-secondary border-2 border-foreground p-6">
      <h2 className="text-xl font-black mb-4">
        {language ? `Original (${language})` : 'Transcript'}
      </h2>
      {transcript ? (
        <p className="font-semibold leading-relaxed whitespace-pre-wrap">
          {transcript}
        </p>
      ) : (
        <p className="font-semibold text-muted-foreground">
          {state === 'failed'
            ? "We couldn't transcribe this recording. You can still listen to it above."
            : state === 'timed-out'
              ? 'Transcription is taking longer than usual. Refresh the page to check again.'
              : 'Transcribing… this page updates on its own.'}
        </p>
      )}
    </div>
  )
}
