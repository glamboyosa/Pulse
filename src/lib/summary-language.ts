// The language an owner reads their feedback in: translations, summaries,
// themes and the weekly digest. It belongs to the business, not to the
// customer who left the note.
export const SUMMARY_LANGUAGES = {
  en: 'English',
  de: 'German',
} as const

export type SummaryLanguage = keyof typeof SUMMARY_LANGUAGES

export const isSummaryLanguage = (value: unknown): value is SummaryLanguage =>
  typeof value === 'string' && Object.hasOwn(SUMMARY_LANGUAGES, value)

const GERMAN_SPEAKING = new Set(['DE', 'AT', 'CH'])

/**
 * A first guess at a new business's language from the ISO country it signed
 * up from. Owners can change it in Settings.
 */
export const summaryLanguageForCountry = (
  country: string | null,
): SummaryLanguage => (country && GERMAN_SPEAKING.has(country) ? 'de' : 'en')
