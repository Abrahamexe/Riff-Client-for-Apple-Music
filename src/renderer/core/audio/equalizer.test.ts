import { describe, expect, it, vi } from 'vitest'
import { defaultSettings, EQ_BANDS_HZ, type EqualizerSettings } from '@shared/settings'
import { expandLegacyBands } from '@shared/eqBands'
import { MAX_HEADPHONE_FILTERS } from '@shared/headphoneEq'
import { TypedEmitter } from '../emitter'
import type { PlayerEvents } from '../musickit/player'
import {
  bindEqualizer,
  dbToGain,
  effectiveGains,
  Equalizer,
  type AudioContextLike,
  type AudioNodeLike,
  type BiquadNodeLike,
  type GainNodeLike
} from './equalizer'

function fakeContext() {
  const edges: [string, string][] = []
  let n = 0
  const node = (kind: string, extra: object = {}) => {
    const name = `${kind}${n++}`
    const self = {
      name,
      ...extra,
      connect: (to: AudioNodeLike & { name?: string }) => void edges.push([name, to.name ?? '?'])
    }
    return self
  }
  const sources: HTMLMediaElement[] = []
  const ctx = {
    state: 'suspended',
    destination: { name: 'out', connect: () => {} },
    createMediaElementSource: vi.fn((el: HTMLMediaElement) => {
      sources.push(el)
      return node('src')
    }),
    createGain: () => node('gain', { gain: { value: 1 } }),
    createBiquadFilter: () =>
      node('bq', { type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 } }),
    resume: vi.fn(async () => {
      ctx.state = 'running'
    })
  }
  return { ctx: ctx as unknown as AudioContextLike & typeof ctx, edges, sources }
}

const eqWith = (over: Partial<EqualizerSettings>): EqualizerSettings => ({
  ...defaultSettings().equalizer,
  ...over
})

