import { describe, expect, it } from 'vitest'
import {
  biquadStep,
  CROSSFEED_LEVELS,
  crossfeed,
  crossfeedStep,
  exciter,
  exciterStep,
  highpass,
  labChain,
  limiter,
  limiterStep,
  midpointPeak,
  processBlock
} from './dsp'

const SR = 48_000
const sine = (hz: number, amp: number, n: number, phase = 0): Float32Array =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR + phase))
const rms = (a: ArrayLike<number>, from = 0): number => {
  let s = 0
  for (let i = from; i < a.length; i++) s += a[i]! ** 2
  return Math.sqrt(s / (a.length - from))
}
const peak = (a: ArrayLike<number>): number => {
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]!))
  return m
}

describe('highpass', () => {
  it('kesimin altını bastırır, üstünü geçirir', () => {
    const low = highpass(SR, 2500)
    const high = highpass(SR, 2500)
    const a = sine(100, 1, 4800).map((x) => biquadStep(low, x))
    const b = sine(10_000, 1, 4800).map((x) => biquadStep(high, x))
    expect(rms(a, 2400)).toBeLessThan(0.01)
    expect(rms(b, 2400)).toBeGreaterThan(0.65)
  })
})

describe('exciter', () => {
  it('miktar 0 iken hiçbir şey eklemez', () => {
    const e = exciter(SR, 2500, 2.2, 0.5)
    for (const x of sine(5000, 0.8, 1000)) expect(Math.abs(exciterStep(e, x, 0))).toBe(0)
  })

  it('alt frekanslara dokunmaz, tizde harmonik ekler (sınırlı düzeyde)', () => {
    const lowE = exciter(SR, 2500, 2.2, 0.5)
    const highE = exciter(SR, 2500, 2.2, 0.5)
    const low = sine(150, 0.9, 9600).map((x) => exciterStep(lowE, x, 1))
    const high = sine(4000, 0.9, 9600).map((x) => exciterStep(highE, x, 1))
    expect(rms(low, 4800)).toBeLessThan(0.005)
    expect(rms(high, 4800)).toBeGreaterThan(0.005)
    expect(peak(high)).toBeLessThan(0.5)
  })
})

describe('limiter', () => {
  it('yüksek sinyal tavanı (−1 dB) asla aşmaz', () => {
    const l = limiter(SR, 2)
    const loud = sine(1000, 2, 9600)
    let max = 0
    const frame = new Float32Array(2)
    for (const x of loud) {
      frame[0] = x
      frame[1] = -x
      limiterStep(l, frame)
      max = Math.max(max, Math.abs(frame[0]), Math.abs(frame[1]))
    }
    expect(max).toBeLessThanOrEqual(l.ceiling + 1e-6)
  })

  it('sessiz sinyal yalnızca gecikir, değişmez', () => {
    const l = limiter(SR, 1)
    const input = sine(440, 0.3, 2000)
    const out: number[] = []
    const frame = new Float32Array(1)
    for (const x of input) {
      frame[0] = x
      limiterStep(l, frame)
      out.push(frame[0])
    }
    for (let i = 500; i < 2000; i++) expect(out[i]).toBeCloseTo(input[i - l.lookahead]!, 5)
  })

  it('örnekler arası tepeyi yakalar (örnekler tavanın altında, gerçek tepe üstünde)', () => {
    // fs/4 sinüs 45° fazla: örnekler ±0,707·A, gerçek tepe A.
    const a = 1.05
    const s = sine(SR / 4, a, 8, Math.PI / 4)
    expect(peak(s)).toBeLessThan(0.891)
    // Tepe s[4] ile s[5] arasında (ikisi de +0,707·A).
    expect(midpointPeak(s[3]!, s[4]!, s[5]!, s[6]!)).toBeGreaterThan(0.891)
  })
})

