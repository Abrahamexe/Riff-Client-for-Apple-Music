// Akıllı ses düzeyi (2026-11-30, Ses Laboratuvarı 2; Cider'ın Smart Volume'unun karşılığı). Saf, testli;
// worklet içinde kare kare çalışır. ITU-R BS.1770: K-ağırlıklı (raf + RLB yüksek geçiren), 400 ms
// bloklar (%75 örtüşme, 100 ms adım), mutlak kapı −70 LUFS, göreli kapı −10 LU. Ölçüm şarkının
// başından beri birikir (şarkı değişince sıfırlanır: çalarken öğrenme, ileriye bakma yok). Kazanç
// −14 LUFS hedefine doğru 3 sn zaman sabitiyle yumuşakça gider; en fazla +6 / −9 dB; ilk 400 ms
// (ilk tam blok) hiç değişmez. Sonraki sınırlayıcı yükseltilmiş tepeyi −1 dBTP altında tutar.

export const LOUDNESS_TARGET_LUFS = -14
export const MAX_BOOST_DB = 6
export const MAX_CUT_DB = 9
export const HOLD_MS = 400
export const SMOOTH_S = 3
export const GATE_LUFS = -70
const RELATIVE_GATE_LU = -10
const STEP_S = 0.1
/** Blok gürlükleri 0,1 LU kutularda (−70 … +10 LUFS): bellek sabit, şarkı ne kadar uzun olursa olsun. */
const BIN_LU = 0.1
const BIN_MIN = GATE_LUFS
const BINS = 800

interface Section {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** BS.1770 K-ağırlığı katsayıları (herhangi bir örnekleme hızı için; libebur128 ile aynı formül). */
function kWeighting(sampleRate: number): [Section, Section] {
  let f0 = 1681.974450955533
  const g = 3.999843853973347
  let q = 0.7071752369554196
  let k = Math.tan((Math.PI * f0) / sampleRate)
  const vh = Math.pow(10, g / 20)
  const vb = Math.pow(vh, 0.4996667741545416)
  let a0 = 1 + k / q + k * k
  const shelf: Section = {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0
  }
  f0 = 38.13547087602444
  q = 0.5003270373238773
  k = Math.tan((Math.PI * f0) / sampleRate)
  a0 = 1 + k / q + k * k
  const rlb: Section = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0
  }
  return [shelf, rlb]
}

export interface Loudness {
  sections: [Section, Section]
  /** Kanal × bölüm × [x1, x2, y1, y2]. */
  state: Float64Array
  channels: number
  stepSamples: number
  /** Son dört 100 ms'lik dilimin enerji toplamı (halka). */
  slices: Float64Array
  sliceIndex: number
  sliceCount: number
  sliceSum: number
  sliceFill: number
  histEnergy: Float64Array
  histCount: Uint32Array
  integrated: number | null
  gainDb: number
  smooth: number
  samples: number
  holdSamples: number
}

export function loudness(sampleRate: number, channels: number): Loudness {
  return {
    sections: kWeighting(sampleRate),
    state: new Float64Array(channels * 2 * 4),
    channels,
    stepSamples: Math.round(STEP_S * sampleRate),
    slices: new Float64Array(4),
    sliceIndex: 0,
    sliceCount: 0,
    sliceSum: 0,
    sliceFill: 0,
    histEnergy: new Float64Array(BINS),
    histCount: new Uint32Array(BINS),
    integrated: null,
    gainDb: 0,
    smooth: 1 - Math.exp(-1 / (SMOOTH_S * sampleRate)),
    samples: 0,
    holdSamples: Math.round((HOLD_MS / 1000) * sampleRate)
  }
}

export function resetLoudness(l: Loudness): void {
  l.state.fill(0)
  l.slices.fill(0)
  l.sliceIndex = 0
  l.sliceCount = 0
  l.sliceSum = 0
  l.sliceFill = 0
  l.histEnergy.fill(0)
  l.histCount.fill(0)
  l.integrated = null
  l.gainDb = 0
  l.samples = 0
}

/** Şarkının şimdiye kadarki kapılı gürlüğü (LUFS); kapıyı geçen blok yoksa `null`. */
export function integratedLufs(l: Loudness): number | null {
  return l.integrated
}

const lufsOf = (meanSquare: number): number => -0.691 + 10 * Math.log10(meanSquare)

function stage(s: Section, st: Float64Array, o: number, x: number): number {
  const y = s.b0 * x + s.b1 * st[o]! + s.b2 * st[o + 1]! - s.a1 * st[o + 2]! - s.a2 * st[o + 3]!
  st[o + 1] = st[o]!
  st[o] = x
  st[o + 3] = st[o + 2]!
  st[o + 2] = Math.abs(y) < 1e-30 ? 0 : y
  return st[o + 2]!
}

function updateIntegrated(l: Loudness): void {
  let energy = 0
  let count = 0
  for (let i = 0; i < BINS; i++) {
    energy += l.histEnergy[i]!
    count += l.histCount[i]!
  }
  if (count === 0) {
    l.integrated = null
    return
  }
  const relGate = lufsOf(energy / count) + RELATIVE_GATE_LU
  const first = Math.max(0, Math.ceil((relGate - BIN_MIN) / BIN_LU))
  energy = 0
  count = 0
  for (let i = first; i < BINS; i++) {
    energy += l.histEnergy[i]!
    count += l.histCount[i]!
  }
  l.integrated = count > 0 ? lufsOf(energy / count) : null
}

/** Bir kare: ölçer (giriş değişmez) ve uygulanacak doğrusal kazancı döndürür. */
export function loudnessStep(l: Loudness, frame: Float32Array): number {
  const [shelf, rlb] = l.sections
  let sum = 0
  for (let c = 0; c < l.channels && c < frame.length; c++) {
    const o = c * 8
    const y = stage(rlb, l.state, o + 4, stage(shelf, l.state, o, frame[c]!))
    sum += y * y
  }
  l.sliceSum += sum
  if (++l.sliceFill === l.stepSamples) {
    l.slices[l.sliceIndex] = l.sliceSum
    l.sliceIndex = (l.sliceIndex + 1) & 3
    l.sliceSum = 0
    l.sliceFill = 0
    if (++l.sliceCount >= 4) {
      const meanSquare =
        (l.slices[0]! + l.slices[1]! + l.slices[2]! + l.slices[3]!) / (4 * l.stepSamples)
      const lufs = meanSquare > 0 ? lufsOf(meanSquare) : -Infinity
      if (lufs > GATE_LUFS) {
        const bin = Math.min(BINS - 1, Math.floor((lufs - BIN_MIN) / BIN_LU))
        l.histEnergy[bin] = l.histEnergy[bin]! + meanSquare
        l.histCount[bin] = l.histCount[bin]! + 1
        updateIntegrated(l)
      }
    }
  }
  l.samples++
  if (l.samples <= l.holdSamples) return 1
  const desired =
    l.integrated === null
      ? 0
      : Math.max(-MAX_CUT_DB, Math.min(MAX_BOOST_DB, LOUDNESS_TARGET_LUFS - l.integrated))
  l.gainDb += (desired - l.gainDb) * l.smooth
  return l.gainDb === 0 ? 1 : Math.pow(10, l.gainDb / 20)
}