describe('Equalizer (3.B3)', () => {
  it('grafik: kaynak → preamp → 31 peaking bant (1/3 oktav, 20 Hz…20 kHz) → çıkış; öğe bir kez bağlanır', () => {
    const fake = fakeContext()
    const made: BiquadNodeLike[] = []
    const create = fake.ctx.createBiquadFilter.bind(fake.ctx)
    const ctx: AudioContextLike = {
      ...fake.ctx,
      createMediaElementSource: fake.ctx.createMediaElementSource,
      createBiquadFilter: () => {
        const b = create()
        made.push(b)
        return b
      }
    }
    const eq = new Equalizer(() => ctx)
    const el = {} as HTMLMediaElement
    eq.attach(el)
    eq.attach(el)
    expect(fake.ctx.createMediaElementSource).toHaveBeenCalledTimes(1)
    expect(fake.edges[0]).toEqual(['gain0', 'bq1'])
    expect(fake.edges.at(-3)).toEqual(['bq52', 'gain53'])
    expect(fake.edges.at(-2)).toEqual(['gain53', 'out'])
    expect(fake.edges.at(-1)).toEqual(['src54', 'gain0'])
    const bands = made.slice(MAX_HEADPHONE_FILTERS)
    expect(bands.map((b) => b.frequency.value)).toEqual([...EQ_BANDS_HZ])
    expect(bands.every((b) => b.type === 'peaking' && b.Q.value === 4.32)).toBe(true)
    expect(fake.edges).toContainEqual(['bq20', 'gain21'])
  })

  it('Ses Laboratuvarı: işlemci EQ ile son kat arasına bir kez girer; grafik yoksa eklenmez', async () => {
    const fake = fakeContext()
    const eq = new Equalizer(() => fake.ctx)
    const make = vi.fn(async () => ({
      name: 'lab',
      parameters: { get: () => undefined },
      connect: (to: AudioNodeLike & { name?: string }) =>
        void fake.edges.push(['lab', to.name ?? '?'])
    }))
    expect(eq.useProcessor(make)).toBeNull()
    eq.attach({} as HTMLMediaElement)
    const node = await eq.useProcessor(make)
    await eq.useProcessor(make)
    expect(make).toHaveBeenCalledTimes(1)
    expect(node).toBeDefined()
    expect(fake.edges).toContainEqual(['bq52', 'lab'])
    expect(fake.edges).toContainEqual(['lab', 'gain53'])
  })

  it('kulaklık katmanı: profil filtreleri sırayla; kalanlar ve null nötr', () => {
    const fake = fakeContext()
    const made: BiquadNodeLike[] = []
    const gains: { gain: { value: number } }[] = []
    const ctx: AudioContextLike = {
      ...fake.ctx,
      createMediaElementSource: fake.ctx.createMediaElementSource,
      createBiquadFilter: () => {
        const b = fake.ctx.createBiquadFilter()
        made.push(b)
        return b
      },
      createGain: () => {
        const g = fake.ctx.createGain()
        gains.push(g)
        return g
      }
    }
    const eq = new Equalizer(() => ctx)
    eq.setHeadphone({
      name: 'X',
      preampDb: -6.2,
      filters: [
        { type: 'lowshelf', hz: 105, gainDb: -3.2, q: 0.7 },
        { type: 'peaking', hz: 2448, gainDb: 6.9, q: 2.46 }
      ]
    })
    eq.attach({} as HTMLMediaElement)
    expect(made[0]).toMatchObject({
      type: 'lowshelf',
      frequency: { value: 105 },
      gain: { value: -3.2 }
    })
    expect(made[1]).toMatchObject({
      type: 'peaking',
      frequency: { value: 2448 },
      Q: { value: 2.46 }
    })
    expect(made[2]).toMatchObject({ type: 'peaking', gain: { value: 0 } })
    expect(gains[0]!.gain.value).toBeCloseTo(dbToGain(-6.2), 6)
    eq.setHeadphone(null)
    expect(made.slice(0, MAX_HEADPHONE_FILTERS).every((b) => b.gain.value === 0)).toBe(true)
    expect(gains[0]!.gain.value).toBe(1)
  })

  it('örnekleme hızı: grafik kurulurken bir kez okunur; sonradan değişmesi bağlamı yeniden kurmaz', () => {
    const fake = fakeContext()
    const opts: { sampleRate?: number; latencyHint?: string }[] = []
    let rate: number | undefined = 44100
    const eq = new Equalizer(
      (o) => {
        opts.push(o)
        return fake.ctx
      },
      () => rate
    )
    eq.attach({} as HTMLMediaElement)
    rate = 48000
    eq.attach({} as HTMLMediaElement)
    expect(opts).toEqual([{ sampleRate: 44100, latencyHint: 'playback' }])
    const auto: object[] = []
    new Equalizer((o) => {
      auto.push(o)
      return fakeContext().ctx
    }).attach({} as HTMLMediaElement)
    expect(auto).toEqual([{ latencyHint: 'playback' }])
  })

  it('karşılaştırma (baypas): basılıyken her şey nötr; bırakınca son değerler aynen döner', () => {
    const fake = fakeContext()
    const made: BiquadNodeLike[] = []
    const gains: GainNodeLike[] = []
    const ctx: AudioContextLike = {
      ...fake.ctx,
      createMediaElementSource: fake.ctx.createMediaElementSource,
      createBiquadFilter: () => {
        const b = fake.ctx.createBiquadFilter()
        made.push(b)
        return b
      },
      createGain: () => {
        const g = fake.ctx.createGain()
        gains.push(g)
        return g
      }
    }
    const eq = new Equalizer(() => ctx)
    eq.attach({} as HTMLMediaElement)
    const profile = {
      name: 'X',
      preampDb: -6,
      filters: [{ type: 'peaking' as const, hz: 1000, gainDb: 5, q: 1 }]
    }
    eq.setHeadphone(profile)
    eq.setGains({ preamp: -3, bands: EQ_BANDS_HZ.map(() => 2) })
    eq.setBypass(true)
    const neutral = (): boolean =>
      made.every((b) => b.gain.value === 0) && gains.slice(0, 2).every((g) => g.gain.value === 1)
    expect(neutral()).toBe(true)
    eq.setGains({ preamp: -1, bands: EQ_BANDS_HZ.map(() => 4) })
    expect(neutral()).toBe(true)
    eq.setBypass(false)
    expect(made[0]!.gain.value).toBe(5)
    expect(made[MAX_HEADPHONE_FILTERS]!.gain.value).toBe(4)
    expect(gains[1]!.gain.value).toBeCloseTo(dbToGain(-1), 6)
  })

  it('kazançlar: dB → doğrusal preamp, bantlar dB; null → nötr', () => {
    const fake = fakeContext()
    const eq = new Equalizer(() => fake.ctx)
    eq.attach({} as HTMLMediaElement)
    const bands = EQ_BANDS_HZ.map((_, i) => i - 5)
    eq.setGains({ preamp: -6, bands })
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3)
    eq.setGains(null)
    expect(dbToGain(0)).toBe(1)
  })

  it('etkin değerler: kapalı → null; şarkıya özel hazır ayar genel ayarı geçersiz kılar', () => {
    const preset = { id: 'gece', name: 'Gece', preamp: -2, bands: Array(31).fill(4) as number[] }
    const eq = eqWith({
      enabled: true,
      preamp: 1,
      bands: Array(31).fill(1) as number[],
      customPresets: [preset],
      songPresets: { '42': 'gece', '43': 'flat', '44': 'bass-boost' }
    })
    expect(effectiveGains({ ...eq, enabled: false }, '42')).toBeNull()
    expect(effectiveGains(eq, '42')).toMatchObject({ preamp: -2, bands: preset.bands })
    expect(effectiveGains(eq, '43')).toMatchObject({ preamp: 0, bands: Array(31).fill(0) })
    expect(effectiveGains(eq, '44')).toMatchObject({
      preamp: -6,
      bands: expandLegacyBands([6, 5, 4, 2, 0, 0, 0, 0, 0, 0])
    })
    expect(effectiveGains(eq, '99')).toEqual({ preamp: 1, bands: eq.bands })
  })
})

