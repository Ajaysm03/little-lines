import { usePrefs } from '../state/prefs-store'

/**
 * Sound effects played with the Web Audio API: recorded page turns from
 * public/sounds, and synthesized sounds for everything else. Browsers only
 * allow audio after a tap or key press, and every sound here is triggered by one.
 */
type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext }

let ctx: AudioContext | null = null
let noise: AudioBuffer | null = null

function audio(): AudioContext | null {
  if (!usePrefs.getState().sound) return null
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext
      if (!Ctor) return null
      ctx = new Ctor()
    }
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

/** One second of soft brown noise, reused by every paper sound. */
function noiseBuffer(ac: AudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ac.sampleRate) return noise
  const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate)
  const data = buf.getChannelData(0)
  let last = 0
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1
    last = (last + 0.04 * white) / 1.04
    data[i] = last * 3.5
  }
  noise = buf
  return buf
}

/**
 * Recorded paper sounds. page-turns.mp3 holds eight single page turns one
 * after another (the slices below); riffle.mp3 is a fast flick through many
 * pages, used when the book jumps to a far page. They are decoded once, on
 * the first sound, and the synthesized flip below stands in until then.
 */
const TURN_SLICES: [number, number][] = [
  [0, 0.8], [1.3, 2.1], [2.72, 3.48], [3.97, 4.43],
  [5.13, 6.07], [6.77, 7.32], [7.94, 8.75], [9.29, 10.35],
]
const samples: { turns?: AudioBuffer; riffle?: AudioBuffer } = {}
let samplesLoading = false
let lastSlice = -1

function loadSamples(ac: AudioContext) {
  if (samplesLoading) return
  samplesLoading = true
  const load = (url: string) =>
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(url))))
      .then((b) => ac.decodeAudioData(b))
  load('/sounds/page-turns.mp3').then((b) => (samples.turns = b)).catch(() => {})
  load('/sounds/riffle.mp3').then((b) => (samples.riffle = b)).catch(() => {})
}

/** Fetch and decode the recorded sounds ahead of time (call from a tap). */
export function preloadSounds(): void {
  const ac = audio()
  if (ac) loadSamples(ac)
}

function playSlice(ac: AudioContext, buf: AudioBuffer, from: number, to: number, volume: number): AudioBufferSourceNode {
  const t = ac.currentTime
  const dur = Math.min(to, buf.duration) - from
  const src = ac.createBufferSource()
  src.buffer = buf
  const gain = ac.createGain()
  gain.gain.setValueAtTime(volume, t)
  gain.gain.setValueAtTime(volume, t + Math.max(0, dur - 0.06))
  gain.gain.linearRampToValueAtTime(0.0001, t + dur)
  src.connect(gain).connect(ac.destination)
  src.start(t, from, dur)
  return src
}

/** A single page turning: one of the eight recorded turns, never the same twice in a row. */
export function playPageFlip(): void {
  const ac = audio()
  if (!ac) return
  loadSamples(ac)
  if (samples.turns) {
    let i = Math.floor(Math.random() * TURN_SLICES.length)
    if (i === lastSlice) i = (i + 1) % TURN_SLICES.length
    lastSlice = i
    const [from, to] = TURN_SLICES[i]
    playSlice(ac, samples.turns, from, to, 0.9)
    return
  }
  synthPageFlip(ac)
}

/**
 * Many pages flicking past, for `seconds` (the riffle recording is about two
 * seconds; shorter jumps fade it out early). Returns a function that stops it.
 */
export function playRiffle(seconds: number): () => void {
  const ac = audio()
  if (!ac) return () => {}
  loadSamples(ac)
  if (!samples.riffle) {
    // Not decoded yet: a quick run of single flips instead.
    const n = Math.max(2, Math.round(seconds / 0.18))
    const timers = Array.from({ length: n }, (_, k) => setTimeout(() => synthPageFlip(ac), k * 180))
    return () => timers.forEach(clearTimeout)
  }
  const len = Math.min(seconds + 0.25, samples.riffle.duration)
  const src = playSlice(ac, samples.riffle, 0, len, 0.85)
  return () => {
    try {
      src.stop()
    } catch {
      /* already finished */
    }
  }
}

