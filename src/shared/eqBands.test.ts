import { describe, expect, it } from 'vitest'
import { EQ_BANDS_HZ, expandLegacyBands, LEGACY_EQ_BANDS_HZ } from './eqBands'

describe('31 bant (ISO 1/3 oktav) ve eski 10 banttan göç', () => {
  it('bant merkezleri ISO 1/3 oktav, 20 Hz – 20 kHz', () => {
    expect(EQ_BANDS_HZ).toEqual([
      20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250,
      1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000
    ])
    expect(LEGACY_EQ_BANDS_HZ).toEqual([32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000])
  })

  it('düz eğri düz kalır', () => {
    const out = expandLegacyBands(Array(10).fill(0))
    expect(out).toHaveLength(31)
    expect(out.every((v) => v === 0)).toBe(true)
  })

  it('eski frekanslarda değer korunur (en yakın bant)', () => {
    const legacy = [6, 5, 4, 2, 0, -1, -3, 2, 5, 6]
    const out = expandLegacyBands(legacy)
    const near = (hz: number): number => {
      let best = 0
      EQ_BANDS_HZ.forEach((b, i) => {
        if (Math.abs(Math.log2(b / hz)) < Math.abs(Math.log2(EQ_BANDS_HZ[best]! / hz))) best = i
      })
      return out[best]!
    }
    LEGACY_EQ_BANDS_HZ.forEach((hz, i) => expect(near(hz)).toBeCloseTo(legacy[i]!, 0))
  })

  it('uçlarda sabit: 32 Hz altı ilk, 16 kHz üstü son değer', () => {
    const out = expandLegacyBands([3, 0, 0, 0, 0, 0, 0, 0, 0, -4])
    expect(out[0]).toBe(3)
    expect(out[1]).toBe(3)
    expect(out[30]).toBe(-4)
  })

  it('aradaki bantlar log-frekansta doğrusal', () => {
    const out = expandLegacyBands([0, 0, 0, 0, 0, 12, 0, 0, 0, 0])
    expect(out[EQ_BANDS_HZ.indexOf(1000)]).toBe(12)
    // 1250 Hz: 1 kHz → 2 kHz arasında log2(1.25) ≈ 0.32 → 12 × 0.68 ≈ 8.1
    expect(out[EQ_BANDS_HZ.indexOf(1250)]).toBeCloseTo(8.1, 0)
    expect(out[EQ_BANDS_HZ.indexOf(2000)]).toBe(0)
  })

  it('uzunluk 10 değilse dokunulmaz (zaten 31 ise aynen)', () => {
    const b31 = Array.from({ length: 31 }, (_, i) => i % 3)
    expect(expandLegacyBands(b31)).toEqual(b31)
  })
})
