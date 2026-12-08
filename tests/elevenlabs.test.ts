import { afterEach, describe, expect, it, vi } from 'vitest'

const convert = vi.fn()

vi.mock('@elevenlabs/elevenlabs-js', () => ({
  ElevenLabsClient: class {
    speechToText = { convert }
  },
}))

afterEach(() => {
  convert.mockReset()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('ElevenLabs transcription', () => {
  it('imports without an API key and throws a clear config error only when transcription runs', async () => {
    vi.stubEnv('ELEVEN_LABS_API_KEY', '')
    vi.stubEnv('ELEVENLABS_API_KEY', '')
    vi.resetModules()

    const mod = await import('@/lib/ai/elevenlabs')
    expect(typeof mod.transcribeAudioWithElevenLabs).toBe('function')

    await expect(
      mod.transcribeAudioWithElevenLabs(Buffer.from('audio'), 'audio/webm'),
    ).rejects.toThrow(/ELEVEN_LABS_API_KEY is not configured/)
  })

  it('uses scribe_v2 with word-level diarization and keeps only the loudest speaker', async () => {
    vi.stubEnv('ELEVEN_LABS_API_KEY', 'test-key')
    convert.mockResolvedValue({
      text: 'Pass the salt. The stew was great.',
      words: [
        {
          text: 'Pass',
          type: 'word',
          start: 0.0,
          end: 0.1,
          speakerId: 'speaker_0',
        },
        { text: ' ', type: 'spacing', speakerId: 'speaker_0' },
        {
          text: 'the',
          type: 'word',
          start: 0.1,
          end: 0.2,
          speakerId: 'speaker_0',
        },
        { text: ' ', type: 'spacing', speakerId: 'speaker_0' },
        {
          text: 'salt.',
          type: 'word',
          start: 0.2,
          end: 0.35,
          speakerId: 'speaker_0',
        },
        { text: ' ', type: 'spacing', speakerId: 'speaker_0' },
        {
          text: 'The',
          type: 'word',
          start: 0.4,
          end: 0.5,
          speakerId: 'speaker_1',
        },
        { text: ' ', type: 'spacing', speakerId: 'speaker_1' },
        {
          text: 'stew',
          type: 'word',
          start: 0.5,
          end: 0.65,
          speakerId: 'speaker_1',
        },
        { text: ' ', type: 'spacing', speakerId: 'speaker_1' },
        {
          text: 'was',
          type: 'word',
          start: 0.65,
          end: 0.75,
          speakerId: 'speaker_1',
        },
        { text: ' ', type: 'spacing', speakerId: 'speaker_1' },
        {
          text: 'great.',
          type: 'word',
          start: 0.75,
          end: 0.9,
          speakerId: 'speaker_1',
        },
      ],
    })

    const { transcribeAudioWithElevenLabs } = await import(
      '@/lib/ai/elevenlabs'
    )
    const loudness = [
      ...Array.from({ length: 8 }, () => -48),
      ...Array.from({ length: 12 }, () => -20),
    ]
    const transcript = await transcribeAudioWithElevenLabs(
      Buffer.from('fake-webm'),
      'audio/webm',
      loudness,
    )

    expect(convert).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'scribe_v2',
        diarize: true,
        timestampsGranularity: 'word',
        tagAudioEvents: false,
      }),
    )
    expect(transcript).toBe('The stew was great.')
  })

  it('falls back to the full transcript when no loudness envelope is provided', async () => {
    vi.stubEnv('ELEVEN_LABS_API_KEY', 'test-key')
    convert.mockResolvedValue({
      text: '  Fast service and cold drinks.  ',
      words: [],
    })

    const { transcribeAudioWithElevenLabs } = await import(
      '@/lib/ai/elevenlabs'
    )
    const transcript = await transcribeAudioWithElevenLabs(
      Buffer.from('fake-webm'),
      'audio/webm',
    )

    expect(transcript).toBe('Fast service and cold drinks.')
  })
})
