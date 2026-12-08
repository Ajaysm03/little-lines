import { AlertTriangle, ArrowLeft, Check, Eye, Pencil, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Button, FormError, Spinner } from '../components/ui'
import { BUNDLED_BOOKS } from '../content/books'
import { api, catalogImageUrl, type CatalogBook, type CatalogMeta } from '../data/api'
import { useTitle } from '../lib/useTitle'
import { useLibrary } from '../state/library-store'
import { Panel } from './AdminLayout'
import { StatusChip } from './BookChips'
import { BookDetailsFields, CATEGORIES, emptyDetails, metaFromDetails, type Details } from './BookDetailsFields'
import { buildPlan, countRoles, MAX_BOOK_PAGES, usePdfBatch, type PlanItem } from './pdf-batch'
import { PdfList } from './PdfList'

type Phase = 'edit' | 'uploading' | 'partial' | 'done'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * Upload a book: choose one or several PDFs (they become the pages of one book, in
 * the order you set), say which pages are covers and which are for coloring, and
 * fill in the details. PDFs are on the left, details on the right. The same screen,
 * at /admin/books/:id/add, adds PDFs to a book that already exists.
 */
export function AdminBookUpload() {
  const { id: bookId } = useParams()
  const addMode = Boolean(bookId)
  const [book, setBook] = useState<CatalogBook | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!bookId) return
    api
      .adminBook(bookId)
      .then(setBook)
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : 'Couldn’t open the book.'))
  }, [bookId])

  useTitle(addMode ? 'Add PDFs' : 'Upload a Book')

  if (addMode && (loadError || !book || !book.meta || book.origin === 'bundled'))
    return (
      <>
        <BackLink to="/admin/books" label="Books" />
        {loadError || (book && (!book.meta || book.origin === 'bundled')) ? (
          <p className="mt-6 text-graphite" role="alert">
            {loadError ?? 'PDFs can’t be added to a built-in book yet. Open it and choose “Make it editable” first.'}
          </p>
        ) : (
          <p className="mt-8 flex items-center gap-3 text-graphite" role="status">
            <Spinner className="size-5" /> Loading…
          </p>
        )}
      </>
    )
  return <Uploader book={addMode ? book : null} />
}

function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 font-semibold text-ink hover:bg-frost">
      <ArrowLeft className="size-5" /> {label}
    </Link>
  )
}

