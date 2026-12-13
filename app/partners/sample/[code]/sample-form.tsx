'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'

export const SampleForm = () => {
  const [state, setState] = useState('idle')
  const [text, setText] = useState('')
  if (state === 'sent')
    return (
      <p role="status" className="rounded-lg border-2 bg-accent p-5 font-bold">
        Sent. Check the playground for your note.
      </p>
    )
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setState('sending')
        try {
          const res = await fetch(
            location.pathname.replace(
              '/partners/sample/',
              '/api/playground/sample/',
            ) + location.search,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(text.trim() ? { text } : { sample: true }),
            },
          )
          setState(res.ok ? 'sent' : (await res.json()).error)
        } catch {
          setState('Could not send. Try again.')
        }
      }}
    >
      <label className="block font-bold" htmlFor="note">
        Test feedback
      </label>
      <textarea
        id="note"
        maxLength={500}
        rows={4}
        className="w-full rounded-lg border-2 bg-card p-4"
        placeholder="The plantain was perfect, but we waited half an hour for lunch."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p className="text-sm">Use fictional details only.</p>
      <Button disabled={state === 'sending'}>
        {state === 'sending'
          ? 'Sending…'
          : text.trim()
            ? 'Send test note'
            : 'Send sample'}
      </Button>
      {!['idle', 'sending'].includes(state) && <p role="alert">{state}</p>}
    </form>
  )
}
