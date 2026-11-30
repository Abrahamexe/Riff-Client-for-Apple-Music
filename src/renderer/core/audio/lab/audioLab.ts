import { CROSSFEED_LEVELS, type AudioLabSettings, type SampleRateSetting } from '@shared/settings'
import type { Player } from '../../musickit/player'
import type { AudioContextLike, Equalizer, ProcessorNodeLike } from '../equalizer'
import { LAB_PARAMS, LAB_PROCESSOR, type LabParamName } from './names'

// Ses Laboratuvarı bağlantısı (2026-10-30, CHECKPOINT §6.33). EQ ile aynı kurallar:
//  - Hiç açılmadıysa grafik kurulmaz, worklet yüklenmez (ses yolu MusicKit'inkiyle aynı).
//  - İlk açılışta (çalarken) MusicKit'in medya öğeleri grafiğe bağlanır, işlemci EQ'dan sonra eklenir.
//  - Kapatınca işlemci yerinde kalır ama tüm işlemler 0 / kapalı: çıkış girişin birebir kopyası.

/** Ayarlar → işlemci parametreleri (0..1). Kapalıyken hepsi 0: ses aynen geçer. */
export function labParams(lab: AudioLabSettings, trackFlip = 0): Record<LabParamName, number> {
  if (!lab.enabled)
    return { clarity: 0, air: 0, limiter: 0, crossfeed: 0, smartVolume: 0, trackFlip }
  return {
    clarity: lab.clarity / 100,
    air: lab.air / 100,
    // Akıllı ses yükseltebilir: açıkken kırpılma koruması hep çalışır.
    limiter: lab.limiter || lab.smartVolume ? 1 : 0,
    crossfeed: CROSSFEED_LEVELS.indexOf(lab.crossfeed) / 3,
    smartVolume: lab.smartVolume ? 1 : 0,
    trackFlip
  }
}

/** Örnekleme hızı ayarı → Hz; `auto` = aygıtın hızı (`undefined`). */
export function sampleRateHz(setting: SampleRateSetting): number | undefined {
  return setting === 'auto' ? undefined : Number(setting)
}

/** Gerçek işlemci: worklet modülünü yükler (bir kez) ve düğümü kurar. */
export function workletProcessor(moduleUrl: string) {
  return async (ctx: AudioContextLike): Promise<ProcessorNodeLike> => {
    const real = ctx as unknown as BaseAudioContext
    await real.audioWorklet.addModule(moduleUrl)
    return new AudioWorkletNode(real, LAB_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2]
    })
  }
}

export interface AudioLabBinding {
  update(lab: AudioLabSettings): void
  /** Karşılaştırma (A/B): basılıyken EQ, kulaklık düzeltmesi ve tüm işlemler kapalı. */
  setBypass(on: boolean): void
  dispose(): void
}

export function bindAudioLab(
  player: Pick<Player, 'on'>,
  equalizer: Pick<Equalizer, 'attach' | 'resume' | 'useProcessor' | 'setHeadphone' | 'setBypass'>,
  initial: AudioLabSettings,
  createProcessor: (ctx: AudioContextLike) => Promise<ProcessorNodeLike>,
  options: {
    findMedia?: () => HTMLMediaElement[]
    onError?: (err: unknown) => void
  } = {}
): AudioLabBinding {
  const findMedia = options.findMedia ?? (() => [...document.querySelectorAll('audio')])
  let lab = initial
  let playing = false
  let node: ProcessorNodeLike | null = null
  let loading = false
  /** Şarkı değişince 0 ↔ 1 (worklet akıllı ses ölçümünü sıfırlar). */
  let trackFlip = 0
  /** Karşılaştırma (A/B) basılı: işlemci nötr. */
  let bypass = false

  const push = (): void => {
    if (!node) return
    const values = labParams(bypass ? { ...lab, enabled: false } : lab, trackFlip)
    for (const name of LAB_PARAMS) {
      const param = node.parameters.get(name)
      if (param) param.value = values[name]
    }
  }

  const apply = (): void => {
    // Kulaklık düzeltmesi EQ grafiğinde (Biquad'lar); işlemciden bağımsız uygulanır.
    equalizer.setHeadphone(lab.enabled && lab.headphone.enabled ? lab.headphone.profile : null)
    if (lab.enabled && playing && !node && !loading) {
      for (const el of findMedia()) equalizer.attach(el)
      void equalizer.resume().catch(() => {})
      const pending = equalizer.useProcessor(createProcessor)
      if (pending) {
        loading = true
        pending
          .then((n) => {
            node = n
            push()
          })
          .catch((err: unknown) => options.onError?.(err))
          .finally(() => {
            loading = false
          })
      }
    }
    push()
  }

  apply()
  const offs = [
    player.on('playbackStateDidChange', ({ state }) => {
      playing = state === 'playing'
      if (playing) apply()
    }),
    player.on('nowPlayingItemDidChange', () => {
      trackFlip = 1 - trackFlip
      push()
    })
  ]
  return {
    update(next) {
      lab = next
      apply()
    },
    setBypass(on) {
      bypass = on
      equalizer.setBypass(on)
      push()
    },
    dispose() {
      offs.forEach((off) => off())
    }
  }
}
