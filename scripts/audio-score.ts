const normalise = (text: string) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

const distance = (reference: string[], hypothesis: string[]) => {
  let previous = Array.from(
    { length: hypothesis.length + 1 },
    (_, index) => index,
  )
  for (const word of reference) {
    const row = [previous[0] + 1]
    for (const [index, actual] of hypothesis.entries()) {
      row.push(
        Math.min(
          row[index] + 1,
          previous[index + 1] + 1,
          previous[index] + Number(word !== actual),
        ),
      )
    }
    previous = row
  }
  return previous[hypothesis.length]
}

export const scoreTranscript = (expected: string, actual: string) => {
  const reference = normalise(expected)
  const hypothesis = normalise(actual)
  if (!reference) throw new Error('A reference transcript is required')
  const words = reference.split(' ')
  const letters = Array.from(reference.replaceAll(' ', ''))
  return {
    wer:
      distance(words, hypothesis ? hypothesis.split(' ') : []) / words.length,
    cer:
      distance(letters, Array.from(hypothesis.replaceAll(' ', ''))) /
      letters.length,
  }
}
