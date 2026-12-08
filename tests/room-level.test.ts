import { describe, expect, it } from 'vitest'

import { drownedOut } from '@/lib/room-level'

// Alternates the room's level with the guest's voice above it.
const readings = (room: number, voice: number, count = 60) =>
  Array.from({ length: count }, (_, n) => (n % 3 === 0 ? room : voice))

describe('drownedOut', () => {
  it('waits for about two seconds of readings', () => {
    expect(drownedOut(readings(-20, -18, 39), false)).toBe(false)
  })

  it('is true when the voice barely rises above a loud room', () => {
    expect(drownedOut(readings(-20, -15), false)).toBe(true)
  })

  it('is false when the voice stands well above a loud room', () => {
    expect(drownedOut(readings(-30, -15), false)).toBe(false)
  })

  it('is false in a quiet room, even when the guest speaks softly', () => {
    expect(drownedOut(readings(-60, -57), false)).toBe(false)
  })

  it('stays on until the voice is clearly above the room again', () => {
    expect(drownedOut(readings(-20, -12), true)).toBe(true)
    expect(drownedOut(readings(-20, -12), false)).toBe(false)
    expect(drownedOut(readings(-20, -10), true)).toBe(false)
  })
})
