import { EQ_BANDS_HZ, findPreset, type EqualizerSettings } from '@shared/settings'
import { MAX_HEADPHONE_FILTERS, type HeadphoneProfile } from '@shared/headphoneEq'
import type { Player } from '../musickit/player'

// Ekolayzır (PLAN 3.B3). MusicKit'in <audio> öğesi Web Audio'ya bağlanır:
//   kaynak → kulaklık düzeltmesi (Gain + 20 Biquad) → preamp (Gain) → 31 × peaking Biquad (1/3 oktav, 20 Hz … 20 kHz) → [Ses Laboratuvarı] → son kat → çıkış
// Ses Laboratuvarı (2026-10-30, core/audio/lab) yalnızca ilk açıldığında araya eklenir (`useProcessor`).
// Fizibilite (MANUAL_TESTS 3.B3): Widevine korumalı ses grafiğe sessizleşmeden geliyor; filtreler ve
// preamp etkili; `music.volume` grafikten önce uygulanır (ses kontrolü EQ'dan bağımsız).
// Kurallar:
//  - EQ hiç açılmadıysa grafik KURULMAZ (ses yolu MusicKit'inkiyle aynı kalır).
//  - Bir öğeye `createMediaElementSource` yalnızca bir kez bağlanabilir; bağlanan öğeler tutulur.
//    Grafik kurulduktan sonra EQ kapatılırsa kazançlar nötr (0 dB) yapılır — öğe sökülemez.
//  - Şarkıya özel hazır ayar (Apple: Özellikler → Seçenekler → Ekolayzır) genel ayarı geçersiz kılar.

/** 1/3 oktav genişliğinde tepe filtresi (31 bantlı grafik EQ, 2026-11-30; önceki 10 bant için 1,41). */
export const BAND_Q = 4.32

export interface ParamLike {
  value: number
}
export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown
  disconnect?(destination?: AudioNodeLike): void
}
/** AudioWorkletNode'un kullandığımız yüzeyi (Ses Laboratuvarı). */
export interface ProcessorNodeLike extends AudioNodeLike {
  parameters: { get(name: string): ParamLike | undefined }
}
export interface GainNodeLike extends AudioNodeLike {
  gain: ParamLike
}
export interface BiquadNodeLike extends AudioNodeLike {
  type: string
  frequency: ParamLike
  Q: ParamLike
  gain: ParamLike
}
/** Ses düzeyi ölçümü (büyük oynatıcının "müzikle nabız" arka planı). */
export interface AnalyserLike extends AudioNodeLike {
  fftSize: number
  getByteTimeDomainData(array: Uint8Array): void
}
/** `AudioContext`'in kullandığımız yüzeyi (testte sahtesi verilir). */
export interface AudioContextLike {
  readonly state: string
  readonly destination: AudioNodeLike
  createMediaElementSource(element: HTMLMediaElement): AudioNodeLike
  createGain(): GainNodeLike
  createBiquadFilter(): BiquadNodeLike
  createAnalyser?(): AnalyserLike
  resume(): Promise<void>
}

/** `AudioContext` oluşturma seçenekleri (yalnızca kullandıklarımız). */
export interface ContextOptions {
  sampleRate?: number
  latencyHint: 'playback'
}

export const dbToGain = (db: number): number => Math.pow(10, db / 20)

export class Equalizer {
  private ctx: AudioContextLike | null = null
  /** Kulaklık düzeltmesi (2026-11-30): grafiğin girişi; ön kazanç + en fazla 20 filtre. */
  private hpPreamp: GainNodeLike | null = null
  private hpFilters: BiquadNodeLike[] = []
  private headphone: HeadphoneProfile | null = null
  private gains: { preamp: number; bands: readonly number[] } | null = null
  private bypass = false
  private preamp: GainNodeLike | null = null
  private bands: BiquadNodeLike[] = []
  /** Grafiğin son katı (çıkış + ölçüm dalı buradan); işlemci bantlarla bunun arasına girer. */
  private post: GainNodeLike | null = null
  private processor: Promise<ProcessorNodeLike> | null = null
  private analyser: AnalyserLike | null = null
  private samples: Uint8Array | null = null
  private readonly attached = new WeakSet<HTMLMediaElement>()

