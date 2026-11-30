// Riff Client işareti (geliştirici seçimi 2026-11-27, Desktop/logo.png): 5 sütunluk segmentli ekolayzer, orta
// sütunun tepesindeki iki segment sinyal turuncusu. Uygulama ikonunun (build/icon.svg) arayüzdeki sade hâli:
// döşeme yok, renk temadan (`currentColor`), vurgu sabit marka rengi (kapak renginden bağımsız).

/** Sütun başına segment sayısı (alttan). */
const SEGMENTS = [4, 8, 10, 6, 2] as const
const ROWS = 10
/** Orta sütunun en üstteki turuncu segment sayısı. */
const PEAK_SEGMENTS = 2
/** Marka rengi: sinyal turuncusu (build/icon.svg ile aynı). */
export const BRAND_ACCENT = '#fd4a00'

export function BrandMark({ size = 18 }: { size?: number }) {
  const cells = []
  for (let c = 0; c < SEGMENTS.length; c++) {
    const count = SEGMENTS[c]!
    for (let i = 0; i < count; i++) {
      const peak = c === 2 && i >= count - PEAK_SEGMENTS
      cells.push(
        <rect
          key={`${c}-${i}`}
          x={c * 15.5}
          y={(ROWS - 1 - i) * 7.75}
          width={12.6}
          height={4.8}
          rx={0.6}
          fill={peak ? BRAND_ACCENT : 'currentColor'}
        />
      )
    }
  }
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 74.6 74.6"
      aria-hidden="true"
      focusable="false"
    >
      {cells}
    </svg>
  )
}
