import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type ColumnSizingState, type Row, type SortingState, type Table } from '@tanstack/react-table'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, ArrowUpDown, Barcode, Calendar, ChevronDown, ChevronRight, CircleChevronDown, CircleDot, Columns3, Flag, Hash, ListTree, Maximize2, Package, Pencil, Rows3, Store, TrendingUp, Type, User, type LucideIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Badge, Button, Checkbox, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, MOBILE_QUERY, Popover, PopoverContent, PopoverTrigger, Skeleton, cn, formatDate, formatNumber, formatServerDatetime, personColours, storeTone, useMediaQuery, type UiError } from '@vet/ui'
import { PriorityChip, SalesChip, STATUS_TONE } from '../../components/design-task-sheet'
import { columnOf, DESIGN_COLUMNS, DESIGN_GRID_SORT_LIMIT, DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, skuLabel, type DesignGrid } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignGridGroup, DesignGridTotals, DesignPriority, DesignTaskRow } from '../../types/design-board'
import { DueText, nameInitials, SkuText, storeLabel } from './board-card'
import { CellEditor, EDIT_FIELDS, isPicked, lockReason, mayEdit, patchOf, type EditField, type GridChange, type GridEdit, type Then } from './board-grid-edit'
import { ListCoverPreview } from './board-list-preview'

/*
 * The grid view of the board, laid out as a Lark Base grid so the people who worked there find their way: the row
 * number and the SKU stay put while the other columns scroll, the button over the row number (or Space) opens its task, rows group by one field
 * under headers that fold, the columns can be hidden, moved and widened, rows come in four heights, and a bar at the
 * bottom counts the rows and adds up rounds, sales and points. Only the rows near the window are in the page (the rest
 * of the height is a spacer, and each row's own height is measured), so a thousand rows read cost no more than a
 * screenful. The server sorts, groups and adds up over every row the filters match (`design_board.grid`), and the grid
 * reads the rows a page at a time as the person scrolls, each group on its own: what the bar and a group's header say
 * is of every row, not only of those read. The sort, the group and the setup of the columns (shown, order, widths, row
 * height) live in the address, so a saved view keeps them; an address with no setup takes the person's own choices on
 * this browser. The keyboard walks the cells of the rows read, also those out of the window (arrows, Home and End in a
 * row, Ctrl+Home and Ctrl+End to the first and last row; Space opens the task) and a group's header adds up the points
 * of its done tasks. The fields the server lets the person change edit in place (`board-grid-edit`); a cell that does
 * not says why on hover and focus. On a phone a tap on a row opens its task, as the list does.
 */

export const GRID_GROUPS = ['status', 'designer', 'design_store', 'category', 'priority', 'work_type'] as const
export type GridGroup = (typeof GRID_GROUPS)[number]
const GROUP_LABEL: Record<GridGroup, string> = {
  status: 'Trạng thái',
  designer: 'Designer',
  design_store: 'Store',
  category: 'Loại thiết kế',
  priority: 'Ưu tiên',
  work_type: 'Loại việc',
}

export const GRID_HEIGHT_KEYS = ['short', 'medium', 'tall', 'extra'] as const
type Height = (typeof GRID_HEIGHT_KEYS)[number]
const HEIGHTS: Record<Height, { label: string; cover: number; lines: string }> = {
  short: { label: 'thấp', cover: 24, lines: 'line-clamp-1' },
  medium: { label: 'vừa', cover: 40, lines: 'line-clamp-2' },
  tall: { label: 'cao', cover: 72, lines: 'line-clamp-3' },
  extra: { label: 'rất cao', cover: 112, lines: 'line-clamp-5' },
}

/** The columns a Lark user saw first; the others wait in "Cột". */
const SHOWN_FIRST = ['sku', 'theme', 'status', 'designer', 'deadline', 'priority', 'design_store', 'category', 'rounds_count', 'sales', 'points']
const INDEX_WIDTH = 52
/** What the pinned header and bottom bar cover of the box until they are measured; a row scrolled to clears them. */
const HEAD_HEIGHT = 36
const FOOT_HEIGHT = 34
/** Rows drawn beyond the window on each side. */
const OVERSCAN = 8
/** The heights a line has before it is measured (a row: its cover plus padding and border). */
const GROUP_HEIGHT = 33
const MORE_HEIGHT = 37
const ROW_EXTRA = 13

interface Prefs {
  hidden: string[]
  order: string[]
  sizes: ColumnSizingState
  height: Height
}

/** The setup as the address carries it (`cols=` the shown columns in order, `csize=` their widths as `id:px`, `rowh=` the row height); none: the person's own. */
export interface GridSetup {
  cols: string[] | null
  csize: string[] | null
  rowh: Height | null
}

const PREFS_KEY = 'vet.design.grid:'

function defaultPrefs(all: string[]): Prefs {
  return { hidden: all.filter((id) => !SHOWN_FIRST.includes(id)), order: all, sizes: {}, height: 'medium' }
}

function readGridPrefs(user: string, all: string[]): Prefs {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PREFS_KEY + user) ?? 'null') as Partial<Prefs> | null
    if (!saved) return defaultPrefs(all)
    const known = saved.order ?? []
    // A column added since the person saved comes at the end, hidden unless it is one shown first.
    const added = all.filter((id) => !known.includes(id))
    const sizes = Object.fromEntries(Object.entries(saved.sizes ?? {}).filter(([id, width]) => all.includes(id) && typeof width === 'number' && width > 0))
    return {
      order: [...known.filter((id) => all.includes(id)), ...added],
      // SKU is never hidden: it is the column that stays put, and "Cột" offers no box for it.
      hidden: [...(saved.hidden ?? []).filter((id) => id !== 'sku' && all.includes(id)), ...added.filter((id) => !SHOWN_FIRST.includes(id))],
      sizes,
      height: saved.height && Object.hasOwn(HEIGHTS, saved.height) ? saved.height : 'medium',
    }
  } catch {
    // Storage blocked or a value it cannot read: the grid as it first comes.
    return defaultPrefs(all)
  }
}

function usePrefs(user: string, all: string[]): [Prefs, (next: Partial<Prefs> | null) => void] {
  const [prefs, setPrefs] = useState(() => readGridPrefs(user, all))
  const change = (next: Partial<Prefs> | null) => {
    const value = next === null ? defaultPrefs(all) : { ...prefs, ...next }
    setPrefs(value)
    try {
      if (next === null) window.localStorage.removeItem(PREFS_KEY + user)
      else window.localStorage.setItem(PREFS_KEY + user, JSON.stringify(value))
    } catch {
      // A preference that cannot be saved is not worth an error message.
    }
  }
  return [prefs, change]
}

function setupOf(prefs: Prefs): GridSetup {
  const shown = ['sku', ...prefs.order.filter((id) => id !== 'sku' && !prefs.hidden.includes(id))]
  const sizes = Object.entries(prefs.sizes)
    .filter(([id, width]) => shown.includes(id) && Math.round(width) !== DEFAULT_WIDTHS[id])
    .map(([id, width]) => `${id}:${Math.round(width)}`)
  return { cols: shown, csize: sizes.length ? sizes : null, rowh: prefs.height === 'medium' ? null : prefs.height }
}

/** What an address with a setup draws: the columns it lists, in its order, the others hidden in the order the person keeps them. */
function prefsOfSetup(setup: GridSetup, local: Prefs, all: string[]): Prefs {
  const cols = [...new Set(setup.cols)].filter((id) => all.includes(id))
  // No `csize` (a link, an older view): the person's own widths for the columns shown.
  const sizes: ColumnSizingState = setup.csize ? {} : Object.fromEntries(Object.entries(local.sizes).filter(([id]) => cols.includes(id)))
  for (const part of setup.csize ?? []) {
    const [id = '', width] = part.split(':')
    if (all.includes(id) && Number(width) > 0) sizes[id] = Number(width)
  }
  return {
    order: [...cols, ...local.order.filter((id) => !cols.includes(id))],
    // SKU is never hidden, as in the person's own choices.
    hidden: all.filter((id) => id !== 'sku' && !cols.includes(id)),
    sizes,
    height: setup.rowh && Object.hasOwn(HEIGHTS, setup.rowh) ? setup.rowh : 'medium',
  }
}

