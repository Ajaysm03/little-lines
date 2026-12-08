import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

/**
 * Drag-to-reorder for a vertical list, with pointer events so it works with a
 * mouse, a finger and an Apple Pencil (the browser's own drag and drop doesn't
 * on touch screens). Drag from the grip; a line shows where the item will land,
 * and the page scrolls when the pointer nears the top or bottom edge. Keyboard:
 * focus the grip and press Alt+Up or Alt+Down.
 *
 * Usage: give each item's element `itemRef(id)`, put `gripProps(id)` on its grip
 * button, draw `lineBefore(i)` / `lineAfterLast` as drop lines, and render
 * `announcement` in an aria-live region.
 */
export function useReorder(ids: string[], onReorder: (next: string[]) => void, labelOf: (id: string) => string, enabled = true) {
  const els = useRef(new Map<string, HTMLElement>())
  const [drag, setDrag] = useState<{ id: string; at: number } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const live = useRef({ id: '', y: 0, at: 0, raf: 0 })
  const idsRef = useRef(ids)
  idsRef.current = ids
  const onReorderRef = useRef(onReorder)
  onReorderRef.current = onReorder

  const itemRef = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el) els.current.set(id, el)
      else els.current.delete(id)
    },
    [],
  )

  /** Where the dragged item would be dropped: the index of the item it goes before (ids.length for the end). */
  const insertionAt = useCallback((y: number) => {
    const list = idsRef.current
    for (let i = 0; i < list.length; i++) {
      const r = els.current.get(list[i])?.getBoundingClientRect()
      if (r && y < r.top + r.height / 2) return i
    }
    return list.length
  }, [])

  const stop = useCallback(() => {
    cancelAnimationFrame(live.current.raf)
    live.current.id = ''
    setDrag(null)
  }, [])
  useEffect(() => stop, [stop])

  const move = useCallback(
    (id: string, to: number) => {
      const list = idsRef.current
      const from = list.indexOf(id)
      if (from < 0 || to < 0 || to >= list.length || to === from) return false
      const next = list.filter((x) => x !== id)
      next.splice(to, 0, id)
      onReorderRef.current(next)
      setAnnouncement(`${labelOf(id)} moved to position ${to + 1} of ${list.length}`)
      return true
    },
    [labelOf],
  )

  const gripProps = (id: string) => ({
    type: 'button' as const,
    disabled: !enabled,
    style: { touchAction: 'none' as const },
    title: `Drag to reorder. With the keyboard, press Alt+Up or Alt+Down.`,
    'aria-label': `Reorder ${labelOf(id)}. Drag, or press Alt and an arrow key.`,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (!enabled || e.button !== 0) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      const from = idsRef.current.indexOf(id)
      live.current = { id, y: e.clientY, at: from, raf: 0 }
      setDrag({ id, at: from })
      // Scroll the page while the pointer is near an edge.
      const tick = () => {
        if (!live.current.id) return
        const { y } = live.current
        const edge = 90
        const speed = y < edge ? -(edge - y) / 4 : y > window.innerHeight - edge ? (y - (window.innerHeight - edge)) / 4 : 0
        if (speed) {
          window.scrollBy(0, speed)
          const at = insertionAt(y)
          if (at !== live.current.at) {
            live.current.at = at
            setDrag({ id, at })
          }
        }
        live.current.raf = requestAnimationFrame(tick)
      }
      live.current.raf = requestAnimationFrame(tick)
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      if (live.current.id !== id) return
      live.current.y = e.clientY
      const at = insertionAt(e.clientY)
      if (at !== live.current.at) {
        live.current.at = at
        setDrag({ id, at })
      }
    },
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
      if (live.current.id !== id) return
      e.currentTarget.releasePointerCapture(e.pointerId)
      const from = idsRef.current.indexOf(id)
      const at = live.current.at
      stop()
      move(id, at > from ? at - 1 : at)
    },
    onPointerCancel: () => {
      if (live.current.id === id) stop()
    },
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      e.preventDefault()
      move(id, idsRef.current.indexOf(id) + (e.key === 'ArrowUp' ? -1 : 1))
    },
  })

  const from = drag ? ids.indexOf(drag.id) : -1
  return {
    itemRef,
    gripProps,
    announcement,
    dragging: (id: string) => drag?.id === id,
    isDragging: drag !== null,
    /** A drop line above item `index`. Hidden where dropping would change nothing. */
    lineBefore: (index: number) => !!drag && drag.at === index && index !== from && index !== from + 1,
    /** A drop line under the last item. */
    lineAfterLast: !!drag && drag.at === ids.length && from !== ids.length - 1,
  }
}