describe('processBlock', () => {
  it('her şey kapalıyken ses aynen geçer', () => {
    const chain = labChain(SR, 2)
    const l = sine(440, 0.5, 128)
    const r = sine(660, 0.5, 128)
    const left = Float32Array.from(l)
    const right = Float32Array.from(r)
    processBlock(chain, [left, right], {
      clarity: 0,
      air: 0,
      limiter: false,
      crossfeed: 0,
      smartVolume: false,
      trackFlip: 0
    })
    expect([...left]).toEqual([...l])
    expect([...right]).toEqual([...r])
  })

  it('tam açıkken bile çıkış tavanı aşmaz', () => {
    const chain = labChain(SR, 2)
    let max = 0
    for (let b = 0; b < 100; b++) {
      const left = sine(6000, 1, 128, b)
      const right = sine(9000, 1, 128, b)
      processBlock(chain, [left, right], {
        clarity: 1,
        air: 1,
        limiter: true,
        crossfeed: 3,
        smartVolume: true,
        trackFlip: 0
      })
      max = Math.max(max, peak(left), peak(right))
    }
    expect(max).toBeLessThanOrEqual(chain.limiter.ceiling + 1e-6)
  })

  it('gerçek zamanda rahat çalışır (1 sn stereo, tüm işlemler açık)', () => {
    const chain = labChain(SR, 2)
    const blocks = SR / 128
    const left = new Float32Array(128)
    const right = new Float32Array(128)
    const t0 = performance.now()
    for (let b = 0; b < blocks; b++) {
      for (let i = 0; i < 128; i++) {
        left[i] = Math.sin(i + b)
        right[i] = Math.cos(i + b)
      }
      processBlock(chain, [left, right], {
        clarity: 0.5,
        air: 0.5,
        limiter: true,
        crossfeed: 2,
        smartVolume: true,
        trackFlip: 0
      })
    }
    // 1000 ms'lik sesi işlemek bunun çok altında sürmeli (CPU payı).
    expect(performance.now() - t0).toBeLessThan(250)
  })
})

describe('crossfeed (BS2B tarzı, 2026-11-30)', () => {
  const run = (left: Float32Array, right: Float32Array, level: 0 | 1 | 2 | 3) => {
    const cf = crossfeed(SR)
    const outL = new Float32Array(left.length)
    const outR = new Float32Array(left.length)
    const frame = new Float32Array(2)
    for (let i = 0; i < left.length; i++) {
      frame[0] = left[i]!
      frame[1] = right[i]!
      crossfeedStep(cf, frame, level)
      outL[i] = frame[0]
      outR[i] = frame[1]
    }
    return { outL, outR }
  }
  const db = (a: number, b: number): number => 20 * Math.log10(a / b)

  it('seviye 0 ve tek kanal: birebir aynı', () => {
    const x = sine(200, 0.5, 4800)
    const { outL, outR } = run(x, new Float32Array(4800), 0)
    expect(outL).toEqual(x)
    expect(outR.every((v) => v === 0)).toBe(true)
    const cf = crossfeed(SR)
    const mono = Float32Array.of(0.3)
    crossfeedStep(cf, mono, 3)
    expect(mono[0]).toBeCloseTo(0.3, 7)
  })

  it('orta kanal (L = R) değişmez: düz yanıt', () => {
    for (const hz of [100, 5000]) {
      const x = sine(hz, 0.5, 9600)
      const { outL } = run(x, x, 3)
      expect(Math.abs(db(rms(outL, 4800), rms(x, 4800)))).toBeLessThan(0.5)
    }
  })

  it('sert sol bas (60 Hz): sağa seviye kadar karışır (Orta ≈ −6 dB); 10 kHz neredeyse hiç', () => {
    const x = sine(60, 0.5, 9600)
    const { outL, outR } = run(x, new Float32Array(9600), 2)
    expect(db(rms(outR, 4800), rms(outL, 4800))).toBeCloseTo(CROSSFEED_LEVELS.medium.db, 0)
    const hi = sine(10_000, 0.5, 9600)
    const h = run(hi, new Float32Array(9600), 2)
    expect(db(rms(h.outR, 4800), rms(h.outL, 4800))).toBeLessThan(-20)
  })

  it('karşı kanal ≈ 0,3 ms gecikmeli', () => {
    const imp = new Float32Array(100)
    imp[0] = 1
    const { outR } = run(imp, new Float32Array(100), 3)
    const first = outR.findIndex((v) => v !== 0)
    expect(Math.abs(first - Math.round(0.0003 * SR))).toBeLessThanOrEqual(1)
  })
})
