import { describe, expect, it } from 'vitest'

import {
  MAX_LOUDNESS_FRAMES,
  encodeLoudness,
  loudestSpeakerTranscript,
  loudnessFromPcm,
  loudnessFromWav,
  parseLoudness,
  type TimedWord,
} from '@/lib/audio-loudness'

const sinePcm = (
  seconds: number,
  sampleRate: number,
  amplitude: number,
): Float32Array => {
  const length = Math.round(seconds * sampleRate)
  const samples = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / sampleRate)
  }
  return samples
}

const encodeWav16 = (samples: Float32Array, sampleRate: number): Uint8Array => {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeTag = (offset: number, value: string) => {
    for (let i = 0; i < 4; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  writeTag(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeTag(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true)
  }
  return new Uint8Array(buffer)
}

const word = (
  text: string,
  start: number,
  end: number,
  speakerId: string,
): TimedWord => ({ text, type: 'word', start, end, speakerId })

const space = (speakerId: string): TimedWord => ({
  text: ' ',
  type: 'spacing',
  speakerId,
})

describe('loudnessFromPcm and encoding', () => {
  it('measures 50 ms frame levels in dBFS and separates loud from quiet', () => {
    const sampleRate = 16_000
    const loud = sinePcm(0.2, sampleRate, 0.5)
    const quiet = sinePcm(0.2, sampleRate, 0.05)
    const combined = new Float32Array(loud.length + quiet.length)
    combined.set(loud, 0)
    combined.set(quiet, loud.length)

    const frames = loudnessFromPcm(combined, sampleRate)
    expect(frames).toHaveLength(8)
    // 10x amplitude ratio is 20 dB.
    expect(frames[1] - frames[5]).toBe(20)
    expect(loudnessFromPcm(new Float32Array(800), sampleRate)).toEqual([-100])
    expect(loudnessFromPcm(new Float32Array(0), sampleRate)).toEqual([])
  })

  it('round-trips encoded envelopes and ignores malformed or oversized input', () => {
    const encoded = encodeLoudness([-105, -42.4, -18.6, 5])
    expect(encoded).toBe('-100,-42,-19,0')
    expect(parseLoudness(encoded)).toEqual([-100, -42, -19, 0])

    expect(parseLoudness(undefined)).toBeNull()
    expect(parseLoudness('')).toBeNull()
    expect(parseLoudness('-20,abc,-30')).toBeNull()
    expect(parseLoudness('-20,,')).toBeNull()

    const tooMany = Array.from(
      { length: MAX_LOUDNESS_FRAMES + 1 },
      () => -30,
    ).join(',')
    expect(parseLoudness(tooMany)).toBeNull()
  })

  it('extracts loudness from uncompressed 16-bit PCM WAV and ignores other formats', () => {
    const wav = encodeWav16(sinePcm(0.25, 16_000, 0.25), 16_000)
    const frames = loudnessFromWav(wav)
    expect(frames).toHaveLength(5)
    expect(frames?.[0]).toBeGreaterThan(-20)
    expect(loudnessFromWav(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))).toBeNull()
  })
})

describe('loudestSpeakerTranscript', () => {
  it('keeps the fallback transcript unchanged for a single speaker or missing loudness', () => {
    const words = [
      word('Lovely', 0.0, 0.2, 'speaker_0'),
      space('speaker_0'),
      word('food!', 0.25, 0.5, 'speaker_0'),
    ]
    expect(loudestSpeakerTranscript(words, '  Lovely food!  ', [-20])).toBe(
      'Lovely food!',
    )
    expect(loudestSpeakerTranscript(words, 'Lovely food!', null)).toBe(
      'Lovely food!',
    )
  })

  it('keeps the louder guest even when a quieter neighbouring table spoke more words', () => {
    // 0.0–0.5s: quiet neighbour (6 words at -50 dB)
    // 0.5–1.0s: loud guest (4 words at -20 dB)
    const loudness = [
      ...Array.from({ length: 10 }, () => -50),
      ...Array.from({ length: 10 }, () => -20),
    ]
    const words: Array<TimedWord> = [
      word('Are', 0.0, 0.08, 'speaker_0'),
      space('speaker_0'),
      word('we', 0.08, 0.16, 'speaker_0'),
      space('speaker_0'),
      word('splitting', 0.16, 0.24, 'speaker_0'),
      space('speaker_0'),
      word('the', 0.24, 0.32, 'speaker_0'),
      space('speaker_0'),
      word('bill', 0.32, 0.4, 'speaker_0'),
      space('speaker_0'),
      word('tonight?', 0.4, 0.48, 'speaker_0'),
      space('speaker_0'),
      word('The', 0.5, 0.6, 'speaker_1'),
      space('speaker_1'),
      word('jollof', 0.6, 0.75, 'speaker_1'),
      space('speaker_1'),
      word('was', 0.75, 0.85, 'speaker_1'),
      space('speaker_1'),
      word('amazing.', 0.85, 0.98, 'speaker_1'),
    ]
    expect(loudestSpeakerTranscript(words, 'fallback', loudness)).toBe(
      'The jollof was amazing.',
    )
  })

  it('strips an interrupting neighbour cleanly without doubling spaces', () => {
    // Guest speaks at 0.0–0.3s and 0.6–0.9s (-18 dB); neighbour interjects at 0.3–0.6s (-48 dB).
    const loudness = [
      ...Array.from({ length: 6 }, () => -18),
      ...Array.from({ length: 6 }, () => -48),
      ...Array.from({ length: 6 }, () => -18),
    ]
    const words: Array<TimedWord> = [
      word('Great', 0.0, 0.15, 'speaker_0'),
      space('speaker_0'),
      word('service,', 0.15, 0.3, 'speaker_0'),
      space('speaker_0'),
      word('Excuse', 0.3, 0.45, 'speaker_1'),
      space('speaker_1'),
      word('me!', 0.45, 0.58, 'speaker_1'),
      space('speaker_1'),
      word('thank', 0.6, 0.75, 'speaker_0'),
      space('speaker_0'),
      word('you.', 0.75, 0.9, 'speaker_0'),
    ]
    expect(loudestSpeakerTranscript(words, 'fallback', loudness)).toBe(
      'Great service, thank you.',
    )
  })

  it('ignores a brief loud 1-2 word burst when the guest spoke at least 3 words', () => {
    // 0.0–0.2s: loud 1-word shout from speaker_1 (-10 dB)
    // 0.2–0.8s: guest speaker_0 (4 words at -25 dB)
    const loudness = [
      ...Array.from({ length: 4 }, () => -10),
      ...Array.from({ length: 12 }, () => -25),
    ]
    const words: Array<TimedWord> = [
      word('Hey!', 0.0, 0.15, 'speaker_1'),
      space('speaker_1'),
      word('Loved', 0.2, 0.35, 'speaker_0'),
      space('speaker_0'),
      word('the', 0.35, 0.45, 'speaker_0'),
      space('speaker_0'),
      word('warm', 0.45, 0.6, 'speaker_0'),
      space('speaker_0'),
      word('bread.', 0.6, 0.78, 'speaker_0'),
    ]
    expect(loudestSpeakerTranscript(words, 'fallback', loudness)).toBe(
      'Loved the warm bread.',
    )
  })

  it('does not insert spaces into space-free scripts', () => {
    const loudness = [
      ...Array.from({ length: 6 }, () => -20),
      ...Array.from({ length: 6 }, () => -45),
    ]
    const words: Array<TimedWord> = [
      word('料理', 0.0, 0.1, 'speaker_0'),
      word('が', 0.1, 0.18, 'speaker_0'),
      word('美味しい', 0.18, 0.28, 'speaker_0'),
      word('隣の', 0.3, 0.4, 'speaker_1'),
      word('テーブル', 0.4, 0.5, 'speaker_1'),
      word('会話', 0.5, 0.6, 'speaker_1'),
    ]
    expect(loudestSpeakerTranscript(words, 'fallback', loudness)).toBe(
      '料理が美味しい',
    )
  })
})
