import { describe, expect, it, vi } from 'vitest'
import { defaultSettings, type AudioLabSettings } from '@shared/settings'
import { TypedEmitter } from '../../emitter'
import type { PlayerEvents } from '../../musickit/player'
import type { ProcessorNodeLike } from '../equalizer'
import { bindAudioLab, labParams, sampleRateHz } from './audioLab'

class FakePlayer extends TypedEmitter<PlayerEvents> {
  fire<K extends keyof PlayerEvents>(event: K, payload: PlayerEvents[K]): void {
    this.emit(event, payload)
  }
}

const lab = (over: Partial<AudioLabSettings> = {}): AudioLabSettings => ({
  ...defaultSettings().audioLab,
  ...over
})

function fakeNode() {
  const values: Record<string, { value: number }> = {
    clarity: { value: -1 },
    air: { value: -1 },
    limiter: { value: -1 },
    crossfeed: { value: -1 },
    smartVolume: { value: -1 },
    trackFlip: { value: -1 }
  }
  const node: ProcessorNodeLike = { parameters: { get: (n) => values[n] }, connect: () => {} }
  return { node, values }
}

function setup(initial: AudioLabSettings) {
  const player = new FakePlayer()
  const { node, values } = fakeNode()
  const media = [{} as HTMLMediaElement]
  const equalizer = {
    attach: vi.fn(),
    resume: vi.fn(async () => {}),
    useProcessor: vi.fn(() => Promise.resolve(node)),
    setHeadphone: vi.fn(),
    setBypass: vi.fn()
  }
  const create = vi.fn(async () => node)
  const binding = bindAudioLab(player, equalizer, initial, create, { findMedia: () => media })
  return { player, equalizer, values, binding, media }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('Ses Laboratuvarı bağlantısı', () => {
  it('varsayılan kapalı; kapalıyken parametreler 0 (ses aynen geçer)', () => {
    expect(defaultSettings().audioLab.enabled).toBe(false)
    expect(labParams(lab())).toEqual({
      clarity: 0,
      air: 0,
      limiter: 0,
      crossfeed: 0,
      smartVolume: 0,
      trackFlip: 0
    })
    expect(labParams(lab({ enabled: true, clarity: 40, air: 10, limiter: true }))).toEqual({
      clarity: 0.4,
      air: 0.1,
      limiter: 1,
      crossfeed: 0,
      smartVolume: 0,
      trackFlip: 0
    })
    expect(labParams(lab({ enabled: true, crossfeed: 'medium' })).crossfeed).toBeCloseTo(2 / 3)
    expect(labParams(lab({ enabled: false, crossfeed: 'strong' })).crossfeed).toBe(0)
  })

  it('hiç açılmadıysa grafik kurulmaz, işlemci yüklenmez', async () => {
    const s = setup(lab())
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    expect(s.equalizer.attach).not.toHaveBeenCalled()
    expect(s.equalizer.useProcessor).not.toHaveBeenCalled()
  })

  it('açıkken çalma başlayınca öğe bağlanır, işlemci eklenir, değerler uygulanır', async () => {
    const s = setup(lab({ enabled: true, clarity: 50, air: 20, limiter: true }))
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    expect(s.equalizer.attach).toHaveBeenCalledWith(s.media[0])
    expect(s.equalizer.useProcessor).toHaveBeenCalledTimes(1)
    expect(s.values.clarity!.value).toBe(0.5)
    expect(s.values.air!.value).toBe(0.2)
    expect(s.values.limiter!.value).toBe(1)
  })

  it('ayarlardan kapatınca işlemci nötr olur; tekrar açınca değerler döner', async () => {
    const s = setup(lab({ enabled: true, clarity: 50 }))
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    s.binding.update(lab({ enabled: false, clarity: 50 }))
    expect(s.values.clarity!.value).toBe(0)
    expect(s.values.limiter!.value).toBe(0)
    s.binding.update(lab({ enabled: true, clarity: 80 }))
    expect(s.values.clarity!.value).toBe(0.8)
    expect(s.equalizer.useProcessor).toHaveBeenCalledTimes(1)
  })

  it('çalmıyorken açılırsa çalma başlayınca kurulur', async () => {
    const s = setup(lab())
    s.binding.update(lab({ enabled: true }))
    expect(s.equalizer.useProcessor).not.toHaveBeenCalled()
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    expect(s.equalizer.useProcessor).toHaveBeenCalledTimes(1)
  })

  it('kulaklık profili yalnızca lab ve kulaklık açıkken uygulanır, yoksa nötr', () => {
    const profile = { name: 'X', preampDb: -3, filters: [] }
    const s = setup(lab({ enabled: true, headphone: { enabled: true, profile } }))
    expect(s.equalizer.setHeadphone).toHaveBeenLastCalledWith(profile)
    s.binding.update(lab({ enabled: true, headphone: { enabled: false, profile } }))
    expect(s.equalizer.setHeadphone).toHaveBeenLastCalledWith(null)
    s.binding.update(lab({ enabled: false, headphone: { enabled: true, profile } }))
    expect(s.equalizer.setHeadphone).toHaveBeenLastCalledWith(null)
  })

  it('yalnızca kulaklık açıkken de çalınca grafik kurulur', async () => {
    const profile = { name: 'X', preampDb: -3, filters: [] }
    const s = setup(
      lab({
        enabled: true,
        clarity: 0,
        air: 0,
        limiter: false,
        headphone: { enabled: true, profile }
      })
    )
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    expect(s.equalizer.attach).toHaveBeenCalled()
  })

  it('akıllı ses: açıkken kırpılma koruması zorla açık; şarkı değişince trackFlip döner', async () => {
    expect(labParams(lab({ enabled: true, smartVolume: true, limiter: false }))).toMatchObject({
      smartVolume: 1,
      limiter: 1
    })
    const s = setup(lab({ enabled: true, smartVolume: true }))
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    expect(s.values.trackFlip!.value).toBe(0)
    s.player.fire('nowPlayingItemDidChange', null)
    expect(s.values.trackFlip!.value).toBe(1)
    s.player.fire('nowPlayingItemDidChange', null)
    expect(s.values.trackFlip!.value).toBe(0)
    s.binding.dispose()
    s.player.fire('nowPlayingItemDidChange', null)
    expect(s.values.trackFlip!.value).toBe(0)
  })

  it('örnekleme hızı ayarı → Hz (otomatik = undefined)', () => {
    expect(sampleRateHz('auto')).toBeUndefined()
    expect(sampleRateHz('44100')).toBe(44100)
    expect(sampleRateHz('48000')).toBe(48000)
  })

  it('karşılaştırma: basılıyken işlemci nötr ve EQ baypas; bırakınca değerler döner', async () => {
    const s = setup(lab({ enabled: true, clarity: 50, crossfeed: 'strong' }))
    s.player.fire('playbackStateDidChange', { state: 'playing', previous: null })
    await flush()
    s.binding.setBypass(true)
    expect(s.equalizer.setBypass).toHaveBeenLastCalledWith(true)
    expect(s.values.clarity!.value).toBe(0)
    expect(s.values.crossfeed!.value).toBe(0)
    s.binding.update(lab({ enabled: true, clarity: 70 }))
    expect(s.values.clarity!.value).toBe(0)
    s.binding.setBypass(false)
    expect(s.equalizer.setBypass).toHaveBeenLastCalledWith(false)
    expect(s.values.clarity!.value).toBe(0.7)
  })
})
