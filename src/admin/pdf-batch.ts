import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type CatalogMeta, type CatalogPage } from '../data/api'
import { COLOR_PAGE, extractPalette, themeFrom } from '../import/convert'
import { coverImages, lineArtImages, openPdf, previewPages, type PagePreview, type PdfDoc } from '../import/pdf'

export type Role = 'front-cover' | 'line-art' | 'back-cover' | 'skip'

export interface PageChoice extends PagePreview {
  role: Role
  title: string
}

export interface PdfEntry {
  key: string
  file: File
  name: string
  size: number
  phase: 'reading' | 'ready' | 'error'
  readDone: number
  readTotal: number
  /** Why the PDF couldn't be read. */
  error: string | null
  /** The title inside the PDF, if it has one. */
  docTitle: string | null
  tooMany: number
  pages: PageChoice[]
  upload: 'idle' | 'uploading' | 'done' | 'failed'
  uploadDone: number
  uploadError: string | null
}

/** One page to send: which PDF and page it comes from, and the book page it becomes. */
export interface PlanItem {
  entryKey: string
  pdfPage: number
  page: CatalogPage
}

/** Most pages one book can have (the server's limit). */
export const MAX_BOOK_PAGES = 200

const rank = (role: Role) => (role === 'front-cover' ? 0 : role === 'back-cover' ? 2 : 1)

let counter = 0

/**
 * Several PDFs being turned into one book: reads each (one at a time, to keep
 * memory low), keeps each page's role, and uploads page images PDF by PDF so
 * one bad PDF or a dropped connection fails alone and can be retried.
 */
