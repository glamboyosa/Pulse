'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import type { SummaryLanguage } from '@/lib/summary-language'
import { SUMMARY_LANGUAGES, isSummaryLanguage } from '@/lib/summary-language'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** The language the owner reads translations, summaries and digests in. */
export function SummaryLanguageSettings({
  initial,
}: {
  initial: SummaryLanguage
}) {
  const router = useRouter()
  const [language, setLanguage] = useState(initial)
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState<string | null>(null)

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    setState('saving')
    setError(null)
    const response = await fetch('/api/settings/summary-language', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language }),
    }).catch(() => null)
    if (response?.ok) {
      setState('saved')
      // Visited pages are cached for a minute; drop them so a later visit
      // doesn't show the old settings.
      router.refresh()
      return
    }
    setState('idle')
    setError(
      response
        ? 'Something went wrong. Try again.'
        : 'Check your connection and try again.',
    )
  }

  return (
    <Card className="p-6 border-2 border-foreground shadow-brutal bg-card">
      <form onSubmit={save} className="space-y-4">
        <div>
          <h2 className="text-2xl font-black">Language</h2>
          <p className="font-semibold text-muted-foreground">
            Translations, summaries and the weekly digest are written in this
            language. Notes already analysed stay as they are.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="summary-language" className="font-bold">
            Read feedback in
          </Label>
          <Select
            value={language}
            onValueChange={(value) => {
              if (!isSummaryLanguage(value)) return
              setLanguage(value)
              setState('idle')
            }}
          >
            <SelectTrigger id="summary-language" className="w-full max-w-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SUMMARY_LANGUAGES).map(
                ([code, { name, native }]) => (
                  <SelectItem key={code} value={code}>
                    {name === native ? name : `${name} (${native})`}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>

        <Button type="submit" disabled={state === 'saving'}>
          {state === 'saved' ? 'Saved' : 'Save language'}
        </Button>

        {error && (
          <p role="alert" className="font-bold text-destructive">
            {error}
          </p>
        )}
      </form>
    </Card>
  )
}
