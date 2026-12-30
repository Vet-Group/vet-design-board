import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Button, Select, Skeleton, cn, formatNumber } from '@vet/ui'
import type { DesignBoardOptions, DesignTaskRow } from '../../types/design-board'
import { BoardCard } from './board-card'

/** The gallery's order when the address names none: the newest requests, which have pictures, not the oldest deadlines. */
export const GALLERY_DEFAULT_SORT = 'requested_at desc'

/** The orders the gallery offers, by the server's sort keys (`design_board.SORTS`); the first is the gallery's default. */
const GALLERY_SORTS = [
  { value: GALLERY_DEFAULT_SORT, label: 'Mới yêu cầu' },
  { value: 'deadline asc', label: 'Hạn gần nhất' },
  { value: 'done_day desc', label: 'Mới xong' },
  { value: 'priority desc', label: 'Ưu tiên cao trước' },
  { value: 'sku asc', label: 'SKU A → Z' },
] as const

const GRID = 'm-0 grid list-none gap-3 p-0 [grid-template-columns:repeat(auto-fill,minmax(200px,1fr))] mobile:grid-cols-2 mobile:gap-2'

/**
 * The gallery ("Ảnh"): the tasks of the list's page as cards with their pictures large, in a grid, so a lead can run an
 * eye over the designs themselves. The same rows, filters and order as the list; each card says its status, which no
 * column says here, and opens the task's sheet.
 */
export function BoardGallery({
  rows,
  total,
  page,
  pageSize,
  sort,
  loading,
  options,
  empty,
  withPicture = false,
  onOpen,
  onPage,
  onSort,
}: {
  rows: DesignTaskRow[] | null
  total: number
  page: number
  pageSize: number
  sort: string
  loading: boolean
  options: DesignBoardOptions | null
  empty: ReactNode
  /** The rows are only the tasks that have a picture: the total says so. */
  withPicture?: boolean
  onOpen: (name: string) => void
  onPage: (page: number) => void
  onSort: (sort: string) => void
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const known = GALLERY_SORTS.some((entry) => entry.value === sort)
  const top = useRef<HTMLElement>(null)
  // The pager under the grid brings the new page's first row into view; the one above it is already there.
  const turn = (next: number, under: boolean) => {
    onPage(next)
    if (under) top.current?.scrollIntoView({ block: 'start' })
  }
  // Never disabled while a page is read: the focus stays on the button pressed, and the old cards stay, dimmed.
  const pager = (label: string, under = false) => (
    <nav aria-label={label} className="flex items-center gap-2 whitespace-nowrap text-[12.5px] text-muted">
      <span className="tabular-nums">
        Trang {formatNumber(page)}/{formatNumber(pages)} · {formatNumber(total)} task{withPicture ? ' có ảnh' : ''}
      </span>
      <Button size="sm" variant="secondary" className="mobile:size-11 mobile:px-0" aria-label="Trang trước" disabled={page <= 1} onClick={() => turn(page - 1, under)}>
        <ChevronLeft className="size-4" aria-hidden />
      </Button>
      <Button size="sm" variant="secondary" className="mobile:size-11 mobile:px-0" aria-label="Trang sau" disabled={page >= pages} onClick={() => turn(page + 1, under)}>
        <ChevronRight className="size-4" aria-hidden />
      </Button>
    </nav>
  )
  if (!rows) {
    return (
      <div role="status" aria-busy="true" aria-label="Đang tải ảnh" className={GRID}>
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="aspect-[4/5] rounded-card" />
        ))}
      </div>
    )
  }
  if (!rows.length) return <div className="rounded-card border border-line p-4 text-[13.5px] text-fg-2">{empty}</div>
  return (
    <section ref={top} aria-label="Ảnh task thiết kế" aria-busy={loading || undefined} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select aria-label="Sắp xếp ảnh" className="w-auto max-w-[220px]" value={sort} onChange={(event) => onSort(event.target.value)}>
          {/* An order the list's headers set and the gallery does not offer: named as it is, not shown as another. */}
          {known ? null : <option value={sort}>Theo thứ tự của danh sách</option>}
          {GALLERY_SORTS.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
        {pager('Lật trang ảnh')}
      </div>
      {/* Another page or order is being read: the cards of the last one stay, dimmed, until the new ones arrive. */}
      <ul role="list" className={cn(GRID, 'transition-opacity duration-150 ease-out', loading && 'opacity-60')}>
        {rows.map((row) => (
          <li key={row.name} className="min-w-0">
            <BoardCard card={row} options={options} density="wide" onOpen={onOpen} gallery />
          </li>
        ))}
      </ul>
      {pages > 1 ? <div className="flex justify-end">{pager('Lật trang ảnh, cuối trang', true)}</div> : null}
    </section>
  )
}
