/**
 * Background music for reading and coloring: the tracks in public/music, played back to back on a
 * loop, quietly. One player is shared by every screen, so the music carries on (from the same spot)
 * when a child goes from the book into a page and back.
 *
 * The volume goes through a Web Audio gain node: iPads ignore an audio element's own volume.
 *
 * Offline: the files are not in the install cache (they are big); the first time music plays, each
 * file is fetched whole into the "music" cache, and the service worker answers from it after that.
 */
export const TRACKS = ['/music/santas-beard.mp3', '/music/solitude.mp3']
export const MUSIC_CACHE = 'music'

const VOLUME = 0.32
type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext }

let el: HTMLAudioElement | null = null
let ctx: AudioContext | null = null
let gain: GainNode | null = null
let track = 0
let users = 0
let pauseTimer = 0
let warmed = false

function player(): HTMLAudioElement {
  if (el) return el
  el = new Audio()
  el.preload = 'auto'
  el.src = TRACKS[track]
  el.addEventListener('ended', () => {
    track = (track + 1) % TRACKS.length
    el!.src = TRACKS[track]
    void el!.play().catch(() => {})
  })
  try {
    const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext
    if (Ctor) {
      ctx = new Ctor()
      gain = ctx.createGain()
      gain.gain.value = 0
      ctx.createMediaElementSource(el).connect(gain).connect(ctx.destination)
    }
  } catch {
    ctx = null
    gain = null
  }
  document.addEventListener('visibilitychange', () => {
    if (!el || users === 0) return
    if (document.hidden) el.pause()
    else play()
  })
  return el
}

/** Fetch the whole files into the cache once, so the service worker can play them offline. */
function warmCache() {
  if (warmed || !('caches' in window)) return
  warmed = true
  void caches
    .open(MUSIC_CACHE)
    .then(async (cache) => {
      for (const url of TRACKS) if (!(await cache.match(url))) await cache.add(url)
    })
    .catch(() => {
      warmed = false
    })
}

/** Glide the volume to `target` over about a second. */
function fadeTo(target: number) {
  if (gain && ctx) {
    gain.gain.cancelScheduledValues(ctx.currentTime)
    gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime)
    gain.gain.setTargetAtTime(target, ctx.currentTime, 0.3)
  } else if (el) {
    el.volume = target
  }
}

/** Browsers only start audio from a tap; if this play is refused, try again on the next one. */
function play() {
  const a = player()
  if (document.hidden) return
  if (ctx?.state === 'suspended') void ctx.resume()
  a.play().then(
    () => fadeTo(VOLUME),
    () => window.addEventListener('pointerdown', () => users > 0 && play(), { once: true }),
  )
}

/**
 * Call inside the tap that switches music on: iPads only let audio start during a tap, and the screen's
 * effect that calls startMusic runs a moment later.
 */
export function primeMusic(): void {
  const a = player()
  if (ctx?.state === 'suspended') void ctx.resume()
  if (a.paused) void a.play().catch(() => {})
}

/** Starts the music (or keeps it going) and returns a stop function. */
export function startMusic(): () => void {
  users++
  window.clearTimeout(pauseTimer)
  warmCache()
  play()
  let done = false
  return () => {
    if (done) return
    done = true
    users = Math.max(0, users - 1)
    // A short grace period: going from one screen to the next stops one user and starts another.
    window.clearTimeout(pauseTimer)
    pauseTimer = window.setTimeout(() => {
      if (users > 0) return
      fadeTo(0)
      pauseTimer = window.setTimeout(() => users === 0 && el?.pause(), 1200)
    }, 400)
  }
}
