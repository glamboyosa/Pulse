'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Phrases = { likes: Array<string>; dislikes: Array<string> }

const phrasesIn = (form: FormData, name: string) => {
  const text = form.get(name)
  return typeof text === 'string' ? text : ''
}

const split = (text: string) =>
  text
    .split(',')
    .map((phrase) => phrase.trim())
    .filter(Boolean)

/**
 * What a guest liked and didn't, in the owner's summary language. With a
 * `feedbackId` the owner can correct it, e.g. a dish name the AI misheard;
 * `addWhenEmpty` also offers that when the AI found nothing.
 */
export function LikesDislikes({
  likes,
  dislikes,
  feedbackId,
  addWhenEmpty = false,
  className = '',
}: Phrases & {
  feedbackId?: string
  addWhenEmpty?: boolean
  className?: string
}) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const firstField = useRef<HTMLInputElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)

  // Move focus into the editor when it opens, and back to Edit when it closes.
  useEffect(() => {
    if (editing) firstField.current?.focus()
    else if (wasEditing.current) editButtonRef.current?.focus()
    wasEditing.current = editing
  }, [editing])

  const rows = [
    { label: 'Liked', items: likes },
    { label: "Didn't like", items: dislikes },
  ].filter((row) => row.items.length > 0)

  // onSubmit rather than a form action: React resets an action's form when it
  // returns, which would wipe the owner's typing after a failed save.
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const edit: Phrases = {
      likes: split(phrasesIn(form, 'likes')).slice(0, 5),
      dislikes: split(phrasesIn(form, 'dislikes')).slice(0, 5),
    }
    setSaving(true)
    setError(null)
    const response = await fetch(`/api/feedback/${feedbackId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(edit),
    }).catch(() => null)
    if (!response?.ok) {
      setSaving(false)
      setError("Couldn't save. Try again.")
      return
    }
    // Close once the new values are in, so the card never flashes the old ones.
    router.refresh()
    await queryClient.invalidateQueries({ queryKey: ['feedback'] })
    setSaving(false)
    setEditing(false)
  }

  if (editing) {
    return (
      <form className={`grid gap-3 ${className}`} onSubmit={save}>
        {[
          { name: 'likes', label: 'Liked', items: likes },
          { name: 'dislikes', label: "Didn't like", items: dislikes },
        ].map((field, index) => (
          <div key={field.name} className="grid gap-1">
            <label htmlFor={`${id}-${field.name}`} className="font-bold">
              {field.label}
            </label>
            <Input
              id={`${id}-${field.name}`}
              name={field.name}
              defaultValue={field.items.join(', ')}
              placeholder="Separate with commas"
              ref={index === 0 ? firstField : undefined}
              autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === 'Escape') setEditing(false)
              }}
              className="h-11 border-2 border-foreground bg-card text-base md:text-base"
            />
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            disabled={saving}
            className="h-11 border-2 border-foreground font-bold"
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing(false)}
            className="h-11 border-2 border-foreground font-bold"
          >
            Cancel
          </Button>
          {error && (
            <p role="alert" className="font-semibold text-destructive">
              {error}
            </p>
          )}
        </div>
      </form>
    )
  }

  const editButton = feedbackId && (rows.length > 0 || addWhenEmpty) && (
    <button
      ref={editButtonRef}
      type="button"
      aria-label={
        rows.length > 0 ? 'Edit what they liked and didn’t' : undefined
      }
      onClick={(event) => {
        event.stopPropagation()
        setEditing(true)
      }}
      className="relative inline-flex shrink-0 items-center gap-1 self-start font-bold underline underline-offset-4 transition-transform duration-150 ease-out before:absolute before:-inset-2 active:scale-[0.96]"
    >
      <Pencil aria-hidden="true" className="size-3.5" />
      {rows.length > 0 ? 'Edit' : 'Add what they liked or didn’t'}
    </button>
  )
  if (rows.length === 0) {
    return editButton ? <div className={className}>{editButton}</div> : null
  }

  return (
    <div className={`flex items-start justify-between gap-3 ${className}`}>
      <dl className="grid gap-1 font-medium">
        {rows.map((row) => (
          <div key={row.label} className="flex gap-2">
            <dt className="shrink-0 font-bold">{row.label}</dt>
            <dd dir="auto">{row.items.join(' · ')}</dd>
          </div>
        ))}
      </dl>
      {editButton}
    </div>
  )
}