  /**
   * `sampleRate` (2026-11-30, Ses Laboratuvarı 2): grafik kurulurken BİR KEZ okunur. Öğe başka bir bağlama
   * bağlanamadığı için hız ancak uygulama yeniden açılınca değişir (ayar ipucunda yazıyor). Gözlem
   * (MANUAL_TESTS): aygıt 48 kHz; 44,1 kHz istenince bağlam 44,1 kHz açılıyor.
   */
  constructor(
    private readonly createContext: (opts: ContextOptions) => AudioContextLike = (opts) =>
      new AudioContext(opts),
    private readonly sampleRate: () => number | undefined = () => undefined
  ) {}

  get active(): boolean {
    return this.ctx !== null
  }

  /** Öğeyi grafiğe bağlar (gerekirse grafiği kurar). Aynı öğe ikinci kez bağlanmaz. */
  attach(element: HTMLMediaElement): void {
    if (this.attached.has(element)) return
    const ctx = this.ensureGraph()
    ctx.createMediaElementSource(element).connect(this.hpPreamp!)
    this.attached.add(element)
  }

  /**
   * Kulaklık düzeltmesi profili (`null` = nötr). Grafik yoksa saklanır, kurulunca uygulanır. AutoEq raf
   * filtrelerinin Q'su (0,70 ≈ eğim 1) Web Audio'da yok sayılır: raf eğimi sabittir.
   */
  setHeadphone(profile: HeadphoneProfile | null): void {
    this.headphone = profile
    this.applyHeadphone()
  }

  private applyHeadphone(): void {
    if (!this.ctx) return
    const profile = this.bypass ? null : this.headphone
    this.hpPreamp!.gain.value = profile ? dbToGain(profile.preampDb) : 1
    this.hpFilters.forEach((f, i) => {
      const spec = profile?.filters[i]
      f.type = spec?.type ?? 'peaking'
      f.frequency.value = spec?.hz ?? 1000
      f.Q.value = spec?.q ?? 1
      f.gain.value = spec?.gainDb ?? 0
    })
  }

  /** dB değerleri; `null` = nötr (EQ kapalı). Grafik yoksa bir şey yapmaz. */
  setGains(values: { preamp: number; bands: readonly number[] } | null): void {
    this.gains = values
    this.applyGains()
  }

  /**
   * Karşılaştırma (A/B, 2026-11-30): açıkken kulaklık düzeltmesi ve EQ nötr; kapanınca son değerler aynen
   * döner. Bu sırada gelen değişiklikler saklanır, bırakınca uygulanır.
   */
  setBypass(on: boolean): void {
    this.bypass = on
    this.applyHeadphone()
    this.applyGains()
  }

  private applyGains(): void {
    if (!this.ctx) return
    const values = this.bypass ? null : this.gains
    this.preamp!.gain.value = values ? dbToGain(values.preamp) : 1
    this.bands.forEach((b, i) => (b.gain.value = values ? (values.bands[i] ?? 0) : 0))
  }

  /**
   * Büyük oynatıcı (2026-10-14, "müzikle nabız"): medya öğelerini grafiğe bağlar ki ses düzeyi
   * ölçülebilsin. EQ kapalıysa kazançlar nötr kalır (ses değişmez); öğe bir kez bağlanır.
   */
  startAnalysis(elements: readonly HTMLMediaElement[]): void {
    for (const el of elements) this.attach(el)
    void this.resume().catch(() => {})
  }

