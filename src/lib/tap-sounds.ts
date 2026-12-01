import { playPop } from './sounds'

/**
 * Every clay button (anything with the .ll-clay class: buttons, links, tabs, PIN keys) gives a soft
 * clay pop when pressed. One listener for the whole app, on press rather than release so the sound
 * lands with the finger. Opt-outs:
 *   data-tap-sound="none"  the button makes its own sound (page turns)
 *   data-tap-sound="low"   a lower pop (delete/back keys)
 * The sounds follow the app's Sounds switch (lib/sounds checks it).
 */
function soundFor(target: EventTarget | null): 'tap' | 'low' | null {
  const el = target instanceof Element ? target.closest<HTMLElement>('.ll-clay') : null
  if (!el) return null
  if (el.matches(':disabled, [aria-disabled="true"]')) return null
  const kind = el.closest<HTMLElement>('[data-tap-sound]')?.dataset.tapSound
  if (kind === 'none') return null
  return kind === 'low' ? 'low' : 'tap'
}

export function installTapSounds(): void {
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return
      const kind = soundFor(e.target)
      if (kind) playPop(kind)
    },
    { capture: true, passive: true },
  )
  // Keyboard presses of a focused clay button (Enter, or Space for <button>).
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return
      if (e.key === ' ' && !(document.activeElement instanceof HTMLButtonElement)) return
      const kind = soundFor(document.activeElement)
      if (kind) playPop(kind)
    },
    { capture: true },
  )
}
