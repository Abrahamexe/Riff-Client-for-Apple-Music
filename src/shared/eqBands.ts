// Ekolayzır bantları (2026-11-30, Ses Laboratuvarı 2; geliştirici: "EQ'yu 31 bantlı hale getirelim").
// ISO 1/3 oktav merkezleri 20 Hz – 20 kHz. Eski 10 oktav bantlı kayıtlar (ayar sürümü 1) log-frekansta
// doğrusal ara değerlemeyle taşınır: eğri aynı kalır (docs/superpowers/specs/2026-11-30-…-design.md).

export const EQ_BANDS_HZ = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
  2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000
] as const

/** Ayar sürümü 1'in 10 oktav bandı (yalnızca göç ve yerleşik hazır ayarların yazımı için). */
export const LEGACY_EQ_BANDS_HZ = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

/** 10 bantlık eğriyi 31 banda taşır; uzunluğu 10 olmayan dizi aynen döner. 0,1 dB'ye yuvarlanır. */
export function expandLegacyBands(bands: readonly number[]): number[] {
  if (bands.length !== LEGACY_EQ_BANDS_HZ.length) return [...bands]
  const xs = LEGACY_EQ_BANDS_HZ.map((hz) => Math.log2(hz))
  return EQ_BANDS_HZ.map((hz) => {
    const x = Math.log2(hz)
    if (x <= xs[0]!) return bands[0]!
    if (x >= xs[xs.length - 1]!) return bands[bands.length - 1]!
    let i = 0
    while (x > xs[i + 1]!) i++
    const t = (x - xs[i]!) / (xs[i + 1]! - xs[i]!)
    const v = bands[i]! + (bands[i + 1]! - bands[i]!) * t
    return Math.round(v * 10) / 10 || 0
  })
}
