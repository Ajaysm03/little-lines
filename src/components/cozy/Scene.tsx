import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { SCENE_H, SCENE_W, sceneBackground, sceneUrl, type SceneName, type Season } from '../../content/scenes'
import { usePrefs } from '../../state/prefs-store'
import { cn } from '../ui'

export type SceneLayout = 'scene' | 'band'

interface SceneInfo {
  layout: SceneLayout
  /** Picture pixels (1366×1024 design space) to screen pixels. */
  scale: number
  /** The part of the picture on screen, in design pixels (the band shows its own crop). */
  view: { x0: number; y0: number; x1: number; y1: number }
}

const FULL_VIEW = { x0: 0, y0: 0, x1: SCENE_W, y1: SCENE_H }
const SceneContext = createContext<SceneInfo>({ layout: 'scene', scale: 1, view: FULL_VIEW })

function visible(box: ReturnType<typeof coverBox>, w: number, h: number) {
  return { x0: -box.left / box.scale, y0: -box.top / box.scale, x1: (w - box.left) / box.scale, y1: (h - box.top) / box.scale }
}

/** Whether the current screen shows the full scene or the phone picture band, and the picture scale. */
export function useSceneLayout(): SceneInfo {
  return useContext(SceneContext)
}

/** Phones held upright get the picture band; everything else gets the full scene. */
export function layoutFor(width: number, height: number): SceneLayout {
  return width < 768 && height > width ? 'band' : 'scene'
}

/** The 4:3 picture box that covers a w×h area (centered, cropped on the long side). */
export function coverBox(w: number, h: number) {
  const sw = Math.max(w, (h * SCENE_W) / SCENE_H)
  const sh = (sw * SCENE_H) / SCENE_W
  return { left: (w - sw) / 2, top: (h - sh) / 2, width: sw, height: sh, scale: sw / SCENE_W }
}

/** Measures the scene's root. A callback ref, so it re-attaches when the layout swaps the root element. */
function useSize<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null)
  const [size, setSize] = useState(() => ({
    w: typeof window === 'undefined' ? SCENE_W : window.innerWidth,
    h: typeof window === 'undefined' ? SCENE_H : window.innerHeight,
  }))
  useLayoutEffect(() => {
    if (!el) return
    const read = () => {
      const next = { w: el.clientWidth || window.innerWidth, h: el.clientHeight || window.innerHeight }
      setSize((s) => (s.w === next.w && s.h === next.h ? s : next))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    window.addEventListener('resize', read)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', read)
    }
  }, [el])
  return [setEl, size] as const
}

/**
 * CSS background for a scene: the sharp 2000 px picture on big screens, layered over the 1200 px copy,
 * which is always in the offline cache, so the screen still has its picture offline.
 */
function pickSrc(scene: SceneName, season: Season | null | undefined, boxWidth: number) {
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return sceneBackground(scene, season, boxWidth * dpr <= 1300)
}

/** The 4:3 picture box that fits inside a w×h area (centered, letterboxed on the long side). */
export function containBox(w: number, h: number) {
  const scale = Math.min(w / SCENE_W, h / SCENE_H)
  const width = SCENE_W * scale
  const height = SCENE_H * scale
  return { left: (w - width) / 2, top: (h - height) / 2, width, height, scale }
}

/** A rectangle in design pixels. */
export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

/**
 * The picture box for a screen that must keep `keep` (its pins, in design pixels) in view: zoomed as far
 * toward covering the w×h area as that allows, never less than the whole picture fitting. One axis is
 * always filled; when the other can't be without cutting a pin off, the picture is centered on it.
 */
export function fillBox(w: number, h: number, keep: Rect) {
  const cover = Math.max(w / SCENE_W, h / SCENE_H)
  const contain = Math.min(w / SCENE_W, h / SCENE_H)
  const kw = Math.max(1, keep.x1 - keep.x0)
  const kh = Math.max(1, keep.y1 - keep.y0)
  const scale = Math.max(contain, Math.min(cover, w / kw, h / kh))
  const place = (view: number, size: number, k0: number, k1: number) => {
    let at = (view - size) / 2
    if (size >= view) {
      // Fill the screen, then slide (staying filled) so the pins stay on it: k0 not past the start
      // edge, k1 not past the end edge.
      at = Math.min(0, Math.max(view - size, at))
      at = Math.max(at, -k0 * scale)
      at = Math.min(at, view - k1 * scale)
    }
    return at
  }
  let width = SCENE_W * scale
  let height = SCENE_H * scale
  let left = place(w, width, keep.x0, keep.x1)
  let top = place(h, height, keep.y0, keep.y1)
  // A sliver under 2 px (1366×1024 isn't exactly 4:3) is covered by stretching the picture that hair.
  if (width < w && w - width < 2) [left, width] = [0, w]
  if (height < h && h - height < 2) [top, height] = [0, h]
  return { left, top, width, height, scale }
}

