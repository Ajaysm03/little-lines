import { AlertTriangle, Check, ChevronDown, FileText, FileUp, GripVertical, RotateCcw, X } from 'lucide-react'
import { useState, type DragEvent } from 'react'
import { cn, Spinner } from '../components/ui'
import type { PageChoice, PdfEntry, Role } from './pdf-batch'
import { useReorder } from './use-reorder'

const ROLES: Array<{ id: Role; label: string }> = [
  { id: 'front-cover', label: 'Cover' },
  { id: 'line-art', label: 'Color' },
  { id: 'back-cover', label: 'Back' },
  { id: 'skip', label: 'Skip' },
]

const size = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`)

interface Actions {
  onAdd: (files: File[]) => void
  onRemove: (key: string) => void
  onReorder: (keys: string[]) => void
  onReorderPages: (key: string, numbers: number[]) => void
  onRetryRead: (key: string) => void
  onRole: (key: string, number: number, role: Role) => void
  onTitle: (key: string, number: number, title: string) => void
  onRetryUpload: () => void
}

interface Flags {
  locked: boolean
  busy: boolean
  allowFront: boolean
  allowBack: boolean
}

/**
 * The PDFs chosen for a book, one compact row each: grip (drag to reorder), a
 * thumbnail, the name and status, and for a one-page PDF its Cover / Color / Back /
 * Skip choice and page title right in the row. A PDF with several pages opens a
 * list of its pages, which reorder the same way. `locked` freezes the list once
 * the upload has started, so the page numbers already sent stay valid.
 */
export function PdfList({ entries, ...a }: { entries: PdfEntry[] } & Flags & Actions) {
  const reorder = useReorder(
    entries.map((e) => e.key),
    a.onReorder,
    (key) => entries.find((e) => e.key === key)?.name ?? 'PDF',
    !a.locked && !a.busy,
  )
  return (
    <div className="flex flex-col gap-3">
      {entries.length === 0 ? <Dropzone big onAdd={a.onAdd} /> : null}
      <ol className={cn('flex flex-col gap-2.5', reorder.isDragging && 'cursor-grabbing select-none')}>
        {entries.map((e, i) => (
          <PdfRow key={e.key} entry={e} reorder={reorder} index={i} last={i === entries.length - 1} {...a} />
        ))}
      </ol>
      <p className="sr-only" role="status" aria-live="polite">
        {reorder.announcement}
      </p>
      {entries.length > 0 && !a.locked ? <Dropzone onAdd={a.onAdd} disabled={a.busy} /> : null}
    </div>
  )
}

function Dropzone({ big, onAdd, disabled }: { big?: boolean; onAdd: (files: File[]) => void; disabled?: boolean }) {
  const [dragging, setDragging] = useState(false)
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (!disabled) onAdd([...e.dataTransfer.files])
  }
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn(
        'flex cursor-pointer items-center justify-center gap-3 rounded-2xl border-[3px] border-dashed px-6 text-center transition-colors',
        big ? 'min-h-72 flex-col py-10' : 'flex-row py-4',
        dragging ? 'border-sky bg-sky/8' : 'border-mist bg-paper hover:border-ink/30',
        disabled && 'pointer-events-none opacity-50',
      )}
    >
      <FileUp className={big ? 'size-10 text-ink' : 'size-5 text-ink'} />
      <span className={cn('font-bold text-ink-deep', big ? 'font-display text-heading' : 'text-[1rem]')}>{big ? 'Choose PDFs' : 'Add more PDFs'}</span>
      <span className="text-graphite">
        {big ? 'Select one or several, or drop them here. Several PDFs become pages of one book, in the order you set.' : 'or drop them here'}
      </span>
      <input
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="sr-only"
        disabled={disabled}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          onAdd(files)
        }}
      />
    </label>
  )
}

type Reorder = ReturnType<typeof useReorder>

function PdfRow({
  entry: e,
  reorder,
  index,
  last,
  locked,
  busy,
  allowFront,
  allowBack,
  onRemove,
  onReorderPages,
  onRetryRead,
  onRole,
  onTitle,
  onRetryUpload,
}: { entry: PdfEntry; reorder: Reorder; index: number; last: boolean } & Flags & Omit<Actions, 'onAdd' | 'onReorder'>) {
  const [open, setOpen] = useState(false)
  const single = e.phase === 'ready' && e.pages.length === 1
  const multi = e.phase === 'ready' && e.pages.length > 1
  const color = e.pages.filter((p) => p.role === 'line-art').length
  const cover = e.pages.some((p) => p.role === 'front-cover')
  const back = e.pages.some((p) => p.role === 'back-cover')
  const failed = e.upload === 'failed'
  const bad = e.phase === 'error' || failed
  const first = e.pages[0]
  const canDrag = !locked && !busy
  return (
    <li
      ref={reorder.itemRef(e.key)}
      className={cn('relative rounded-2xl bg-paper ring-1', bad ? 'ring-2 ring-error/50' : 'ring-mist', reorder.dragging(e.key) && 'opacity-40')}
    >
      {reorder.lineBefore(index) ? <DropLine edge="top" /> : null}
      {last && reorder.lineAfterLast ? <DropLine edge="bottom" /> : null}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 p-2 pr-2.5">
        {!locked ? (
          <button {...reorder.gripProps(e.key)} className={cn('grid size-9 shrink-0 place-items-center rounded-lg text-graphite hover:bg-frost hover:text-ink disabled:opacity-30', canDrag && 'cursor-grab active:cursor-grabbing')}>
            <GripVertical className="size-5" />
          </button>
        ) : null}
        <Thumb entry={e} bad={bad} />
        <div className="min-w-0 flex-1 basis-40">
          <h3 className="truncate text-[0.9375rem] leading-tight font-semibold text-ink-deep" title={e.name}>
            {e.name}
          </h3>
          <p className="truncate text-[0.8125rem] leading-snug text-graphite" role="status">
            {e.phase === 'reading' ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner className="size-3.5" /> {e.readTotal ? `Reading page ${e.readDone} of ${e.readTotal}…` : 'Opening…'}
              </span>
            ) : e.phase === 'error' ? (
              <span className="text-error">{e.error}</span>
            ) : e.upload === 'uploading' ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner className="size-3.5" /> Uploading… {e.uploadDone} of {e.pages.filter((p) => p.role !== 'skip').length}
              </span>
            ) : e.upload === 'done' ? (
              <span className="inline-flex items-center gap-1 text-meadow-ink">
                <Check className="size-3.5" strokeWidth={3} /> Uploaded
              </span>
            ) : failed ? (
              <span className="text-error">Upload failed: {e.uploadError}</span>
            ) : (
              <>
                {size(e.size)}, {e.pages.length} {e.pages.length === 1 ? 'page' : 'pages'}
                {e.pages.length > 1 ? ` (${[color ? `${color} to color` : '', cover ? 'cover' : '', back ? 'back' : ''].filter(Boolean).join(', ') || 'all skipped'})` : ''}
              </>
            )}
          </p>
        </div>

        {single ? <PageControls entry={e} page={first} locked={locked} busy={busy} allowFront={allowFront} allowBack={allowBack} onRole={onRole} onTitle={onTitle} /> : null}
        {multi ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-semibold text-ink hover:bg-frost"
          >
            {e.pages.length} pages <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        ) : null}

        <div className="ml-auto flex shrink-0 items-center">
          {e.phase === 'error' && e.error?.includes('couldn’t be read') ? (
            <button type="button" onClick={() => onRetryRead(e.key)} className="mr-1 inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-semibold text-ink hover:bg-frost">
              <RotateCcw className="size-4" /> Try again
            </button>
          ) : null}
          {failed && !busy ? (
            <button type="button" onClick={onRetryUpload} className="mr-1 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-ink px-3 text-[0.875rem] font-semibold text-white hover:bg-ink-deep">
              <RotateCcw className="size-4" /> Retry
            </button>
          ) : null}
          {!locked || e.phase === 'error' ? (
            <button
              type="button"
              aria-label={`Remove ${e.name}`}
              title={`Remove ${e.name}`}
              disabled={busy}
              onClick={() => onRemove(e.key)}
              className="grid size-9 place-items-center rounded-lg text-graphite hover:bg-error/10 hover:text-error disabled:opacity-30"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
      </div>

      {multi && open ? <PageRows entry={e} locked={locked} busy={busy} allowFront={allowFront} allowBack={allowBack} onReorderPages={onReorderPages} onRole={onRole} onTitle={onTitle} /> : null}
    </li>
  )
}

function DropLine({ edge }: { edge: 'top' | 'bottom' }) {
  return <span aria-hidden className={cn('pointer-events-none absolute inset-x-3 z-10 h-1 rounded-full bg-ink', edge === 'top' ? '-top-2' : '-bottom-2')} />
}

function Thumb({ entry: e, bad }: { entry: PdfEntry; bad: boolean }) {
  const p = e.pages[0]
  if (e.phase === 'ready' && p)
    return <img src={p.preview} alt="" className="h-12 shrink-0 rounded-[3px] bg-white object-cover shadow-paper" style={{ aspectRatio: String(p.aspect) }} />
  return (
    <span className={cn('grid h-12 w-9 shrink-0 place-items-center rounded-[3px]', bad ? 'bg-error/10 text-error' : 'bg-frost text-ink')}>
      {bad ? <AlertTriangle className="size-5" /> : <FileText className="size-5" />}
    </span>
  )
}

/** The Cover / Color / Back / Skip choice for one page, and its title when it's a page to color. */
function PageControls({
  entry: e,
  page: p,
  locked,
  busy,
  allowFront,
  allowBack,
  onRole,
  onTitle,
}: { entry: PdfEntry; page: PageChoice } & Flags & Pick<Actions, 'onRole' | 'onTitle'>) {
  return (
    <>
      <div role="radiogroup" aria-label={`${e.name}, page ${p.number} is a`} className="flex shrink-0 rounded-full bg-snow p-0.5 ring-1 ring-mist">
        {ROLES.map((r) => {
          const off = (r.id === 'front-cover' && !allowFront) || (r.id === 'back-cover' && !allowBack)
          return (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={p.role === r.id}
              disabled={locked || busy || off}
              title={off ? 'This book already has one' : undefined}
              onClick={() => onRole(e.key, p.number, r.id)}
              className={cn('min-h-8 rounded-full px-2.5 text-[0.8125rem] font-semibold disabled:opacity-40', p.role === r.id ? 'bg-ink text-white' : 'text-graphite hover:bg-frost')}
            >
              {r.label}
            </button>
          )
        })}
      </div>
      {p.role === 'line-art' ? (
        <input
          aria-label={`Title for ${e.name}, page ${p.number}`}
          placeholder="Page title"
          value={p.title}
          disabled={locked || busy}
          maxLength={80}
          onChange={(ev) => onTitle(e.key, p.number, ev.target.value)}
          className="min-h-9 w-36 shrink-0 rounded-xl bg-snow px-3 text-[0.9375rem] ring-2 ring-mist outline-none ring-inset focus:ring-sky"
        />
      ) : null}
    </>
  )
}

/** The pages of a multi-page PDF, one row each, in the order they'll be added. */
function PageRows({
  entry: e,
  locked,
  busy,
  allowFront,
  allowBack,
  onReorderPages,
  onRole,
  onTitle,
}: { entry: PdfEntry } & Flags & Pick<Actions, 'onReorderPages' | 'onRole' | 'onTitle'>) {
  const reorder = useReorder(
    e.pages.map((p) => String(p.number)),
    (ids) => onReorderPages(e.key, ids.map(Number)),
    (id) => `${e.name}, page ${id}`,
    !locked && !busy,
  )
  return (
    <div className="border-t border-frost px-2 pb-2.5 pt-2">
      <ol className={cn('flex flex-col gap-2', reorder.isDragging && 'cursor-grabbing select-none')}>
        {e.pages.map((p, i) => (
          <li
            key={p.number}
            ref={reorder.itemRef(String(p.number))}
            className={cn('relative flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl bg-snow p-1.5 pr-2.5', p.role === 'skip' && 'opacity-60', reorder.dragging(String(p.number)) && 'opacity-40')}
          >
            {reorder.lineBefore(i) ? <DropLine edge="top" /> : null}
            {i === e.pages.length - 1 && reorder.lineAfterLast ? <DropLine edge="bottom" /> : null}
            {!locked ? (
              <button {...reorder.gripProps(String(p.number))} className="grid size-8 shrink-0 cursor-grab place-items-center rounded-lg text-graphite hover:bg-frost hover:text-ink active:cursor-grabbing disabled:opacity-30">
                <GripVertical className="size-4" />
              </button>
            ) : null}
            <img src={p.preview} alt={`${e.name}, page ${p.number}`} className="h-12 shrink-0 rounded-[3px] bg-white object-cover shadow-paper" style={{ aspectRatio: String(p.aspect) }} />
            <span className="min-w-14 flex-1 basis-14 text-[0.875rem] text-graphite">Page {p.number}</span>
            <PageControls entry={e} page={p} locked={locked} busy={busy} allowFront={allowFront} allowBack={allowBack} onRole={onRole} onTitle={onTitle} />
          </li>
        ))}
      </ol>
      <p className="sr-only" role="status" aria-live="polite">
        {reorder.announcement}
      </p>
    </div>
  )
}
