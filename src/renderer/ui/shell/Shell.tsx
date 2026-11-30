import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocale } from '../hooks/useLocale'
import { edgeMotionFrame, endEdgeMotion, startEdgeMotion } from '../hooks/edgeMotion'
import { MainScrollbar } from './MainScrollbar'
import { animate, AnimatePresence, motion, useMotionValue, useMotionValueEvent } from 'motion/react'
import { createWarmup } from '@core/musickit/warmup'
import { closestBox, flightDelta, takeZoomOrigin, type Box } from './zoomOrigin'
import { useApp, useSettings } from '../context'
import { HomePage } from '../pages/HomePage'
import { AlbumPage } from '../pages/AlbumPage'
import { ArtistPage } from '../pages/ArtistPage'
import { BrowsePage } from '../pages/BrowsePage'
import { CatalogPlaylistPage } from '../pages/CatalogPlaylistPage'
import { RadioPage } from '../pages/RadioPage'
import { SearchPage } from '../pages/SearchPage'
import { SettingsPage } from '../pages/settings/SettingsPage'
import {
  AlbumsPage,
  ArtistsPage,
  PlaylistsPage,
  RecentlyAddedPage
} from '../pages/library/GridPages'
import { PlaylistPage } from '../pages/library/PlaylistPage'
import { SongsPage } from '../pages/library/SongsPage'
import { CompilationsPage, FilteredSongsPage, NamedListPage } from '../pages/library/BrowseByPages'
import { TitleBar } from '../window/TitleBar'
import { computeLayout, PLAYER_NARROW_BELOW, TOP } from './layout'
import { RightPanel } from './RightPanel'
import { EASE_OUT, pageTransition, sidebarPanelMotion } from './motion'
import { PlayerDock } from './PlayerDock'
import { routeKey, RouterProvider, useRouter, type Route } from './router'
import { MainScrollProvider } from './scroll'
import { NavControls } from './NavControls'
import { OverlayProvider } from '../overlays/Overlays'
import { MenuProvider } from '../overlays/itemMenus'
import { SearchBar } from './SearchBar'
import { Notices } from './Notices'
import { NowPlaying } from '../nowplaying/NowPlaying'
import { focusInfo, isPlaybackActive, shortcutAction } from './shortcuts'
import { stepVolume } from '../theme/tweaks'
import { FpsMeter } from './FpsMeter'
import { CoverAccent } from '../components/CoverAccent'
import { Sidebar } from './Sidebar'

// Uygulama kabuğu (2026-11-27, tek tasarım): kenarlara yaslı yüzeyler — üst şerit, sabit kitaplık,
// alt oynatıcı şeridi, sağ panel (bilgi / sözler / Sıradaki; durumu ayarlarda hatırlanır). Dar pencerede
// sağ panel ve kitaplık kendiliğinden kapanır (layout.ts).