/** The `sort` of the address (`deadline desc`; no direction: up) as the table's sorting. The sorts of the list are columns of the grid too; a name that is none sorts nothing. */
const sortingOf = (sort: string): SortingState => {
  const [id = '', direction] = sort.trim().split(/\s+/)
  return GRID_COLUMN_IDS.includes(id) ? [{ id, desc: direction === 'desc' }] : []
}
const sortOf = (sorting: SortingState) => (sorting[0] ? `${sorting[0].id} ${sorting[0].desc ? 'desc' : 'asc'}` : '')

interface Group {
  key: string
  label: string
  rank: number
  head: ReactNode
}

const STATUS_RANK: readonly string[] = [...DESIGN_COLUMNS, 'void']

function groupOf(by: GridGroup, found: DesignGridGroup, options: DesignBoardOptions | null): Group {
  const { key } = found
  switch (by) {
    case 'status': {
      const status = key as DesignTaskRow['status']
      return { key, label: DESIGN_STATUS_LABEL[status], rank: STATUS_RANK.indexOf(status), head: <Badge tone={STATUS_TONE[status]}>{DESIGN_STATUS_LABEL[status]}</Badge> }
    }
    case 'designer': {
      // Nobody's tasks first: they are the ones waiting for someone.
      const label = key ? found.label || key : 'Chưa giao'
      return { key, label, rank: key ? 1 : 0, head: key ? <Person user={key} name={label} /> : <span className="text-muted">{label}</span> }
    }
    case 'design_store': {
      const label = key ? storeLabel(options, key) : 'Không có store'
      return { key, label, rank: key ? 0 : 1, head: label }
    }
    case 'category': {
      const label = found.label || 'Chưa chọn loại'
      return { key, label, rank: key ? 0 : 1, head: label }
    }
    case 'priority': {
      const priority = Number(key) as DesignPriority
      return { key, label: DESIGN_PRIORITY_LABEL[priority], rank: -priority, head: priority ? <PriorityChip priority={priority} /> : DESIGN_PRIORITY_LABEL[priority] }
    }
    case 'work_type': {
      const type = key as DesignTaskRow['work_type']
      return { key, label: DESIGN_WORK_TYPE_LABEL[type], rank: 0, head: DESIGN_WORK_TYPE_LABEL[type] }
    }
  }
}

function Person({ user, name }: { user: string; name: string }) {
  const { color, background } = personColours(user)
  return (
    // A block, not an inline box: an inline one is as wide as the whole name, which then spills into the next cell.
    <span className="flex min-w-0 max-w-full items-center gap-1.5">
      <span aria-hidden className="grid size-5 flex-none place-items-center rounded-full text-[10px] font-semibold" style={{ color, background }}>
        {nameInitials(name)}
      </span>
      <span className="truncate">{name}</span>
    </span>
  )
}

const DASH = <span className="text-muted">—</span>
// A missing value sorts last whichever way the column is sorted.
const orNothing = <T,>(value: T | null | undefined): T | undefined => (value === null || value === '' ? undefined : value)

/** The columns the bar at the bottom adds up (`DesignGridTotals.sums`). */
const END = new Set(['rounds_count', 'sales', 'points'])

/** What kind of value a column holds, shown as a small icon before its name, the way a Lark Base grid marks its fields. */
const KIND_ICON: Record<string, LucideIcon> = {
  sku: Barcode,
  theme: Type,
  status: CircleDot,
  designer: User,
  requested_by: User,
  deadline: Calendar,
  requested_at: Calendar,
  done_day: Calendar,
  status_since: Calendar,
  priority: Flag,
  design_store: Store,
  work_type: CircleChevronDown,
  category: CircleChevronDown,
  product: Package,
  quantity: Hash,
  rounds_count: Hash,
  points: Hash,
  sales: TrendingUp,
}

function gridColumns(options: DesignBoardOptions | null, withSales: boolean, lines: string, cover: number, onOpen: (name: string) => void, phone = false): ColumnDef<DesignTaskRow>[] {
  const text = (value: string | null | undefined) => (value ? <span className={lines}>{value}</span> : DASH)
  const sales: ColumnDef<DesignTaskRow> = {
    id: 'sales',
    header: 'Sales',
    size: 90,
    accessorFn: (row) => row.sales ?? 0,
    sortDescFirst: true,
    cell: ({ row }) => (row.original.sales ? <SalesChip task={row.original} /> : DASH),
  }
  return [
    {
      id: 'sku',
      header: 'SKU',
      // On a phone the column that stays put leaves room for the others to scroll by.
      size: phone ? 150 : 220,
      enableHiding: false,
      accessorFn: (row) => orNothing(row.sku),
      sortUndefined: 'last',
      cell: ({ row }) => (
        <ListCoverPreview cover={row.original.cover}>
          {row.original.cover ? (
            <img
              src={row.original.cover}
              alt=""
              width={cover}
              height={cover}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              // A picture that fails to load leaves the SKU alone, never a broken image.
              onError={(event) => {
                event.currentTarget.hidden = true
              }}
              style={{ width: cover, height: cover }}
              className="flex-none rounded-[6px] border border-divider bg-app object-contain"
            />
          ) : null}
          {/* The cell takes the keyboard's focus (Enter or Space opens the task); the button is for the pointer. */}
          <button type="button" tabIndex={-1} data-task={row.original.name} onClick={() => onOpen(row.original.name)} className={cn('min-w-0 text-left text-[13px] font-semibold', row.original.sku ? 'font-mono [overflow-wrap:anywhere]' : 'text-muted')}>
            {row.original.sku ? <SkuText sku={row.original.sku} /> : skuLabel(row.original.sku)}
          </button>
        </ListCoverPreview>
      ),
    },
    { id: 'theme', header: 'Chủ đề', size: 160, accessorFn: (row) => orNothing(row.theme), sortUndefined: 'last', cell: ({ row }) => text(row.original.theme) },
    {
      id: 'status',
      header: 'Trạng thái',
      size: 120,
      accessorFn: (row) => STATUS_RANK.indexOf(columnOf(row)),
      cell: ({ row }) => <Badge tone={STATUS_TONE[columnOf(row.original)]}>{DESIGN_STATUS_LABEL[columnOf(row.original)]}</Badge>,
    },
    {
      id: 'designer',
      header: 'Designer',
      size: 140,
      accessorFn: (row) => orNothing(row.designer_name || row.designer),
      sortUndefined: 'last',
      cell: ({ row }) => (row.original.designer ? <Person user={row.original.designer} name={row.original.designer_name || row.original.designer} /> : <span className="text-muted">Chưa giao</span>),
    },
    {
      id: 'deadline',
      header: 'Hạn',
      size: 140,
      accessorFn: (row) => orNothing(row.deadline),
      sortUndefined: 'last',
      cell: ({ row }) =>
        row.original.deadline ? (
          <span className="whitespace-nowrap tabular-nums">
            <DueText card={row.original} />
          </span>
        ) : (
          DASH
        ),
    },
    {
      id: 'priority',
      header: 'Ưu tiên',
      size: 110,
      accessorFn: (row) => row.priority,
      sortDescFirst: true,
      cell: ({ row }) => (row.original.priority ? <PriorityChip priority={row.original.priority} /> : DASH),
    },
    {
      id: 'design_store',
      header: 'Store',
      size: 130,
      accessorFn: (row) => orNothing(row.design_store && storeLabel(options, row.design_store)),
      sortUndefined: 'last',
      // A store reads as a tag in its own colour, as the stores do everywhere else.
      cell: ({ row }) =>
        row.original.design_store ? (
          <span
            style={{ color: `var(--vet-store-${storeTone(row.original.design_store)})`, background: `var(--vet-store-${storeTone(row.original.design_store)}-bg)` }}
            className="inline-block max-w-full truncate rounded-pill px-2 py-px align-top text-[12px] font-medium"
          >
            {storeLabel(options, row.original.design_store)}
          </span>
        ) : (
          DASH
        ),
    },
    { id: 'work_type', header: 'Loại việc', size: 110, accessorFn: (row) => DESIGN_WORK_TYPE_LABEL[row.work_type], cell: ({ row }) => DESIGN_WORK_TYPE_LABEL[row.original.work_type] },
    { id: 'category', header: 'Loại thiết kế', size: 150, accessorFn: (row) => orNothing(row.category_name), sortUndefined: 'last', cell: ({ row }) => text(row.original.category_name) },
    { id: 'product', header: 'Sản phẩm', size: 130, accessorFn: (row) => orNothing(row.product), sortUndefined: 'last', cell: ({ row }) => text(row.original.product) },
    {
      id: 'quantity',
      header: 'Số lượng',
      size: 90,
      accessorFn: (row) => orNothing(row.quantity),
      sortUndefined: 'last',
      sortDescFirst: true,
      cell: ({ row }) => (row.original.quantity === null ? DASH : <span className="tabular-nums">{formatNumber(row.original.quantity)}</span>),
    },
    {
      id: 'requested_by',
      header: 'Người yêu cầu',
      size: 160,
      accessorFn: (row) => orNothing(row.requested_by_name || row.requested_by),
      sortUndefined: 'last',
      cell: ({ row }) => text(row.original.requested_by_name || row.original.requested_by),
    },
    {
      id: 'requested_at',
      header: 'Lúc yêu cầu',
      size: 140,
      accessorFn: (row) => orNothing(row.requested_at),
      sortUndefined: 'last',
      cell: ({ row }) => (row.original.requested_at ? <span className="whitespace-nowrap tabular-nums">{formatServerDatetime(row.original.requested_at)}</span> : DASH),
    },
    {
      id: 'done_day',
      header: 'Ngày xong',
      size: 120,
      accessorFn: (row) => orNothing(row.done_day),
      sortUndefined: 'last',
      cell: ({ row }) => (row.original.done_day ? <span className="tabular-nums">{formatDate(row.original.done_day)}</span> : DASH),
    },
    {
      id: 'status_since',
      header: 'Lần cập nhật cuối',
      size: 150,
      accessorFn: (row) => orNothing(row.status_since),
      sortUndefined: 'last',
      cell: ({ row }) => (row.original.status_since ? <span className="whitespace-nowrap tabular-nums">{formatServerDatetime(row.original.status_since)}</span> : DASH),
    },
    { id: 'rounds_count', header: 'Lần gửi', size: 90, accessorFn: (row) => row.rounds_count, sortDescFirst: true, cell: ({ row }) => <span className="tabular-nums">{formatNumber(row.original.rounds_count)}</span> },
    ...(withSales ? [sales] : []),
    {
      id: 'points',
      header: 'Điểm',
      size: 80,
      accessorFn: (row) => (row.status === 'done' ? orNothing(row.points) : undefined),
      sortUndefined: 'last',
      sortDescFirst: true,
      cell: ({ row }) => (row.original.points === null || row.original.status !== 'done' ? DASH : <span className="tabular-nums">{formatNumber(row.original.points)}</span>),
    },
  ]
}