export function usePdfBatch({ allowFront = true, allowBack = true }: { allowFront?: boolean; allowBack?: boolean } = {}) {
  const [entries, setEntries] = useState<PdfEntry[]>([])
  // Latest entries for callbacks that run outside a render.
  const entriesNow = useRef<PdfEntry[]>([])
  entriesNow.current = entries
  const docs = useRef(new Map<string, PdfDoc>())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const uploaded = useRef(new Map<string, Set<string>>())
  const themeRef = useRef<CatalogMeta['theme'] | null>(null)
  const sizeRef = useRef<CatalogMeta['pageSize'] | null>(null)
  const allow = useRef({ allowFront, allowBack })
  allow.current = { allowFront, allowBack }

  const patch = useCallback((key: string, change: Partial<PdfEntry>) => {
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...change } : e)))
  }, [])

  useEffect(() => {
    const open = docs.current
    return () => {
      for (const d of open.values()) void d.loadingTask.destroy()
      open.clear()
    }
  }, [])

  const read = useCallback(
    async (entry: PdfEntry) => {
      patch(entry.key, { phase: 'reading', readDone: 0, readTotal: 0, error: null })
      try {
        const { doc, title } = await openPdf(entry.file)
        if (doc.numPages < 1) {
          void doc.loadingTask.destroy()
          throw new Error('empty')
        }
        docs.current.set(entry.key, doc)
        const previews = await previewPages(doc, (done, total) => patch(entry.key, { readDone: done, readTotal: total }))
        patch(entry.key, {
          phase: 'ready',
          docTitle: title,
          tooMany: Math.max(0, doc.numPages - previews.length),
          pages: previews.map((p) => ({ ...p, role: p.colorful >= COLOR_PAGE ? 'skip' : 'line-art', title: '' })),
        })
      } catch (err) {
        const name = (err as { name?: string })?.name
        patch(entry.key, {
          phase: 'error',
          error:
            name === 'PasswordException'
              ? 'This PDF is locked with a password. Unlock it, then add it again.'
              : (err as Error)?.message === 'empty'
                ? 'This PDF has no pages.'
                : 'This PDF couldn’t be read. It may be damaged; try exporting it again.',
        })
      }
    },
    [patch],
  )

  /** A painted first page of the first new PDF is the cover and a painted last page of the last one the back, unless the book has them already. */
  const guessCovers = useCallback((list: PdfEntry[], fresh: Set<string>): PdfEntry[] => {
    const ready = list.filter((e) => e.phase === 'ready' && e.pages.length)
    const hasFront = ready.some((e) => e.pages.some((p) => p.role === 'front-cover'))
    const hasBack = ready.some((e) => e.pages.some((p) => p.role === 'back-cover'))
    const mine = ready.filter((e) => fresh.has(e.key))
    if (!mine.length) return list
    const first = mine[0]
    const last = mine[mine.length - 1]
    const painted = (p: PageChoice) => p.colorful >= COLOR_PAGE
    const front = !hasFront && allow.current.allowFront && painted(first.pages[0]) ? { key: first.key, number: first.pages[0].number } : null
    const lastPage = last.pages[last.pages.length - 1]
    const back =
      !hasBack && allow.current.allowBack && painted(lastPage) && !(front && front.key === last.key && front.number === lastPage.number)
        ? { key: last.key, number: lastPage.number }
        : null
    if (!front && !back) return list
    return list.map((e) => ({
      ...e,
      pages: e.pages.map((p) =>
        front && e.key === front.key && p.number === front.number
          ? { ...p, role: 'front-cover' as const }
          : back && e.key === back.key && p.number === back.number
            ? { ...p, role: 'back-cover' as const }
            : p,
      ),
    }))
  }, [])

  const addFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return
      const have = new Set<string>()
      const fresh: PdfEntry[] = files.map((file) => {
        const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
        const dup = entriesNow.current.some((e) => e.name === file.name && e.size === file.size) || have.has(`${file.name}:${file.size}`)
        have.add(`${file.name}:${file.size}`)
        return {
          key: `pdf${++counter}`,
          file,
          name: file.name,
          size: file.size,
          phase: isPdf && !dup ? 'reading' : 'error',
          readDone: 0,
          readTotal: 0,
          error: !isPdf ? 'That file isn’t a PDF. Choose files that end in .pdf.' : dup ? 'This PDF is already in the list.' : null,
          docTitle: null,
          tooMany: 0,
          pages: [],
          upload: 'idle',
          uploadDone: 0,
          uploadError: null,
        }
      })
      setEntries((list) => [...list, ...fresh])
      const toRead = fresh.filter((e) => e.phase === 'reading')
      queue.current = queue.current.then(async () => {
        for (const e of toRead) await read(e)
        const keys = new Set(toRead.map((e) => e.key))
        setEntries((list) => guessCovers(list, keys))
      })
    },
    [guessCovers, read],
  )

  const remove = useCallback((key: string) => {
    void docs.current.get(key)?.loadingTask.destroy()
    docs.current.delete(key)
    uploaded.current.delete(key)
    setEntries((list) => list.filter((e) => e.key !== key))
  }, [])

  /** Puts the PDFs in this order (keys not listed keep their place at the end). */
  const reorder = useCallback((keys: string[]) => {
    setEntries((list) => [...keys.map((k) => list.find((e) => e.key === k)).filter((e): e is PdfEntry => !!e), ...list.filter((e) => !keys.includes(e.key))])
  }, [])

  /** Puts one PDF's pages in this order (by PDF page number). */
  const reorderPages = useCallback((key: string, numbers: number[]) => {
    setEntries((list) =>
      list.map((e) => (e.key === key ? { ...e, pages: numbers.map((n) => e.pages.find((p) => p.number === n)).filter((p): p is PageChoice => !!p) } : e)),
    )
  }, [])

  const retryRead = useCallback(
    (key: string) => {
      const entry = entriesNow.current.find((e) => e.key === key)
      if (!entry) return
      queue.current = queue.current.then(async () => {
        await read(entry)
        setEntries((list) => guessCovers(list, new Set([key])))
      })
    },
    [guessCovers, read],
  )

  const setRole = useCallback((key: string, number: number, role: Role) => {
    if ((role === 'front-cover' && !allow.current.allowFront) || (role === 'back-cover' && !allow.current.allowBack)) return
    setEntries((list) =>
      list.map((e) => ({
        ...e,
        pages: e.pages.map((p) => {
          if (e.key === key && p.number === number) return { ...p, role }
          // Only one front cover and one back cover in the whole book.
          if ((role === 'front-cover' || role === 'back-cover') && p.role === role) return { ...p, role: 'skip' as const }
          return p
        }),
      })),
    )
  }, [])

  const setTitle = useCallback((key: string, number: number, title: string) => {
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, pages: e.pages.map((p) => (p.number === number ? { ...p, title } : p)) } : e)))
  }, [])

  /**
   * Sends every planned page image, PDF by PDF. A PDF that fails is marked and the next one still goes;
   * running it again sends only what's missing. Returns the PDFs that failed.
   */
  const upload = useCallback(
    async (bookId: string, plan: PlanItem[], onProgress: (done: number, total: number, label: string) => void): Promise<string[]> => {
      const failed: string[] = []
      const groups = new Map<string, PlanItem[]>()
      for (const item of plan) groups.set(item.entryKey, [...(groups.get(item.entryKey) ?? []), item])
      let finished = [...groups.entries()].reduce((n, [k, items]) => n + items.filter((i) => uploaded.current.get(k)?.has(i.page.id)).length, 0)
      for (const [key, items] of groups) {
        const done = uploaded.current.get(key) ?? new Set<string>()
        uploaded.current.set(key, done)
        const doc = docs.current.get(key)
        patch(key, { upload: 'uploading', uploadError: null, uploadDone: done.size })
        try {
          if (!doc) throw new Error('The PDF is no longer open. Remove it and add it again.')
          for (const item of items) {
            if (done.has(item.page.id)) continue
            onProgress(finished, plan.length, `Uploading ${item.page.title}…`)
            let theme: CatalogMeta['theme'] | null = null
            let img: { image: Blob; thumb: Blob }
            if (item.page.kind === 'line-art') {
              const art = await lineArtImages(doc, item.pdfPage)
              sizeRef.current ??= art.size
              img = art
            } else {
              const cover = await coverImages(doc, item.pdfPage)
              if (item.page.kind === 'front-cover') {
                const palette = extractPalette(cover.pixels)
                theme = { ...themeFrom(palette), palette: palette.slice(0, 18) }
              }
              img = cover
            }
            await api.adminBookImage(bookId, item.page.id, img.image)
            await api.adminBookImage(bookId, `${item.page.id}-thumb`, img.thumb)
            if (theme) themeRef.current = theme
            done.add(item.page.id)
            finished++
            patch(key, { uploadDone: done.size })
          }
          patch(key, { upload: 'done' })
        } catch (err) {
          failed.push(key)
          patch(key, { upload: 'failed', uploadError: err instanceof Error ? err.message : 'The upload stopped.' })
        }
      }
      onProgress(finished, plan.length, 'Finishing…')
      return failed
    },
    [patch],
  )

  return { entries, addFiles, remove, reorder, reorderPages, retryRead, setRole, setTitle, upload, theme: themeRef, pageSize: sizeRef, uploaded }
}