  /** Anlık ses düzeyi 0..1 (RMS, müzik için ölçekli); grafik / analizci yoksa 0. */
  level(): number {
    if (!this.analyser) return 0
    this.samples ??= new Uint8Array(this.analyser.fftSize)
    this.analyser.getByteTimeDomainData(this.samples)
    let sum = 0
    for (const v of this.samples) {
      const x = (v - 128) / 128
      sum += x * x
    }
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 2.5)
  }

  /**
   * Ses Laboratuvarı işlemcisini EQ ile son kat arasına bir kez ekler (sonraki çağrılar aynı düğümü
   * döndürür). Grafik yoksa `null`: önce `attach` gerekir.
   */
  useProcessor(
    create: (ctx: AudioContextLike) => Promise<ProcessorNodeLike>
  ): Promise<ProcessorNodeLike> | null {
    const ctx = this.ctx
    const last = this.bands.at(-1)
    const post = this.post
    if (!ctx || !last || !post) return null
    this.processor ??= create(ctx).then(
      (node) => {
        last.disconnect?.(post)
        last.connect(node)
        node.connect(post)
        return node
      },
      (err: unknown) => {
        this.processor = null
        throw err
      }
    )
    return this.processor
  }

  /** Tarayıcı AudioContext'i kullanıcı etkileşimi/çalma öncesi askıda başlatabilir. */
  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume()
  }

  private ensureGraph(): AudioContextLike {
    if (this.ctx) return this.ctx
    const rate = this.sampleRate()
    const ctx = this.createContext(
      rate ? { sampleRate: rate, latencyHint: 'playback' } : { latencyHint: 'playback' }
    )
    const hpPreamp = ctx.createGain()
    let node: AudioNodeLike = hpPreamp
    this.hpFilters = Array.from({ length: MAX_HEADPHONE_FILTERS }, () => {
      const f = ctx.createBiquadFilter()
      f.type = 'peaking'
      f.gain.value = 0
      node.connect(f)
      node = f
      return f
    })
    const preamp = ctx.createGain()
    node.connect(preamp)
    node = preamp
    this.bands = EQ_BANDS_HZ.map((hz) => {
      const band = ctx.createBiquadFilter()
      band.type = 'peaking'
      band.frequency.value = hz
      band.Q.value = BAND_Q
      band.gain.value = 0
      node.connect(band)
      node = band
      return band
    })
    const post = ctx.createGain()
    node.connect(post)
    post.connect(ctx.destination)
    // Yalnızca dinleyen dal: çıkışa bağlanmaz, sesi değiştirmez.
    if (ctx.createAnalyser) {
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      post.connect(analyser)
      this.analyser = analyser
    }
    this.ctx = ctx
    this.hpPreamp = hpPreamp
    this.preamp = preamp
    this.post = post
    this.applyHeadphone()
    this.applyGains()
    return ctx
  }
}

/** Ayarlar + çalan şarkı → uygulanacak dB değerleri (`null` = EQ kapalı). */
export function effectiveGains(
  eq: EqualizerSettings,
  catalogId: string | undefined
): { preamp: number; bands: readonly number[] } | null {
  if (!eq.enabled) return null
  const songPresetId = catalogId ? eq.songPresets[catalogId] : undefined
  const songPreset = songPresetId ? findPreset(eq, songPresetId) : null
  return songPreset ?? { preamp: eq.preamp, bands: eq.bands }
}

export interface EqualizerBinding {
  /** Ayar değişti (SettingsClient.onChange). */
  update(eq: EqualizerSettings): void
  dispose(): void
}

/**
 * Player'a bağlar: çalma başlayınca (EQ açıksa) MusicKit'in medya öğeleri grafiğe eklenir, çalan şarkı
 * değişince şarkıya özel ayar uygulanır. `findMedia`: MusicKit'in <audio> öğeleri.
 */
export function bindEqualizer(
  player: Pick<Player, 'on'>,
  equalizer: Equalizer,
  initial: EqualizerSettings,
  findMedia: () => HTMLMediaElement[] = () => [...document.querySelectorAll('audio')]
): EqualizerBinding {
  let eq = initial
  let catalogId: string | undefined
  let playing = false

  const apply = (): void => {
    const gains = effectiveGains(eq, catalogId)
    // Grafik yalnızca EQ açıkken ve ortada çalan bir öğe varken kurulur.
    if (gains && playing) {
      for (const el of findMedia()) equalizer.attach(el)
      void equalizer.resume().catch(() => {})
    }
    equalizer.setGains(gains)
  }

  const offs = [
    player.on('playbackStateDidChange', ({ state }) => {
      playing = state === 'playing'
      if (playing) apply()
    }),
    player.on('nowPlayingItemDidChange', (now) => {
      catalogId = now?.catalogId
      apply()
    })
  ]
  return {
    update(next) {
      eq = next
      apply()
    },
    dispose() {
      offs.forEach((off) => off())
    }
  }
}
