import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js'

import { env } from '@/env'
import { loudestSpeakerTranscript, loudnessFromWav } from '@/lib/audio-loudness'

let cachedClient: { apiKey: string; client: ElevenLabsClient } | null = null

const getElevenLabsClient = (): ElevenLabsClient => {
  const apiKey = env.ELEVEN_LABS_API_KEY ?? process.env.ELEVENLABS_API_KEY
  if (!apiKey) {
    throw new Error(
      'ELEVEN_LABS_API_KEY is not configured. Set ELEVEN_LABS_API_KEY or ELEVENLABS_API_KEY.',
    )
  }
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = { apiKey, client: new ElevenLabsClient({ apiKey }) }
  }
  return cachedClient.client
}

/**
 * Transcribes a recording in whatever language the customer spoke. ElevenLabs
 * detects the language itself; analysis translates it afterwards. When a
 * loudness envelope is available (or the upload is WAV), diarization keeps
 * only the loudest speaker so nearby tables don't leak into the note.
 */
export const transcribeAudioWithElevenLabs = async (
  audioBuffer: Buffer,
  mimeType: string,
  loudness?: ReadonlyArray<number> | null,
): Promise<string> => {
  const elevenlabs = getElevenLabsClient()
  const transcription = await elevenlabs.speechToText.convert({
    file: new File([new Uint8Array(audioBuffer)], 'audio', { type: mimeType }),
    modelId: 'scribe_v2',
    diarize: true,
    timestampsGranularity: 'word',
    tagAudioEvents: false,
  })

  if (!('text' in transcription)) {
    throw new Error('ElevenLabs returned no transcript text')
  }
  const frames = loudness?.length ? loudness : loudnessFromWav(audioBuffer)
  return loudestSpeakerTranscript(
    transcription.words,
    transcription.text,
    frames,
  )
}
