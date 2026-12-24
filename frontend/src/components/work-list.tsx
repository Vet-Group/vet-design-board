import { Search } from 'lucide-react'
import { Button, cn, formatNumber, SearchBox } from '@vet/ui'
import type { WholeList } from '../lib/design-queue-api'

/** Groups a person picks out of a time axis, each with how many tasks it holds; on a phone they scroll in a row of their own. */
export function FilterChips<T extends string>({ label, value, chips, onChange }: { label: string; value: T; chips: readonly { key: T; label: string; count?: number }[]; onChange: (key: T) => void }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex min-w-0 flex-wrap gap-1.5 mobile:-mx-(--vet-main-pad-x) mobile:flex-1 mobile:basis-[calc(100%+2*var(--vet-main-pad-x))] mobile:flex-nowrap mobile:overflow-x-auto mobile:px-(--vet-main-pad-x) mobile:py-0.5 mobile:[scrollbar-width:none]"
    >
      {chips.map((chip) => {
        const on = chip.key === value
        return (
          <button
            key={chip.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(chip.key)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium transition-colors mobile:h-11 mobile:px-3.5',
              on ? 'border-ink bg-ink text-on-ink' : 'border-line bg-surface text-fg hover:border-line-control',
            )}
          >
            {chip.label}
            {chip.count === undefined ? null : <span className={cn('tabular-nums', on ? 'opacity-80' : 'text-muted')}>{formatNumber(chip.count)}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** The search the server answers, by the start of an SKU, the code of a task or an order number; as wide as its row has room. */
export function WideSearch({ value, onSearch }: { value: string; onSearch: (text: string) => void }) {
  return (
    <div className="relative min-w-[220px] flex-1 mobile:min-w-0 [&_input]:w-full [&_input]:min-w-0 [&_input]:pl-9">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-icon" aria-hidden />
      <SearchBox value={value} onSearch={onSearch} label="Tìm số đơn, SKU, mã task" placeholder="Số đơn, SKU, mã task" />
    </div>
  )
}

/** The search over a whole list held in the browser. `found`: how many tasks match, null without a search. */
export function ListSearch({ label, value, onSearch, list, found }: { label: string; value: string; onSearch: (text: string) => void; list: WholeList; found: number | null }) {
  return (
    <div className="relative w-60 mobile:w-full [&_input]:w-full [&_input]:min-w-0 [&_input]:pl-9">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-icon" aria-hidden />
      <SearchBox value={value} onSearch={onSearch} label={label} placeholder="Tìm số đơn, SKU, tên" />
      {/* In the gap under the box, so nothing moves when it speaks. */}
      <p role="status" className="absolute right-0 top-full m-0 whitespace-nowrap text-[12.5px] leading-5 text-muted">
        {found !== null && list.rows ? searchNote(list, found) : null}
      </p>
    </div>
  )
}

const searchNote = (list: WholeList, found: number): string =>
  list.complete ? (found ? `${formatNumber(found)} việc khớp` : 'Không có việc nào khớp') : `Đang tìm trong ${formatNumber(list.rows?.length ?? 0)}/${formatNumber(list.total)} việc`

/** Under the axis: how far the list is read, or where it stopped. */
export function ListEnd({ list }: { list: WholeList }) {
  const far = `${formatNumber(list.rows?.length ?? 0)}/${formatNumber(list.total)}`
  if (list.failed)
    return (
      <div role="alert" className="ml-[158px] flex flex-wrap items-center gap-3 py-3 text-[14px] text-fg-2 mobile:ml-0">
        {list.complete ? 'Danh sách có thể đã cũ.' : `Chưa tải hết (${far}).`}
        <Button size="touch" onClick={list.complete ? list.reload : list.resume}>
          {list.complete ? 'Tải lại danh sách' : 'Tải tiếp danh sách'}
        </Button>
      </div>
    )
  return list.complete ? null : (
    <p role="status" className="m-0 ml-[158px] py-3 text-[14px] text-muted mobile:ml-0">
      Đang tải thêm ({far})
    </p>
  )
}