function Uploader({ book }: { book: CatalogBook | null }) {
  const navigate = useNavigate()
  const refreshLibrary = useLibrary((s) => s.refreshCatalog)
  const hasFront = !!book?.pages.some((p) => p.kind === 'front-cover')
  const hasBack = !!book?.pages.some((p) => p.kind === 'back-cover')
  const batch = usePdfBatch({ allowFront: !hasFront, allowBack: !hasBack })
  const { entries } = batch
  const [details, setDetails] = useState<Details>(emptyDetails())
  const [phase, setPhase] = useState<Phase>('edit')
  const [locked, setLocked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState({ done: 0, total: 0, label: '' })
  const [result, setResult] = useState<{ bookId: string; title: string; pages: number } | null>(null)
  const plan = useRef<PlanItem[] | null>(null)
  const draftId = useRef<string | null>(null)
  const titled = useRef(false)

  // The title starts as the first PDF's own title or file name, until someone types one.
  useEffect(() => {
    if (book || titled.current) return
    // Prefer a PDF with pages to color over a lone cover.
    const ready = entries.filter((e) => e.phase === 'ready')
    const first = ready.find((e) => e.pages.some((p) => p.role === 'line-art')) ?? ready[0]
    if (!first) return
    titled.current = true
    setDetails((d) => (d.title.trim() ? d : { ...d, title: first.docTitle || first.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() }))
  }, [entries, book])

  const counts = countRoles(entries)
  const reading = entries.some((e) => e.phase === 'reading')
  const unreadable = entries.filter((e) => e.phase === 'error')
  const failedUpload = entries.filter((e) => e.upload === 'failed')
  const busy = phase === 'uploading'
  const existing = book ? book.pages.length : 0
  const total = existing + counts.chosen

  const blocker = busy
    ? null
    : reading
      ? 'Still reading the PDFs…'
      : unreadable.length
        ? `Remove or fix ${plural(unreadable.length, 'PDF')} with an error first.`
        : !entries.length
          ? null
          : book
            ? counts.chosen === 0
              ? 'Mark at least one page as Color, Cover or Back.'
              : null
            : !details.title.trim()
              ? 'Give the book a title.'
              : counts.color === 0
                ? 'Mark at least one page as Color.'
                : null
  const overLimit = total > MAX_BOOK_PAGES
  const canSubmit = entries.some((e) => e.phase === 'ready') && !blocker && !overLimit && phase === 'edit'

  const defaultTheme = { ...BUNDLED_BOOKS[0].theme, palette: [] as string[] }
  const defaultSize = { width: 1600, height: 2263 }

  /** Create mode: save the details and the colors/size found in the pages (best effort when some PDFs failed). */
  async function finishCreate(id: string, failed: string[]) {
    const meta = metaFromDetails(details, batch.theme.current ?? defaultTheme, batch.pageSize.current ?? defaultSize)
    await api.adminUpdateBook(id, { meta })
    if (failed.length) {
      setError(`${plural(failed.length, 'PDF')} didn’t upload. The draft is saved with the rest; retry the failed ones, or open the draft.`)
      setPhase('partial')
    } else {
      setResult({ bookId: id, title: meta.title, pages: counts.chosen })
      setPhase('done')
    }
  }

  /** Add mode: put the uploaded pages in the book, all at once, so a published book never shows a half-uploaded page. */
  async function commitAdd(items: PlanItem[]) {
    if (!book?.meta || !items.length) return
    setPhase('uploading')
    setError(null)
    setProgress((p) => ({ ...p, label: 'Adding the pages to the book…' }))
    try {
      const pages = [...book.pages, ...items.map((i) => i.page)]
      const theme = items.some((i) => i.page.kind === 'front-cover') && batch.theme.current ? batch.theme.current : book.meta.theme
      const meta: CatalogMeta = { ...book.meta, theme }
      await api.adminUpdateBook(book.id, { meta, pages })
      void refreshLibrary()
      setResult({ bookId: book.id, title: book.meta.title, pages: items.length })
      setPhase('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t add the pages.')
      setPhase('partial')
    }
  }

  async function submit() {
    if (phase === 'edit' && !canSubmit) return
    setError(null)
    const firstRun = !plan.current
    if (firstRun) {
      plan.current = buildPlan(entries, book ? { firstNumber: book.nextPageNo ?? existing + 1, firstTitleNumber: book.pages.filter((p) => p.kind === 'line-art').length + 1 } : { firstNumber: 1, firstTitleNumber: 1 })
    }
    const items = plan.current!
    setPhase('uploading')
    setProgress({ done: 0, total: items.length, label: book ? 'Starting…' : 'Creating the draft…' })
    try {
      let id = book?.id ?? draftId.current
      if (!id) {
        const meta = metaFromDetails(details, defaultTheme, defaultSize)
        id = (await api.adminCreateBook({ meta, pages: items.map((x) => x.page) })).id
        draftId.current = id
      }
      setLocked(true)
      const failed = await batch.upload(id, items, (done, totalItems, label) => setProgress({ done, total: totalItems, label }))
      if (!book) await finishCreate(id, failed)
      else if (failed.length) {
        setError(`${plural(failed.length, 'PDF')} didn’t upload. Retry them, or add the PDFs that worked.`)
        setPhase('partial')
      } else await commitAdd(items)
    } catch (err) {
      // Nothing was saved yet if the draft couldn't be created: back to editing.
      if (!draftId.current && !book) {
        plan.current = null
        setLocked(false)
        setPhase('edit')
      } else setPhase('partial')
      setError(err instanceof Error ? err.message : 'The upload stopped.')
    }
  }

  const succeeded = plan.current?.filter((i) => entries.find((e) => e.key === i.entryKey)?.upload === 'done') ?? []

  if (phase === 'done' && result)
    return (
      <>
        <BackLink to="/admin/books" label="Books" />
        <section className="mt-8 flex max-w-lg flex-col items-start rounded-3xl bg-paper p-6 ring-1 ring-mist sm:p-8" role="status">
          <span className="grid size-12 place-items-center rounded-full bg-meadow-ink text-white">
            <Check className="size-6" strokeWidth={3} />
          </span>
          <h2 className="mt-4 font-display text-heading font-bold text-ink-deep">
            {book ? `${plural(result.pages, 'page')} added to ${result.title}` : `${result.title} is saved as a draft`}
          </h2>
          <p className="mt-2 text-graphite">
            {book
              ? book.status === 'published'
                ? 'Families see the new pages as soon as their app refreshes.'
                : 'Only you can see this book until you publish it.'
              : 'Only you can see it. Preview it, check the details, then publish it to every family.'}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={() => navigate(`/admin/books/${result.bookId}`)}>
              <Pencil className="size-5" /> {book ? 'Back to the book' : 'Review and publish'}
            </Button>
            <Button variant="secondary" onClick={() => navigate(`/admin/books/${result.bookId}/preview`)}>
              <Eye className="size-5" /> Preview
            </Button>
          </div>
        </section>
      </>
    )

  return (
    <>
      <BackLink to={book ? `/admin/books/${book.id}` : '/admin/books'} label={book?.meta ? book.meta.title : 'Books'} />
      <h1 className="mt-4 font-display text-title font-semibold text-ink-deep">{book?.meta ? `Add PDFs to ${book.meta.title}` : 'Upload a Book'}</h1>
      <p className="mt-1 text-graphite">
        {book ? 'Choose PDFs; their pages are added after the book’s current pages.' : 'Choose PDFs in the order you want, then mark each page as cover, color, back or skip.'}
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-3 lg:items-start">
        <section aria-labelledby="pdfs-h" className="min-w-0 lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="pdfs-h" className="font-display text-[1.25rem] font-bold text-ink-deep">
              PDFs
            </h2>
            {entries.length ? (
              <p className="text-[0.9375rem] text-graphite" role="status">
                {plural(entries.length, 'PDF')}, {plural(counts.chosen, 'page')} chosen
              </p>
            ) : null}
          </div>
          <PdfList
            entries={entries}
            locked={locked}
            busy={busy}
            allowFront={!hasFront}
            allowBack={!hasBack}
            onAdd={batch.addFiles}
            onRemove={batch.remove}
            onReorder={batch.reorder}
            onReorderPages={batch.reorderPages}
            onRetryRead={batch.retryRead}
            onRole={batch.setRole}
            onTitle={batch.setTitle}
            onRetryUpload={() => void submit()}
          />
        </section>

        <aside className="lg:sticky lg:top-6 lg:col-span-1">
          {book?.meta ? (
            <Panel title="This book">
              <div className="flex items-start gap-4">
                {book.pages.some((p) => p.kind === 'front-cover') ? (
                  <img
                    src={catalogImageUrl(book.id, 'front-cover-thumb', book.version)}
                    alt=""
                    className="w-20 shrink-0 rounded-[2px_6px_6px_2px] bg-frost shadow-book"
                    style={{ aspectRatio: `${book.meta.pageSize.width} / ${book.meta.pageSize.height}` }}
                  />
                ) : null}
                <div className="min-w-0">
                  <p className="font-semibold text-ink-deep">{book.meta.title}</p>
                  <div className="mt-1.5">
                    <StatusChip status={book.status} />
                  </div>
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-[0.9375rem]">
                <dt className="text-graphite">Pages to color now</dt>
                <dd className="text-ink-deep tabular-nums">{book.pages.filter((p) => p.kind === 'line-art').length}</dd>
                <dt className="text-graphite">Adding</dt>
                <dd className="text-ink-deep tabular-nums">{counts.color}</dd>
                <dt className="font-semibold text-ink-deep">After this</dt>
                <dd className="font-semibold text-ink-deep tabular-nums">{book.pages.filter((p) => p.kind === 'line-art').length + counts.color}</dd>
              </dl>
              <p className="mt-4 text-[0.9375rem] text-graphite">
                {book.status === 'published'
                  ? 'This book is published. The new pages appear for families once every image has uploaded.'
                  : 'This book isn’t published, so only you see the new pages.'}
              </p>
              {hasFront || hasBack ? (
                <p className="mt-2 text-[0.875rem] text-graphite">
                  It already has {hasFront && hasBack ? 'a front and a back cover' : hasFront ? 'a front cover' : 'a back cover'}; to change {hasFront && hasBack ? 'them' : 'it'}, use the book editor.
                </p>
              ) : null}
            </Panel>
          ) : (
            <Panel title="Details">
              <BookDetailsFields value={details} onChange={setDetails} disabled={busy} categories={CATEGORIES} columns={1} />
            </Panel>
          )}
        </aside>
      </div>

      <div className="sticky bottom-0 z-10 mt-8 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-mist bg-snow/95 px-4 py-4 backdrop-blur sm:-mx-8 sm:px-8 lg:-mx-10 lg:px-10">
        <div className="mr-auto min-w-0 max-w-2xl">
          {busy ? (
            <div role="status">
              <p className="text-[0.9375rem] text-ink-deep">{progress.label}</p>
              <progress max={Math.max(1, progress.total)} value={progress.done} className="mt-1 h-2 w-64 max-w-full accent-ink" />
            </div>
          ) : error ? (
            <FormError>{error}</FormError>
          ) : overLimit ? (
            <p className="flex items-center gap-2 text-[0.9375rem] text-error" role="alert">
              <AlertTriangle className="size-4 shrink-0" /> A book can have up to {MAX_BOOK_PAGES} pages. Skip or remove some.
            </p>
          ) : blocker ? (
            <p className="text-[0.9375rem] text-graphite">{blocker}</p>
          ) : entries.length ? (
            <p className="text-[0.9375rem] text-graphite">
              {counts.front ? 'Cover, ' : ''}
              {plural(counts.color, 'page')} to color{counts.back ? ', back cover' : ''}
            </p>
          ) : null}
        </div>
        {phase === 'partial' ? (
          <>
            {book && succeeded.length ? (
              <Button variant="secondary" onClick={() => void commitAdd(succeeded)}>
                Add the PDFs that worked
              </Button>
            ) : null}
            {!book && draftId.current ? (
              <Button variant="secondary" onClick={() => navigate(`/admin/books/${draftId.current}`)}>
                Open the draft
              </Button>
            ) : null}
            <Button size="lg" onClick={() => void submit()}>
              <RotateCcw className="size-5" /> {failedUpload.length ? 'Retry failed' : 'Try again'}
            </Button>
          </>
        ) : (
          <Button size="lg" onClick={() => void submit()} busy={busy} disabled={!canSubmit}>
            {book ? 'Add to book' : 'Save as draft'}
          </Button>
        )}
      </div>
    </>
  )
}
