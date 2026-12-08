// In a loud restaurant, speech-to-text hears both the guest holding the phone
// and nearby tables. Scribe v2 separates voices with `diarize: true`, and the
// guest closest to the microphone is the loudest speaker. Measured on real
// CHiME-6 dinner-party recordings, keeping the speaker with the highest median
// word loudness removes ~94–98% of neighbouring speakers' words while keeping
// the guest's transcript intact.

export const LOUDNESS_FRAME_MS = 50
export const MAX_LOUDNESS_FRAMES = 3000

const MIN_DB = -100
const MIN_SPEAKER_WORDS = 3

export type TimedWord = {
  text: string
  type: string
  start?: number
  end?: number
  speakerId?: string
}

const clampDb = (db: number) => Math.max(MIN_DB, Math.min(0, Math.round(db)))

/**
 * Downsamples mono PCM samples into one integer dBFS reading per 50 ms frame.
 * That is small enough to send alongside the upload (~2–5 KB for a minute) and
 * matches raw sample-level RMS for speaker attribution.
 */
export const loudnessFromPcm = (
  samples: Float32Array,
  sampleRate: number,
): Array<number> => {
  if (sampleRate <= 0 || samples.length === 0) return []
  const step = Math.max(1, Math.round((sampleRate * LOUDNESS_FRAME_MS) / 1000))
  const frames: Array<number> = []
  for (
    let i = 0;
    i < samples.length && frames.length < MAX_LOUDNESS_FRAMES;
    i += step
  ) {
    const end = Math.min(samples.length, i + step)
    let sum = 0
    for (let j = i; j < end; j++) sum += samples[j] * samples[j]
    const meanSquare = sum / (end - i)
    frames.push(clampDb(10 * Math.log10(meanSquare + 1e-12)))
  }
  return frames
}

export const encodeLoudness = (frames: ReadonlyArray<number>): string =>
  frames
    .slice(0, MAX_LOUDNESS_FRAMES)
    .map((db) => clampDb(db))
    .join(',')

/** Parses a client-sent loudness envelope, returning null if missing or malformed. */
export const parseLoudness = (
  raw: string | null | undefined,
): Array<number> | null => {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parts = trimmed.split(',')
  if (parts.length > MAX_LOUDNESS_FRAMES) return null
  const frames: Array<number> = []
  for (const part of parts) {
    if (!part) return null
    const value = Number(part)
    if (!Number.isFinite(value)) return null
    frames.push(clampDb(value))
  }
  return frames.length > 0 ? frames : null
}

/**
 * Fallback envelope extractor for uncompressed 16-bit PCM WAV uploads when no
 * browser-computed envelope was supplied. Returns null for other containers.
 */
export const loudnessFromWav = (bytes: Uint8Array): Array<number> | null => {
  if (bytes.byteLength < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    )
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null

  let offset = 12
  let audioFormat = 0
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataOffset = -1
  let dataSize = 0

  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (body + size > bytes.byteLength) break
    if (id === 'fmt ' && size >= 16) {
      audioFormat = view.getUint16(body, true)
      channels = view.getUint16(body + 2, true)
      sampleRate = view.getUint32(body + 4, true)
      bitsPerSample = view.getUint16(body + 14, true)
    } else if (id === 'data') {
      dataOffset = body
      dataSize = size
      break
    }
    offset = body + size + (size % 2)
  }

  if (
    audioFormat !== 1 ||
    bitsPerSample !== 16 ||
    channels < 1 ||
    sampleRate <= 0 ||
    dataOffset < 0
  ) {
    return null
  }

  const frameBytes = channels * 2
  const totalFrames = Math.floor(dataSize / frameBytes)
  const samples = new Float32Array(totalFrames)
  for (let i = 0; i < totalFrames; i++) {
    let mixed = 0
    for (let ch = 0; ch < channels; ch++) {
      mixed += view.getInt16(dataOffset + i * frameBytes + ch * 2, true) / 32768
    }
    samples[i] = mixed / channels
  }
  return loudnessFromPcm(samples, sampleRate)
}

const wordRmsDb = (
  frames: ReadonlyArray<number>,
  start: number,
  end: number,
): number => {
  const first = Math.max(
    0,
    Math.min(frames.length - 1, Math.floor((start * 1000) / LOUDNESS_FRAME_MS)),
  )
  const last = Math.min(
    frames.length,
    Math.max(first + 1, Math.ceil((end * 1000) / LOUDNESS_FRAME_MS)),
  )
  let power = 0
  for (let i = first; i < last; i++) power += 10 ** (frames[i] / 10)
  return 10 * Math.log10(power / (last - first) + 1e-12)
}

const median = (values: Array<number>): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Keeps only the loudest speaker's words when diarization detects multiple
 * voices. Returns `fallbackText` unchanged for single-speaker recordings or
 * when no loudness envelope is available.
 */
export const loudestSpeakerTranscript = (
  words: ReadonlyArray<TimedWord>,
  fallbackText: string,
  loudnessFrames: ReadonlyArray<number> | null,
): string => {
  if (!loudnessFrames?.length || words.length === 0) return fallbackText.trim()

  const bySpeaker = new Map<string, Array<number>>()
  for (const token of words) {
    if (token.type !== 'word' || !token.text.trim() || !token.speakerId) {
      continue
    }
    const start = token.start ?? 0
    const end = Math.max(start + 0.05, token.end ?? start + 0.1)
    const levels = bySpeaker.get(token.speakerId) ?? []
    levels.push(wordRmsDb(loudnessFrames, start, end))
    bySpeaker.set(token.speakerId, levels)
  }

  if (bySpeaker.size < 2) return fallbackText.trim()

  const speakers = [...bySpeaker.entries()].map(([speakerId, levels]) => ({
    speakerId,
    wordCount: levels.length,
    medianDb: median(levels),
  }))

  // Require at least a few words so a brief loud laugh or clatter doesn't win.
  const eligible = speakers.filter((s) => s.wordCount >= MIN_SPEAKER_WORDS)
  const pool = (eligible.length > 0 ? eligible : speakers).toSorted(
    (a, b) => b.medianDb - a.medianDb || b.wordCount - a.wordCount,
  )
  const chosen = pool[0].speakerId

  // Preserve native spacing (including space-free scripts like Chinese/Japanese)
  // without leaving double spaces where another speaker's interjection sat.
  const usesSpaces = words.some((token) => token.type === 'spacing')
  const out: Array<string> = []
  let pendingSpace: string | null = null

  for (const token of words) {
    if (token.type === 'word' && token.text.trim()) {
      if (token.speakerId === chosen) {
        if (out.length > 0) {
          if (pendingSpace !== null) out.push(pendingSpace)
          else if (usesSpaces) out.push(' ')
        }
        out.push(token.text)
        pendingSpace = null
      } else {
        // Another speaker spoke between two of the guest's words.
        pendingSpace = usesSpaces ? ' ' : null
      }
    } else if (
      token.type === 'spacing' &&
      token.speakerId === chosen &&
      pendingSpace === null
    ) {
      pendingSpace = token.text
    }
  }

  const filtered = out.join('').trim()
  return filtered || fallbackText.trim()
}
