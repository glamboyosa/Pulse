// The language an owner reads their feedback in: translations, summaries,
// themes and the weekly digest. It belongs to the business, not to the
// customer who left the note. `name` is the English name, used in prompts and
// in the dashboard's English labels ("In German").
export const SUMMARY_LANGUAGES = {
  en: { name: 'English', native: 'English' },
  ar: { name: 'Arabic', native: 'العربية' },
  'zh-Hans': { name: 'Chinese (Simplified)', native: '简体中文' },
  'zh-Hant': { name: 'Chinese (Traditional)', native: '繁體中文' },
  cs: { name: 'Czech', native: 'Čeština' },
  da: { name: 'Danish', native: 'Dansk' },
  nl: { name: 'Dutch', native: 'Nederlands' },
  fi: { name: 'Finnish', native: 'Suomi' },
  fr: { name: 'French', native: 'Français' },
  de: { name: 'German', native: 'Deutsch' },
  el: { name: 'Greek', native: 'Ελληνικά' },
  he: { name: 'Hebrew', native: 'עברית' },
  hi: { name: 'Hindi', native: 'हिन्दी' },
  hu: { name: 'Hungarian', native: 'Magyar' },
  id: { name: 'Indonesian', native: 'Bahasa Indonesia' },
  it: { name: 'Italian', native: 'Italiano' },
  ja: { name: 'Japanese', native: '日本語' },
  ko: { name: 'Korean', native: '한국어' },
  ms: { name: 'Malay', native: 'Bahasa Melayu' },
  nb: { name: 'Norwegian', native: 'Norsk' },
  pl: { name: 'Polish', native: 'Polski' },
  pt: { name: 'Portuguese', native: 'Português' },
  ro: { name: 'Romanian', native: 'Română' },
  ru: { name: 'Russian', native: 'Русский' },
  es: { name: 'Spanish', native: 'Español' },
  sw: { name: 'Swahili', native: 'Kiswahili' },
  sv: { name: 'Swedish', native: 'Svenska' },
  th: { name: 'Thai', native: 'ไทย' },
  tr: { name: 'Turkish', native: 'Türkçe' },
  uk: { name: 'Ukrainian', native: 'Українська' },
  ur: { name: 'Urdu', native: 'اردو' },
  vi: { name: 'Vietnamese', native: 'Tiếng Việt' },
} as const

export type SummaryLanguage = keyof typeof SUMMARY_LANGUAGES

export const isSummaryLanguage = (value: unknown): value is SummaryLanguage =>
  typeof value === 'string' && Object.hasOwn(SUMMARY_LANGUAGES, value)

// Countries whose businesses mostly work in another language than the most
// spoken one.
const BUSINESS_LANGUAGE: Record<string, SummaryLanguage> = {
  DZ: 'fr',
  IN: 'en',
  KE: 'en',
  MA: 'fr',
  MY: 'en',
  PK: 'en',
  TN: 'fr',
  TZ: 'en',
  UG: 'en',
}

/**
 * A first guess at a new business's language from the ISO country it signed
 * up from: the language its businesses work in, or its main language when
 * Pulse writes in it, otherwise English. Owners can change it in Settings.
 */
export const summaryLanguageForCountry = (
  country: string | null,
): SummaryLanguage => {
  if (!country || !/^[A-Z]{2}$/.test(country)) return 'en'
  if (Object.hasOwn(BUSINESS_LANGUAGE, country)) {
    return BUSINESS_LANGUAGE[country]
  }
  const locale = new Intl.Locale(`und-${country}`).maximize()
  const code =
    locale.language === 'zh' ? `zh-${locale.script}` : locale.language
  return isSummaryLanguage(code) ? code : 'en'
}
