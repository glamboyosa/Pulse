import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scoreTranscript } from './audio-score'
import { transcribeAudioWithElevenLabs } from '@/lib/ai/elevenlabs'
import { analyseTranscript } from '@/lib/ai/text-analysis'

const complaint =
  'The jollof rice was great but we waited twenty minutes for the bill.'
const cases = [
  {
    name: 'quiet',
    text: 'The espresso was rich and the barista was friendly.',
    facts: [/espresso|coffee/i, /barista|friendly/i],
    sentiment: 'positive',
  },
  ...[10, 0, -5].map((snr) => ({
    name: 'pink ' + snr,
    text: complaint,
    snr,
    facts: [/rice|jollof/i, /bill|wait/i],
    sentiment: 'negative',
  })),
  {
    name: 'competing voice',
    text: complaint,
    snr: 5,
    facts: [/rice|jollof/i, /bill|wait/i],
    sentiment: 'negative',
  },
  {
    name: 'Pidgin text with synthetic voice',
    text: 'Abeg una pepper soup sweet die, but the waiter forget our drinks for thirty minutes.',
    snr: 5,
    facts: [/soup/i, /drink/i],
    sentiment: 'negative',
  },
]

const pcm = ['-ar', '16000', '-ac', '1', '-f', 'f32le']
const ffmpeg = (args: string[], input?: Buffer) =>
  execFileSync('ffmpeg', ['-loglevel', 'error', ...args], {
    input,
    maxBuffer: 4000000,
  })
const samples = (input: Buffer) =>
  new Float32Array(input.buffer, input.byteOffset, input.length / 4)
const rms = (signal: Float32Array) =>
  Math.sqrt(
    signal.reduce((total, value) => total + value * value, 0) / signal.length,
  )
let analyse = !process.argv.includes('--speech-only')
const live = process.argv.includes('--live')
const dir = mkdtempSync(join(tmpdir(), 'pulse-speech-'))
const speech = (text: string, voice: string) => {
  const file = join(dir, voice + '.aiff')
  execFileSync('say', ['-v', voice, '-o', file, text])
  return samples(ffmpeg(['-i', file, ...pcm, 'pipe:1']))
}
try {
  for (const item of cases) {
    const clean = speech(item.text, 'Samantha')
    const mix = clean.slice()
    if ('snr' in item) {
      const noise =
        item.name === 'competing voice'
          ? speech(
              'Please bring the menu to the next table, the music is too loud.',
              'Daniel',
            )
          : samples(
              ffmpeg([
                '-f',
                'lavfi',
                '-i',
                'anoisesrc=color=pink:seed=130:r=16000:d=15',
                ...pcm,
                'pipe:1',
              ]),
            )
      const room = mix.map((_, i) => noise[i % noise.length])
      const scale = rms(clean) / (rms(room) * 10 ** (item.snr / 20))
      for (let i = 0; i < mix.length; i++) mix[i] += room[i] * scale
    }
    const peak = mix.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
    if (!peak) throw new Error('Empty fixture')
    const input = Buffer.from(mix.map((value) => (value * 0.9) / peak).buffer)
    for (const filter of ['anull', 'afftdn=nf=-25']) {
      const path = join(dir, 'sample.wav')
      const start = performance.now()
      ffmpeg(
        [
          '-y',
          ...pcm,
          '-i',
          'pipe:0',
          '-af',
          filter,
          '-c:a',
          'pcm_s16le',
          path,
        ],
        input,
      )
      const audio = readFileSync(path)
      const encoded = performance.now()
      const sample = {
        name: item.name,
        filter,
        bytes: audio.length,
        encodeMs: Math.round(encoded - start),
      }
      if (!live) {
        console.log(sample)
        continue
      }
      try {
        const transcript = await transcribeAudioWithElevenLabs(
          audio,
          'audio/wav',
        )
        const spoken = performance.now()
        const analysis = analyse
          ? await analyseTranscript(transcript, 'en').catch(
              (error: unknown) => {
                console.log(
                  'Analysis unavailable',
                  error instanceof Error ? error.name : 'unknown',
                )
                analyse = false
                process.exitCode = 1
                return null
              },
            )
          : null
        console.log(
          JSON.stringify({
            ...sample,
            ...scoreTranscript(item.text, transcript),
            transcribeMs: Math.round(spoken - encoded),
            analysisMs: analysis
              ? Math.round(performance.now() - spoken)
              : null,
            sentiment: analysis ? analysis.sentiment === item.sentiment : null,
            summaryFacts:
              analysis &&
              item.facts.every((fact) => fact.test(analysis.summary)),
            transcript,
            summary: analysis?.summary,
          }),
        )
      } catch (error) {
        console.log(
          'Transcription failure',
          sample,
          error instanceof Error ? error.name : 'unknown',
          error && typeof error === 'object' && 'statusCode' in error
            ? error.statusCode
            : null,
        )
        process.exitCode = 1
      }
    }
  }
  console.log('peak RSS KiB', process.resourceUsage().maxRSS)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
