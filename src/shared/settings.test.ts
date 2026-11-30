import { describe, expect, it } from 'vitest'
import { en } from './i18n/en'
import { tr } from './i18n/tr'
import {
  BUILTIN_EQ_PRESETS,
  defaultSettings,
  EQ_BANDS_HZ,
  EQ_MAX_DB,
  EqPresetSchema,
  findPreset,
  FLAT_PRESET_ID,
  isBuiltinPresetId,
  migrateSettings,
  SettingsPatchSchema
} from './settings'

describe('yerleşik EQ hazır ayarları (PLAN_v5 P1)', () => {
  it('kimlikler benzersiz, şemaya uygun; "Düz" ilk ve sıfır', () => {
    const ids = BUILTIN_EQ_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(BUILTIN_EQ_PRESETS[0]).toMatchObject({ id: FLAT_PRESET_ID, preamp: 0 })
    expect(BUILTIN_EQ_PRESETS[0]!.bands.every((b) => b === 0)).toBe(true)
    for (const p of BUILTIN_EQ_PRESETS) {
      const { id, preamp, bands } = p
      expect(EqPresetSchema.safeParse({ id, name: 'x', preamp, bands }).success, p.id).toBe(true)
    }
  })

  it.each(BUILTIN_EQ_PRESETS.map((p) => [p.id, p] as const))(
    '%s: 31 bant, sınır içinde, kırpma payı (en yüksek bant + preamp ≤ 0 dB)',
    (_id, p) => {
      expect(p.bands).toHaveLength(EQ_BANDS_HZ.length)
      for (const v of [p.preamp, ...p.bands]) expect(Math.abs(v)).toBeLessThanOrEqual(EQ_MAX_DB)
      expect(Math.max(...p.bands) + p.preamp).toBeLessThanOrEqual(0)
    }
  )

  it('görünen adlar i18n’de (tr ve en); veri içinde metin yok', () => {
    for (const p of BUILTIN_EQ_PRESETS) {
      expect(tr[p.nameKey], p.id).toBeTruthy()
      expect(en[p.nameKey], p.id).toBeTruthy()
      expect(p).not.toHaveProperty('name')
    }
  })

  it('findPreset: yerleşik ve kullanıcının ayarı; bilinmeyen → null', () => {
    const eq = {
      ...defaultSettings().equalizer,
      customPresets: [{ id: 'benim', name: 'Benim', preamp: -1, bands: Array(31).fill(1) }]
    }
    expect(findPreset(eq, 'bass-boost')).toMatchObject({ preamp: -6 })
    expect(findPreset(eq, 'benim')).toMatchObject({ preamp: -1 })
    expect(findPreset(eq, 'yok')).toBeNull()
    expect(isBuiltinPresetId('vocal')).toBe(true)
    expect(isBuiltinPresetId('benim')).toBe(false)
  })
})

describe('dil tercihi (2026-10-19)', () => {
  it('eski kayıtta dil yok: `system` eklenir, dinleme geçmişi ayarı korunur', () => {
    const { settings } = migrateSettings({
      ...defaultSettings(),
      general: { useListeningHistory: false }
    })
    expect(settings.general).toEqual({ useListeningHistory: false, language: 'system' })
  })

  it('geçersiz dil varsayılana döner; yama yalnızca system / tr / en kabul eder', () => {
    const { settings } = migrateSettings({
      ...defaultSettings(),
      general: { useListeningHistory: true, language: 'de' }
    })
    expect(settings.general.language).toBe('system')
    expect(SettingsPatchSchema.safeParse({ general: { language: 'en' } }).success).toBe(true)
    expect(SettingsPatchSchema.safeParse({ general: { language: 'de' } }).success).toBe(false)
  })
})

describe('tek tasarım (2026-11-27)', () => {
  it('eski kayıttaki tasarım / saydamlık / cam / nabız alanları atılır, diğerleri korunur', () => {
    const { settings, repaired } = migrateSettings({
      ...defaultSettings(),
      appearance: { theme: 'dark', design: 'classic', transparency: 30, rightPanel: 'lyrics' },
      tweaks: { ...defaultSettings().tweaks, glassBlur: false, pulseStrength: 40, volumeStep: 7 }
    })
    expect(settings.appearance).toEqual({ theme: 'dark', rightPanel: 'lyrics' })
    expect(settings.tweaks).not.toHaveProperty('glassBlur')
    expect(settings.tweaks).not.toHaveProperty('pulseStrength')
    expect(settings.tweaks.volumeStep).toBe(7)
    expect(repaired).toBe(true)
    expect(SettingsPatchSchema.safeParse({ appearance: { design: 'observatory' } }).success).toBe(
      false
    )
  })
})

