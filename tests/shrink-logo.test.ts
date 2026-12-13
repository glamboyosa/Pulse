import { describe, expect, it } from 'vitest'

import { logoSize } from '@/lib/shrink-logo'

describe('logo size', () => {
  it('scales a phone photo down to 512 px on its longest side', () => {
    expect(logoSize(4032, 3024)).toEqual({ width: 512, height: 384 })
    expect(logoSize(3024, 4032)).toEqual({ width: 384, height: 512 })
  })

  it('keeps a small logo at its own size', () => {
    expect(logoSize(300, 120)).toEqual({ width: 300, height: 120 })
  })

  it('never draws a side thinner than one pixel', () => {
    expect(logoSize(10000, 4)).toEqual({ width: 512, height: 1 })
  })
})
