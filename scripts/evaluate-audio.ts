import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fieldNoise, scenes } from './field-audio'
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
const field = process.argv.includes('--field')
const clips = process.env.PULSE_EVAL_CLIPS
const fixtures = function* () {
  if (field) {
    const text =
      'Hi, my name is Grace. The jollof rice was amazing, but we waited forty minutes for our food'
    const clean = samples(
      ffmpeg(['-i', 'tests/e2e/fixtures/feedback.wav', ...pcm, 'pipe:1']),
    )
    for (const scene of scenes) {
      const room = fieldNoise(scene)
      for (const snr of [5, -5]) {
        yield {
          name: scene + '_' + snr,
          text,
          snr,
          clean,
          room,
          facts: [/rice|jollof/i, /wait|minute/i],
          sentiment: 'negative',
        }
      }
    }
    return
  }
  for (const item of cases) {
    const clean = speech(item.text, 'Samantha')
    if (!('snr' in item)) {
      yield { ...item, clean, room: null, snr: null }
      continue
    }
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
    yield { ...item, clean, room: clean.map((_, i) => noise[i % noise.length]) }
  }
}
try {
  for (const item of fixtures()) {
    const { clean, room, snr } = item
    const mix = new Float32Array(room?.length ?? clean.length)
    const offset = Math.floor((mix.length - clean.length) / 2)
    mix.set(clean, offset)
    if (room && snr !== null) {
      const scale =
        rms(clean) /
        (rms(room.subarray(offset, offset + clean.length)) * 10 ** (snr / 20))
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
      if (field && clips)
        copyFileSync(
          path,
          join(
            clips,
            item.name +
              '-' +
              (filter === 'anull' ? 'raw' : 'filtered') +
              '.wav',
          ),
        )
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
        const started = performance.now()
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
            transcribeMs: Math.round(spoken - started),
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
