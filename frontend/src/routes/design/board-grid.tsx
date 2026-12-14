import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type ColumnSizingState, type Row, type SortingState, type Table } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Columns3, Maximize2 } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Badge, Button, Checkbox, MOBILE_QUERY, Notice, Popover, PopoverContent, PopoverTrigger, Select, Skeleton, cn, formatDate, formatNumber, formatServerDatetime, personColours, useMediaQuery, type UiError } from '@vet/ui'
import { PriorityChip, SalesChip, STATUS_TONE } from '../../components/design-task-sheet'
import { DESIGN_COLUMNS, DESIGN_GRID_SORT_LIMIT, DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, skuLabel, type DesignGrid } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignGridGroup, DesignGridTotals, DesignPriority, DesignTaskRow } from '../../types/design-board'
import { DueText, nameInitials, SkuText, storeLabel } from './board-card'
import { EditableCell, mayEdit, type EditField, type GridEdit } from './board-grid-edit'
import { ListCoverPreview } from './board-list-preview'

/*
 * The grid view of the board, laid out as a Lark Base grid so the people who worked there find their way: the row
 * number and the SKU stay put while the other columns scroll, a click on a row opens its task, rows group by one field
 * under headers that fold, the columns can be hidden, moved and widened, rows come in four heights, and a bar at the
 * bottom counts the rows and adds up rounds, sales and points. The server sorts, groups and adds up over every row the
 * filters match (`design_board.grid`), and the grid reads the rows a page at a time as the person scrolls, each group
 * on its own: what the bar and a group's header say is of every row, not only of those read. The sort, the group and
 * the setup of the columns (shown, order, widths, row height) live in the address, so a saved view keeps them; an
 * address with no setup takes the person's own choices on this browser. The keyboard walks the rows read (arrows, Home
 * and End; Enter opens the task) and a group's header adds up the points of its done tasks. The priority, the designer
 * and the deadline of a row change in place (`board-grid-edit`).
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
    <span className="inline-flex min-w-0 items-center gap-1.5">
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
          <button type="button" data-task={row.original.name} onClick={() => onOpen(row.original.name)} className={cn('min-w-0 text-left text-[13px] font-semibold', row.original.sku ? 'font-mono [overflow-wrap:anywhere]' : 'text-muted')}>
            {row.original.sku ? <SkuText sku={row.original.sku} /> : skuLabel(row.original.sku)}
          </button>
        </ListCoverPreview>
      ),
    },
    { id: 'theme', header: 'Chủ đề', size: 200, accessorFn: (row) => orNothing(row.theme), sortUndefined: 'last', cell: ({ row }) => text(row.original.theme) },
    {
      id: 'status',
      header: 'Trạng thái',
      size: 130,
      accessorFn: (row) => STATUS_RANK.indexOf(row.status),
      cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]}>{DESIGN_STATUS_LABEL[row.original.status]}</Badge>,
    },
    {
      id: 'designer',
      header: 'Designer',
      size: 170,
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
      size: 150,
      accessorFn: (row) => orNothing(row.design_store && storeLabel(options, row.design_store)),
      sortUndefined: 'last',
      cell: ({ row }) => text(row.original.design_store && storeLabel(options, row.original.design_store)),
    },
    { id: 'work_type', header: 'Loại việc', size: 110, accessorFn: (row) => DESIGN_WORK_TYPE_LABEL[row.work_type], cell: ({ row }) => DESIGN_WORK_TYPE_LABEL[row.original.work_type] },
    { id: 'category', header: 'Loại thiết kế', size: 170, accessorFn: (row) => orNothing(row.category_name), sortUndefined: 'last', cell: ({ row }) => text(row.original.category_name) },
    { id: 'product', header: 'Sản phẩm', size: 130, accessorFn: (row) => orNothing(row.product), sortUndefined: 'last', cell: ({ row }) => text(row.original.product) },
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
    { id: 'rounds_count', header: 'Lần nộp', size: 90, accessorFn: (row) => row.rounds_count, sortDescFirst: true, cell: ({ row }) => <span className="tabular-nums">{formatNumber(row.original.rounds_count)}</span> },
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
const DEFAULT_WIDTHS = Object.fromEntries(ALL_COLUMNS.map((column) => [column.id as string, column.size]))

const EDIT_FIELDS: ReadonlySet<string> = new Set<EditField>(['priority', 'designer', 'deadline'])

/** A click on a row opens its task, unless it was on a button, a link or a cell that edits, or ended a text selection. */
const rowClick = (open: () => void) => (event: MouseEvent) => {
  if ((event.target as HTMLElement).closest('button, a, [data-editable]') || window.getSelection()?.toString()) return
  open()
}

