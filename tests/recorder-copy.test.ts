import { describe, expect, it } from 'vitest'

import { recorderLanguage } from '@/lib/recorder-copy'

describe('recorderLanguage', () => {
  it('reads the language from a page or browser code', () => {
    expect(recorderLanguage('de')).toBe('de')
    expect(recorderLanguage('de-DE')).toBe('de')
    expect(recorderLanguage('DE-at')).toBe('de')
    expect(recorderLanguage('de_DE')).toBe('de')
    expect(recorderLanguage('en-GB')).toBe('en')
  })

  it('falls back to English for anything else', () => {
    expect(recorderLanguage('fr')).toBe('en')
    expect(recorderLanguage('')).toBe('en')
    expect(recorderLanguage(undefined)).toBe('en')
    expect(recorderLanguage(['de', 'en'])).toBe('en')
  })
})
