import { it, expect } from 'vitest'
import { scoreTranscript } from '../scripts/audio-score'
it('counts insertions, omissions and substitutions without stripping tone marks', () => {
  expect(scoreTranscript('Ẹ kú', 'Ẹ ku')).toEqual({ wer: 0.5, cer: 1 / 3 })
  expect(scoreTranscript('Ẹ KÚ!', 'Ẹ kú'.normalize('NFD'))).toEqual({
    wer: 0,
    cer: 0,
  })
  expect(scoreTranscript('good', 'good soup')).toEqual({ wer: 1, cer: 1 })
  expect(scoreTranscript('too cold', '')).toEqual({ wer: 1, cer: 1 })
})