describe('ince ayar bölümü (2026-10-14)', () => {
  it('eski kayıtta bölüm yok: varsayılanlar eklenir, diğer ayarlar korunur', () => {
    const old = { ...defaultSettings(), general: { useListeningHistory: false } } as Record<
      string,
      unknown
    >
    delete old.tweaks
    const { settings } = migrateSettings(old)
    expect(settings.tweaks).toEqual(defaultSettings().tweaks)
    expect(settings.general.useListeningHistory).toBe(false)
  })

  it('sınır dışı alan tek başına varsayılana döner; yama da sınırla doğrulanır', () => {
    const raw = {
      ...defaultSettings(),
      tweaks: { ...defaultSettings().tweaks, volumeStep: 99, seekStep: 10 }
    }
    const { settings, repaired } = migrateSettings(raw)
    expect(repaired).toBe(true)
    expect(settings.tweaks.volumeStep).toBe(5)
    expect(settings.tweaks.seekStep).toBe(10)
    expect(SettingsPatchSchema.safeParse({ tweaks: { lyricsOffsetMs: 5000 } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ tweaks: { lyricsOffsetMs: -250 } }).success).toBe(true)
  })
})

describe('Ses Laboratuvarı bölümü (2026-10-30)', () => {
  it('varsayılan kapalı; eski kayıtta bölüm yok: varsayılanlar eklenir, EQ korunur', () => {
    expect(defaultSettings().audioLab.enabled).toBe(false)
    const old = {
      ...defaultSettings(),
      equalizer: { ...defaultSettings().equalizer, enabled: true }
    } as Record<string, unknown>
    delete old.audioLab
    const { settings } = migrateSettings(old)
    expect(settings.audioLab).toEqual(defaultSettings().audioLab)
    expect(settings.equalizer.enabled).toBe(true)
  })

  it('yüzdeler 0–100 tamsayı; sınır dışı alan tek başına varsayılana döner', () => {
    const raw = {
      ...defaultSettings(),
      audioLab: { enabled: true, clarity: 150, air: 40, limiter: false }
    }
    const { settings } = migrateSettings(raw)
    expect(settings.audioLab).toMatchObject({ enabled: true, clarity: 35, air: 40, limiter: false })
    expect(SettingsPatchSchema.safeParse({ audioLab: { air: 101 } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ audioLab: { air: 12.5 } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ audioLab: { enabled: true, air: 0 } }).success).toBe(
      true
    )
  })
})

describe('EQ 10 → 31 bant göçü (ayar sürümü 2, 2026-11-30)', () => {
  const legacy = [6, 5, 4, 2, 0, 0, 0, 0, 0, 0]
  it('genel eğri, kendi hazır ayarları ve şarkı eşlemeleri korunur', () => {
    const { settings } = migrateSettings({
      version: 1,
      equalizer: {
        enabled: true,
        preamp: -3,
        bands: legacy,
        presetId: null,
        customPresets: [{ id: 'mine', name: 'X', preamp: 0, bands: legacy }],
        songPresets: { '123': 'mine' }
      }
    })
    expect(settings.version).toBe(2)
    expect(settings.equalizer.enabled).toBe(true)
    expect(settings.equalizer.preamp).toBe(-3)
    expect(settings.equalizer.bands).toHaveLength(31)
    expect(settings.equalizer.bands[0]).toBe(6)
    expect(settings.equalizer.customPresets[0]!.bands).toHaveLength(31)
    expect(settings.equalizer.songPresets['123']).toBe('mine')
  })

  it('yerleşik hazır ayarlar 31 bant; eski 10 bantlık yazımla aynı eğri', () => {
    expect(findPreset(defaultSettings().equalizer, 'bass-boost')!.bands.slice(0, 3)).toEqual([
      6, 6, 6
    ])
    for (const p of BUILTIN_EQ_PRESETS) expect(p.bands).toHaveLength(31)
  })
})

describe('Ses Laboratuvarı 2 ayarları (2026-11-30)', () => {
  const profile = {
    name: 'Sony WH-1000XM5',
    preampDb: -6.2,
    filters: [{ type: 'peaking', hz: 2448, gainDb: 6.9, q: 2.46 }]
  }

  it('varsayılanlar kapalı; eski kayıtta yeni alanlar varsayılanla gelir', () => {
    const lab = defaultSettings().audioLab
    expect(lab.headphone).toEqual({ enabled: false, profile: null })
    expect(lab.crossfeed).toBe('off')
    expect(lab.smartVolume).toBe(false)
    expect(lab.sampleRate).toBe('auto')
    const { settings } = migrateSettings({
      version: 2,
      audioLab: { enabled: true, clarity: 10, air: 20, limiter: true }
    })
    expect(settings.audioLab).toMatchObject({ enabled: true, clarity: 10, crossfeed: 'off' })
    expect(settings.audioLab.headphone.profile).toBeNull()
  })

  it('kulaklık profili şemadan geçer; geçersiz profil yaması reddedilir', () => {
    expect(
      SettingsPatchSchema.safeParse({ audioLab: { headphone: { enabled: true, profile } } }).success
    ).toBe(true)
    const bad = { ...profile, filters: [{ type: 'peaking', hz: 5, gainDb: 1, q: 1 }] }
    expect(
      SettingsPatchSchema.safeParse({ audioLab: { headphone: { enabled: true, profile: bad } } })
        .success
    ).toBe(false)
    expect(SettingsPatchSchema.safeParse({ audioLab: { crossfeed: 'huge' } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ audioLab: { sampleRate: '96000' } }).success).toBe(false)
  })
})