/** Every column the grid knows, for the person's saved order: a partner, who sees no sales, keeps theirs too. */
const ALL_COLUMNS = gridColumns(null, true, '', 0, () => undefined)
export const GRID_COLUMN_IDS = ALL_COLUMNS.map((column) => column.id as string)
/** The width each column comes with: only a width that differs from it goes to the address (a saved view's query is short). */
const MIN_WIDTH = 60
const MAX_WIDTH = 600
/** What an arrow key on a column's edge widens or narrows it by. */
const RESIZE_STEP = 16
const DEFAULT_WIDTHS = Object.fromEntries(ALL_COLUMNS.map((column) => [column.id as string, column.size]))

/** On a phone a tap on a row opens its task, unless it was on a button or a link, or ended a text selection. */
const rowClick = (open: () => void) => (event: MouseEvent) => {
  if ((event.target as HTMLElement).closest('button, a') || window.getSelection()?.toString()) return
  open()
}

/** A click that is the cell's own: not on a button, a link or a field in it, nor in a pop-up drawn apart from it (React passes those on to the cell). */
const ownClick = (event: MouseEvent) => event.currentTarget.contains(event.target as Node) && !(event.target as HTMLElement).closest('button, a, input')

const pinned = (id: string) => (id === 'sku' ? { left: INDEX_WIDTH } : undefined)

type Line = Row<DesignTaskRow>
type Measure = (node: HTMLTableRowElement | null) => void

/** The key a folded group is remembered by: with the field it groups by, so that another field starts with every group open. */
const foldKey = (by: GridGroup | null, key: string) => `${by}:${key}`

/**
 * What the grid lists, top to bottom: a group's header, a row, or the end of a group's rows read so far. `at` is its
 * `aria-rowindex`; the end of the rows has none.
 */
type Item =
  | { kind: 'group'; key: string; at: number; entry: Group & { count: number; points: number } }
  | { kind: 'row'; key: string; at: number; row: Line; number: number }
  | { kind: 'more'; key: string; group: string; count: number }

/** A change of one cell the grid shows until a read of the rows that started after the server took it came back. */
interface Pending {
  task: string
  field: EditField
  patch: Partial<DesignTaskRow>
  /** The rereads asked when the server took it (`DesignGrid.asked`); null until then. */
  after: number | null
  /** Which edit of the cell it is: an answer to an older one changes nothing. */
  turn: number
}

const clamp = (value: number, last: number) => Math.min(Math.max(value, 0), last)

/** What a row asks of the grid; one object for every row, so the memoised rows keep their render. */
interface CellActions {
  open: (name: string) => void
  focusRow: (id: string) => void
  edit: (task: string, field: EditField, seed: string | null) => void
  commit: (row: DesignTaskRow, field: EditField, change: GridChange, then: Then) => void
  cancel: (task: string, field: EditField, then: Then) => void
}

interface GridRowProps {
  row: Line
  /** The key of its line in the list. */
  itemKey: string
  number: number
  /** Its place in the list, and its `aria-rowindex`; `measure` gives the list the height it has. */
  index: number
  at: number
  measure: Measure
  /** The column of this row the Tab key stops on; null: another row holds the stop. */
  stopCol: string | null
  open: boolean
  /** The columns drawn: a row is drawn again when they change. */
  layout: unknown
  options: DesignBoardOptions | null
  /** Whether the cells edit in place: on a computer, when the board passed what saves. */
  editing: boolean
  /** On a phone a tap on the row opens its task. */
  phone: boolean
  /** The open editor of this row, if any. */
  editor: { field: EditField; seed: string | null } | null
  /** The fields of this row whose change is on its way to the server. */
  busy: readonly EditField[] | undefined
  act: CellActions
}

const EDIT_MARK = 'pointer-events-none absolute right-1.5 top-2 size-3.5 text-muted group-hover/cell:text-fg-2 group-focus/cell:text-fg-2'

