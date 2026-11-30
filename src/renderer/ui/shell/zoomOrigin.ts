// Kapak uçuşu (2026-11-30, geliştirici seçimi "kapak uçar, sayfa dizilir"; eski arayüzdeki sayfanın
// karttan yayla büyümesinin yerine). Kart basılınca (pointerdown, tıklamadan ~100 ms önce) kapağın
// ekrandaki yeri ve görseli kaydedilir; yeni albüm / liste sayfası yerinde açılır, yalnızca kapağın kopyası
// karttan başlıktaki yerine kayar, başlık ve satırlar art arda belirir (CSS `.page--rise`). Geri dönüşte
// başlık kapağı karttaki yerine uçar. Yalnızca `transform` + opaklık (GPU'da birleşir).

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface ZoomOrigin {
  box: Box
  /** Kart kapağının yüklü görseli (`currentSrc`); yoksa uçuş olmaz, sayfa yine dizilir. */
  src: string | null
}

/** Kayıt bu süreden eskiyse kullanılmaz (kart basılıp başka bir yolla gidildiyse). */
export const ORIGIN_TTL_MS = 2_000

let pending: { origin: ZoomOrigin; at: number } | null = null

export function setZoomOrigin(el: Element, now = performance.now()): void {
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return
  const img = el.querySelector?.('img')
  pending = {
    origin: {
      box: { x: r.left, y: r.top, width: r.width, height: r.height },
      src: img?.currentSrc || null
    },
    at: now
  }
}

/** Bekleyen kart kaydını bir kez verir (eskiyse `null`). */
export function takeZoomOrigin(now = performance.now()): ZoomOrigin | null {
  const p = pending
  pending = null
  return p && now - p.at <= ORIGIN_TTL_MS ? p.origin : null
}

/** `from` kutusundaki kopyayı `to` kutusuna taşıyan dönüşüm (sol üst köşeden ölçek). */
export function flightDelta(from: Box, to: Box): { x: number; y: number; scale: number } {
  return {
    x: to.x - from.x,
    y: to.y - from.y,
    scale: from.width > 0 ? to.width / from.width : 1
  }
}

/**
 * Geri dönüşte kapağın uçacağı karttaki kapak (geliştirici geri bildirimi 2026-10-15: "kapanırken
 * şarkı listesi ortada donup kapanıyor; kapak kayıp yerine gitsin"): dönülen sayfadaki kapaklardan
 * kutusu açılıştaki kart kutusuna en yakın olanı (merkez farkı ve boyut farkı `tolerance` içinde).
 */
export function closestBox<T>(
  target: Box,
  candidates: readonly { item: T; box: Box }[],
  tolerance = 24
): T | null {
  const cx = target.x + target.width / 2
  const cy = target.y + target.height / 2
  let best: T | null = null
  let bestDist = Infinity
  for (const { item, box } of candidates) {
    if (Math.abs(box.width - target.width) > tolerance) continue
    const d = Math.hypot(box.x + box.width / 2 - cx, box.y + box.height / 2 - cy)
    if (d <= tolerance && d < bestDist) {
      best = item
      bestDist = d
    }
  }
  return best
}