function useViewport(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
  useEffect(() => {
    const onResize = (): void => setSize({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return size
}

// `memo`: kabuk yeniden çizildiğinde (menü, sağ panel, oynatıcı aç/kapa) açık sayfa baştan çizilmez
// (1204 şarkılık listede tıklama karesini uzatıyordu). `route` nesnesi gezinmede değişir.
const Page = memo(function Page({ route }: { route: Route }) {
  switch (route.name) {
    case 'home':
      return <HomePage />
    case 'browse':
      return <BrowsePage />
    case 'radio':
      return <RadioPage />
    case 'search':
      return <SearchPage term={route.term} />
    case 'settings':
      return <SettingsPage />
    case 'songs':
      return <SongsPage />
    case 'genres':
    case 'composers':
      return <NamedListPage kind={route.name} />
    case 'genre':
      return <FilteredSongsPage filter={{ genre: route.genre }} />
    case 'composer':
      return <FilteredSongsPage filter={{ composer: route.composer }} />
    case 'compilations':
      return <CompilationsPage />
    case 'albums':
      return <AlbumsPage />
    case 'artists':
      return <ArtistsPage />
    case 'recentlyAdded':
      return <RecentlyAddedPage />
    case 'playlists':
      return <PlaylistsPage />
    case 'playlist':
      // Katalog playlist'i (`pl.…`, ör. "Sana Özel Listeler"): Apple'dan (B5).
      if (!route.id.startsWith('p.')) {
        return (
          <CatalogPlaylistPage id={route.id} title={route.title} artworkUrl={route.artworkUrl} />
        )
      }
      return (
        <PlaylistPage
          id={route.id}
          title={route.title}
          artworkUrl={route.artworkUrl}
          {...(route.description ? { description: route.description } : {})}
        />
      )
    case 'album':
      return <AlbumPage id={route.id} title={route.title} artworkUrl={route.artworkUrl} />
    case 'artist':
      return <ArtistPage id={route.id} title={route.title} />
  }
})

/**
 * Çalma bağlantısını ısıtma (`core/musickit/warmup.ts`, `main/playbackWarmup.ts`): açılışta, pencere
 * öne gelince ve pencerede herhangi bir etkinlikte (fare, tuş, tekerlek; en fazla 20 sn'de bir) Apple'ın
 * çalma sunucularına ön bağlantı. Ölçüm: yalnızca şarkı üzerine gelince ısıtmak yetmiyordu (yavaş DNS
 * 2–6 sn; üzerine gelme → tıklama ~1,5 sn). Zamanlayıcı yok: kullanıcı etkinken bağlantı sıcak kalır.
 */
function usePlaybackWarmup(enabled: boolean): void {
  useEffect(() => {
    // İnce ayar: kapatılabilir (ön bağlantı yok; ilk çalma yavaş DNS'te gecikebilir).
    if (!enabled) return
    const warm = createWarmup()
    warm()
    const onActivity = (): void => void warm()
    const events = ['pointermove', 'keydown', 'wheel', 'focus'] as const
    for (const name of events) window.addEventListener(name, onActivity, { passive: true })
    return () => {
      for (const name of events) window.removeEventListener(name, onActivity)
    }
  }, [enabled])
}

/** İleri gidişte yerinde açılıp içeriği art arda belirenler (`.page--rise`). */
const RISE_ROUTES: ReadonlySet<Route['name']> = new Set(['album', 'playlist', 'artist'])
/** Başlık kapağı: açılışta uçuşun hedefi, dönüşte kalkış yeri (albüm / playlist). */
const HEADER_ART = '.collection-header__art'
/** Dizilme bitince sınıf kalkar: sonradan çizilen satırlar (kaydırınca) yeniden belirmesin. */
const RISE_MS = 1_200

interface ZoomCustom {
  /** İleri gidişte albüm / liste / sanatçı: sayfa yerinde, içerik art arda belirir. */
  rise: boolean
  /** Kapak uçuşu: açılışta karttan başlığa, dönüşte başlıktan karta. */
  flight: ZoomFlightSpec | null
}

interface ZoomFlightSpec {
  id: number
  src: string
  from: Box
  mode: 'open' | 'close'
  /** Dönüşte karttaki kutu; açılışta `null` (başlık kapağı uçuş başlarken ölçülür). */
  to: Box | null
}

/**
 * 2026-11-30 (geliştirici seçimi "kapak uçar, sayfa dizilir"): yaysız, hızlı başlayıp sakin biten tek
 * eğri. Eski arayüzün 0,55 sn'lik sayfa büyütmesinin yerine yalnızca kapak hareket eder.
 */
const FLIGHT = { type: 'tween', duration: 0.3, ease: EASE_OUT } as const
const NO_ZOOM: ZoomCustom = { rise: false, flight: null }

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, width: r.width, height: r.height }
}

/**
 * Sayfa geçişleri (`zoomOrigin.ts`): ileri gidişte albüm / liste / sanatçı sayfası yerinde açılır,
 * içerik art arda belirir; karttan gelindiyse kapağın kopyası karttan başlıktaki yerine uçar. Kart kutusu
 * sayfa anahtarıyla saklanır, geri dönüşte başlık kapağı aynı karta uçar.
 */
function useZoomPages(
  key: string,
  route: Route,
  direction: 'forward' | 'back',
  mainEl: HTMLElement | null
) {
  const cards = useRef(new Map<string, Box>())
  const flights = useRef(0)
  const last = useRef<{ key: string; custom: ZoomCustom }>({ key, custom: NO_ZOOM })
  if (last.current.key !== key) {
    const leavingKey = last.current.key
    let custom: ZoomCustom = NO_ZOOM
    const origin = takeZoomOrigin()
    if (direction === 'forward' && RISE_ROUTES.has(route.name)) {
      if (origin) cards.current.set(key, origin.box)
      // Sanatçının başlığında kapak yok (geniş fotoğraf): yalnızca dizilir.
      const src = route.name !== 'artist' ? origin?.src : null
      custom = {
        rise: true,
        flight:
          origin && src
            ? { id: ++flights.current, src, from: origin.box, mode: 'open', to: null }
            : null
      }
    } else if (direction === 'back') {
      const card = cards.current.get(leavingKey)
      cards.current.delete(leavingKey)
      // Geliştirici geri bildirimi (2026-10-15): başlık kapağı (şu anki yerinden) karta uçar, sayfa söner.
      const pages = mainEl?.querySelectorAll('.page-stack > .page')
      const leaving = pages?.[pages.length - 1]
      const art = leaving?.querySelector(HEADER_ART)
      const src = art?.querySelector('img')?.currentSrc
      const from = art ? boxOf(art) : null
      if (card && src && from && from.width > 0) {
        leaving?.setAttribute('data-zoom-leaving', '')
        custom = {
          rise: false,
          flight: { id: ++flights.current, src, from, mode: 'close', to: card }
        }
      }
    }
    last.current = { key, custom }
  }
  return { custom: last.current.custom, variants: ZOOM_VARIANTS }
}

const ZOOM_VARIANTS = {
  // Dizilen sayfa hemen opak; öğeleri CSS ile belirir (`.page--rise`).
  enter: (c: ZoomCustom) => (c.rise ? { opacity: 1, y: 0 } : pageTransition.initial),
  shown: (c: ZoomCustom) => (c.rise ? { opacity: 1, y: 0 } : pageTransition.animate),
  // Giden sayfa, gelen sayfa dizilirken ya da kapak karta uçarken hızla söner (üst üste binmesin).
  leave: (c: ZoomCustom) =>
    c.rise || c.flight
      ? ({ opacity: 0, transition: { duration: 0.12, ease: 'easeOut' } } as const)
      : pageTransition.exit
}

/**
 * Kapağın kopyası uçar (`ZoomCustom.flight`). Açılışta hedef yeni sayfanın başlık kapağıdır; dönüşte
 * dönülen sayfadaki kart kapağı. Hedef uçuş bitene kadar gizlenir (iki kapak görünmesin). Hareket
 * azaltmada Motion dönüşümü atlar, kopya hemen kalkar.
 */
function ZoomFlight({ spec, mainEl }: { spec: ZoomFlightSpec; mainEl: HTMLElement | null }) {
  const [to, setTo] = useState<Box | null>(spec.to)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (done) return
    // Hedef birkaç kare içinde çizilebilir (geliştirici 2026-10-15: "eski yeri boş olsun"): bulunana
    // kadar aranır; çıkan sayfa (`data-zoom-leaving`) atlanır.
    let target: HTMLElement | null = null
    let frame = 0
    let tries = 0
    const find = (): void => {
      const pages = mainEl
        ? [...mainEl.querySelectorAll<HTMLElement>('.page-stack > .page:not([data-zoom-leaving])')]
        : []
      if (spec.mode === 'open') {
        const art = pages[pages.length - 1]?.querySelector<HTMLElement>(HEADER_ART) ?? null
        const box = art ? boxOf(art) : null
        if (art && box && box.width > 0) {
          target = art
          setTo(box)
        }
      } else if (spec.to) {
        const arts = pages.flatMap((p) => [...p.querySelectorAll<HTMLElement>('.artwork')])
        target = closestBox(
          spec.to,
          arts.map((item) => ({ item, box: boxOf(item) }))
        )
      }
      if (target) target.style.visibility = 'hidden'
      else if (++tries < 30) frame = requestAnimationFrame(find)
      else if (spec.mode === 'open') setDone(true)
    }
    find()
    return () => {
      cancelAnimationFrame(frame)
      if (target) target.style.visibility = ''
    }
  }, [spec, mainEl, done])
  if (done) return null
  const { from } = spec
  return (
    <motion.div
      className="zoom-flight"
      aria-hidden="true"
      style={{
        left: from.x,
        top: from.y,
        width: from.width,
        height: from.height,
        transformOrigin: '0 0'
      }}
      initial={{ x: 0, y: 0, scale: 1 }}
      animate={to ? flightDelta(from, to) : { x: 0, y: 0, scale: 1 }}
      transition={FLIGHT}
      onAnimationComplete={() => {
        if (to) setDone(true)
      }}
    >
      <img src={spec.src} alt="" draggable={false} />
    </motion.div>
  )
}