/** The pages to send, in reading order: front cover, coloring pages PDF by PDF, back cover. */
export function buildPlan(entries: PdfEntry[], opts: { firstNumber: number; firstTitleNumber: number }): PlanItem[] {
  const items: Array<{ entry: PdfEntry; page: PageChoice }> = []
  for (const e of entries) if (e.phase === 'ready') for (const p of e.pages) if (p.role !== 'skip') items.push({ entry: e, page: p })
  const ordered = items.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x.page.role) - rank(b.x.page.role) || a.i - b.i).map((o) => o.x)
  let n = opts.firstNumber - 1
  let t = opts.firstTitleNumber - 1
  return ordered.map(({ entry, page }) => {
    const kind = page.role as CatalogPage['kind']
    const id = kind === 'line-art' ? `p${String(++n).padStart(2, '0')}` : kind
    const title = kind === 'line-art' ? page.title.trim() || `Page ${++t}` : kind === 'front-cover' ? 'Front cover' : 'Back cover'
    return { entryKey: entry.key, pdfPage: page.number, page: { id, kind, title, source: entry.name } }
  })
}

export function countRoles(entries: PdfEntry[]) {
  const pages = entries.filter((e) => e.phase === 'ready').flatMap((e) => e.pages)
  return {
    front: pages.some((p) => p.role === 'front-cover'),
    back: pages.some((p) => p.role === 'back-cover'),
    color: pages.filter((p) => p.role === 'line-art').length,
    chosen: pages.filter((p) => p.role !== 'skip').length,
  }
}