const KEEP_MARGIN = 20
const DOCK_GAP = 12
const WHOLE: Rect = { x0: 0, y0: 0, x1: SCENE_W, y1: SCENE_H }

/**
 * The box around the screen's content pins (design pixels), measured after every render. Pins docked to
 * the screen's top or bottom edge (tab bar, back buttons, titles) don't count: they follow the edge.
 */
function usePinBounds() {
  const ref = useRef<HTMLDivElement>(null)
  const [keep, setKeep] = useState<Rect>(WHOLE)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // Layout offsets, in design pixels: they don't change with the zoom (or the docked shift, a CSS
    // translate), so measuring can't feed back into the zoom it decides.
    const content: Rect[] = []
    const docked: Rect[] = []
    for (const pin of Array.from(el.querySelectorAll<HTMLElement>('[data-scene-pin]'))) {
      if (!pin.offsetWidth && !pin.offsetHeight) continue
      let x = 0
      let y = 0
      for (let n: HTMLElement | null = pin; n && n !== el; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft
        y += n.offsetTop
      }
      const box = { x0: x, y0: y, x1: x + pin.offsetWidth, y1: y + pin.offsetHeight }
      // Pins that peek in from the bottom edge (the tab bar) only need their top part on screen.
      const peek = Number(pin.dataset.scenePeek)
      if (peek) box.y1 = Math.min(box.y1, box.y0 + peek)
      ;(pin.dataset.sceneDock ? docked : content).push(box)
    }
    let next: Rect = WHOLE
    if (content.length) {
      next = {
        x0: Math.max(0, Math.round(Math.min(...content.map((b) => b.x0), ...docked.map((b) => b.x0)) - KEEP_MARGIN)),
        y0: Math.max(0, Math.round(Math.min(...content.map((b) => b.y0)) - KEEP_MARGIN)),
        x1: Math.min(SCENE_W, Math.round(Math.max(...content.map((b) => b.x1), ...docked.map((b) => b.x1)) + KEEP_MARGIN)),
        y1: Math.min(SCENE_H, Math.round(Math.max(...content.map((b) => b.y1)) + KEEP_MARGIN)),
      }
      // A docked pin moves down by as much as the picture's top is cropped; it must not reach the content
      // below it, so that limits the crop.
      for (const d of docked) {
        for (const c of content) {
          if (c.x1 <= d.x0 || c.x0 >= d.x1 || c.y0 < d.y1) continue
          next.y0 = Math.max(0, Math.min(next.y0, Math.floor(c.y0 - d.y1 - DOCK_GAP)))
        }
      }
    }
    setKeep((k) => (k.x0 === next.x0 && k.y0 === next.y0 && k.x1 === next.x1 && k.y1 === next.y1 ? k : next))
  })
  return [ref, keep] as const
}

type Edge = 'left' | 'right' | 'top' | 'bottom'
const BANDS = 12
const edgeCache = new Map<string, Record<Edge, string>>()

/**
 * Each edge of a picture as a CSS gradient of its own colors (sky at the top of a side edge, snow lower
 * down...), read once from the small copy of the picture.
 */
function useEdgeColors(url: string): Record<Edge, string> | null {
  const [colors, setColors] = useState(() => edgeCache.get(url) ?? null)
  useLayoutEffect(() => {
    const known = edgeCache.get(url)
    if (known) {
      setColors(known)
      return
    }
    let live = true
    const img = new Image()
    img.onload = () => {
      try {
        const cw = 96
        const ch = 72
        const c = document.createElement('canvas')
        c.width = cw
        c.height = ch
        const g = c.getContext('2d', { willReadFrequently: true })
        if (!g) return
        g.drawImage(img, 0, 0, cw, ch)
        const avg = (x: number, y: number, w: number, h: number) => {
          const d = g.getImageData(x, y, w, h).data
          let r = 0
          let gr = 0
          let b = 0
          for (let i = 0; i < d.length; i += 4) {
            r += d[i]
            gr += d[i + 1]
            b += d[i + 2]
          }
          const n = d.length / 4
          return `rgb(${Math.round(r / n)} ${Math.round(gr / n)} ${Math.round(b / n)})`
        }
        const side = (x: number) => Array.from({ length: BANDS }, (_, i) => avg(x, Math.floor((i * ch) / BANDS), 2, Math.ceil(ch / BANDS)))
        const across = (y: number) => Array.from({ length: BANDS }, (_, i) => avg(Math.floor((i * cw) / BANDS), y, Math.ceil(cw / BANDS), 2))
        const result = {
          left: `linear-gradient(to bottom, ${side(0).join(', ')})`,
          right: `linear-gradient(to bottom, ${side(cw - 2).join(', ')})`,
          top: `linear-gradient(to right, ${across(0).join(', ')})`,
          bottom: `linear-gradient(to right, ${across(ch - 2).join(', ')})`,
        }
        edgeCache.set(url, result)
        if (live) setColors(result)
      } catch {
        /* no colors: the scene's plain background shows instead */
      }
    }
    img.src = url
    return () => {
      live = false
    }
  }, [url])
  return colors
}