/** On a row: Up, Down, Home and End move the focus to another row, Enter opens the task. Keys of what is inside a row are left alone. */
const walkRows = (onOpen: (name: string) => void) => (event: KeyboardEvent<HTMLTableElement>) => {
  const at = event.target as HTMLElement
  if (!at.matches('tr[data-row]')) return
  if (event.key === 'Enter') {
    event.preventDefault()
    onOpen(at.dataset.row as string)
    return
  }
  const all = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('tr[data-row]'))
  const index = all.indexOf(at)
  const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: all.length - 1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  const next = all[Math.min(Math.max(to, 0), all.length - 1)]
  next?.focus()
  // jsdom has no scrollIntoView.
  next?.scrollIntoView?.({ block: 'nearest' })
}

const pinned = (id: string) => (id === 'sku' ? { left: INDEX_WIDTH } : undefined)

interface GridRowProps {
  row: Row<DesignTaskRow>
  number: number
  /** The row the Tab key stops on. */
  stop: boolean
  open: boolean
  /** The columns drawn: a row is drawn again when they change. */
  layout: unknown
  options: DesignBoardOptions | null
  edit: GridEdit | undefined
  /** The field of this row whose editor is open. */
  editing: EditField | null
  onOpen: (name: string) => void
  onFocusRow: (id: string) => void
  onEdit: (task: string, field: EditField) => void
  onCloseEdit: () => void
}

/** One row. Memoised: a move of the focus or of the editor draws the rows it concerns, not the thousand others. */
const GridRow = memo(function GridRow({ row, number, stop, open, options, edit, editing, onOpen, onFocusRow, onEdit, onCloseEdit }: GridRowProps) {
  const line = useRef<HTMLTableRowElement>(null)
  // The buttons of a row are reached from the row the Tab key stops on; the arrows bring the focus to the others.
  useEffect(() => {
    line.current?.querySelectorAll('button').forEach((button) => {
      button.tabIndex = stop ? 0 : -1
    })
  })
  const tint = open ? 'bg-selected' : 'bg-surface group-hover:bg-app group-focus-visible:bg-app'
  return (
    <tr
      ref={line}
      data-row={row.id}
      tabIndex={stop ? 0 : -1}
      onFocus={() => onFocusRow(row.id)}
      onClick={rowClick(() => onOpen(row.id))}
      aria-current={open ? 'true' : undefined}
      // The margin keeps a row that comes into view clear of the pinned header and footer.
      className="group cursor-pointer scroll-my-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fg"
    >
      <td className={cn('sticky left-0 z-[1] border-b border-divider px-2 py-1.5 text-right align-top text-[12px] tabular-nums text-muted', tint)}>
        <span className="group-hover:hidden">{formatNumber(number)}</span>
        <Maximize2 aria-hidden className="ml-auto hidden size-3.5 group-hover:block" />
      </td>
      {row.getVisibleCells().map((cell) => {
        const body = flexRender(cell.column.columnDef.cell, cell.getContext())
        const field = cell.column.id as EditField
        return (
          <td
            key={cell.id}
            className={cn('border-b border-divider px-2 py-1.5 align-top text-[13px]', tint, END.has(cell.column.id) && 'text-right', cell.column.id === 'sku' && 'sticky z-[1] border-r')}
            style={pinned(cell.column.id)}
          >
            {edit && EDIT_FIELDS.has(field) && mayEdit(field, row.original, options) ? (
              <EditableCell field={field} row={row.original} options={options} editing={editing === field} edit={edit} onEdit={onEdit} onClose={onCloseEdit}>
                {body}
              </EditableCell>
            ) : (
              body
            )}
          </td>
        )
      })}
    </tr>
  )
})

