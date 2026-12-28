import { Eye, SlidersHorizontal } from 'lucide-react'
import { useCallback, useRef, type ReactNode } from 'react'
import {
  Button,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
  type DayRange,
  type UiError,
} from '@vet/ui'
import { Combobox, type ComboOption } from '../../components/combobox'
import type { DesignBoardOptions, DesignBoardScope, DesignFilterTotals } from '../../types/design-board'
import { CreatedDaysFilter, type DateField } from './board-created-filter'
import { filterChips, type FilterPatch, type FilterScope, type FilterUrl } from './board-filter-defs'
import { FilterSections, Section } from './board-filter-panel'
import { FilterChip, type FreeCond } from './board-free-filter'
import { POPOVER_ORIGIN, popoverEnter, useChipFlip } from './board-motion'
import { FilterTotals } from './board-totals'
import { Toggle } from './board-toggle'

/** The designer picker's own entry for the tasks nobody holds: it sets `unassigned` and drops `designer`, as the old toggle did. */
const UNASSIGNED = '!'
export const FILTER_BUTTON = 'board-filter-button'

/** A view option of the board (lanes, priority first, compact cards): never a filter, so it is not counted and has no chip. */
export interface DisplayItem {
  key: string
  label: string
  checked: boolean
  onChange: (next: boolean) => void
}

export interface FilterBarProps {
  phone: boolean
  scope?: DesignBoardScope
  options: DesignBoardOptions | null
  stores: DesignBoardOptions['stores']
  /** The store of the address that this screen offers. */
  store: string | null
  url: FilterUrl
  free: FreeCond | null
  partner: boolean
  filterScope: Omit<FilterScope, 'url' | 'options' | 'free'>
  setFilter: (patch: FilterPatch) => void
  date: { field: DateField; from: string; to: string; onChange: (field: DateField, range: DayRange) => void }
  dateOpen: boolean
  onDateOpen: (open: boolean) => void
  filterOpen: boolean
  onFilterOpen: (open: boolean) => void
  /** The role's views, on the left of the row. */
  lead: ReactNode
  /** The buttons of the row that are on or off in place ("Của tôi", "Có ảnh", "Tôi yêu cầu"). */
  extras: ReactNode
  search: ReactNode
  /** The search of themes of the panel, with its suggestions. */
  themeSearch: ReactNode
  /** The phone's "+" beside the search. */
  create: ReactNode
  display: DisplayItem[]
  /** What the filters match; null where the person may not read it (a design partner). */
  totals: { data: DesignFilterTotals | null; loading: boolean; error: UiError | null } | null
  /** The view under the bar adds up a single source itself (the grid's bar): the line then says only what that leaves out. */
  footer: boolean
  /** One action beside the totals, for a view that cannot show what the filters match. */
  hint?: { label: string; onClick: () => void } | null
  /** The panel's "Xoá lọc" and the line's: the filters of the person, not their role's view. */
  ownFilters: number
  onClear: () => void
  /** The view under the bar holds its own "Xoá lọc" (it is empty, or its read failed): the line offers none. */
  clearBelow: boolean
}

/** Store or designer: one found by typing, dark on its border once it is set. */
function Picker({ label, all, options, value, onChange }: { label: string; all: string; options: ComboOption[]; value: string; onChange: (value: string) => void }) {
  return <Combobox aria-label={label} options={[{ value: '', label: all }, ...options]} value={value} onChange={onChange} className={cn('w-[140px] min-[1440px]:w-[180px] mobile:w-full', value && 'border-heading font-medium')} />
}