class FakePlayer extends TypedEmitter<PlayerEvents> {
  fire<K extends keyof PlayerEvents>(event: K, payload: PlayerEvents[K]): void {
    this.emit(event, payload)
  }
}

describe('bindEqualizer (3.B3)', () => {
  const setup = (initial: EqualizerSettings) => {
    const player = new FakePlayer()
    const fake = fakeContext()
    const equalizer = new Equalizer(() => fake.ctx)
    const el = {} as HTMLMediaElement
    const binding = bindEqualizer(player, equalizer, initial, () => [el])
    return { player, fake, equalizer, binding }
  }

  it('EQ kapalıyken çalmada grafik kurulmaz (ses yolu değişmez)', () => {
    const { player, fake, equalizer } = setup(eqWith({ enabled: false }))
    player.fire('playbackStateDidChange', { state: 'playing', previous: 'paused' })
    expect(equalizer.active).toBe(false)
    expect(fake.ctx.createMediaElementSource).not.toHaveBeenCalled()
  })

  it('açılınca çalan öğe bağlanır ve bağlam başlatılır; kapatılınca nötr kalır, sökülmez', () => {
    const { player, fake, equalizer, binding } = setup(eqWith({ enabled: false }))
    player.fire('playbackStateDidChange', { state: 'playing', previous: 'paused' })
    binding.update(eqWith({ enabled: true, preamp: -3 }))
    expect(equalizer.active).toBe(true)
    expect(fake.ctx.resume).toHaveBeenCalled()
    binding.update(eqWith({ enabled: false }))
    expect(equalizer.active).toBe(true)
    expect(fake.ctx.createMediaElementSource).toHaveBeenCalledTimes(1)
  })

  it('çalan şarkı değişince şarkıya özel ayar uygulanır; söküldükten sonra olay dinlenmez', () => {
    const spy = vi.spyOn(Equalizer.prototype, 'setGains')
    const preset = { id: 'p1', name: 'P', preamp: 5, bands: Array(31).fill(2) as number[] }
    const { player, binding } = setup(
      eqWith({ enabled: true, customPresets: [preset], songPresets: { '7': 'p1' } })
    )
    player.fire('playbackStateDidChange', { state: 'playing', previous: 'paused' })
    player.fire('nowPlayingItemDidChange', {
      id: 'i.x',
      catalogId: '7',
      title: '',
      artist: '',
      album: '',
      artworkTemplate: null,
      durationSec: 0,
      playbackType: 'encryptedFull'
    })
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ preamp: 5 }))
    binding.dispose()
    spy.mockClear()
    player.fire('nowPlayingItemDidChange', null)
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('ses düzeyi analizi (büyük oynatıcı, 2026-10-14)', () => {
  it('analizci son kattan (işlemciden sonra) dinler, çıkışa bağlanmaz; düzey 0..1; grafik yoksa 0', () => {
    const fake = fakeContext()
    let wave = 128
    const analyser = {
      name: 'an',
      fftSize: 0,
      connect: vi.fn(),
      getByteTimeDomainData: (a: Uint8Array) => a.fill(wave)
    }
    const ctx = Object.assign(fake.ctx, { createAnalyser: () => analyser })
    const eq = new Equalizer(() => ctx)
    expect(eq.level()).toBe(0)
    eq.startAnalysis([{} as HTMLMediaElement])
    expect(fake.edges).toContainEqual(['gain53', 'an'])
    expect(analyser.connect).not.toHaveBeenCalled()
    expect(ctx.resume).toHaveBeenCalled()
    expect(eq.level()).toBe(0)
    wave = 160 // RMS 0.25 → ×2.5 → 0.625
    expect(eq.level()).toBeCloseTo(0.625, 3)
    wave = 255
    expect(eq.level()).toBe(1)
  })
})