/** One row. Memoised: a move of the focus or of the editor draws the rows it concerns, not the thousand others. */
const GridRow = memo(function GridRow({ row, itemKey, number, index, at, measure, stopCol, open, options, editing, phone, editor, busy, act }: GridRowProps) {
  const tint = open ? 'bg-selected' : 'bg-surface group-hover:bg-app'
  return (
    <tr
      ref={measure}
      data-index={index}
      data-key={itemKey}
      data-row={row.id}
      aria-rowindex={at}
      onFocus={() => act.focusRow(row.id)}
      onClick={phone ? rowClick(() => act.open(row.id)) : undefined}
      aria-current={open ? 'true' : undefined}
      // The margin keeps a row that comes into view clear of the pinned header and footer.
      className={cn('group scroll-my-10', phone && 'cursor-pointer')}
    >
      <td role="gridcell" className={cn('sticky left-0 z-[1] border-b border-r border-divider px-2 py-1.5 text-right align-top text-[12px] tabular-nums text-muted', tint)}>
        <span className={cn('group-focus-within:invisible group-hover:invisible', open && 'invisible')}>{formatNumber(number)}</span>
        {/* Where a Lark Base grid has "Expand Details": always there for the keyboard, seen on the row's hover and focus. */}
        <button
          type="button"
          data-cell="#"
          tabIndex={stopCol === '#' ? 0 : -1}
          aria-label={`Mở task ${skuLabel(row.original.sku)}`}
          onClick={() => act.open(row.id)}
          className={cn(
            'absolute inset-0 m-auto grid size-6 place-items-center rounded-control text-muted opacity-0 outline-none hover:bg-app hover:text-fg focus:opacity-100 focus:outline-2 focus:outline-accent group-focus-within:opacity-100 group-hover:opacity-100',
            open && 'opacity-100',
          )}
        >
          <Maximize2 aria-hidden className="size-3.5" />
        </button>
      </td>
      {row.getVisibleCells().map((cell) => {
        const id = cell.column.id
        const body = flexRender(cell.column.columnDef.cell, cell.getContext())
        const field = editing && EDIT_FIELDS.has(id) ? (id as EditField) : null
        const saving = field !== null && busy?.includes(field) === true
        const can = field !== null && !saving && mayEdit(field, row.original, options)
        const reason = field !== null && !saving && !can ? lockReason(field, row.original, options) : null
        const tip = reason ? `lock-${row.id}-${id}` : undefined
        const opened = can && editor?.field === field ? editor : null
        return (
          <td
            key={cell.id}
            role="gridcell"
            data-cell={id}
            data-reason={reason ?? undefined}
            // The reason is for whoever rests the pointer on a locked cell, and for a screen reader: a click on it says nothing.
            title={reason ?? undefined}
            aria-describedby={tip}
            tabIndex={stopCol === id ? 0 : -1}
            // In a grid that edits, every cell that does not is said to be read only.
            aria-readonly={editing && !can ? true : undefined}
            aria-busy={saving || undefined}
            onClick={can && isPicked(field) && !opened ? (event) => ownClick(event) && act.edit(row.id, field, null) : undefined}
            onDoubleClick={can && !isPicked(field) && !opened ? (event) => ownClick(event) && act.edit(row.id, field, null) : undefined}
            className={cn(
              'group/cell border-b border-r border-divider px-2 py-1.5 align-top text-[13px] outline-none last:border-r-0 focus:outline-2 focus:-outline-offset-2 focus:outline-accent',
              tint,
              END.has(id) && 'text-right',
              id === 'sku' ? 'sticky z-[1]' : 'relative',
              can && !opened && 'cursor-pointer pr-6 hover:shadow-[inset_0_0_0_1px_var(--color-line-strong)]',
            )}
            style={pinned(id)}
          >
            {opened && field ? (
              <CellEditor field={field} row={row.original} options={options} seed={opened.seed} onCommit={(change, then) => act.commit(row.original, field, change, then)} onCancel={(then) => act.cancel(row.id, field, then)}>
                {body}
              </CellEditor>
            ) : (
              body
            )}
            {/* The mark of a cell that edits: always there, faint, and clearer on the cell's hover and focus. A locked cell has none. */}
            {can && !opened ? (
              isPicked(field) ? (
                <ChevronDown aria-hidden className={EDIT_MARK} />
              ) : (
                <Pencil aria-hidden className={EDIT_MARK} />
              )
            ) : null}
            {reason ? (
              <span id={tip} className="sr-only">
                {reason}
              </span>
            ) : null}
            {saving ? <span aria-hidden className="absolute right-1.5 top-2.5 size-1.5 animate-pulse rounded-full bg-accent" /> : null}
          </td>
        )
      })}
    </tr>
  )
})

/** What the orders total of a grid past `DESIGN_GRID_SORT_LIMIT` tasks adds up: the rows the server reads, in its order. */
const PARTIAL_SUM = `Cộng đơn của ${formatNumber(DESIGN_GRID_SORT_LIMIT)} task đầu: task trên bảng trước, rồi theo hạn`

/** Why the bar adds up no points over tasks of the board and rows from Lark: they are paid from different books. */
const SPLIT_POINTS = 'Điểm ERP và điểm Lark tính riêng, xem ở dòng trên lưới'