export function BoardGrid({
  user,
  grid,
  options,
  withSales,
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
  // The row the Tab key stops on: the last one that held the focus, else the first.
  const [cursor, setCursor] = useState<string | null>(null)
  // The one editor that is open, if any (`board-grid-edit`): it is drawn by its own cell only.
  const [editor, setEditor] = useState<{ task: string; field: EditField } | null>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  // Where the focus goes back to after the editor closed, until the rows read after it have come.
  const refocus = useRef<{ task: string; field: EditField; rows: typeof loaded } | null>(null)
  const lastEditor = useRef(editor)
  const openEditor = useCallback((task: string, field: EditField) => {
    refocus.current = null
    setEditor((now) => (now?.task === task && now.field === field ? now : { task, field }))
  }, [])
  const closeEditor = useCallback(() => setEditor(null), [])
  // Every row read, in no order: the table keeps them by name, and each group draws its own.
  const everyRow = useMemo(() => Object.values(loaded).flat(), [loaded])
  const editRow = editor ? everyRow.find((row) => row.name === editor.task) : undefined
  // An editor whose edit the server no longer offers (the row was read again) closes by itself.
  const active = editor && edit && editRow && mayEdit(editor.field, editRow, options) ? editor : null
  useEffect(() => {
    if (editor && !active) setEditor(null)
  }, [editor, active])
  useEffect(() => {
    if (lastEditor.current && !editor) refocus.current = { ...lastEditor.current, rows: loaded }
    lastEditor.current = editor
    const back = refocus.current
    if (!back) return
    // The pop-up took the focus with it when it closed, and a row that left on the next read leaves none: it goes to the
    // pencil, else to the row, else to the row the Tab key stops on.
    const grid = tableRef.current
    if (document.activeElement === document.body) {
      const to = grid?.querySelector<HTMLElement>(`[data-edit="${back.task}:${back.field}"]`) ?? grid?.querySelector<HTMLElement>(`tr[data-row="${back.task}"]`) ?? grid?.querySelector<HTMLElement>('tr[data-row][tabindex="0"]')
      to?.focus()
    }
    if (loaded !== back.rows) refocus.current = null
  }, [editor, loaded])
  const height = HEIGHTS[prefs.height]
  const phone = useMediaQuery(MOBILE_QUERY)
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
    defaultColumn: { minSize: 60, maxSize: 600 },
  })
  const resizing = table.getState().columnSizingInfo

  const tools = (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Nhóm theo" className="w-auto" value={group ?? ''} onChange={(event) => onGroup((event.target.value || null) as GridGroup | null)}>
        <option value="">Không nhóm</option>
        {GRID_GROUPS.map((key) => (
          <option key={key} value={key}>
            Nhóm: {GROUP_LABEL[key]}
          </option>
        ))}
      </Select>
      <Select aria-label="Cao hàng" className="w-auto" value={prefs.height} onChange={(event) => setPrefs({ height: event.target.value as Height })}>
        {(Object.keys(HEIGHTS) as Height[]).map((key) => (
          <option key={key} value={key}>
            Hàng {HEIGHTS[key].label}
          </option>
        ))}
      </Select>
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

  const byName = table.getRowModel().rowsById
  type Line = Row<DesignTaskRow>
  /** The rows of a group read so far, as the table has them. */
  const linesOf = (key: string): Line[] => (loaded[key] ?? []).flatMap((row) => byName[row.name] ?? [])
  const groups = group && totals.groups ? totals.groups.map((found) => ({ ...groupOf(group, found, options), count: found.count, points: found.points })).sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, 'vi')) : null
  const visible = table.getVisibleLeafColumns()
  // A folded group is remembered with the field it groups by: another field starts with every group open.
  const keyOf = (entry: Group) => `${group}:${entry.key}`
  const isShut = (entry: Group) => shut.has(keyOf(entry))
  const allShut = groups !== null && groups.every(isShut)
  const toggle = (entry: Group) => setShut((now) => (now.has(keyOf(entry)) ? new Set([...now].filter((key) => key !== keyOf(entry))) : new Set([...now, keyOf(entry)])))

  // The rows in sight, in order: the folded groups' rows are not drawn, so the keyboard never reaches them.
  const shownRows = groups ? groups.flatMap((entry) => (isShut(entry) ? [] : linesOf(entry.key))) : linesOf('')
  const tabStop = shownRows.find((row) => row.id === cursor)?.id ?? shownRows[0]?.id
  const line = (row: Line, number: number) => (
    <GridRow
      key={row.id}
      row={row}
      number={number}
      stop={row.id === tabStop}
      open={openRow === row.id}
      layout={visible}
      options={options}
      edit={edit}
      editing={active?.task === row.id ? active.field : null}
      onOpen={onOpen}
      onFocusRow={setCursor}
      onEdit={openEditor}
      onCloseEdit={closeEditor}
    />
  )
  /** Under the rows of a group (or of the whole grid) that are not all read: how many are, and the button that reads the next ones. */
  const more = (key: string, count: number) =>
    (loaded[key]?.length ?? 0) < count && !grid.done.has(key) ? <GridMore columns={visible.length + 1} shown={loaded[key]?.length ?? 0} total={count} loading={grid.loading.has(key)} error={grid.failed[key] ?? null} onMore={() => grid.more(key)} /> : null

  let number = 0
  // Each group is a body of its own, under a header that names it, counts its rows and folds it.
  const body = groups ? (
    groups.map((entry) => (
      <tbody key={keyOf(entry)}>
        <tr>
          <th scope="rowgroup" colSpan={visible.length + 1} className="border-b border-divider bg-app p-0 text-left font-normal">
            <button type="button" aria-expanded={!isShut(entry)} onClick={() => toggle(entry)} className="sticky left-0 flex items-center gap-2 px-2 py-1.5 text-[13px]">
              {isShut(entry) ? <ChevronRight aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}
              {entry.head}
              <span aria-hidden className="tabular-nums text-muted">
                {formatNumber(entry.count)}
              </span>
              <span className="sr-only">, {formatNumber(entry.count)} task</span>
              {entry.points > 0 ? (
                <>
                  <span aria-hidden className="tabular-nums text-muted">
                    · {formatNumber(entry.points)} điểm
                  </span>
                  <span className="sr-only">, {formatNumber(entry.points)} điểm đã xong</span>
                </>
              ) : null}
            </button>
          </th>
        </tr>
        {isShut(entry) ? null : (
          <>
            {linesOf(entry.key).map((row) => line(row, ++number))}
            {more(entry.key, entry.count)}
          </>
        )}
      </tbody>
    ))
  ) : (
    <tbody>
      {linesOf('').map((row) => line(row, ++number))}
      {more('', totals.total)}
    </tbody>
  )

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {tools}
        {groups && groups.length > 1 ? (
          <Button size="sm" variant="secondary" onClick={() => setShut(allShut ? new Set() : new Set(groups.map(keyOf)))}>
            {allShut ? 'Mở hết nhóm' : 'Thu hết nhóm'}
          </Button>
        ) : null}
      </div>
      {totals.truncated ? (
        <Notice tone="info" title="Có quá nhiều task để sắp xếp, nhóm và cộng hết">
          Quá {formatNumber(DESIGN_GRID_SORT_LIMIT)} task thì lưới đã sắp xếp hoặc đã nhóm chỉ thấy {formatNumber(DESIGN_GRID_SORT_LIMIT)} task đầu theo hạn, và tổng chỉ cộng trên số đó. Lọc thêm để thấy hết.
        </Notice>
      ) : null}
      <div className="max-h-[calc(100dvh-240px)] min-h-[240px] overflow-auto rounded-card border border-divider bg-surface">
        <table ref={tableRef} aria-label="Lưới task thiết kế" aria-rowcount={totals.total + 1} onKeyDown={walkRows(onOpen)} className="table-fixed border-separate border-spacing-0" style={{ width: table.getTotalSize() + INDEX_WIDTH }}>
          <colgroup>
            <col style={{ width: INDEX_WIDTH }} />
            {visible.map((column) => (
              <col key={column.id} style={{ width: column.getSize() }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-[3] border-b border-divider bg-app px-2 py-2 text-right text-[12px] font-medium text-muted">
                <span aria-hidden>#</span>
                <span className="sr-only">Số thứ tự</span>
              </th>
              {table.getLeafHeaders().filter((header) => header.column.getIsVisible()).map((header) => {
                const sort = header.column.getIsSorted()
                const label = String(header.column.columnDef.header)
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
                    className={cn('sticky top-0 border-b border-divider bg-app px-2 py-2 text-left text-[12.5px] font-medium', header.column.id === 'sku' ? 'z-[3] border-r' : 'z-[2]', END.has(header.column.id) && 'text-right')}
                    style={pinned(header.column.id)}
                  >
                    <button type="button" onClick={header.column.getToggleSortingHandler()} className={cn('inline-flex max-w-full items-center gap-1', END.has(header.column.id) && 'flex-row-reverse')}>
                      <span className="truncate">{label}</span>
                      {sort === 'asc' ? <ArrowUp aria-hidden className="size-3.5 flex-none" /> : sort === 'desc' ? <ArrowDown aria-hidden className="size-3.5 flex-none" /> : null}
                    </button>
                    {/* Drag the edge to widen the column; a double click puts it back. */}
                    <span
                      aria-hidden
                      onMouseDown={header.getResizeHandler()}
                      onTouchStart={header.getResizeHandler()}
                      onDoubleClick={() => header.column.resetSize()}
                      style={header.column.getIsResizing() ? { transform: `translateX(${resizing.deltaOffset ?? 0}px)` } : undefined}
                      className={cn('absolute -right-1 top-0 z-[1] h-full w-2 cursor-col-resize touch-none select-none hover:bg-line-strong', header.column.getIsResizing() && 'bg-accent')}
                    />
                  </th>
                )
              })}
            </tr>
          </thead>
          {body}
          <tfoot>
            <tr>
              <td className="sticky bottom-0 left-0 z-[3] border-t border-divider bg-app px-2 py-1.5" />
              {visible.map((column) => {
                const sum = totals.sums[column.id as keyof DesignGridTotals['sums']]
                const content = column.id === 'sku' ? `${formatNumber(totals.total)} task` : sum === undefined ? null : `Tổng ${formatNumber(sum)}`
                return (
                  <td
                    key={column.id}
                    className={cn('sticky bottom-0 border-t border-divider bg-app px-2 py-1.5 text-[12.5px] tabular-nums text-muted', column.id === 'sku' ? 'z-[3] border-r font-medium text-ink' : 'z-[2]', END.has(column.id) && 'text-right')}
                    style={pinned(column.id)}
                  >
                    {content}
                  </td>
                )
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

/**
 * The end of the rows of a group (or of the grid) that are not all read: how many are, and "Xem thêm", which reads the
 * next page. Scrolled into view it reads that page by itself, once the one before has come; not after one failed (the
 * button, which stays for a keyboard, tries again). Where the browser has no IntersectionObserver only the button remains.
 */
function GridMore({ columns, shown, total, loading, error, onMore }: { columns: number; shown: number; total: number; loading: boolean; error: UiError | null; onMore: () => void }) {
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
  return (
    <tr>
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
        <Button size="sm" variant="secondary">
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