const FEATHER = 56

/**
 * On a screen too wide or tall for the picture (it never crops a pin off), the strips beside it are
 * filled with the picture's own edge colors, blended into the picture's edge so there's no hard line.
 */
function EdgeFill({ box, w, h, colors }: { box: ReturnType<typeof fillBox>; w: number; h: number; colors: Record<Edge, string> | null }) {
  if (!colors) return null
  const strips: { edge: Edge; style: CSSProperties }[] = []
  if (box.left > 0.5) strips.push({ edge: 'left', style: { left: 0, top: box.top, width: box.left + 1, height: box.height } })
  if (box.left + box.width < w - 0.5) strips.push({ edge: 'right', style: { left: box.left + box.width - 1, top: box.top, width: w - box.left - box.width + 1, height: box.height } })
  if (box.top > 0.5) strips.push({ edge: 'top', style: { top: 0, left: box.left, height: box.top + 1, width: box.width } })
  if (box.top + box.height < h - 0.5) strips.push({ edge: 'bottom', style: { top: box.top + box.height - 1, left: box.left, height: h - box.top - box.height + 1, width: box.width } })
  return (
    <>
      {strips.map(({ edge, style }) => (
        <div key={edge} aria-hidden className="ll-scene-edge" style={{ ...style, backgroundImage: colors[edge] }} />
      ))}
    </>
  )
}

/** The soft blend just inside the picture's edge, under the pins. */
function EdgeFeather({ box, w, h, colors }: { box: ReturnType<typeof fillBox>; w: number; h: number; colors: Record<Edge, string> | null }) {
  if (!colors) return null
  const f = Math.min(FEATHER, box.width / 6)
  const out: { edge: Edge; style: CSSProperties }[] = []
  if (box.left > 0.5) out.push({ edge: 'left', style: { left: 0, top: 0, bottom: 0, width: f, maskImage: 'linear-gradient(to right, #000, transparent)' } })
  if (box.left + box.width < w - 0.5) out.push({ edge: 'right', style: { right: 0, top: 0, bottom: 0, width: f, maskImage: 'linear-gradient(to left, #000, transparent)' } })
  if (box.top > 0.5) out.push({ edge: 'top', style: { top: 0, left: 0, right: 0, height: f, maskImage: 'linear-gradient(to bottom, #000, transparent)' } })
  if (box.top + box.height < h - 0.5) out.push({ edge: 'bottom', style: { bottom: 0, left: 0, right: 0, height: f, maskImage: 'linear-gradient(to top, #000, transparent)' } })
  return (
    <>
      {out.map(({ edge, style }) => (
        <div key={edge} aria-hidden className="ll-scene-feather" style={{ ...style, WebkitMaskImage: style.maskImage, backgroundImage: colors[edge] }} />
      ))}
    </>
  )
}

/**
 * A painted scene behind a screen.
 *
 * - `pins`: things tied to the picture (signposts, shelves, hooks), placed with <ScenePin> in 1366×1024
 *   design coordinates. They scale and move with the picture however the screen crops it.
 * - `children`: the screen's own UI, on top. In the full scene it fills the screen (anchor it to the
 *   edges); in the phone band it flows below the picture and scrolls.
 * - `fit`: "cover" fills the screen and crops the picture; "contain" is for screens laid out in pins: the
 *   picture zooms as far toward filling the screen as it can while every pin stays in view, and mirrored
 *   copies of its edges fill any strip left on very wide or tall screens, so the screen is always full.
 *   When even the whole picture would be smaller than `minScale`, the screen gets the band layout instead.
 *
 * Give the scene a height with className (usually `h-dvh`); the band layout grows with its content.
 */
