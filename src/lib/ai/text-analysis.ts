import { createOpenAI } from '@ai-sdk/openai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { Output, generateText } from 'ai'
import { z } from 'zod'
import { env } from '@/env'
import type { SummaryLanguage } from '@/lib/summary-language'
import { SUMMARY_LANGUAGES } from '@/lib/summary-language'

// OpenAI first; OpenRouter serves the same model when OpenAI is down or out of credit.
// gpt-6-luna replaced gpt-5-mini (shutting down 11 Dec 2026): 3.5x cheaper and
// 3.4x faster while matching Pidgin, German and noisy-transcript quality.
const models = [
  env.OPENAI_API_KEY &&
    createOpenAI({ apiKey: env.OPENAI_API_KEY })('gpt-6-luna'),
  env.OPENROUTER_API_KEY &&
    createOpenRouter({ apiKey: env.OPENROUTER_API_KEY })('openai/gpt-6-luna'),
].filter((model) => !!model)

/**
 * Asks each provider in turn for an object matching `schema`. `timeoutMs` is
 * per provider: a hung one must not run the request past its time limit.
 */
export const generateObject = async <T>(
  schema: z.ZodType<T>,
  prompt: string,
  timeoutMs = 20_000,
): Promise<T> => {
  let lastError: unknown = new Error('No OpenAI or OpenRouter API key is set')
  for (const model of models) {
    try {
      const { output } = await generateText({
        model,
        output: Output.object({ schema }),
        prompt,
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(timeoutMs),
      })
      return output
    } catch (error) {
      console.error(`[AI] ${model.provider} failed, trying the next one`, error)
      lastError = error
    }
  }
  throw lastError
}

// The same wording every time, so Insights can count a theme across notes.
// Left to translate English examples, the model words them differently on
// each call (speisenqualität, essensqualität).
const COMMON_THEMES: Record<SummaryLanguage, Array<string>> = {
  en: [
    'wait time',
    'food quality',
    'service',
    'price',
    'cleanliness',
    'atmosphere',
    'staff friendliness',
  ],
  de: [
    'wartezeit',
    'essensqualität',
    'service',
    'preis',
    'sauberkeit',
    'atmosphäre',
    'freundlichkeit des personals',
  ],
  ar: [
    'وقت الانتظار',
    'جودة الطعام',
    'الخدمة',
    'السعر',
    'النظافة',
    'الأجواء',
    'لطف الموظفين',
  ],
  'zh-Hans': [
    '等待时间',
    '食物质量',
    '服务',
    '价格',
    '卫生',
    '氛围',
    '员工态度',
  ],
  'zh-Hant': [
    '等待時間',
    '食物品質',
    '服務',
    '價格',
    '衛生',
    '氛圍',
    '員工態度',
  ],
  cs: [
    'čekací doba',
    'kvalita jídla',
    'obsluha',
    'cena',
    'čistota',
    'atmosféra',
    'vstřícnost personálu',
  ],
  da: [
    'ventetid',
    'madkvalitet',
    'service',
    'pris',
    'renlighed',
    'stemning',
    'personalets venlighed',
  ],
  nl: [
    'wachttijd',
    'kwaliteit van het eten',
    'service',
    'prijs',
    'netheid',
    'sfeer',
    'vriendelijkheid van het personeel',
  ],
  fi: [
    'odotusaika',
    'ruoan laatu',
    'palvelu',
    'hinta',
    'siisteys',
    'tunnelma',
    'henkilökunnan ystävällisyys',
  ],
  fr: [
    "temps d'attente",
    'qualité de la nourriture',
    'service',
    'prix',
    'propreté',
    'ambiance',
    'amabilité du personnel',
  ],
  el: [
    'χρόνος αναμονής',
    'ποιότητα φαγητού',
    'εξυπηρέτηση',
    'τιμή',
    'καθαριότητα',
    'ατμόσφαιρα',
    'ευγένεια προσωπικού',
  ],
  he: [
    'זמן המתנה',
    'איכות האוכל',
    'שירות',
    'מחיר',
    'ניקיון',
    'אווירה',
    'אדיבות הצוות',
  ],
  hi: [
    'प्रतीक्षा समय',
    'खाने की गुणवत्ता',
    'सेवा',
    'कीमत',
    'साफ़-सफ़ाई',
    'माहौल',
    'स्टाफ़ का व्यवहार',
  ],
  hu: [
    'várakozási idő',
    'ételminőség',
    'kiszolgálás',
    'ár',
    'tisztaság',
    'hangulat',
    'a személyzet kedvessége',
  ],
  id: [
    'waktu tunggu',
    'kualitas makanan',
    'pelayanan',
    'harga',
    'kebersihan',
    'suasana',
    'keramahan staf',
  ],
  it: [
    'tempo di attesa',
    'qualità del cibo',
    'servizio',
    'prezzo',
    'pulizia',
    'atmosfera',
    'cortesia del personale',
  ],
  ja: [
    '待ち時間',
    '料理の質',
    'サービス',
    '価格',
    '清潔さ',
    '雰囲気',
    'スタッフの対応',
  ],
  ko: [
    '대기 시간',
    '음식 품질',
    '서비스',
    '가격',
    '청결',
    '분위기',
    '직원 친절도',
  ],
  ms: [
    'masa menunggu',
    'kualiti makanan',
    'perkhidmatan',
    'harga',
    'kebersihan',
    'suasana',
    'keramahan kakitangan',
  ],
  nb: [
    'ventetid',
    'matkvalitet',
    'service',
    'pris',
    'renhold',
    'atmosfære',
    'vennlig personale',
  ],
  pl: [
    'czas oczekiwania',
    'jakość jedzenia',
    'obsługa',
    'cena',
    'czystość',
    'atmosfera',
    'uprzejmość personelu',
  ],
  pt: [
    'tempo de espera',
    'qualidade da comida',
    'atendimento',
    'preço',
    'limpeza',
    'ambiente',
    'simpatia da equipe',
  ],
  ro: [
    'timp de așteptare',
    'calitatea mâncării',
    'servire',
    'preț',
    'curățenie',
    'atmosferă',
    'amabilitatea personalului',
  ],
  ru: [
    'время ожидания',
    'качество еды',
    'обслуживание',
    'цена',
    'чистота',
    'атмосфера',
    'вежливость персонала',
  ],
  es: [
    'tiempo de espera',
    'calidad de la comida',
    'servicio',
    'precio',
    'limpieza',
    'ambiente',
    'amabilidad del personal',
  ],
  sw: [
    'muda wa kusubiri',
    'ubora wa chakula',
    'huduma',
    'bei',
    'usafi',
    'mazingira',
    'ukarimu wa wafanyakazi',
  ],
  sv: [
    'väntetid',
    'matkvalitet',
    'service',
    'pris',
    'renlighet',
    'atmosfär',
    'personalens vänlighet',
  ],
  th: [
    'เวลารอ',
    'คุณภาพอาหาร',
    'การบริการ',
    'ราคา',
    'ความสะอาด',
    'บรรยากาศ',
    'ความเป็นมิตรของพนักงาน',
  ],
  tr: [
    'bekleme süresi',
    'yemek kalitesi',
    'hizmet',
    'fiyat',
    'temizlik',
    'atmosfer',
    'personelin güler yüzlülüğü',
  ],
  uk: [
    'час очікування',
    'якість їжі',
    'обслуговування',
    'ціна',
    'чистота',
    'атмосфера',
    'привітність персоналу',
  ],
  ur: [
    'انتظار کا وقت',
    'کھانے کا معیار',
    'سروس',
    'قیمت',
    'صفائی',
    'ماحول',
    'عملے کا رویہ',
  ],
  vi: [
    'thời gian chờ',
    'chất lượng món ăn',
    'phục vụ',
    'giá cả',
    'vệ sinh',
    'không khí',
    'thái độ nhân viên',
  ],
}

