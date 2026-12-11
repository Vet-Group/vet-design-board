import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, Select, Skeleton, cn, formatNumber } from '@vet/ui'
import type { DesignBoardOptions, DesignTaskRow } from '../../types/design-board'
import { BoardCard } from './board-card'

/** The orders the gallery offers, by the server's sort keys (`design_board.SORTS`); the first is the server's default. */
export const GALLERY_SORTS = [
  { value: '', label: 'Hạn gần nhất' },
  { value: 'requested_at desc', label: 'Mới yêu cầu' },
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
  onOpen: (name: string) => void
  onPage: (page: number) => void
  onSort: (sort: string) => void
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const known = GALLERY_SORTS.some((entry) => entry.value === sort)
  const pager = (label: string) => (
    <nav aria-label={label} className="flex items-center gap-2 whitespace-nowrap text-[12.5px] text-muted">
      <span className="tabular-nums">
        Trang {formatNumber(page)}/{formatNumber(pages)} · {formatNumber(total)} task
      </span>
      <Button size="sm" variant="secondary" className="mobile:size-11 mobile:px-0" aria-label="Trang trước" disabled={page <= 1 || loading} onClick={() => onPage(page - 1)}>
        <ChevronLeft className="size-4" aria-hidden />
      </Button>
      <Button size="sm" variant="secondary" className="mobile:size-11 mobile:px-0" aria-label="Trang sau" disabled={page >= pages || loading} onClick={() => onPage(page + 1)}>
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
    <section aria-label="Ảnh task thiết kế" aria-busy={loading || undefined} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select aria-label="Sắp xếp ảnh" className="w-auto max-w-[220px]" value={known ? sort : ''} onChange={(event) => onSort(event.target.value)}>
          {GALLERY_SORTS.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
        {pager('Lật trang ảnh')}
      </div>
      {/* Another page or order is being read: the cards of the last one stay, dimmed, until the new ones arrive. */}
      <ul className={cn(GRID, 'transition-opacity duration-150 ease-out motion-reduce:transition-none', loading && 'opacity-60')}>
        {rows.map((row) => (
          <li key={row.name} className="min-w-0">
            <BoardCard card={row} options={options} density="wide" onOpen={onOpen} gallery />
          </li>
        ))}
      </ul>
      {pages > 1 ? <div className="flex justify-end">{pager('Lật trang ảnh, cuối trang')}</div> : null}
    </section>
  )
}