function ViewMenu({ items }: { items: DisplayItem[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" aria-label="Hiển thị" title="Hiển thị">
          <Eye className="size-4" aria-hidden />
          <span className="sr-only min-[1440px]:not-sr-only">Hiển thị</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Hiển thị">
        {items.map((item) => (
          // The menu stays open: the options are tried one after another.
          <DropdownMenuCheckboxItem key={item.key} checked={item.checked} onCheckedChange={item.onChange} onSelect={(event) => event.preventDefault()}>
            {item.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The filters of the head. One row holds what is used every day (the role's views, store, designer, the date, the button "Lọc",
 * the search, and "Hiển thị" for the view options); everything else waits in the panel "Lọc", in sections. Under the row a
 * line keeps its place for the totals and a chip for each filter that is on in the panel, so the count of "Lọc" is the chips
 * a person sees. A phone has the search and "Lọc" in the row, the date under it, and the same sections in a sheet.
 */
export function FilterBar(props: FilterBarProps) {
  const { phone, scope, options, stores, store, url, free, partner, filterScope, setFilter, date, dateOpen, onDateOpen, filterOpen, onFilterOpen, lead, extras, search, themeSearch, create, display, totals, footer, hint, ownFilters, onClear, clearBelow } = props
  const line = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement | null>(null)
  const chips = filterChips({ ...filterScope, url, options, free })
  useChipFlip(line, chips.map((chip) => chip.key))
  const count = chips.length
  const storeOptions = stores.map((entry) => ({ value: entry.name, label: entry.label || entry.name }))
  const designerOptions: ComboOption[] = [{ value: UNASSIGNED, label: 'Chưa giao' }, ...(options?.designers ?? []).map((entry) => ({ value: entry.name, label: entry.full_name || entry.name }))]
  const designer = url.unassigned ? UNASSIGNED : (url.designer ?? '')
  const people = (
    <>
      <Picker label="Store" all="Mọi store" options={storeOptions} value={store ?? ''} onChange={(next) => setFilter({ store: next || null })} />
      <Picker label="Designer" all="Mọi designer" options={designerOptions} value={designer} onChange={(next) => setFilter(next === UNASSIGNED ? { unassigned: 1, designer: null } : { designer: next || null, unassigned: null })} />
    </>
  )
  const phoneHead = (
    <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 mobile:col-span-1">
      {lead}
      {people}
      {extras}
    </div>
  )
  const sections = (
    <FilterSections
      url={url}
      scope={scope}
      options={options}
      free={free}
      partner={partner}
      list={filterScope.list}
      mayLimitDone={!filterScope.list && !filterScope.queueOn && !filterScope.doneRanged}
      themeSearch={themeSearch}
      setFilter={setFilter}
      onApplied={() => onFilterOpen(false)}
      head={phone ? phoneHead : undefined}
      display={
        phone && display.length ? (
          <Section title="Hiển thị">
            <div className="col-span-2 flex flex-wrap gap-2 mobile:col-span-1">
              {display.map((item) => (
                <Toggle key={item.key} pressed={item.checked} onChange={item.onChange}>
                  {item.label}
                </Toggle>
              ))}
            </div>
          </Section>
        ) : undefined
      }
    />
  )
  const label = count ? `Lọc (${count})` : 'Lọc'
  const trigger = (
    <Button id={FILTER_BUTTON} size="sm" aria-keyshortcuts="F" className={cn('mobile:h-11', count > 0 && 'border-heading')}>
      <SlidersHorizontal className="size-4" aria-hidden />
      {label}
    </Button>
  )
  const clear = () => {
    onClear()
    // The button pressed leaves with the filters: the focus goes to what holds the rest, the sheet's "Xong" or the panel.
    requestAnimationFrame(() => (phone ? document.getElementById('board-filter-done') : (panel.current ?? document.getElementById(FILTER_BUTTON)))?.focus())
  }
  const clearLine = () => {
    onClear()
    requestAnimationFrame(() => document.getElementById(FILTER_BUTTON)?.focus())
  }
  const dropChip = useCallback(
    (index: number, patch: FilterPatch) => {
      // The next chip keeps the focus (the one before when it was the last), else the button that opens them.
      const buttons = Array.from(line.current?.querySelectorAll<HTMLElement>('[data-chip] button') ?? [])
      const target = buttons[index + 1] ?? buttons[index - 1] ?? document.getElementById(FILTER_BUTTON)
      setFilter(patch)
      requestAnimationFrame(() => target?.focus())
    },
    [setFilter],
  )
  const clearButton =
    ownFilters > 0 && !clearBelow ? (
      <Button size="sm" variant="ghost" className="mobile:h-11" onClick={clearLine}>
        Xoá lọc
      </Button>
    ) : null
  const firstCondition = chips.findIndex((chip) => chip.key.startsWith('cond:'))
  const resultLine = (
    <div ref={line} className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
      {totals ? <FilterTotals footer={footer} totals={totals.data} loading={totals.loading} error={totals.error} /> : null}
      {hint ? (
        <Button size="sm" variant="secondary" className="mobile:h-11" onClick={hint.onClick}>
          {hint.label}
        </Button>
      ) : null}
      {chips.length ? (
        <div role="group" aria-label="Bộ lọc đang bật" className="flex min-w-0 flex-wrap items-center gap-2">
          {chips.map((chip, index) => (
            <span key={chip.key} className="contents">
              {index === firstCondition && (free?.rows.length ?? 0) > 1 ? <span className="text-sm text-secondary">{free?.match === 'all' ? 'Tất cả điều kiện:' : 'Bất kỳ điều kiện:'}</span> : null}
              <FilterChip id={chip.key} text={chip.text} drop="Bỏ lọc" onDrop={() => dropChip(index, chip.clear)} />
            </span>
          ))}
          {clearButton}
        </div>
      ) : (
        clearButton
      )}
    </div>
  )

  if (phone) {
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 flex-1">{search}</div>
          {create}
          <Dialog open={filterOpen} onOpenChange={onFilterOpen}>
            <DialogTrigger asChild>{trigger}</DialogTrigger>
            {/* The sheet's own bottom padding would let the body show under the buttons: the footer takes it. */}
            <DialogContent placement="bottom" title="Lọc" className="pb-0">
              <DialogBody>
                <div role="group" aria-label="Bộ lọc">
                  {sections}
                </div>
              </DialogBody>
              <DialogFooter className="pb-[calc(12px+env(safe-area-inset-bottom))]">
                {ownFilters > 0 ? (
                  <Button size="lg" variant="ghost" onClick={clear}>
                    Xoá lọc
                  </Button>
                ) : null}
                <DialogClose asChild>
                  <Button id="board-filter-done" size="lg" variant="primary">
                    Xong
                  </Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
        <div className="flex min-w-0">
          <CreatedDaysFilter scope={scope} field={date.field} from={date.from} to={date.to} open={dateOpen} onOpenChange={onDateOpen} onChange={date.onChange} />
        </div>
        {resultLine}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div role="group" aria-label="Bộ lọc" className="flex min-w-0 flex-wrap items-center gap-2">
        {lead}
        {people}
        {extras}
        <CreatedDaysFilter scope={scope} field={date.field} from={date.from} to={date.to} open={dateOpen} onOpenChange={onDateOpen} onChange={date.onChange} />
        <Popover open={filterOpen} onOpenChange={onFilterOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent
            ref={popoverEnter}
            style={POPOVER_ORIGIN}
            aria-label="Lọc"
            className="flex max-h-[min(72vh,640px)] w-[640px] animate-none flex-col overflow-hidden p-0"
            // The first field would open its suggestions at once: the focus waits on the panel, and Tab goes in.
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              panel.current?.focus()
            }}
          >
            <div ref={panel} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-3 outline-none">
              {sections}
            </div>
            <div className="flex min-h-12 items-center justify-between gap-3 border-t border-divider px-3 py-2">
              {totals ? <FilterTotals quiet totals={totals.data} loading={totals.loading} error={totals.error} /> : <span />}
              {ownFilters > 0 ? (
                <Button size="sm" variant="ghost" onClick={clear}>
                  Xoá lọc
                </Button>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
        <div className="flex min-w-[180px] flex-1 min-[1440px]:min-w-[240px]">{search}</div>
        {display.length ? <ViewMenu items={display} /> : null}
      </div>
      {resultLine}
    </div>
  )
}
