// Speech-to-text copes with music, cutlery and hum, but not with nearby
// voices louder than the guest: it then invents words or transcribes the next
// table. A guest close to the phone stands well above the room, so the gap
// between the loud and quiet moments of the last few seconds says whether
// their voice is getting through. Thresholds come from restaurant noise mixed
// at known levels: at +5 dB and above (transcribed correctly) the gap was over
// 9 dB; at -5 dB (words invented) it was 4 to 6 dB.

/** About 3 seconds of readings, one each animation frame at least 50 ms apart. */
export const ROOM_WINDOW = 60
const MIN_READINGS = 40
const LOUD_ROOM_DB = -40
const DROWNED_BELOW_DB = 7
const CLEAR_ABOVE_DB = 9

const percentile = (sorted: Array<number>, q: number) =>
  sorted[Math.floor(q * (sorted.length - 1))]

/**
 * Whether the guest's voice is drowned out by a loud room, from recent
 * levels in dBFS. `wasDrowned` keeps the answer steady near the threshold.
 */
export const drownedOut = (
  levels: Array<number>,
  wasDrowned: boolean,
): boolean => {
  if (levels.length < MIN_READINGS) return false
  const sorted = levels.slice(-ROOM_WINDOW).sort((a, b) => a - b)
  const room = percentile(sorted, 0.2)
  // A quiet room is fine however softly the guest speaks.
  if (room < LOUD_ROOM_DB) return false
  const gap = percentile(sorted, 0.9) - room
  return wasDrowned ? gap < CLEAR_ABOVE_DB : gap < DROWNED_BELOW_DB
}
