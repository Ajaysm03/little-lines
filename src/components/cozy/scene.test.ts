import { describe, expect, it } from 'vitest'
import { coverBox, fillBox, layoutFor } from './Scene'

describe('coverBox', () => {
  it('fills a 4:3 screen exactly', () => {
    const b = coverBox(1366, 1024.5)
    expect(b.left).toBeCloseTo(0, 0)
    expect(b.scale).toBeCloseTo(1, 2)
  })

  it('crops top and bottom on a wide screen and keeps the picture centered', () => {
    const b = coverBox(1600, 900)
    expect(b.width).toBe(1600)
    expect(b.top).toBeLessThan(0)
    expect(b.top).toBeCloseTo((900 - b.height) / 2, 5)
  })

  it('crops the sides on a narrow screen', () => {
    const b = coverBox(820, 1180)
    expect(b.height).toBe(1180)
    expect(b.left).toBeLessThan(0)
  })
})

describe('layoutFor', () => {
  it('uses the picture band only for upright phones', () => {
    expect(layoutFor(390, 844)).toBe('band')
    expect(layoutFor(844, 390)).toBe('scene')
    expect(layoutFor(820, 1180)).toBe('scene')
    expect(layoutFor(1366, 1024)).toBe('scene')
  })
})

describe('fillBox', () => {
  const pins = { x0: 0, y0: 100, x1: 1366, y1: 1000 }

  it('fills a 4:3 screen exactly', () => {
    const b = fillBox(1024, 768, pins)
    expect(b.scale).toBeCloseTo(0.75, 3)
    // Within a pixel (1366 isn't exactly 4:3).
    expect(Math.abs(b.left)).toBeLessThan(1)
    expect(Math.abs(b.top)).toBeLessThan(1)
  })

  it('zooms past "contain" on a wide screen while every pin stays on it', () => {
    const b = fillBox(1200, 711, pins)
    expect(b.scale).toBeGreaterThan(Math.min(1200 / 1366, 711 / 1024))
    expect(b.top + pins.y0 * b.scale).toBeGreaterThanOrEqual(-0.01)
    expect(b.top + pins.y1 * b.scale).toBeLessThanOrEqual(711.01)
    // Height is filled; the leftover width is shared by both sides.
    expect(b.height).toBeGreaterThanOrEqual(711)
    expect(b.left).toBeCloseTo((1200 - b.width) / 2)
  })

  it('covers fully when the pins leave room, sliding to keep them on screen', () => {
    const b = fillBox(1600, 900, { x0: 300, y0: 0, x1: 1000, y1: 600 })
    expect(b.scale).toBeCloseTo(1600 / 1366)
    expect(b.left).toBeCloseTo(0)
    // The top is kept, the bottom of the picture is cropped.
    expect(b.top).toBeCloseTo(0)
    expect(b.top + b.height).toBeGreaterThan(900)
  })

  it('never shrinks below the whole picture fitting', () => {
    const b = fillBox(2560, 1080, { x0: 0, y0: 0, x1: 1366, y1: 1024 })
    expect(b.scale).toBeCloseTo(1080 / 1024)
  })
})
