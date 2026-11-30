import { describe, expect, it } from 'vitest'
import {
  HOLD_MS,
  integratedLufs,
  LOUDNESS_TARGET_LUFS,
  loudness,
  loudnessStep,
  MAX_BOOST_DB,
  resetLoudness
} from './loudness'

const SR = 48_000
const toDb = (g: number): number => 20 * Math.log10(g)

/** Stereo 1 kHz sinüs (iki kanal aynı) `seconds` boyunca; her karede uygulanacak kazancı döndürür. */
function feed(
  l: ReturnType<typeof loudness>,
  amp: number,
  seconds: number,
  onGain?: (g: number, i: number) => void
): number {
  const frame = new Float32Array(2)
  let g = 1
  const n = Math.round(seconds * SR)
  for (let i = 0; i < n; i++) {
    const x = amp * Math.sin((2 * Math.PI * 1000 * i) / SR)
    frame[0] = x
    frame[1] = x
    g = loudnessStep(l, frame)
    onGain?.(g, i)
  }
  return g
}

describe('akıllı ses düzeyi (BS.1770 loudness, 2026-11-30)', () => {
  it('ölçüm kalibre: iki kanalda −18 dBFS 1 kHz sinüs ≈ −18 LUFS', () => {
    const l = loudness(SR, 2)
    feed(l, 10 ** (-18 / 20), 3)
    expect(integratedLufs(l)).toBeCloseTo(-18, 0)
  })

  it('sessiz şarkı en fazla +6 dB yükseltilir (sınır), 12 sn içinde oturur', () => {
    const l = loudness(SR, 2)
    const g = feed(l, 10 ** (-40 / 20), 12)
    expect(toDb(g)).toBeCloseTo(MAX_BOOST_DB, 0)
  })

  it('yüksek şarkı hedefe kısılır (−8 LUFS → ≈ −6 dB)', () => {
    const l = loudness(SR, 2)
    const g = feed(l, 10 ** (-8 / 20), 12)
    expect(toDb(g)).toBeCloseTo(LOUDNESS_TARGET_LUFS - -8, 0)
  })

  it('ilk 400 ms kazanç tam 1', () => {
    const l = loudness(SR, 2)
    const hold = Math.round((HOLD_MS / 1000) * SR)
    feed(l, 0.5, 0.5, (g, i) => {
      if (i < hold) expect(g).toBe(1)
    })
  })

  it('sessizlik ve −80 dBFS hışırtı kapıda kalır: kazanç 1', () => {
    const l = loudness(SR, 2)
    expect(feed(l, 0, 3)).toBe(1)
    const h = loudness(SR, 2)
    expect(feed(h, 10 ** (-80 / 20), 3)).toBe(1)
    expect(integratedLufs(h)).toBeNull()
  })

  it('şarkı değişince sıfırlanır: kazanç 1, bekleme yeniden başlar', () => {
    const l = loudness(SR, 2)
    feed(l, 0.5, 4)
    resetLoudness(l)
    expect(integratedLufs(l)).toBeNull()
    expect(feed(l, 0.5, 0.2)).toBe(1)
  })

  it('kazanç yumuşak: 128 örneklik bloklar arasında ≤ 0,1 dB', () => {
    const l = loudness(SR, 2)
    let last = 1
    let worst = 0
    feed(l, 10 ** (-40 / 20), 6, (g, i) => {
      if (i % 128 === 0) {
        worst = Math.max(worst, Math.abs(toDb(g) - toDb(last)))
        last = g
      }
    })
    expect(worst).toBeLessThanOrEqual(0.1)
  })
})