export function Scene({
  scene,
  season,
  pins,
  pinsInBand = false,
  snow = false,
  fit = 'cover',
  minScale = 0.55,
  main = false,
  className,
  style,
  children,
}: {
  scene: SceneName
  season?: Season | null
  pins?: ReactNode
  /** Also show the pins on the phone picture band (only for big, simple pins). */
  pinsInBand?: boolean
  snow?: boolean
  fit?: 'cover' | 'contain'
  minScale?: number
  /** Render the scene as the screen's <main> landmark (screens whose content lives in pins). */
  main?: boolean
  className?: string
  style?: CSSProperties
  children?: ReactNode
}) {
  const [ref, { w, h: elementH }] = useSize<HTMLElement>()
  const [pinsRef, keep] = usePinBounds()
  const edges = useEdgeColors(sceneUrl(scene, season, true))
  const snowOn = usePrefs((s) => s.snow) && snow
  const Root = main ? 'main' : 'div'
  // Judge "upright phone" by the window: the band layout grows with its content.
  const viewportH = typeof window === 'undefined' ? SCENE_H : window.innerHeight
  const contain = fit === 'contain'
  // Screens laid out in pins need a landscape-ish screen; upright ones (an iPad held upright) get the band.
  const tooSmall = contain && (Math.min(w / SCENE_W, viewportH / SCENE_H) < minScale || viewportH > w * 1.05)
  const layout: SceneLayout = layoutFor(w, viewportH) === 'band' || tooSmall ? 'band' : 'scene'

  if (layout === 'band') {
    const bandH = Math.round(Math.min(w * 0.75, viewportH * 0.46))
    const box = coverBox(w, bandH)
    return (
      <SceneContext.Provider value={{ layout, scale: box.scale, view: visible(box, w, bandH) }}>
        {/* The page grows and scrolls with its content here, whatever height the screen asked for. */}
        <Root ref={ref} className={cn('ll-scene flex min-h-dvh flex-col', className, '!h-auto !overflow-visible')} style={style}>
          <div className="ll-scene-band shrink-0" style={{ height: bandH }}>
            <div
              aria-hidden={!pinsInBand}
              className="ll-scene-stage"
              style={{ left: box.left, top: box.top, width: box.width, height: box.height, backgroundImage: pickSrc(scene, season, box.width) }}
            >
              {pinsInBand && pins ? (
                <div className="ll-scene-pins" style={{ transform: `scale(${box.scale})` }}>
                  {pins}
                </div>
              ) : null}
            </div>
            {snowOn ? <div className="ll-snow" aria-hidden /> : null}
          </div>
          <div className="relative flex-1 bg-snow">{children}</div>
        </Root>
      </SceneContext.Provider>
    )
  }

  const h = elementH
  const box = contain ? fillBox(w, h, keep) : coverBox(w, h)
  const src = pickSrc(scene, season, box.width)
  return (
    <SceneContext.Provider value={{ layout, scale: box.scale, view: visible(box, w, h) }}>
      <Root ref={ref} className={cn('ll-scene', className)} style={style}>
        {/* The screen's own UI comes first so it is read first; it sits above the picture. It lets taps
            through to the pins; UI that should catch taps sets pointer-events-auto. */}
        <div className="pointer-events-none absolute inset-0 z-[2]">{children}</div>
        {contain ? <EdgeFill box={box} w={w} h={h} colors={edges} /> : null}
        <div className="ll-scene-stage" style={{ left: box.left, top: box.top, width: box.width, height: box.height, backgroundImage: src }}>
          {contain ? <EdgeFeather box={box} w={w} h={h} colors={edges} /> : null}
          {pins ? (
            <div
              ref={pinsRef}
              className="ll-scene-pins"
              style={
                {
                  transform: `scale(${box.scale})`,
                  // How far docked pins move to stay on the screen's visible top and bottom edges.
                  '--dock-top': `${Math.max(0, -box.top / box.scale)}px`,
                } as CSSProperties
              }
            >
              {pins}
            </div>
          ) : null}
        </div>
        {snowOn ? <div className="ll-snow z-[1]" aria-hidden /> : null}
      </Root>
    </SceneContext.Provider>
  )
}

/** Something placed on the picture, in 1366×1024 design pixels. */
export function ScenePin({
  x,
  y,
  w,
  h,
  dock,
  peek,
  className,
  style,
  children,
}: {
  x: number
  y: number
  w?: number
  h?: number
  /**
   * For things that belong to the screen's top edge rather than a spot in the picture (tab bar, back buttons,
   * titles): when the picture's top is cropped, the pin moves down to stay on screen (never onto the
   * content below it).
   */
  dock?: 'top'
  /** For pins that peek in from the bottom edge (tab bar): how much of their top must stay on screen. */
  peek?: number
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <div
      data-scene-pin=""
      data-scene-dock={dock}
      data-scene-peek={peek}
      className={className}
      style={{ position: 'absolute', pointerEvents: 'auto', left: x, top: y, width: w, height: h, ...style }}
    >
      {children}
    </div>
  )
}
