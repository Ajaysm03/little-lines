import type { Book } from '../content/books'
import { api, type CatalogBook, type CatalogStatus } from '../data/api'

/**
 * Makes a built-in book editable: copies its details and pages into the catalog
 * (same id, so colorings still match), then its images one by one, then gives it
 * back the status it had. If it stops partway, running it again carries on.
 */
export async function convertBuiltIn(book: Book, onProgress: (done: number, total: number) => void): Promise<CatalogBook> {
  const { restoreStatus } = await api.adminConvertBook(book.id, {
    meta: {
      title: book.title,
      subtitle: book.subtitle,
      description: book.description,
      category: 'Holidays',
      ageRange: book.ageRange.match(/^[\d–-]+/)?.[0] ?? book.ageRange.slice(0, 20),
      tags: book.tags,
      season: book.season ?? 'winter',
      theme: { ...book.theme },
      pageSize: book.pageSize,
    },
    pages: book.pages.map((p) => ({ id: p.id, kind: p.kind, title: p.title, source: 'Built into the app' })),
  })
  const files = book.pages.flatMap((p) => [
    { key: p.id, url: p.image },
    { key: `${p.id}-thumb`, url: p.thumb },
  ])
  for (const [i, f] of files.entries()) {
    onProgress(i, files.length)
    const res = await fetch(f.url)
    if (!res.ok) throw new Error(`Couldn’t read ${f.url} from the app (${res.status}).`)
    await api.adminBookImage(book.id, f.key, await res.blob())
  }
  onProgress(files.length, files.length)
  if (restoreStatus === 'published' satisfies CatalogStatus) await api.adminBookStatus(book.id, 'published')
  return api.adminBook(book.id)
}
