import { z } from 'zod/mini'

// Kulaklık düzeltmesi (2026-11-30, Ses Laboratuvarı 2; Cider'ın COCS'unun karşılığı). Kullanıcı AutoEq'in
// ürettiği `ParametricEQ.txt` dosyasını içe aktarır (gömülü liste yok: ölçüm verisinin lisansı açık değil,
// CHECKPOINT §6.47). Dosya güvenilmez dış veridir: boyut / filtre sayısı / değer aralıkları sınırlı, sonuç
// zod şemasından geçer, ad yalnızca metin olarak gösterilir. Biçim:
//   Preamp: -6.2 dB
//   Filter 1: ON LSC Fc 105 Hz Gain -3.2 dB Q 0.70
// Türler: PK = tepe, LSC/LS = alçak raf, HSC/HS = yüksek raf.

export const MAX_HEADPHONE_FILTERS = 20
export const MAX_PROFILE_BYTES = 16_384
const NAME_MAX = 60

const between = (min: number, max: number) => z.number().check(z.gte(min), z.lte(max))

export const HeadphoneFilterSchema = z.strictObject({
  type: z.enum(['peaking', 'lowshelf', 'highshelf']),
  hz: between(20, 20_000),
  gainDb: between(-20, 20),
  q: between(0.1, 20)
})

export const HeadphoneProfileSchema = z.strictObject({
  name: z.string().check(z.maxLength(NAME_MAX)),
  preampDb: between(-30, 5),
  filters: z.array(HeadphoneFilterSchema).check(z.maxLength(MAX_HEADPHONE_FILTERS))
})

export type HeadphoneFilter = z.infer<typeof HeadphoneFilterSchema>
export type HeadphoneProfile = z.infer<typeof HeadphoneProfileSchema>

export type ParseFailure = 'empty' | 'tooLarge' | 'format' | 'tooMany' | 'range'

const TYPES: Record<string, HeadphoneFilter['type']> = {
  PK: 'peaking',
  LSC: 'lowshelf',
  LS: 'lowshelf',
  HSC: 'highshelf',
  HS: 'highshelf'
}
const NUM = '(-?\\d+(?:\\.\\d+)?)'
const FILTER = new RegExp(
  `^Filter\\s+\\d+:\\s+(ON|OFF)\\s+([A-Z]+)\\s+Fc\\s+${NUM}\\s*Hz\\s+Gain\\s+${NUM}\\s*dB\\s+Q\\s+${NUM}$`,
  'i'
)
/** UTF-8 BOM (Not Defteri ekler); kaynakta görünmez karakter yazmamak için koddan üretilir. */
const BOM = new RegExp(`^${String.fromCharCode(0xfeff)}`)
const PREAMP = new RegExp(`^Preamp:\\s*${NUM}\\s*dB$`, 'i')

export function parseParametricEq(
  text: string,
  name: string
): { ok: true; profile: HeadphoneProfile } | { ok: false; reason: ParseFailure } {
  if (new TextEncoder().encode(text).length > MAX_PROFILE_BYTES)
    return { ok: false, reason: 'tooLarge' }
  const lines = text
    .replace(BOM, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
  if (lines.length === 0) return { ok: false, reason: 'empty' }
  let preampDb = 0
  const filters: HeadphoneFilter[] = []
  let seen = 0
  for (const line of lines) {
    const pre = PREAMP.exec(line)
    if (pre) {
      preampDb = Number(pre[1])
      continue
    }
    const m = FILTER.exec(line)
    const type = m ? TYPES[m[2]!.toUpperCase()] : undefined
    if (!m || !type) return { ok: false, reason: 'format' }
    if (++seen > MAX_HEADPHONE_FILTERS) return { ok: false, reason: 'tooMany' }
    if (m[1]!.toUpperCase() === 'OFF') continue
    filters.push({ type, hz: Number(m[3]), gainDb: Number(m[4]), q: Number(m[5]) })
  }
  if (seen === 0) return { ok: false, reason: 'format' }
  const parsed = HeadphoneProfileSchema.safeParse({
    name: name.trim().slice(0, NAME_MAX),
    preampDb,
    filters
  })
  return parsed.success ? { ok: true, profile: parsed.data } : { ok: false, reason: 'range' }
}
