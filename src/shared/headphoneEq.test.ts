import { describe, expect, it } from 'vitest'
import {
  HeadphoneProfileSchema,
  MAX_HEADPHONE_FILTERS,
  MAX_PROFILE_BYTES,
  parseParametricEq
} from './headphoneEq'

// AutoEq results/oratory1990/over-ear/Sony WH-1000XM5/Sony WH-1000XM5 ParametricEQ.txt (biçim örneği).
const SONY = `Preamp: -6.2 dB
Filter 1: ON LSC Fc 105 Hz Gain -3.2 dB Q 0.70
Filter 2: ON PK Fc 2448 Hz Gain 6.9 dB Q 2.46
Filter 3: ON PK Fc 173 Hz Gain -5.6 dB Q 0.96
Filter 4: ON PK Fc 3028 Hz Gain -5.4 dB Q 2.03
Filter 5: ON PK Fc 1327 Hz Gain 3.3 dB Q 0.58
Filter 6: ON HSC Fc 10000 Hz Gain 4.9 dB Q 0.70
Filter 7: ON PK Fc 6110 Hz Gain -2.3 dB Q 5.81
Filter 8: ON PK Fc 875 Hz Gain -1.2 dB Q 4.07
Filter 9: ON PK Fc 1197 Hz Gain 1.0 dB Q 3.28
Filter 10: ON PK Fc 63 Hz Gain 0.4 dB Q 2.13
`

const filter = (n: number, rest = 'PK Fc 1000 Hz Gain 1.0 dB Q 1.00'): string =>
  `Filter ${n}: ON ${rest}`

describe('AutoEq ParametricEQ.txt ayrıştırıcı (kulaklık düzeltmesi)', () => {
  it('Sony WH-1000XM5: ön kazanç ve 10 filtre, türler eşlenir', () => {
    const r = parseParametricEq(SONY, '  Sony WH-1000XM5  ')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.profile.name).toBe('Sony WH-1000XM5')
    expect(r.profile.preampDb).toBe(-6.2)
    expect(r.profile.filters).toHaveLength(10)
    expect(r.profile.filters[0]).toEqual({ type: 'lowshelf', hz: 105, gainDb: -3.2, q: 0.7 })
    expect(r.profile.filters[1]).toEqual({ type: 'peaking', hz: 2448, gainDb: 6.9, q: 2.46 })
    expect(r.profile.filters[5]).toEqual({ type: 'highshelf', hz: 10000, gainDb: 4.9, q: 0.7 })
    expect(HeadphoneProfileSchema.safeParse(r.profile).success).toBe(true)
  })

  it('CRLF ve BOM kabul; OFF filtre atlanır; ön kazanç yoksa 0', () => {
    const text = `${String.fromCharCode(0xfeff)}${filter(1)}\r\nFilter 2: OFF PK Fc 500 Hz Gain 3.0 dB Q 1.00\r\n`
    const r = parseParametricEq(text, 'x')
    expect(r.ok && r.profile.preampDb).toBe(0)
    expect(r.ok && r.profile.filters).toHaveLength(1)
  })

  it('reddedilenler: boş, büyük, biçimsiz, fazla filtre', () => {
    expect(parseParametricEq('  \n ', 'x')).toEqual({ ok: false, reason: 'empty' })
    expect(parseParametricEq('a'.repeat(MAX_PROFILE_BYTES + 1), 'x')).toEqual({
      ok: false,
      reason: 'tooLarge'
    })
    expect(parseParametricEq('merhaba dünya', 'x')).toEqual({ ok: false, reason: 'format' })
    expect(parseParametricEq(`Preamp: -3 dB\nFilter 1: ON XX Fc 1 Hz`, 'x')).toEqual({
      ok: false,
      reason: 'format'
    })
    const many = Array.from({ length: MAX_HEADPHONE_FILTERS + 1 }, (_, i) => filter(i + 1))
    expect(parseParametricEq(many.join('\n'), 'x')).toEqual({ ok: false, reason: 'tooMany' })
  })

  it.each([
    'PK Fc 1000 Hz Gain 999 dB Q 1.00',
    'PK Fc 5 Hz Gain 1 dB Q 1.00',
    'PK Fc 30000 Hz Gain 1 dB Q 1.00',
    'PK Fc 1000 Hz Gain 1 dB Q 0',
    'PK Fc 1000 Hz Gain 1 dB Q 50'
  ])('sınır dışı değer reddedilir: %s', (rest) => {
    expect(parseParametricEq(filter(1, rest), 'x')).toEqual({ ok: false, reason: 'range' })
  })

  it('ön kazanç sınır dışıysa reddedilir; ad 60 karaktere kısalır', () => {
    expect(parseParametricEq(`Preamp: -99 dB\n${filter(1)}`, 'x')).toEqual({
      ok: false,
      reason: 'range'
    })
    const r = parseParametricEq(filter(1), 'a'.repeat(80))
    expect(r.ok && r.profile.name).toHaveLength(60)
  })

  it('hiç filtre yoksa biçimsiz sayılır', () => {
    expect(parseParametricEq('Preamp: -3 dB', 'x')).toEqual({ ok: false, reason: 'format' })
  })
})