const quoted = (themes: Array<string>) =>
  themes.map((theme) => `"${theme}"`).join(', ')

const analysisSchemaFor = (target: string, themes: Array<string>) =>
  z.object({
    sentiment: z.enum(['positive', 'neutral', 'negative']),
    customerName: z
      .string()
      .nullable()
      .describe('The name the customer says they have, or null'),
    language: z
      .string()
      .describe('The language spoken, in English, e.g. "Nigerian Pidgin"'),
    translation: z
      .string()
      .nullable()
      .describe(
        `A faithful ${target} translation, or null if already ${target}`,
      ),
    summary: z
      .string()
      .describe(`One short sentence an owner can act on, in ${target}`),
    // Capped in code, not here: a fifth theme shouldn't throw away the analysis.
    themes: z
      .array(z.string())
      .describe(
        `Zero to four short lowercase topics in ${target}, e.g. ${quoted(themes.slice(0, 3))}. Empty if there is no feedback for the business.`,
      ),
    likes: z
      .array(z.string())
      .describe(
        `What the customer liked, each a short specific phrase in ${target}, e.g. the dish by name. Empty if nothing.`,
      ),
    dislikes: z
      .array(z.string())
      .describe(
        `What the customer disliked or wants changed, each a short specific phrase in ${target}. Empty if nothing.`,
      ),
  })

export type FeedbackAnalysis = z.infer<ReturnType<typeof analysisSchemaFor>>

/**
 * Reads a transcript in any language and returns what the owner needs, in
 * the owner's language: tone, the customer's name, a translation, a summary,
 * themes, and what they liked and disliked. One call, so a recording costs
 * one model request.
 */
export const analyseTranscript = (
  transcript: string,
  summaryLanguage: SummaryLanguage,
): Promise<FeedbackAnalysis> => {
  const target = SUMMARY_LANGUAGES[summaryLanguage].name
  const themes = COMMON_THEMES[summaryLanguage]
  return generateObject(
    analysisSchemaFor(target, themes),
    `You analyse voice feedback a customer left for a business, transcribed by speech-to-text. The owner reads ${target}: write the translation, summary and themes in ${target}, whatever language the customer spoke.

The recording may have been made in a busy room and could still contain snippets of unrelated background conversation from nearby tables. Focus only on feedback addressed to the business and ignore unrelated side conversation when writing the summary, themes, likes and dislikes. If the transcript contains no real feedback for the business, say so briefly in the summary with neutral sentiment and empty likes, dislikes and themes.

Do not use em dashes in the summary. Sentiment is the overall verdict: mixed feedback with a real complaint is negative. Keep themes consistent between recordings: use these exact topics whenever they fit, ${quoted(themes)}, and only add a new short ${target} topic when none does. Likes and dislikes name the specific thing in a few words ("jollof rice", "20 minute wait for the bill"), only what the customer actually said about the business, no more than five each.

Transcript:
${transcript}`,
  )
}
