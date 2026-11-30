import { describe, expect, it } from 'vitest'
import { closestBox, flightDelta, ORIGIN_TTL_MS, setZoomOrigin, takeZoomOrigin } from './zoomOrigin'

const el = (x: number, y: number, w: number, h: number, src?: string) =>
  ({
    getBoundingClientRect: () => ({ left: x, top: y, width: w, height: h }),
    querySelector: () => (src === undefined ? null : { currentSrc: src })
  }) as unknown as Element

describe('kart kaydı', () => {
  it('kart kutusu ve görseli bir kez alınır; eskiyse ya da boyutsuzsa yok', () => {
    setZoomOrigin(el(300, 200, 176, 176, 'https://x/a.jpg'), 1_000)
    expect(takeZoomOrigin(1_100)).toEqual({
      box: { x: 300, y: 200, width: 176, height: 176 },
      src: 'https://x/a.jpg'
    })
    expect(takeZoomOrigin(1_100)).toBeNull()
    setZoomOrigin(el(1, 1, 10, 10), 0)
    expect(takeZoomOrigin(ORIGIN_TTL_MS + 1)).toBeNull()
    setZoomOrigin(el(1, 1, 0, 0), 0)
    expect(takeZoomOrigin(1)).toBeNull()
  })

  it('görsel yüklenmemişse kaynak yok (uçuş olmaz, sayfa yine dizilir)', () => {
    setZoomOrigin(el(0, 0, 100, 100, ''), 0)
    expect(takeZoomOrigin(1)?.src).toBeNull()
    setZoomOrigin(el(0, 0, 100, 100), 0)
    expect(takeZoomOrigin(1)?.src).toBeNull()
  })
})

describe('kapak uçuşu', () => {
  it('kopya kart kutusundan başlık kapağına oturur (sol üstten ölçek)', () => {
    const card = { x: 340, y: 167, width: 176, height: 176 }
    const header = { x: 280, y: 88, width: 232, height: 232 }
    const d = flightDelta(card, header)
    expect(card.x + d.x).toBe(header.x)
    expect(card.y + d.y).toBe(header.y)
    expect(card.width * d.scale).toBeCloseTo(header.width)
    expect(flightDelta({ x: 0, y: 0, width: 0, height: 0 }, header).scale).toBe(1)
  })
})

describe('geri dönüşte karta uçuş', () => {
  const target = { x: 300, y: 200, width: 176, height: 176 }
  it('kutusu kart kutusuna en yakın kapağı seçer', () => {
    expect(
      closestBox(target, [
        { item: 'uzak', box: { x: 600, y: 200, width: 176, height: 176 } },
        { item: 'yakın', box: { x: 304, y: 210, width: 176, height: 176 } },
        { item: 'tam', box: { x: 300, y: 200, width: 176, height: 176 } }
      ])
    ).toBe('tam')
  })
  it('boyutu ya da yeri çok farklıysa yok', () => {
    expect(
      closestBox(target, [{ item: 'küçük', box: { x: 300, y: 200, width: 60, height: 60 } }])
    ).toBeNull()
    expect(
      closestBox(target, [{ item: 'kaymış', box: { x: 300, y: 300, width: 176, height: 176 } }])
    ).toBeNull()
  })
})