/** Klavye kısayolları (§3.3, `shortcuts.ts`): yalnızca çalma; başka bir bileşen tuşu işlediyse yok sayılır. */
function useKeyboardShortcuts(): void {
  const app = useApp()
  // İnce ayar: ses adımı (%); dinleyici yeniden kurulmasın diye ref.
  const volumeStep = useRef(5)
  volumeStep.current = useSettings()?.tweaks.volumeStep ?? 5
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || !app.hasPlayer) return
      const action = shortcutAction(e, focusInfo(document.activeElement))
      if (!action) return
      e.preventDefault()
      const player = app.player
      const ignore = (): void => {}
      switch (action) {
        case 'playPause':
          void (isPlaybackActive(player.snapshot().state) ? player.pause() : player.play()).catch(
            ignore
          )
          break
        case 'next':
          void player.next().catch(ignore)
          break
        case 'previous':
          void player.previous().catch(ignore)
          break
        case 'volumeUp':
        case 'volumeDown': {
          const up = action === 'volumeUp'
          player.setVolume(stepVolume(player.snapshot().volume, volumeStep.current, up))
          break
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [app])
}

function ShellBody() {
  useKeyboardShortcuts()
  const app = useApp()
  const settings = useSettings()
  const viewport = useViewport()
  usePlaybackWarmup(settings?.tweaks.playbackWarmup ?? true)
  const { route, restoreScroll, direction } = useRouter()
  const [mainEl, setMainEl] = useState<HTMLElement | null>(null)
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false)
  const rightPanel = settings?.appearance.rightPanel ?? 'none'

  const layout = computeLayout(viewport, { rightOpen: rightPanel !== 'none' })
  const { effective } = layout
  const setRightPanel = (panel: typeof rightPanel): void => {
    void app.settings.update({ appearance: { rightPanel: panel } }).catch(() => {})
  }
  // Pencere daralınca panel kendiliğinden kapanır; düğmeye basılırsa yeniden açılmaya çalışılmaz.
  const shownPanel = effective.rightOpen ? rightPanel : 'none'
  // Arama çubuğu, açık menü ve sağ panel dışındaki görünür alanın ortasında.
  const visibleLeft = layout.sidebar ? layout.sidebar.x + layout.sidebar.width : 0
  const visibleWidth = viewport.width - visibleLeft - layout.main.right
  // Geri / ev düğmeleri üst şeridin solunda; arama görünür alanın ortasında (2026-11-27), dar
  // pencerede düğmelerin üstüne binmez.
  const navLeft = visibleLeft + 20
  const searchLeft = Math.max(navLeft + 92, visibleLeft + visibleWidth / 2 - 210)

  // Yeni sayfa en üstten; geri dönülen sayfa bırakıldığı yerden (B4).
  const key = routeKey(route)
  const zoom = useZoomPages(key, route, direction, mainEl)
  // Dizilme sınıfı yeni sayfada RISE_MS kadar kalır (sonra kaydırmayla çizilen satırlar belirmesin).
  // Her geçiş yeni bir `custom` nesnesi: aynı sayfaya yeniden gidilince de dizilir.
  const [riseDone, setRiseDone] = useState<object | null>(null)
  const zoomCustom = zoom.custom
  useEffect(() => {
    if (!zoomCustom.rise) return
    const t = window.setTimeout(() => setRiseDone(zoomCustom), RISE_MS)
    return () => window.clearTimeout(t)
  }, [zoomCustom])
  const rising = zoomCustom.rise && riseDone !== zoomCustom
  useLayoutEffect(() => {
    if (mainEl) mainEl.scrollTop = restoreScroll
  }, [key, mainEl, restoreScroll])

  // Ana ekranın kenarları panellerle birlikte (2026-11-23, geliştirici: "panel önce sayfanın üstüne
  // biniyor, sonra arka sayfa aniden kayıyor" → "hâlâ smooth değil"). Kenarlar panelle aynı yayla, kare
  // kare değişir (React yeniden çizilmez: motion değerleri doğrudan stile yazılır). Yalnızca panel açılıp
  // kapanınca yay; pencere boyutu değişince kenarlar aynı işlemde atlar.
  const mainLeft = useMotionValue(layout.main.left)
  const mainRight = useMotionValue(layout.main.right)
  const pageWidth = useMotionValue(0)
  const horizontalPadding = layout.mainPadding.left + layout.mainPadding.right
  const sizeRef = useRef({ width: viewport.width, padding: horizontalPadding })
  sizeRef.current = { width: viewport.width, padding: horizontalPadding }
  const updatePageWidth = useCallback((): void => {
    const { width, padding } = sizeRef.current
    pageWidth.set(Math.max(320, width - mainLeft.get() - mainRight.get() - padding))
  }, [mainLeft, mainRight, pageWidth])
  useMotionValueEvent(mainLeft, 'change', updatePageWidth)
  useMotionValueEvent(mainRight, 'change', updatePageWidth)
  const panelKey = `${layout.sidebar !== null}|${layout.right !== null}`
  const lastPanelKey = useRef(panelKey)
  useLayoutEffect(() => {
    const springing = lastPanelKey.current !== panelKey
    lastPanelKey.current = panelKey
    if (!springing) {
      mainLeft.jump(layout.main.left)
      mainRight.jump(layout.main.right)
      updatePageWidth()
      return
    }
    // Tek ilerleme değeri (0 → 1, panelle aynı yay): kenarlar ve raf kartları aynı karede ilerler.
    const [fromL, fromR] = [mainLeft.get(), mainRight.get()]
    const [toL, toR] = [layout.main.left, layout.main.right]
    const { width, padding } = sizeRef.current
    const widthOf = (l: number, r: number): number => Math.max(320, width - l - r - padding)
    startEdgeMotion(widthOf(toL, toR) - widthOf(fromL, fromR))
    const run = animate(0, 1, {
      ...sidebarPanelMotion.animate.transition,
      onUpdate: (p) => {
        mainLeft.set(fromL + (toL - fromL) * p)
        mainRight.set(fromR + (toR - fromR) * p)
        edgeMotionFrame(p)
      }
    })
    let live = true
    void run.then(() => {
      if (!live) return
      mainLeft.set(toL)
      mainRight.set(toR)
      endEdgeMotion()
    })
    return () => {
      live = false
      run.stop()
      endEdgeMotion()
    }
  }, [
    panelKey,
    layout.main.left,
    layout.main.right,
    viewport.width,
    mainLeft,
    mainRight,
    updatePageWidth
  ])

  return (
    <MainScrollProvider element={mainEl}>
      <motion.main
        ref={setMainEl}
        className="main"
        style={{
          left: mainLeft,
          right: mainRight,
          paddingLeft: layout.mainPadding.left,
          paddingRight: layout.mainPadding.right,
          paddingTop: layout.mainPadding.top,
          paddingBottom: layout.mainPadding.bottom
        }}
      >
        {/* Albüm / liste / sanatçı: sayfa yerinde açılır, içerik dizilir; kapak karttan uçar (useZoomPages). */}
        {/* Sayfalar aynı ızgara hücresinde üst üste: çıkan sayfa yeni sayfayı aşağı itmez (B4). */}
        {/* Genişlik panellerle birlikte kare kare (yukarıdaki `pageWidth`). */}
        <motion.div className="page-stack" style={{ width: pageWidth }}>
          <AnimatePresence initial={false} custom={zoom.custom}>
            <motion.div
              key={key}
              className={rising ? 'page page--rise' : 'page'}
              custom={zoom.custom}
              variants={zoom.variants}
              initial="enter"
              animate="shown"
              exit="leave"
            >
              <Page route={route} />
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </motion.main>
      <MainScrollbar
        element={mainEl}
        paddingTop={layout.mainPadding.top}
        paddingBottom={layout.mainPadding.bottom}
      />
      {zoom.custom.flight ? (
        <ZoomFlight key={zoom.custom.flight.id} spec={zoom.custom.flight} mainEl={mainEl} />
      ) : null}
      <div className="obs-topbar" aria-hidden="true" style={{ left: visibleLeft, height: TOP }} />
      <TitleBar />
      <CoverAccent />
      <NavControls
        left={navLeft}
        top={12}
        onHome={() => {
          // 2026-11-23 (geliştirici): Ana Sayfa tuşu sağ paneli kapatır (kitaplık sabit).
          if (rightPanel !== 'none') setRightPanel('none')
        }}
      />
      <SearchBar centerX={searchLeft} />
      {settings?.tweaks.fpsMeter ? <FpsMeter /> : null}
      <Notices centerX={searchLeft + 210} />
      {layout.sidebar && <Sidebar rect={layout.sidebar} />}
      <AnimatePresence>
        {layout.right && shownPanel !== 'none' && (
          <RightPanel key="right" rect={layout.right} mode={shownPanel} />
        )}
      </AnimatePresence>
      <PlayerDock
        rect={layout.player}
        narrow={viewport.width < PLAYER_NARROW_BELOW}
        rightPanel={shownPanel}
        onRightPanel={setRightPanel}
        nowPlayingOpen={nowPlayingOpen}
        onOpenNowPlaying={() => setNowPlayingOpen(true)}
      />
      <AnimatePresence>
        {nowPlayingOpen && <NowPlaying key="np" onClose={() => setNowPlayingOpen(false)} />}
      </AnimatePresence>
    </MainScrollProvider>
  )
}

export function Shell() {
  // Dil değişince arayüz metinleri yeniden kurulur; sayfa (router) ve oynatma korunur.
  const locale = useLocale()
  return (
    <RouterProvider>
      <OverlayProvider>
        <MenuProvider>
          <ShellBody key={locale} />
        </MenuProvider>
      </OverlayProvider>
    </RouterProvider>
  )
}
