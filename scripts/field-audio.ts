import { execFileSync } from 'node:child_process'
import { constants, inflateRawSync } from 'node:zlib'

// DEMAND, Thiemann, Ito & Vincent (2013), CC BY-SA 3.0.
// https://doi.org/10.5281/zenodo.1227121. First 10 seconds of channel 8.
export const scenes = ['PRESTO', 'NPARK', 'PCAFETER', 'STRAFFIC'] as const

export const fieldNoise = (scene: (typeof scenes)[number]) => {
  const url = `https://zenodo.org/records/1227121/files/${scene}_16k.zip`
  // Each archive begins with a directory followed by ch08.wav. Only fetch
  // the prefix needed for our excerpt, never the other fifteen channels.
  const prefix = execFileSync('curl', [
    '-fsSL',
    '--max-time',
    '45',
    '--retry',
    '2',
    '--range',
    '0-524287',
    url,
  ])
  const offset = prefix.indexOf('PK\x03\x04', 4)
  if (offset < 0 || prefix.readUInt16LE(offset + 8) !== 8)
    throw new Error('Expected a deflated WAV')
  const end = offset + 30 + prefix.readUInt16LE(offset + 26)
  if (prefix.toString('utf8', offset + 30, end) !== scene + '/ch08.wav')
    throw new Error('Unexpected DEMAND channel')
  const wav = inflateRawSync(
    prefix.subarray(end + prefix.readUInt16LE(offset + 28)),
    { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: 2000000 },
  )
  const data = execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-i',
      'pipe:0',
      '-t',
      '10',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      'f32le',
      'pipe:1',
    ],
    { input: wav.subarray(0, 330000) },
  )
  if (data.length !== 160000 * 4) throw new Error('Incomplete field recording')
  return new Float32Array(data.buffer, data.byteOffset, 160000)
}