/** A page sweeping over: a filtered swish with paper flutter, then a soft landing. */
function synthPageFlip(ac: AudioContext): void {
  const t = ac.currentTime
  const dur = 0.42 + Math.random() * 0.08

  const src = ac.createBufferSource()
  src.buffer = noiseBuffer(ac)
  src.playbackRate.value = 0.9 + Math.random() * 0.2

  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.Q.value = 0.7
  band.frequency.setValueAtTime(2400, t)
  band.frequency.exponentialRampToValueAtTime(700, t + dur)

  const high = ac.createBiquadFilter()
  high.type = 'highpass'
  high.frequency.value = 250

  const env = ac.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(0.55, t + 0.06)
  env.gain.exponentialRampToValueAtTime(0.18, t + dur * 0.6)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur)

  // Flutter: a fast wobble on the level, like a sheet catching air.
  const flutter = ac.createOscillator()
  flutter.frequency.value = 22 + Math.random() * 10
  const flutterDepth = ac.createGain()
  flutterDepth.gain.value = 0.12
  flutter.connect(flutterDepth).connect(env.gain)

  src.connect(band).connect(high).connect(env).connect(ac.destination)
  src.start(t)
  src.stop(t + dur + 0.02)
  flutter.start(t)
  flutter.stop(t + dur)

  // Landing: a very short, low thump as the page settles.
  const thump = ac.createOscillator()
  thump.type = 'sine'
  thump.frequency.setValueAtTime(140, t + dur - 0.05)
  thump.frequency.exponentialRampToValueAtTime(70, t + dur + 0.08)
  const thumpEnv = ac.createGain()
  thumpEnv.gain.setValueAtTime(0.0001, t + dur - 0.05)
  thumpEnv.gain.exponentialRampToValueAtTime(0.12, t + dur - 0.02)
  thumpEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.1)
  thump.connect(thumpEnv).connect(ac.destination)
  thump.start(t + dur - 0.05)
  thump.stop(t + dur + 0.12)
}

/** A short, bright "ta-da": four rising bell notes with a shimmer on top. */
export function playCelebration(): void {
  const ac = audio()
  if (!ac) return
  const t = ac.currentTime
  const notes = [523.25, 659.25, 783.99, 1046.5] // C5 E5 G5 C6
  notes.forEach((f, i) => {
    const start = t + i * 0.11
    const osc = ac.createOscillator()
    osc.type = 'triangle'
    osc.frequency.value = f
    const env = ac.createGain()
    env.gain.setValueAtTime(0.0001, start)
    env.gain.exponentialRampToValueAtTime(0.22, start + 0.02)
    env.gain.exponentialRampToValueAtTime(0.0001, start + (i === notes.length - 1 ? 0.9 : 0.35))
    osc.connect(env).connect(ac.destination)
    osc.start(start)
    osc.stop(start + 1)
  })
  // Shimmer: quick high sine sparkles.
  for (let i = 0; i < 6; i++) {
    const start = t + 0.4 + i * 0.06
    const osc = ac.createOscillator()
    osc.frequency.value = 2000 + Math.random() * 1600
    const env = ac.createGain()
    env.gain.setValueAtTime(0.0001, start)
    env.gain.exponentialRampToValueAtTime(0.05, start + 0.01)
    env.gain.exponentialRampToValueAtTime(0.0001, start + 0.18)
    osc.connect(env).connect(ac.destination)
    osc.start(start)
    osc.stop(start + 0.2)
  }
}

// ── Button sounds ───────────────────────────────────────────────────────────

/**
 * A soft clay "pop" for pressing a clay button: a rounded thump that drops in pitch, with a little
 * muffled texture, like squishing modelling clay. Pitch wobbles a touch so repeated taps don't sound
 * mechanical. "low" is for delete/back keys.
 */