export function BoardGrid({
  user,
  grid,
  options,
  withSales,
  splitPoints = false,
  group,
  sort,
  setup,
  openRow,
  empty,
  edit,
  onGroup,
  onSort,
  onSetup,
  onOpen,
}: {
  user: string
  /** What the grid draws: its totals (null while the first read has not answered) and the rows read so far. */
  grid: DesignGrid
  options: DesignBoardOptions | null
  withSales: boolean
  /** The rows are of both sources (or it is not known yet): the bar shows no sum of their points. */
  splitPoints?: boolean
  group: GridGroup | null
  /** The `sort` of the address. */
  sort: string
  setup: GridSetup
  openRow: string | null
  empty: ReactNode
  /** What changes a row in place; none: the grid only reads. */
  edit?: GridEdit
  onGroup: (group: GridGroup | null) => void
  onSort: (sort: string) => void
  /** Writes the setup to the address (replacing the entry: a width is not a page to go back to). */
  onSetup: (setup: GridSetup) => void
  onOpen: (name: string) => void
}) {
  const { totals, rows: loaded } = grid
  const [local, setLocal] = usePrefs(user, GRID_COLUMN_IDS)
  const { cols, csize, rowh } = setup
  const prefs = useMemo(() => (cols ? prefsOfSetup({ cols, csize, rowh }, local, GRID_COLUMN_IDS) : local), [cols, csize, rowh, local])
  // A choice is kept for the next visit and written to the address, where a saved view takes it from.
  const setPrefs = (next: Partial<Prefs> | null) => {
    setLocal(next)
    onSetup(setupOf(next === null ? defaultPrefs(GRID_COLUMN_IDS) : { ...prefs, ...next }))
  }
  // An address with no setup (a link, a view saved before the grid was set up) is drawn with the person's own, and says so.
  useEffect(() => {
    if (!cols) onSetup(setupOf(prefs))
  }, [cols, prefs, onSetup])
  const sorting = useMemo(() => sortingOf(sort), [sort])
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  // The cell the Tab key stops on: the row and the column that last held the focus, else the SKU of the first row.
  const [cursor, setCursor] = useState<string | null>(null)
  const [cursorCol, setCursorCol] = useState('sku')
  // The one editor that is open, if any (`board-grid-edit`): it is drawn by its own cell only.
  const [editor, setEditor] = useState<{ task: string; field: EditField; seed: string | null } | null>(null)
  // The changes on their way to the server, or back from it and not yet read again, by cell: the rows show them meanwhile.
  const [pending, setPending] = useState<Record<string, Pending>>({})
  // The cell a key or a closed editor sends the focus to: it takes it once the list has scrolled to its row and drawn
  // it. `gentle`: only when the focus was lost (the editor that closed held it), never from where the person put it.
  const arriving = useRef<{ row: string; col: string; gentle: boolean } | null>(null)
  // The line that holds the focus (a group's header, the end of the rows) stays drawn when it scrolls out of the window.
  const [held, setHeld] = useState<string | null>(null)
  // Why the focused cell does not edit, drawn over the grid.
  const [tip, setTip] = useState<{ text: string; left: number; top: number; above: boolean } | null>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const phone = useMediaQuery(MOBILE_QUERY)
  // A phone keeps the tap that opens the task: its cells do not edit.
  const editing = Boolean(edit) && !phone
  // Every row read, in no order, with the changes not yet read back: the table keeps them by name, and each group draws its own.
  const everyRow = useMemo(() => {
    const shown = Object.values(pending).filter((change) => change.after === null || change.after > grid.fresh)
    return Object.values(loaded)
      .flat()
      .map((row) => shown.reduce((now, change) => (change.task === row.name ? { ...now, ...change.patch } : now), row))
  }, [loaded, pending, grid.fresh])
  // A change the rows read since hold is the rows' own now.
  useEffect(() => {
    setPending((now) => (Object.values(now).some((change) => change.after !== null && change.after <= grid.fresh) ? Object.fromEntries(Object.entries(now).filter(([, change]) => change.after === null || change.after > grid.fresh)) : now))
  }, [grid.fresh])
  // The fields of each row being saved.
  const busy = useMemo(() => {
    const found: Record<string, EditField[]> = {}
    for (const change of Object.values(pending)) if (change.after === null) (found[change.task] ??= []).push(change.field)
    return found
  }, [pending])
  const editRow = editor ? everyRow.find((row) => row.name === editor.task) : undefined
  // An editor whose edit the server no longer offers (the row was read again) closes by itself, and its cell takes the focus back.
  const active = editor && editing && editRow && mayEdit(editor.field, editRow, options) && !busy[editor.task]?.includes(editor.field) ? editor : null
  useEffect(() => {
    if (editor && !active) {
      setEditor(null)
      arriving.current = { row: editor.task, col: editor.field, gentle: true }
    }
  }, [editor, active])
  const height = HEIGHTS[prefs.height]
  const columns = useMemo(() => gridColumns(options, withSales, height.lines, height.cover, onOpen, phone), [options, withSales, height.lines, height.cover, onOpen, phone])
  // Kept as they are while the choices are, so the table's own caches and the memoised rows hold between renders.
  const columnVisibility = useMemo(() => Object.fromEntries(prefs.hidden.map((id) => [id, false])), [prefs.hidden])
  // SKU leads whatever order the person chose: it is the column that stays put.
  const columnOrder = useMemo(() => ['sku', ...prefs.order.filter((id) => id !== 'sku')], [prefs.order])
  // TanStack Table hands back one stable table object; the React Compiler skips memoizing this component, which is expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: everyRow,
    columns,
    getRowId: (row) => row.name,
    getCoreRowModel: getCoreRowModel(),
    // The server sorts: the table only says which column and which way.
    manualSorting: true,
    state: {
      sorting,
      columnVisibility,
      columnOrder,
      columnSizing: prefs.sizes,
    },
    onSortingChange: (updater) => onSort(sortOf(typeof updater === 'function' ? updater(sorting) : updater)),
    // One column at a time: the address holds one.
    enableMultiSort: false,
    // The new width applies when the drag ends: the rows are drawn once, not on every move of the mouse.
    onColumnSizingChange: (updater) => setPrefs({ sizes: typeof updater === 'function' ? updater(prefs.sizes) : updater }),
    columnResizeMode: 'onEnd',
    defaultColumn: { minSize: MIN_WIDTH, maxSize: MAX_WIDTH },
  })
  const resizing = table.getState().columnSizingInfo

  const { total: totalRows, groups: found } = totals ?? { total: 0, groups: null }
  const { done: finished } = grid
  const byName = table.getRowModel().rowsById
  // The grid as a list: a group's header, the rows of the group read so far, and under them the end of its rows when more can be read.
  const { groups, items, rows, slot, rowCount } = useMemo(() => {
    const entries = group && found ? found.map((one) => ({ ...groupOf(group, one, options), count: one.count, points: one.points })).sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, 'vi')) : null
    const list: Item[] = []
    const shown: Line[] = []
    const places = new Map<string, number>()
    let number = 0
    // The header row of the table is the first row; a group's rows count in full, read or not, so a row keeps its index
    // as more come; those of a folded group are not in the table.
    let at = 1
    for (const entry of entries ?? [null]) {
      const key = entry?.key ?? ''
      const count = entry?.count ?? totalRows
      if (entry) list.push({ kind: 'group', key: `group:${foldKey(group, key)}`, at: ++at, entry })
      if (!entry || !shut.has(foldKey(group, key))) {
        const lines = (loaded[key] ?? []).flatMap((row) => byName[row.name] ?? [])
        lines.forEach((row, index) => {
          places.set(row.id, list.length)
          shown.push(row)
          list.push({ kind: 'row', key: `row:${row.id}`, at: at + index + 1, row, number: ++number })
        })
        if ((loaded[key]?.length ?? 0) < count && !finished.has(key)) list.push({ kind: 'more', key: `more:${key}`, group: key, count })
        at += count
      }
    }
    return { groups: entries, items: list, rows: shown, slot: places, rowCount: at }
  }, [group, found, totalRows, options, shut, loaded, byName, finished])
  // The row the Tab key stops on, the row of the open editor and the line that holds the focus stay drawn when they
  // scroll out of the window: the focus must not be lost.
  const tabStop = cursor !== null && slot.has(cursor) ? cursor : rows[0]?.id
  const pins = [...[tabStop, active?.task].map((id) => (id === undefined ? undefined : slot.get(id))), held === null ? undefined : items.findIndex((item) => item.key === held)].filter((place): place is number => place !== undefined && place >= 0)
  // What the pinned header and bottom bar cover of the box: the list starts below the header, and a row scrolled to
  // clears both.
  const showing = totals !== null && totals.total > 0
  const [bars, setBars] = useState({ head: HEAD_HEIGHT, foot: FOOT_HEIGHT })
  useLayoutEffect(() => {
    const head = tableRef.current?.tHead?.offsetHeight || HEAD_HEIGHT
    const foot = tableRef.current?.tFoot?.offsetHeight || FOOT_HEIGHT
    setBars((now) => (now.head === head && now.foot === foot ? now : { head, foot }))
  }, [showing, phone])
  // The list keeps the heights it measured by these keys and rebuilds its layout when the function changes: with the
  // lines and the row height (the lines not yet measured take the new estimate), not on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const itemKey = useCallback((index: number) => items[index]?.key ?? index, [items, height.cover])
  const virtual = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => {
      const item = items[index]
      return item?.kind === 'row' ? height.cover + ROW_EXTRA : item?.kind === 'more' ? MORE_HEIGHT : GROUP_HEIGHT
    },
    getItemKey: itemKey,
    overscan: OVERSCAN,
    scrollMargin: bars.head,
    scrollPaddingStart: bars.head,
    scrollPaddingEnd: bars.foot,
    rangeExtractor: (range) => [...new Set([...defaultRangeExtractor(range), ...pins])].sort((a, b) => a - b),
  })
  // The columns the keyboard walks: the row's button, then the columns shown.
  const navColumns = ['#', ...table.getVisibleLeafColumns().map((column) => column.id)]
  const stopColumn = navColumns.includes(cursorCol) ? cursorCol : 'sku'
  const cellOf = (row: string, col: string) => tableRef.current?.querySelector<HTMLElement>(`tr[data-row="${row}"] [data-cell="${col}"]`) ?? null
  /** Scrolls the box sideways so a cell the keyboard reached is clear of the pinned row number and SKU. */
  const reveal = (cell: HTMLElement) => {
    const box = scroller.current
    if (!box || cell.tagName !== 'TD' || cell.dataset.cell === 'sku') return
    const pinnedEnd = INDEX_WIDTH + (table.getColumn('sku')?.getSize() ?? 0)
    if (cell.offsetLeft < box.scrollLeft + pinnedEnd) box.scrollLeft = cell.offsetLeft - pinnedEnd
    else if (cell.offsetLeft + cell.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = cell.offsetLeft + cell.offsetWidth - box.clientWidth
  }
  useEffect(() => {
    const to = arriving.current
    if (to === null) return
    const cell = cellOf(to.row, to.col)
    if (cell) {
      arriving.current = null
      if (to.gentle && document.activeElement !== document.body && document.activeElement !== null) return
      cell.focus({ preventScroll: true })
      reveal(cell)
    } else if (!slot.has(to.row)) {
      // The row left on the next read: the focus that was lost goes to the cell the Tab key stops on.
      arriving.current = to.gentle && tabStop !== undefined && tabStop !== to.row ? { row: tabStop, col: stopColumn, gentle: true } : null
    }
  })
  /** Sends the focus to a cell, scrolling its row into view. */
  const go = (row: string, col: string, gentle = false) => {
    const place = slot.get(row)
    if (place === undefined) return
    arriving.current = { row, col, gentle }
    setCursor(row)
    setCursorCol(col)
    virtual.scrollToIndex(place, { align: 'auto' })
  }
  /** An editor closed: the focus goes to its cell, or on to the next one, unless the person clicked elsewhere. */
  const finish = (task: string, field: EditField, then: Then) => {
    setEditor(null)
    if (then === 'away') return
    const index = rows.findIndex((row) => row.id === task)
    const at = navColumns.indexOf(field)
    const next = rows[clamp(index + (then === 'down' ? 1 : 0), rows.length - 1)]
    const col = navColumns[clamp(at + (then === 'next' ? 1 : then === 'previous' ? -1 : 0), navColumns.length - 1)]
    if (index >= 0 && next && col) go(next.id, col, true)
  }
  const turns = useRef(0)
  // The saves of each task, one after another: two at once would meet on the task's history, and the second be refused.
  const saving = useRef(new Map<string, Promise<unknown>>())
  /** Shows the change at once and sends it; a refusal (which the board says) puts the old value back and reads the rows again. */
  const commit = (row: DesignTaskRow, field: EditField, change: GridChange, then: Then) => {
    finish(row.name, field, then)
    if (!edit) return
    const key = `${row.name}:${field}`
    const turn = ++turns.current
    setPending((now) => ({ ...now, [key]: { task: row.name, field, patch: patchOf(change, options), after: null, turn } }))
    const settle = (ok: boolean) =>
      setPending((now) => {
        const mine = now[key]
        if (mine?.turn !== turn) return now
        if (ok) return { ...now, [key]: { ...mine, after: grid.asked() } }
        return Object.fromEntries(Object.entries(now).filter(([cell]) => cell !== key))
      })
    const sent = (saving.current.get(row.name) ?? Promise.resolve()).then(() => edit.save(row, change))
    const queued = sent.catch(() => undefined)
    saving.current.set(row.name, queued)
    void queued.then(() => saving.current.get(row.name) === queued && saving.current.delete(row.name))
    sent.then(
      () => settle(true),
      () => {
        settle(false)
        edit.reload()
      },
    )
  }
  // What the memoised rows call: one object, which reads what is current when it runs.
  const latest = useRef({ onOpen, finish, commit })
  useEffect(() => {
    latest.current = { onOpen, finish, commit }
  })
  const act = useMemo<CellActions>(
    () => ({
      open: (name) => latest.current.onOpen(name),
      focusRow: (id) => setCursor(id),
      edit: (task, field, seed) => setEditor((now) => (now?.task === task && now.field === field ? now : { task, field, seed })),
      commit: (row, field, change, then) => latest.current.commit(row, field, change, then),
      cancel: (task, field, then) => latest.current.finish(task, field, then),
    }),
    [],
  )
  // Which line holds the focus, by its key: it is drawn while the focus is in the table; a cell that holds it is the stop of the Tab key.
  const holdFocus = (event: FocusEvent<HTMLTableElement>) => {
    const target = event.target as HTMLElement
    setHeld(target.closest('tr[data-key]')?.getAttribute('data-key') ?? null)
    if (target.dataset.cell !== undefined && target.closest('tr[data-row]')) setCursorCol(target.dataset.cell)
    // A click or an arrow key on a locked cell says nothing: its reason comes on its hover, or on the Enter or F2 that asks for it.
    setTip(null)
  }
  const releaseFocus = (event: FocusEvent<HTMLTableElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setHeld(null)
    setTip(null)
  }
  /** Draws why the focused cell does not edit, under it (over it near the bottom of the window). */
  const showTip = (target: EventTarget | null) => {
    const cell = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-reason]') : null
    const text = cell?.dataset.reason
    if (!cell || !text) return setTip(null)
    const box = cell.getBoundingClientRect()
    const below = box.bottom + 48 < window.innerHeight
    const at = { text, left: box.left, top: below ? box.bottom + 4 : box.top - 4, above: !below }
    setTip((now) => (now && now.text === at.text && now.left === at.left && now.top === at.top ? now : at))
  }
  /**
   * On a cell: the arrow keys move to the next cell, Home and End to the ends of the row, Ctrl+Home and Ctrl+End to the
   * first and last row, however far; Space (or Ctrl+Enter) opens the task; Enter or F2 edits a cell that edits (Enter
   * opens the task from a cell that never edits), and a key typed on a typed field starts it with that key. Keys of
   * what is inside a cell (an editor, its pop-up) are left alone.
   */
  const walkCells = (event: KeyboardEvent<HTMLTableElement>) => {
    const from = event.target as HTMLElement
    const col = from.dataset.cell
    const id = from.closest<HTMLElement>('tr[data-row]')?.dataset.row
    if (col === undefined || id === undefined) return
    const { key } = event
    // Any key but the one that asks for an edit takes the reason down (Escape, and a move the edge of the grid clamps).
    if (key !== 'Enter' && key !== 'F2') setTip(null)
    // The row's button opens the task itself.
    if (col === '#' && (key === 'Enter' || key === ' ')) return
    const task = byName[id]?.original
    const field = editing && EDIT_FIELDS.has(col) ? (col as EditField) : null
    const can = field !== null && task !== undefined && mayEdit(field, task, options) && !busy[id]?.includes(field)
    const index = rows.findIndex((row) => row.id === id)
    const at = navColumns.indexOf(col)
    const command = event.ctrlKey || event.metaKey
    let to: [number, number] | null = null
    if (key === ' ' || (key === 'Enter' && command)) onOpen(id)
    else if (key === 'Enter' || key === 'F2') {
      if (can) act.edit(id, field, null)
      else if (key === 'Enter' && field === null) onOpen(id)
      // A locked cell opens nothing: it says why, quietly, under itself.
      else {
        showTip(from)
        return
      }
    } else if (can && !isPicked(field) && key.length === 1 && !command && !event.altKey) act.edit(id, field, key)
    else if (key === 'ArrowDown' || key === 'ArrowUp') to = [index + (key === 'ArrowDown' ? 1 : -1), at]
    else if (key === 'ArrowLeft' || key === 'ArrowRight') to = [index, at + (key === 'ArrowRight' ? 1 : -1)]
    else if (key === 'Home' || key === 'End') to = command ? [key === 'Home' ? 0 : rows.length - 1, at] : [index, key === 'Home' ? 0 : navColumns.length - 1]
    else return
    event.preventDefault()
    if (!to) return
    const next = rows[clamp(to[0], rows.length - 1)]
    const nextCol = navColumns[clamp(to[1], navColumns.length - 1)]
    if (next && nextCol) go(next.id, nextCol)
  }

  // The sort of the address, if this table has its column (a partner's address may name sales, which they do not see).
  const sortColumn = sorting[0] ? table.getAllLeafColumns().find((column) => column.id === sorting[0]?.id) : undefined
  const sorted = sortColumn && sorting[0] ? { column: sortColumn, desc: sorting[0].desc } : null
  const sortable = table.getAllLeafColumns().filter((column) => column.getCanSort() && (column.getIsVisible() || column === sortColumn))
  const nameOf = (column: { columnDef: { header?: unknown } }) => String(column.columnDef.header)
  // One row of plain buttons, as a Lark Base grid has above its table: a button that holds a choice is tinted and says it.
  const tools = (
    <div className="flex flex-wrap items-center gap-1">
      <ToolMenu
        icon={ListTree}
        label={group ? `Nhóm: ${GROUP_LABEL[group]}` : 'Nhóm'}
        active={group !== null}
        title="Nhóm dòng theo"
        choices={[{ key: '', label: 'Không nhóm' }, ...GRID_GROUPS.map((key) => ({ key, label: GROUP_LABEL[key] }))]}
        chosen={group ?? ''}
        onChoose={(key) => onGroup((key || null) as GridGroup | null)}
      />
      <ToolMenu
        icon={ArrowUpDown}
        label={sorted ? `Sắp xếp: ${nameOf(sorted.column)} ${sorted.desc ? '↓' : '↑'}` : 'Sắp xếp'}
        active={sorted !== null}
        title="Sắp xếp theo"
        choices={[{ key: '', label: 'Mặc định' }, ...sortable.map((column) => ({ key: column.id, label: nameOf(column) }))]}
        chosen={sorted?.column.id ?? ''}
        keepOpen
        onChoose={(key) => {
          const column = sortable.find((entry) => entry.id === key)
          // The same column keeps its direction; another starts the way its header would (points, priority: high first).
          const desc = column === undefined ? false : column === sorted?.column ? sorted.desc : column.getFirstSortDir() === 'desc'
          onSort(column ? `${column.id} ${desc ? 'desc' : 'asc'}` : '')
        }}
      >
        {sorted ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Chiều sắp xếp</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={sorted.desc ? 'desc' : 'asc'} onValueChange={(dir) => onSort(`${sorted.column.id} ${dir}`)}>
              <DropdownMenuRadioItem value="asc">Tăng dần</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="desc">Giảm dần</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        ) : null}
      </ToolMenu>
      <ToolMenu
        icon={Rows3}
        label={`Cao hàng: ${HEIGHTS[prefs.height].label}`}
        active={false}
        title="Chiều cao hàng"
        choices={(Object.keys(HEIGHTS) as Height[]).map((key) => ({ key, label: HEIGHTS[key].label }))}
        chosen={prefs.height}
        onChoose={(key) => setPrefs({ height: key as Height })}
      />
      <ColumnsMenu
        table={table}
        prefs={prefs}
        onChange={setPrefs}
      />
    </div>
  )

  if (totals === null) {
    return (
      <div role="status" aria-busy="true" aria-label="Đang tải lưới" className="grid gap-1.5">
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="h-9" />
        ))}
      </div>
    )
  }
  if (totals.total === 0) {
    return (
      <div className="grid gap-3">
        {tools}
        {empty}
      </div>
    )
  }

  const allShut = groups !== null && groups.every((entry) => shut.has(foldKey(group, entry.key)))
  const toggle = (entry: Group) => setShut((now) => (now.has(foldKey(group, entry.key)) ? new Set([...now].filter((key) => key !== foldKey(group, entry.key))) : new Set([...now, foldKey(group, entry.key)])))
  const visible = table.getVisibleLeafColumns()

  /** Stands in for the lines left out of the window: the table keeps the height and the scrollbar of all of them. */
  const spacer = (key: string, px: number) => (
    <tr key={key} aria-hidden="true">
      <td colSpan={visible.length + 1} style={{ height: px, padding: 0, border: 0 }} />
    </tr>
  )
  const drawn: ReactNode[] = []
  // The list starts below the header.
  let end = bars.head
  for (const place of virtual.getVirtualItems()) {
    const item = items[place.index]
    if (!item) continue
    if (place.start > end) drawn.push(spacer(`before:${item.key}`, place.start - end))
    end = place.end
    switch (item.kind) {
      case 'group': {
        const folded = shut.has(foldKey(group, item.entry.key))
        drawn.push(
          <tr key={item.key} ref={virtual.measureElement} data-index={place.index} data-key={item.key} aria-rowindex={item.at}>
            <th scope="row" colSpan={visible.length + 1} className="border-b border-divider bg-app p-0 text-left font-normal">
              <button type="button" aria-expanded={!folded} onClick={() => toggle(item.entry)} className="sticky left-0 flex items-center gap-2 px-2 py-1.5 text-[13px]">
                {folded ? <ChevronRight aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}
                {item.entry.head}
                <span aria-hidden className="tabular-nums text-muted">
                  {formatNumber(item.entry.count)}
                </span>
                <span className="sr-only">, {formatNumber(item.entry.count)} task</span>
                {item.entry.points > 0 ? (
                  <>
                    <span aria-hidden className="tabular-nums text-muted">
                      · {formatNumber(item.entry.points)} điểm
                    </span>
                    <span className="sr-only">, {formatNumber(item.entry.points)} điểm đã xong</span>
                  </>
                ) : null}
              </button>
            </th>
          </tr>,
        )
        break
      }
      case 'row':
        drawn.push(
          <GridRow
            key={item.key}
            itemKey={item.key}
            row={item.row}
            number={item.number}
            index={place.index}
            at={item.at}
            measure={virtual.measureElement}
            stopCol={item.row.id === tabStop ? stopColumn : null}
            open={openRow === item.row.id}
            layout={visible}
            options={options}
            editing={editing}
            phone={phone}
            editor={active?.task === item.row.id ? active : null}
            busy={busy[item.row.id]}
            act={act}
          />,
        )
        break
      case 'more':
        drawn.push(
          <GridMore
            key={item.key}
            columns={visible.length + 1}
            shown={loaded[item.group]?.length ?? 0}
            total={item.count}
            loading={grid.loading.has(item.group)}
            error={grid.failed[item.group] ?? null}
            itemKey={item.key}
            index={place.index}
            measure={virtual.measureElement}
            onMore={() => grid.more(item.group)}
          />,
        )
        break
    }
  }
  const listEnd = virtual.getTotalSize() + bars.head
  if (listEnd > end) drawn.push(spacer('after', listEnd - end))

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {tools}
        {groups && groups.length > 1 ? (
          <Button size="sm" variant="ghost" onClick={() => setShut(allShut ? new Set() : new Set(groups.map((entry) => foldKey(group, entry.key))))}>
            {allShut ? 'Mở hết nhóm' : 'Thu hết nhóm'}
          </Button>
        ) : null}
      </div>
      <div ref={scroller} onScroll={() => setTip(null)} className="max-h-[calc(100dvh-240px)] min-h-[240px] overflow-auto rounded-card border border-divider bg-surface">
        <table
          ref={tableRef}
          role="grid"
          aria-label="Lưới task thiết kế"
          aria-rowcount={rowCount + 1}
          onKeyDown={walkCells}
          onFocus={holdFocus}
          onBlur={releaseFocus}
          className="table-fixed border-separate border-spacing-0" style={{ width: table.getTotalSize() + INDEX_WIDTH }}>
          <colgroup>
            <col style={{ width: INDEX_WIDTH }} />
            {visible.map((column) => (
              <col key={column.id} style={{ width: column.getSize() }} />
            ))}
          </colgroup>
          <thead>
            <tr aria-rowindex={1}>
              <th scope="col" className="sticky left-0 top-0 z-[3] border-b border-r border-divider bg-app px-2 py-2 text-right text-[12px] font-medium text-muted">
                <span aria-hidden>#</span>
                <span className="sr-only">Số thứ tự</span>
              </th>
              {table.getLeafHeaders().filter((header) => header.column.getIsVisible()).map((header) => {
                const sort = header.column.getIsSorted()
                const label = String(header.column.columnDef.header)
                const Kind = KIND_ICON[header.column.id]
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
                    className={cn('sticky top-0 border-b border-r border-divider bg-app px-2 py-2 text-left text-[12.5px] font-medium last:border-r-0', header.column.id === 'sku' ? 'z-[3]' : 'z-[2]', END.has(header.column.id) && 'text-right')}
                    style={pinned(header.column.id)}
                  >
                    <button type="button" onClick={header.column.getToggleSortingHandler()} className={cn('inline-flex max-w-full items-center gap-1', END.has(header.column.id) && 'flex-row-reverse')}>
                      {/* The icon stays before the name, also where a number column lays its header out from the right. */}
                      {Kind ? <Kind aria-hidden className={cn('size-3.5 flex-none text-muted', END.has(header.column.id) && 'order-1')} /> : null}
                      <span className="truncate">{label}</span>
                      {sort === 'asc' ? <ArrowUp aria-hidden className="size-3.5 flex-none" /> : sort === 'desc' ? <ArrowDown aria-hidden className="size-3.5 flex-none" /> : null}
                    </button>
                    {/* Drag the edge to widen the column, or reach it with Tab and use the left and right arrows; a double click puts it back. */}
                    <span
                      role="separator"
                      tabIndex={0}
                      aria-orientation="vertical"
                      aria-label={`Độ rộng cột ${label}`}
                      aria-valuenow={Math.round(header.column.getSize())}
                      aria-valuemin={MIN_WIDTH}
                      aria-valuemax={MAX_WIDTH}
                      onKeyDown={(event) => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                        event.preventDefault()
                        const width = Math.min(Math.max(Math.round(header.column.getSize()) + (event.key === 'ArrowRight' ? RESIZE_STEP : -RESIZE_STEP), MIN_WIDTH), MAX_WIDTH)
                        table.setColumnSizing((sizes) => ({ ...sizes, [header.column.id]: width }))
                      }}
                      onMouseDown={header.getResizeHandler()}
                      onTouchStart={header.getResizeHandler()}
                      onDoubleClick={() => header.column.resetSize()}
                      style={header.column.getIsResizing() ? { transform: `translateX(${resizing.deltaOffset ?? 0}px)` } : undefined}
                      className={cn('absolute -right-1 top-0 z-[1] h-full w-2 cursor-col-resize touch-none select-none hover:bg-line-strong focus-visible:bg-accent focus-visible:outline-none', header.column.getIsResizing() && 'bg-accent')}
                    />
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>{drawn}</tbody>
          <tfoot>
            <tr aria-rowindex={rowCount + 1}>
              <td className="sticky bottom-0 left-0 z-[3] border-r border-t border-divider bg-app px-2 py-1.5" />
              {visible.map((column) => {
                const sum = totals.sums[column.id as keyof DesignGridTotals['sums']]
                const content = column.id === 'sku' ? `${formatNumber(totals.total)} task` : sum === undefined ? null : `Tổng ${formatNumber(sum)}`
                return (
                  <td
                    key={column.id}
                    className={cn('sticky bottom-0 border-r border-t border-divider bg-app px-2 py-1.5 text-[12.5px] tabular-nums text-muted last:border-r-0', column.id === 'sku' ? 'z-[3] font-medium text-ink' : 'z-[2]', END.has(column.id) && 'text-right')}
                    style={pinned(column.id)}
                  >
                    {/* The server adds the rounds and the points up over every task; the orders, over the rows it read. */}
                    {splitPoints && column.id === 'points' ? (
                      <span title={SPLIT_POINTS}>
                        —<span className="sr-only"> ({SPLIT_POINTS})</span>
                      </span>
                    ) : sum !== undefined && totals.truncated && column.id === 'sales' ? (
                      <span title={PARTIAL_SUM}>
                        {content}
                        <span className="sr-only"> ({PARTIAL_SUM})</span>
                      </span>
                    ) : (
                      content
                    )}
                  </td>
                )
              })}
            </tr>
          </tfoot>
        </table>
      </div>
      {totals.truncated && totals.groups ? (
        <p className="m-0 text-[12.5px] text-muted">
          Mỗi nhóm chỉ đếm và cộng điểm trên {formatNumber(DESIGN_GRID_SORT_LIMIT)} task đầu (task trên bảng trước, rồi theo hạn); hàng Tổng cộng lượt gửi{splitPoints ? '' : ' và điểm'} trên mọi task.
        </p>
      ) : null}
      {tip
        ? createPortal(
            <div
              aria-hidden
              data-grid-tip
              style={{ left: tip.left, top: tip.top }}
              className={cn('pointer-events-none fixed z-50 max-w-[280px] rounded-control bg-ink px-2 py-1 text-[12.5px] text-on-ink shadow-md', tip.above && '-translate-y-full')}
            >
              {tip.text}
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

/**
 * The end of the rows of a group (or of the grid) that are not all read: how many are, and "Xem thêm", which reads the
 * next page. Scrolled into view it reads that page by itself, once the one before has come; not after one failed (the
 * button, which stays for a keyboard, tries again). Where the browser has no IntersectionObserver only the button remains.
 */
function GridMore({ columns, shown, total, loading, error, itemKey, index, measure, onMore }: { columns: number; shown: number; total: number; loading: boolean; error: UiError | null; itemKey: string; index: number; measure: Measure; onMore: () => void }) {
  const ref = useRef<HTMLTableCellElement>(null)
  const latest = useRef(onMore)
  useEffect(() => {
    latest.current = onMore
  })
  useEffect(() => {
    const element = ref.current
    if (!element || loading || error || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        latest.current()
      },
      { rootMargin: '200px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [shown, loading, error])
  if (loading && !shown && !error) {
    // The first rows are on their way: their shape, not a count of none.
    return (
      <tr ref={measure} data-index={index} data-key={itemKey}>
        <td colSpan={columns} className="border-b border-divider px-2 py-1.5">
          <div role="status" aria-busy="true" aria-label="Đang tải dòng" className="sticky left-2 grid max-w-3xl gap-1.5">
            {Array.from({ length: Math.min(total, 6) }, (_, at) => (
              <Skeleton key={at} className="h-7" />
            ))}
          </div>
        </td>
      </tr>
    )
  }
  return (
    <tr ref={measure} data-index={index} data-key={itemKey}>
      <td ref={ref} colSpan={columns} className="border-b border-divider px-2 py-1.5 text-[12.5px]">
        <span className="sticky left-2 inline-flex items-center gap-3">
          <span role="status" className="tabular-nums text-muted">
            Đang hiện {formatNumber(shown)}/{formatNumber(total)}
          </span>
          {/* Not `disabled` while loading: a disabled button drops the keyboard's focus. */}
          <Button size="sm" variant="ghost" aria-disabled={loading || undefined} onClick={() => !loading && onMore()}>
            {loading ? 'Đang tải…' : 'Xem thêm'}
          </Button>
          {error ? (
            <span role="alert" className="text-danger-strong">
              {error.title}
            </span>
          ) : null}
        </span>
      </td>
    </tr>
  )
}

type Choice = { key: string; label: string }

/**
 * A button of the grid's toolbar that opens a short list to pick one of (arrow keys, type to jump, Escape); what is under
 * the list (`children`) adds to it. `keepOpen` keeps the list open after a pick other than the first, for what follows.
 */
function ToolMenu({ icon: Icon, label, active, title, choices, chosen, onChoose, keepOpen = false, children }: { icon: LucideIcon; label: string; active: boolean; title: string; choices: Choice[]; chosen: string; onChoose: (key: string) => void; keepOpen?: boolean; children?: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className={cn('gap-1.5', active && 'bg-selected text-ink')}>
          <Icon aria-hidden className="size-4" />
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[min(420px,70dvh)] overflow-y-auto">
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={chosen} onValueChange={onChoose}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice.key} value={choice.key} onSelect={(event) => keepOpen && choice.key && event.preventDefault()}>
              {choice.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** "Cột": which columns show, and in what order; SKU always leads. */
function ColumnsMenu({ table, prefs, onChange }: { table: Table<DesignTaskRow>; prefs: Prefs; onChange: (next: Partial<Prefs> | null) => void }) {
  const byId = new Map(table.getAllLeafColumns().map((column) => [column.id, column]))
  const ids = prefs.order.filter((id) => id !== 'sku' && byId.has(id))
  const move = (id: string, by: -1 | 1) => {
    const next = [...ids]
    const at = next.indexOf(id)
    const to = at + by
    if (at < 0 || to < 0 || to >= next.length) return
    next[at] = next[to] as string
    next[to] = id
    // A column this person does not see (sales for a partner) keeps its place at the end.
    onChange({ order: ['sku', ...next, ...prefs.order.filter((entry) => entry !== 'sku' && !next.includes(entry))] })
  }
  const hiddenCount = prefs.hidden.filter((id) => byId.has(id)).length
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className={cn('gap-1.5', hiddenCount > 0 && 'bg-selected text-ink')}>
          <Columns3 aria-hidden className="size-4" />
          {hiddenCount ? `Cột · ẩn ${formatNumber(hiddenCount)}` : 'Cột'}
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Cột của lưới" className="w-[280px] p-2">
        <ul className="m-0 flex list-none flex-col p-0">
          {ids.map((id, index) => {
            const column = byId.get(id)
            if (!column) return null
            const label = String(column.columnDef.header)
            const box = `grid-column-${id}`
            return (
              <li key={id} className="flex items-center gap-2 rounded-control px-1.5 py-1 hover:bg-app">
                <Checkbox id={box} checked={column.getIsVisible()} onCheckedChange={(on) => onChange({ hidden: on === true ? prefs.hidden.filter((entry) => entry !== id) : [...prefs.hidden, id] })} />
                <label htmlFor={box} className="flex-1 text-[13px]">
                  {label}
                </label>
                <Button size="sm" variant="ghost" className="size-7 px-0" aria-label={`Đưa ${label} lên`} disabled={index === 0} onClick={() => move(id, -1)}>
                  <ArrowUp aria-hidden className="size-3.5" />
                </Button>
                <Button size="sm" variant="ghost" className="size-7 px-0" aria-label={`Đưa ${label} xuống`} disabled={index === ids.length - 1} onClick={() => move(id, 1)}>
                  <ArrowDown aria-hidden className="size-3.5" />
                </Button>
              </li>
            )
          })}
        </ul>
        <div className="mt-1 border-t border-divider pt-2">
          <Button size="sm" variant="secondary" onClick={() => onChange(null)}>
            Về mặc định
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