export function playPop(kind: 'tap' | 'low' = 'tap'): void {
  const ac = audio()
  if (!ac) return
  const t = ac.currentTime
  const base = (kind === 'low' ? 290 : 430) * (0.96 + Math.random() * 0.08)

  const osc = ac.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(base * 1.7, t)
  osc.frequency.exponentialRampToValueAtTime(base, t + 0.06)
  const env = ac.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(0.26, t + 0.004)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.13)
  osc.connect(env).connect(ac.destination)
  osc.start(t)
  osc.stop(t + 0.15)

  // Texture: a very short, muffled puff of noise.
  const puff = ac.createBufferSource()
  puff.buffer = noiseBuffer(ac)
  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = kind === 'low' ? 900 : 1300
  band.Q.value = 0.9
  const puffEnv = ac.createGain()
  puffEnv.gain.setValueAtTime(0.0001, t)
  puffEnv.gain.exponentialRampToValueAtTime(0.09, t + 0.003)
  puffEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.04)
  puff.connect(band).connect(puffEnv).connect(ac.destination)
  puff.start(t, Math.random() * 0.5)
  puff.stop(t + 0.05)
}

function bellNote(ac: AudioContext, freq: number, start: number, length: number, volume: number, type: OscillatorType = 'triangle') {
  const osc = ac.createOscillator()
  osc.type = type
  osc.frequency.value = freq
  const env = ac.createGain()
  env.gain.setValueAtTime(0.0001, start)
  env.gain.exponentialRampToValueAtTime(volume, start + 0.015)
  env.gain.exponentialRampToValueAtTime(0.0001, start + length)
  osc.connect(env).connect(ac.destination)
  osc.start(start)
  osc.stop(start + length + 0.02)
}

/** A short, warm "that's right" chime: two rising notes (the PIN was right). */
export function playChime(): void {
  const ac = audio()
  if (!ac) return
  const t = ac.currentTime + 0.02
  bellNote(ac, 783.99, t, 0.45, 0.16) // G5
  bellNote(ac, 1046.5, t + 0.12, 0.7, 0.16) // C6
  bellNote(ac, 2093, t + 0.12, 0.35, 0.03, 'sine') // a soft sparkle an octave up
}

/** A soft, friendly "uh-oh": two low falling notes, never harsh (the PIN was wrong). */
export function playBoop(): void {
  const ac = audio()
  if (!ac) return
  const t = ac.currentTime + 0.02
  bellNote(ac, 392, t, 0.18, 0.2, 'sine') // G4
  bellNote(ac, 293.66, t + 0.17, 0.32, 0.2, 'sine') // D4
}

// ── Drawing sounds ──────────────────────────────────────────────────────────

const SCRIBBLE: Record<string, { type: BiquadFilterType; freq: number; q: number; gain: number }> = {
  crayon: { type: 'bandpass', freq: 1700, q: 0.8, gain: 0.22 },
  pencil: { type: 'bandpass', freq: 3600, q: 1.1, gain: 0.16 },
  marker: { type: 'bandpass', freq: 900, q: 0.7, gain: 0.1 },
  watercolor: { type: 'lowpass', freq: 650, q: 0.5, gain: 0.12 },
  glitter: { type: 'highpass', freq: 5200, q: 0.7, gain: 0.08 },
  eraser: { type: 'bandpass', freq: 2400, q: 0.9, gain: 0.2 },
}

/**
 * A quiet scratch that follows the stroke: louder when the pencil moves fast,
 * silent when it stops. Each tool has its own tone.
 */
export class ScribbleSound {
  private src: AudioBufferSourceNode | null = null
  private gain: GainNode | null = null
  private level = 0.15

  start(tool: string) {
    this.stop()
    if (!usePrefs.getState().drawSounds) return
    const ac = audio()
    const spec = SCRIBBLE[tool]
    if (!ac || !spec) return
    const src = ac.createBufferSource()
    src.buffer = noiseBuffer(ac)
    src.loop = true
    src.playbackRate.value = 1.6
    const filter = ac.createBiquadFilter()
    filter.type = spec.type
    filter.frequency.value = spec.freq
    filter.Q.value = spec.q
    const gain = ac.createGain()
    gain.gain.value = 0
    src.connect(filter).connect(gain).connect(ac.destination)
    src.start()
    this.src = src
    this.gain = gain
    this.level = spec.gain
  }

  /** `speed` in page pixels per millisecond. */
  update(speed: number) {
    if (!this.gain || !ctx) return
    const target = Math.min(1, speed / 2.2) * this.level
    this.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.03)
  }

  stop() {
    if (this.src && this.gain && ctx) {
      const src = this.src
      this.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04)
      setTimeout(() => {
        try {
          src.stop()
        } catch {
          /* already stopped */
        }
      }, 200)
    }
    this.src = null
    this.gain = null
  }
}
