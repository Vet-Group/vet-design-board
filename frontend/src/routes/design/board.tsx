import type { ColumnDef } from '@tanstack/react-table'
import { ChevronDown, ChevronsLeft, ChevronsRight, Columns3, Images, List, Plus, Table2 } from 'lucide-react'
import { parseAsArrayOf, parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ActionToast,
  type Toast,
  DataTable,
  ErrorNotice,
  PageHeader,
  OfflineNotice,
  Badge,
  Button,
  Notice,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTrigger,
  Select,
  Skeleton,
  tabBarClass,
  tabClass,
  useSession,
  cn,
  useDensity,
  type UiError,
  hasFeature,
  formatNumber,
  todayInVietnam,
  useBoot,
  MOBILE_QUERY,
  useMediaQuery,
  withViewTransition,
  NotFound,
  SavedViewsMenu,
  SCREEN_GAP_MS,
} from '@vet/ui'
import { CreateTaskDialog, type TaskPrefill } from '../../components/design-task-dialogs'
import { DesignTaskSheet, PriorityChip, STATUS_TONE, SalesChip } from '../../components/design-task-sheet'
import { boardKey, claimWithUndo, DESIGN_COLUMNS, DESIGN_FEATURE, DESIGN_GRID_SORT_LIMIT, DESIGN_PRIORITY_LABEL, DESIGN_ROWS_PAGE, DESIGN_SHOWN_MAX, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, skuLabel, useAssignDesignTask, useBoardPatch, useDesignBoard, useDesignBoardOptions, useDesignColumnPage, useChangeDesignCategory, useClaimDesignTask, useDesignFilterTotals, useDesignGrid, useDesignRows, useDesignSuggest, useOptimisticMove, useSetDesignPriority, useUnclaimDesignTask, useUpdateDesignTask, type ShownCards, type UndoMove } from '../../lib/design-board-api'
import { useDesignTaskMoves } from '../../lib/design-board-realtime'
import { presetFor, readPresetChoice, writePresetChoice, type BoardPresetId } from '../../lib/remembered-design-board'
import { useCollapsedColumns, useLarkFolds } from './board-collapse'
import { BoardCard, CardBody, DueText, SkuText, storeLabel, useCardDensity, type CardDensity } from './board-card'
import { BoardGallery, GALLERY_DEFAULT_SORT } from './board-gallery'
import { OrderTaskOnly } from './board-order-task'
import { BoardGrid, GRID_GROUPS, GRID_HEIGHT_KEYS } from './board-grid'
import { describeChange, rescores, type GridChange, type GridEdit } from './board-grid-edit'
import { ListCoverPreview } from './board-list-preview'
import { hiddenByFilters } from './board-created-hidden'
import { CreatedDaysFilter, createdText, type DateField } from './board-created-filter'
import { SCOPE_SETUP, storesOf } from './board-scope'
import { FilterTotals } from './board-totals'
import { SuggestSearch } from './board-suggest'
import { condFilter, condToUrl, FilterChip, FreeFilter, FreeFilterChips, parseCond, type FreeCond } from './board-free-filter'
import { ColumnScroll, DragCard, DropColumn, laneKey, scrollWhileHeld, useBoardDrag, type BoardDrag } from './board-drag'
import { useCardFlight } from './board-flip'
import { groupLanes, LaneHeader, LANES_HINT } from './board-lanes'
import { cardElement, errorText, nextInColumn, ShortcutHint, useBoardKeys } from './board-keys'
import { BulkBar, useBoardSelection } from './board-select'
import type {
  DesignBoardColumns,
  DesignBoardFilters,
  DesignBoardOptions,
  DesignBoardScope,
  DesignColumnStatus,
  DesignTaskCard,
  DesignTaskRow,
  DesignTaskStatus,
  DesignWorkType,
} from '../../types/design-board'

/** The longest a board patches moved cards before it reads everything again. */
const FULL_READ_MS = 5 * 60_000
const TOAST_MS = 6000
const WORK_TYPES: DesignWorkType[] = ['design', 'video', 'order']
const STATUSES: DesignTaskStatus[] = [...DESIGN_COLUMNS, 'void']
const DUE: { key: NonNullable<DesignBoardFilters['due']>; label: string }[] = [
  { key: 'overdue', label: 'Quá hạn' },
  { key: 'today', label: 'Hôm nay' },
  { key: 'week', label: '7 ngày tới' },
]
/** The priority filter: the lowest level kept (`design_board._where`). */
const PRIORITY_FILTER = [
  { key: '1', label: `${DESIGN_PRIORITY_LABEL[1]} trở lên` },
  { key: '2', label: `Chỉ ${DESIGN_PRIORITY_LABEL[2].toLowerCase()}` },
] as const
/** `sort` of the address that puts the urgent ones first: the list's own sort by priority, and on the board the order of each column. */
const PRIORITY_FIRST = 'priority desc'
/** The order of a designer's queue: by deadline, the tasks waiting for review last (`board_grid.QUEUE`, read in the server). */
const QUEUE_SORT = 'queue'
/** The columns the list's read sorts by, as the server's `design_board.SORTS`, and the queue. */
const LIST_SORTS = ['deadline', 'requested_at', 'done_day', 'sku', 'priority', QUEUE_SORT]
const EMPTY = 'Chưa có task nào.'
/** The width a folded column keeps in the grid: its count and its label turned on end. */
const COLLAPSED_TRACK = '2.75rem'
/** The narrowest an open column goes: under it the board scrolls sideways rather than squeeze the SKU into wrapped lines. */
const COLUMN_TRACK = 'minmax(224px, 1fr)'
/** The least height of the board on a computer, however short the window or tall the head above it. */
const BOARD_MIN_HEIGHT = 420
/** A filter of the head: as wide as its words on a computer, two to a line on a phone so none is cut. */
const FILTER_SELECT = 'w-auto max-w-[220px] mobile:w-[calc(50%-4px)] mobile:max-w-none'
const NO_MATCH = 'Không có task khớp bộ lọc.'
const NO_PICTURE = 'Chưa có task nào có ảnh.'
const QUEUE_EMPTY = 'Bạn không còn việc nào đang mở. Task mới giao cho bạn sẽ hiện ở đây.'
const OPEN_EMPTY = 'Không có task nào đang mở.'
/** A design partner keeps no saved view: the Workspace's views may name staff (`partner_access`). */
const PARTNER_ROLE = 'VET Design Partner'

/**
 * What the address carries (`?store=&designer=&unassigned=1&type=&due=&priority=1|2&mine=1&legacy=0|1&q=&view=list|board&lanes=designer&task=&decide=1`,
 * and `from=&to=` for the days the task was asked for, `done_from=&done_to=` for the days it was approved, `category=`, `product=`, `by=` for its requester, `theme=`, `cond=` for the free filter): a link from the
 * bell, Web Push or a Lark card opens the same board, list and sheet for whoever receives it. `done=all` lifts the 30
 * days of "Xong" on the board, and `cover=all` the gallery's pictures only; `status`, `page` and `sort` belong to the list; `step` opens the sheet at the step a card
 * dropped on a column asks for. `view=list` is the phone's; on a computer it opens the grid. `view=grid` lays the list's rows out as a Lark Base grid, grouped by `group=`, sorted by `sort=`, and set up by `cols=` (the columns shown, in order), `csize=` (their widths) and `rowh=` (the row height). `lanes=designer` splits each column of the board into one lane per designer (a computer only; the list, the gallery and a phone ignore it).
 */
const urlParsers = {
  view: parseAsStringLiteral(['list', 'board', 'gallery', 'grid'] as const),
  group: parseAsStringLiteral(GRID_GROUPS),
  cols: parseAsArrayOf(parseAsString),
  csize: parseAsArrayOf(parseAsString),
  rowh: parseAsStringLiteral(GRID_HEIGHT_KEYS),
  lanes: parseAsStringLiteral(['designer'] as const),
  store: parseAsString,
  designer: parseAsString,
  unassigned: parseAsInteger,
  assigned: parseAsStringLiteral(['me', 'me_or_none'] as const),
  asked: parseAsStringLiteral(['me'] as const),
  open: parseAsInteger,
  type: parseAsStringLiteral(WORK_TYPES),
  due: parseAsStringLiteral(DUE.map((entry) => entry.key)),
  priority: parseAsStringLiteral(PRIORITY_FILTER.map((entry) => entry.key)),
  mine: parseAsInteger,
  legacy: parseAsInteger,
  q: parseAsString,
  done: parseAsStringLiteral(['all'] as const),
  cover: parseAsStringLiteral(['all'] as const),
  status: parseAsStringLiteral(STATUSES),
  page: parseAsInteger.withDefault(1),
  sort: parseAsString,
  task: parseAsString,
  decide: parseAsInteger,
  step: parseAsStringLiteral(['submit', 'pause', 'claim'] as const),
  from: parseAsString,
  to: parseAsString,
  done_from: parseAsString,
  done_to: parseAsString,
  category: parseAsString,
  product: parseAsString,
  by: parseAsString,
  theme: parseAsString,
  cond: parseAsString,
}

interface FilterValues {
  store: string | null
  designer: string | null
  unassigned: number | null
  assigned: 'me' | 'me_or_none' | null
  asked: 'me' | null
  open: number | null
  type: DesignWorkType | null
  due: DesignBoardFilters['due'] | null
  priority: '1' | '2' | null
  mine: number | null
  legacy: number | null
  q: string | null
  status: DesignTaskStatus | null
  done: 'all' | null
  cover: 'all' | null
  from: string | null
  to: string | null
  done_from: string | null
  done_to: string | null
  category: string | null
  product: string | null
  by: string | null
  theme: string | null
  cond: string | null
}

interface Preset {
  label: string
  /** What the preset sets in the address. */
  on: Partial<FilterValues> & { view?: 'list'; sort?: string }
  /** What takes it off. */
  off: Partial<FilterValues>
  active: (url: Pick<FilterValues, 'status' | 'mine' | 'assigned' | 'open'> & { view: 'list' | 'board' | 'gallery' | 'grid' | null }) => boolean
  /** How many of the filters counted in the address it sets, so they are not shown as the person's own. */
  counted: number
  /** Whether the Q key and the head's button are its toggle, so the plain "mine" toggle is not offered a second time. */
  keyed: boolean
}

/**
 * The first view by role (`presetFor`): what it sets in the address, what takes it off, and its label. The Designer's is
 * their queue: the tasks given to them that are not finished (`assigned=me`, `open=1`: the server knows who they are), in
 * whatever view: the board's columns, or the list, the gallery and the grid by deadline with the tasks waiting for review
 * last (`sort=queue`). The free filter stays the person's own. The Seller's is the filter of the tasks they asked for.
 */
const PRESETS: Record<BoardPresetId, Preset> = {
  review: { label: 'Chờ duyệt', on: { status: 'submitted', view: 'list' }, off: { status: null }, active: (url) => url.status === 'submitted' && (url.view === 'list' || url.view === 'gallery' || url.view === 'grid'), counted: 1, keyed: false },
  mine: { label: 'Việc của tôi', on: { assigned: 'me', open: 1, asked: null, mine: null, designer: null, unassigned: null, sort: QUEUE_SORT }, off: { assigned: null, open: null }, active: (url) => url.assigned === 'me' && Boolean(url.open), counted: 2, keyed: true },
  queue: { label: 'Việc cần làm', on: { assigned: 'me_or_none', open: 1, asked: null, mine: null, designer: null, unassigned: null }, off: { assigned: null, open: null }, active: (url) => url.assigned === 'me_or_none' && Boolean(url.open), counted: 2, keyed: true },
  requested: { label: 'Tôi yêu cầu', on: { mine: 1 }, off: { mine: null }, active: (url) => Boolean(url.mine), counted: 1, keyed: true },
}

const CLEARED: FilterValues = { store: null, designer: null, unassigned: null, assigned: null, asked: null, open: null, type: null, due: null, priority: null, mine: null, legacy: null, q: null, status: null, done: null, cover: null, from: null, to: null, done_from: null, done_to: null, category: null, product: null, by: null, theme: null, cond: null }

interface ColumnView {
  status: DesignColumnStatus
  count: number
  late: number
  late_lark: number
  cards: DesignTaskCard[]
}

/**
 * "Xem thêm" at the end of a column's cards. Scrolled into view it loads the next page by itself, once per page: not
 * while a page is on its way, nor after one failed or brought nothing new (`halted`: the button, which stays for a
 * keyboard, retries). Where the browser has no IntersectionObserver only the button remains.
 */
function MoreButton({ loads, loading, busy, halted, shown, total, onMore }: { loads: number; loading: boolean; busy: boolean; halted: boolean; shown: number; total: number; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(onMore)
  useEffect(() => {
    latest.current = onMore
  })
  // Runs again whenever a load ended (`loads` counts them, whichever column it was), so a column still short of the
  // screen's end, or one that came in while another was loading, asks for its page.
  useEffect(() => {
    const element = ref.current
    if (!element || busy || halted || typeof IntersectionObserver === 'undefined') return undefined
    // The box that scrolls the column (or the board in lanes) is the root, so its 200px margin counts; on a phone the page scrolls and the root stays the screen.
    const root = element.closest('[data-column-scroll], [data-board-fit]')
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        latest.current()
      },
      { root, rootMargin: '200px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [loads, busy, halted])
  return (
    <div ref={ref} data-more className="flex flex-col gap-1">
      <p className="m-0 px-0.5 text-center text-[12.5px] text-muted tabular-nums">
        Đang hiện {formatNumber(shown)}/{formatNumber(total)}
      </p>
      {/* Not `disabled` while busy: a disabled button drops the keyboard's focus. */}
      <Button size="sm" variant="ghost" className="mobile:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={busy || undefined} onClick={() => !busy && onMore()}>
        {loading ? 'Đang tải…' : 'Xem thêm'}
      </Button>
    </div>
  )
}

/**
 * Makes the element as high as the screen below it, so the board never makes the page taller and each column scrolls on
 * its own. Measured, not a constant: the head above it (filters, chips, a notice) changes height. Not on a phone, where
 * the page scrolls and one column shows at a time.
 */
function useFitScreen(active: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !active) return undefined
    const fit = () => {
      const top = element.getBoundingClientRect().top + window.scrollY
      const below = parseFloat(getComputedStyle(element.closest('main') ?? document.body).paddingBottom) || 0
      element.style.height = `${Math.max(BOARD_MIN_HEIGHT, Math.round(window.innerHeight - top - below))}px`
    }
    fit()
    // Measured again a frame later, so a change of the head above does not measure in the middle of a layout.
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    }
    window.addEventListener('resize', later)
    const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later)
    // What sits above the board may grow or shrink without the wide box around it changing size, so the page's own boxes are watched too.
    for (const target of [element.closest('.vet-board-wide'), element.closest('main'), document.body]) if (target) watcher?.observe(target)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', later)
      watcher?.disconnect()
      element.style.height = ''
    }
  }, [active])
  return ref
}

/**
 * The six columns, or on a phone one at a time behind a tab of its label and count. Each column says how many tasks it
 * holds under the filters and offers "Xem thêm" while it shows fewer. A card can be dragged to another column. On a
 * computer a column folds to a narrow strip of its label and count, which still takes a drop, and so does a column with
 * no task (until a card is dragged: then every column is open to drop on). The board is as high as the screen: each
 * column scrolls on its own and the board scrolls sideways when the columns do not fit.
 */
function Board({
  columns,
  options,
  density,
  phone,
  collapsed,
  loadingMore,
  loads,
  halted,
  drag,
  onToggle,
  larkFolded,
  onToggleLark,
  onMore,
  onOpen,
  selected,
  onSelect,
  lanes,
  shut,
  onShutLane,
  onClaim,
}: {
  columns: ColumnView[]
  options: DesignBoardOptions | null
  density: CardDensity
  phone: boolean
  collapsed: ReadonlySet<DesignColumnStatus>
  loadingMore: DesignColumnStatus | null
  /** How many loads of "Xem thêm" have ended, to wake the columns that waited for them. */
  loads: number
  /** The columns whose "Xem thêm" failed (and why: told under its button, where the person looks) or brought nothing new (`true`): none loads by itself again. */
  halted: Partial<Record<DesignColumnStatus, UiError | true>>
  drag: BoardDrag
  onToggle: (status: DesignColumnStatus) => void
  /** Whether the group of read-only Lark cards of a column is folded, and its toggle. */
  larkFolded: (status: DesignColumnStatus) => boolean
  onToggleLark: (status: DesignColumnStatus) => void
  onMore: (status: DesignColumnStatus, start: number) => void
  onOpen: (name: string) => void
  /** The cards picked for a bulk action (`useBoardSelection`); no `onSelect` for a person who may not select: Ctrl+click then opens the card. */
  selected: ReadonlySet<string>
  onSelect?: (name: string) => void
  /** One lane per designer in each column (a computer only), and the lanes shut (`LaneHeader`). */
  lanes: boolean
  shut: ReadonlySet<string>
  onShutLane: (lane: string) => void
  /** The claim a card's "Nhận việc" runs; none for a person who does not take work. */
  onClaim?: (card: DesignTaskCard) => Promise<void>
}) {
  const [tab, setTab] = useState<DesignColumnStatus>('todo')
  const fit = useFitScreen(!phone)
  // The board's box scrolls too (sideways, and both ways in lanes): registered beside each column's, a held card at a corner scrolls the column first and then the board.
  useEffect(() => {
    const element = fit.current
    return element && !phone ? scrollWhileHeld(element) : undefined
  }, [fit, phone])
  // A card that turns up in another column or place (a drag, a decision, another person's move) glides there from where it was.
  useCardFlight(columns.map((column) => `${column.status}:${column.cards.map((card) => (lanes ? `${card.name}@${laneKey(card)}` : card.name)).join(',')}`).join(';'), drag.dragging)
  // A phone shows one column behind its tab: nothing folds there.
  const folded = (status: DesignColumnStatus) => !phone && collapsed.has(status)
  // A column with no task draws as the strip too, so the others keep their room; the strip opens while a card is dragged.
  const bare = (column: ColumnView) => !phone && !lanes && column.count === 0 && drag.dragging === null
  // Folding swaps the strip and the header button: keep the keyboard on the button that took its place.
  const fold = (status: DesignColumnStatus) => {
    onToggle(status)
    requestAnimationFrame(() => document.getElementById(`design-fold-${status}`)?.focus())
  }
  // A lane layout (computer only) groups the loaded cards by designer; no read of its own.
  const laneList = useMemo(() => (lanes ? groupLanes(columns, options?.designers ?? []) : null), [lanes, columns, options?.designers])
  const template = columns.map((column) => (folded(column.status) || bare(column) ? COLLAPSED_TRACK : COLUMN_TRACK)).join(' ')
  // The row of each lane's bar; its cells take the next one, and a shut lane has none, so it leaves no empty row (and no double gap).
  const laneRow = (laneList ?? []).map((_lane, at, all) => 2 + all.slice(0, at).reduce((rows, before) => rows + (shut.has(before.key) ? 1 : 2), 0))
  const footRow = 2 + (laneList ?? []).reduce((rows, lane) => rows + (shut.has(lane.key) ? 1 : 2), 0)
  const emptyColumn = (
    // A dashed frame says the column is empty, not still loading, and shows where a dragged card lands.
    <p className="m-0 rounded-control border border-dashed border-line px-2 py-3 text-center text-[12.5px] text-muted mobile:border-0 mobile:px-0.5 mobile:text-left">
      Chưa có task
    </p>
  )
  // The pieces of a column, shared by the plain layout and the lanes.
  const strip = (column: ColumnView) => {
    const inside = (
      <>
        <Badge tone={STATUS_TONE[column.status]} className="font-mono tabular-nums">
          {formatNumber(column.count)}
        </Badge>
        <span className="[writing-mode:vertical-rl]">{DESIGN_STATUS_LABEL[column.status]}</span>
        {column.late ? <span className="text-[11.5px] font-medium text-danger-strong [writing-mode:vertical-rl]">{formatNumber(column.late)} quá hạn</span> : null}
      </>
    )
    return (
      <h2 className="m-0 w-full text-[13px] font-semibold">
        {bare(column) ? (
          // Nothing in it to open: a label, not a button (one that took the focus would drop it as the column opens).
          <span className="flex w-full flex-col items-center gap-2 py-1 text-muted">{inside}</span>
        ) : (
          <button
            type="button"
            id={`design-fold-${column.status}`}
            aria-expanded={false}
            aria-label={`Mở cột ${DESIGN_STATUS_LABEL[column.status]}${column.late ? `, ${formatNumber(column.late)} quá hạn` : ''}`}
            onClick={() => fold(column.status)}
            className="flex w-full flex-col items-center gap-2 rounded-control py-1 hover:bg-selected"
          >
            {inside}
          </button>
        )}
      </h2>
    )
  }
  // A folded column's head over the lanes: its count and the button that opens it, short enough to keep the head row as high as the others.
  const stripHead = (column: ColumnView) => (
    <h2 className="m-0 flex flex-col items-center gap-1 text-[13px] font-semibold">
      <Badge tone={STATUS_TONE[column.status]} className="font-mono tabular-nums">
        {formatNumber(column.count)}
      </Badge>
      <button
        type="button"
        id={`design-fold-${column.status}`}
        aria-expanded={false}
        aria-label={`Mở cột ${DESIGN_STATUS_LABEL[column.status]}${column.late ? `, ${formatNumber(column.late)} quá hạn` : ''}`}
        title={`Mở cột ${DESIGN_STATUS_LABEL[column.status]}`}
        onClick={() => fold(column.status)}
        className="inline-flex size-6 items-center justify-center rounded-control text-muted hover:bg-selected hover:text-fg"
      >
        <ChevronsRight className="size-4" aria-hidden />
      </button>
    </h2>
  )
  const heading = (column: ColumnView) => (
    <h2 className="sticky top-0 z-[2] m-0 flex flex-wrap items-baseline justify-between gap-x-1 bg-inherit px-0.5 text-[13px] font-semibold mobile:hidden">
      {/* Zero basis: a long label wraps inside its own box, never pushing the count and fold button to a row of their own. */}
      <span className="flex-1">{DESIGN_STATUS_LABEL[column.status]}</span>
      <span className="flex flex-none items-center gap-1">
        <Badge tone={STATUS_TONE[column.status]} className="font-mono tabular-nums">
          {formatNumber(column.count)}
        </Badge>
        {phone ? null : (
          <button
            type="button"
            id={`design-fold-${column.status}`}
            aria-expanded
            aria-label={`Thu gọn cột ${DESIGN_STATUS_LABEL[column.status]}`}
            title={`Thu gọn cột ${DESIGN_STATUS_LABEL[column.status]}`}
            onClick={() => fold(column.status)}
            className="inline-flex size-6 items-center justify-center rounded-control text-muted hover:bg-selected hover:text-fg"
          >
            <ChevronsLeft className="size-4" aria-hidden />
          </button>
        )}
      </span>
      {/* On its own row under the label, so a narrow column keeps its label on one line. */}
      {column.late || column.late_lark ? (
        <span className="basis-full text-[12px]">
          {column.late ? <span className="font-medium text-danger-strong">{formatNumber(column.late)} quá hạn</span> : null}
          {column.late && column.late_lark ? <span className="text-muted"> · </span> : null}
          {/* Muted: a Lark row is finished on Lark, so it is not the board's work to chase. */}
          {column.late_lark ? <span className="text-muted">{formatNumber(column.late_lark)} task Lark quá hạn</span> : null}
        </span>
      ) : null}
    </h2>
  )
  const cardItems = (cards: DesignTaskCard[]) => (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {cards.map((card) => (
        <DragCard key={card.name} card={card} drag={drag} density={density}>
          <BoardCard card={card} options={options} density={density} onOpen={onOpen} selected={selected.has(card.name)} onSelect={onSelect} onClaim={onClaim} />
        </DragCard>
      ))}
    </ul>
  )
  // The board's own cards, then the read-only Lark cards under a group that folds. A folded group draws none of them, so the keyboard walks past them and their pictures are not loaded. `more`: the column can still load cards, so the group's count is a floor.
  const cardList = (cards: DesignTaskCard[], status: DesignColumnStatus, more: boolean, suffix = '') => {
    const lark = cards.filter((card) => card.is_legacy)
    const own = cards.filter((card) => !card.is_legacy)
    const open = !larkFolded(status)
    const id = `design-lark-${status}${suffix}`
    return (
      <>
        {own.length ? cardItems(own) : null}
        {lark.length ? (
        <div className="flex flex-col gap-2">
          <div className="text-[12.5px] font-semibold">
            <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} title={open ? 'Gập nhóm task Lark' : 'Mở nhóm task Lark'} onClick={() => onToggleLark(status)} className="inline-flex min-h-8 w-full items-center gap-1.5 rounded-control px-1 text-muted hover:bg-selected mobile:min-h-11">
              <ChevronDown aria-hidden className={cn('size-4 flex-none transition-transform duration-150 ease-out', !open && '-rotate-90')} />
              <span className="tabular-nums">
                Lark · {formatNumber(lark.length)}
                {more ? '+' : ''}
              </span>
            </button>
          </div>
          {open ? <div id={id}>{cardItems(lark)}</div> : null}
        </div>
        ) : null}
      </>
    )
  }
  const foot = (column: ColumnView) => (
    <>
      {column.cards.length >= DESIGN_SHOWN_MAX && column.cards.length < column.count ? (
        // A read again keeps at most this many cards a column: more would vanish at the next read.
        <p className="m-0 px-0.5 text-[12.5px] text-muted">Đang hiện {formatNumber(column.cards.length)} task đầu. Lọc thêm để thấy các task còn lại.</p>
      ) : column.cards.length < column.count ? (
        // One column loads at a time: each page is merged into the board the last one left.
        <MoreButton
          loads={loads}
          loading={loadingMore === column.status}
          busy={loadingMore !== null}
          // A folded Lark group asks for nothing by itself (Lark rows sort last, except in Xong, which sorts by date): the button stays.
          halted={halted[column.status] !== undefined || (column.status !== 'done' && larkFolded(column.status) && column.cards.some((card) => card.is_legacy))}
          shown={column.cards.length}
          total={column.count}
          onMore={() => onMore(column.status, column.cards.length)}
        />
      ) : null}
      {/* Only while the column still has more: a failure outlives neither its button nor a new board. */}
      {typeof halted[column.status] === 'object' && column.cards.length < column.count ? <ErrorNotice error={halted[column.status] as UiError} /> : null}
    </>
  )
  return (
    <>
      <div role="tablist" aria-label="Cột trạng thái" className={cn(tabBarClass, 'hidden mobile:flex')}>
        {columns.map((column) => (
          <button
            key={column.status}
            type="button"
            role="tab"
            id={`design-tab-${column.status}`}
            aria-selected={tab === column.status}
            aria-controls={tab === column.status ? `design-column-${column.status}` : undefined}
            // One stop in the Tab order; the arrow keys, Home and End walk the tabs (the ARIA tabs pattern).
            tabIndex={tab === column.status ? 0 : -1}
            onClick={() => setTab(column.status)}
            onKeyDown={(event) => {
              const at = columns.findIndex((entry) => entry.status === column.status)
              const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: columns.length - 1 }[event.key]
              if (to === undefined) return
              event.preventDefault()
              const next = columns[(to + columns.length) % columns.length]!.status
              setTab(next)
              document.getElementById(`design-tab-${next}`)?.focus()
            }}
            className={tabClass(tab === column.status)}
          >
            {DESIGN_STATUS_LABEL[column.status]}
            <span className="font-mono text-[11.5px]">{formatNumber(column.count)}</span>
            {column.late ? <span className="whitespace-nowrap text-[11.5px] font-medium text-danger-strong">· {formatNumber(column.late)} quá hạn</span> : null}
          </button>
        ))}
      </div>
      {laneList ? <p className="m-0 text-[12.5px] text-muted">{LANES_HINT}</p> : null}
      {/* As high as the screen on a computer: the columns scroll inside it, and the lanes as one grid, sideways too. */}
      <div ref={fit} data-board-fit={phone ? undefined : true} className={cn('min-w-0', !phone && (laneList ? 'overflow-auto overscroll-contain' : 'overflow-x-auto overflow-y-hidden overscroll-x-contain'))}>
      {laneList ? (
          // One grid, placed by hand: the heads on top, each lane a bar over a row of cells, "Xem thêm" under the last lane. The cards sit column by column in the page, so J and K walk them in the order of the columns, lane by lane.
          <div className="grid min-w-0 gap-3 [[data-selecting]_&]:pb-24" style={{ gridTemplateColumns: template }}>
            {columns.map((column, at) => (
              <div
                key={column.status}
                style={{ gridColumn: at + 1, gridRow: 1 }}
                className={cn('sticky top-0 z-[2] min-w-0 self-start rounded-card border border-divider bg-app', folded(column.status) ? 'p-1' : 'flex flex-col gap-2 p-2')}
              >
                {folded(column.status) ? stripHead(column) : heading(column)}
                {/* Once, at the top, not in each lane. */}
                {!folded(column.status) && column.cards.length === 0 ? emptyColumn : null}
              </div>
            ))}
            {laneList.map((lane, row) => (
              <LaneHeader
                key={lane.key}
                lane={lane}
                open={!shut.has(lane.key)}
                controls={shut.has(lane.key) ? undefined : columns.map((column) => `design-lane-${row}-${column.status}`).join(' ')}
                onToggle={() => onShutLane(lane.key)}
                style={{ gridColumn: '1 / -1', gridRow: laneRow[row] }}
              />
            ))}
            {columns.map((column, at) => (
              <Fragment key={column.status}>
                {laneList.map((lane, row) => {
                  if (shut.has(lane.key)) return null
                  const cards = lane.cards[column.status] ?? []
                  const cell = { gridColumn: at + 1, gridRow: laneRow[row]! + 1 }
                  // A group, not a section: dozens of cells would be dozens of landmarks. They stay in the page column by column, which is the order of J and K.
                  const cellProps = { id: `design-lane-${row}-${column.status}`, role: 'group', 'aria-label': `${lane.label} · ${DESIGN_STATUS_LABEL[column.status]}`, status: column.status, lane: lane.key, drag, style: cell } as const
                  // A folded column keeps a narrow cell in every lane, which still takes a drop; its head above holds only the count and the button that opens it.
                  return folded(column.status) ? (
                    <DropColumn key={lane.key} {...cellProps} data-collapsed className="min-w-0 rounded-card border border-divider p-1" />
                  ) : (
                    // An empty cell is quiet (no border, no fill) until a card is dragged and it takes a drop.
                    <DropColumn key={lane.key} {...cellProps} className={cn('flex min-h-10 min-w-0 flex-col gap-2 rounded-card border p-2', cards.length ? 'border-divider' : 'border-transparent bg-transparent')}>
                      {cards.length ? cardList(cards, column.status, column.cards.length < column.count, `-${row}`) : null}
                    </DropColumn>
                  )
                })}
                {!folded(column.status) && column.cards.length < column.count ? (
                  <div style={{ gridColumn: at + 1, gridRow: footRow }} className="flex min-w-0 flex-col gap-2">
                    {foot(column)}
                  </div>
                ) : null}
              </Fragment>
            ))}
          </div>
      ) : (
        <div className={cn('grid min-w-0 grid-cols-6 gap-3 mobile:grid-cols-1', !phone && 'h-full')} style={phone ? undefined : { gridTemplateColumns: template, gridTemplateRows: 'minmax(0, 1fr)' }}>
          {(phone ? columns.filter((column) => column.status === tab) : columns).map((column) =>
            folded(column.status) || bare(column) ? (
              <DropColumn
                key={column.status}
                status={column.status}
                drag={drag}
                id={`design-column-${column.status}`}
                aria-label={`${DESIGN_STATUS_LABEL[column.status]}, ${column.count}`}
                data-collapsed
                className="flex min-h-0 min-w-0 flex-col items-center rounded-card border border-divider p-1"
              >
                {strip(column)}
              </DropColumn>
            ) : (
              <DropColumn
                key={column.status}
                status={column.status}
                drag={drag}
                id={`design-column-${column.status}`}
                aria-label={`${DESIGN_STATUS_LABEL[column.status]}, ${column.count}`}
                role={phone ? 'tabpanel' : undefined}
                // A panel of the tabs pattern is a stop of its own: an empty column holds nothing else to focus.
                tabIndex={phone ? 0 : undefined}
                className="flex min-h-0 min-w-0 flex-col gap-2 rounded-card border border-divider p-2 mobile:border-0 mobile:p-0"
              >
                {heading(column)}
                <ColumnScroll scrolls={!phone} role={phone ? undefined : 'group'} aria-label={phone ? undefined : `Task cột ${DESIGN_STATUS_LABEL[column.status]}`}>
                  {column.cards.length ? cardList(column.cards, column.status, column.cards.length < column.count) : emptyColumn}
                  {foot(column)}
                </ColumnScroll>
              </DropColumn>
            ),
          )}
        </div>
      )}
      </div>
    </>
  )
}

/** The board's own frame while it loads (columns on a wide screen, the tab bar and one column on a phone), so nothing jumps when the cards arrive. */
function BoardSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Đang tải bảng" className="grid min-w-0 gap-4">
      <Skeleton className="hidden h-11 mobile:block" />
      <div className="grid grid-cols-6 gap-3 mobile:grid-cols-1">
        {DESIGN_COLUMNS.map((status, index) => (
          <div key={status} className={cn('flex flex-col gap-2 rounded-card border border-divider bg-app p-2 mobile:border-0 mobile:p-0', index > 0 && 'mobile:hidden')}>
            <Skeleton className="h-5 w-24 mobile:hidden" />
            <Skeleton className="h-24 rounded-card" />
            <Skeleton className="h-24 rounded-card" />
          </div>
        ))}
      </div>
    </div>
  )
}

/** SKU · Store · Loại việc · Loại thiết kế · Designer · Trạng thái · Ưu tiên · Hạn · Lần gửi · Sales (not for a partner) · Điểm; the server sorts by SKU and deadline. */
function listColumns(options: DesignBoardOptions | null, onOpen: (name: string) => void, withSales: boolean): ColumnDef<DesignTaskRow>[] {
  const sales: ColumnDef<DesignTaskRow> = {
    id: 'sales',
    header: 'Sales',
    enableSorting: false,
    cell: ({ row }) => (row.original.sales ? <SalesChip task={row.original} /> : '—'),
  }
  return [
    {
      id: 'sku',
      header: 'SKU',
      // The cell draws its own button: the table must not wrap it in a second one.
      meta: { selfOpens: true },
      cell: ({ row, table }) => (
        <ListCoverPreview cover={row.original.cover}>
          {/* The design at a glance: a designer knows a task by its picture sooner than by its code. */}
          {row.original.cover ? (
            <img
              src={row.original.cover}
              alt=""
              width={40}
              height={40}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              // A picture that fails to load leaves the SKU alone, never a broken image.
              onError={(event) => {
                event.currentTarget.hidden = true
              }}
              className="size-10 flex-none rounded-[6px] border border-divider bg-app object-contain"
            />
          ) : null}
          <button type="button" data-task={row.original.name} aria-current={table.options.meta?.openRow === row.original.name ? 'true' : undefined} onClick={() => onOpen(row.original.name)} className={cn('min-w-0 text-left text-[13px] font-semibold', row.original.sku ? 'font-mono [overflow-wrap:anywhere]' : 'text-muted')}>
            {row.original.sku ? <SkuText sku={row.original.sku} /> : skuLabel(row.original.sku)}
          </button>
        </ListCoverPreview>
      ),
    },
    { id: 'design_store', header: 'Store', enableSorting: false, cell: ({ row }) => storeLabel(options, row.original.design_store) },
    { id: 'work_type', header: 'Loại việc', enableSorting: false, cell: ({ row }) => DESIGN_WORK_TYPE_LABEL[row.original.work_type] },
    { id: 'category', header: 'Loại thiết kế', enableSorting: false, cell: ({ row }) => row.original.category_name ?? '—' },
    {
      id: 'designer',
      header: 'Designer',
      enableSorting: false,
      cell: ({ row }) => (row.original.designer ? row.original.designer_name || row.original.designer : <span className="text-muted">Chưa giao</span>),
    },
    {
      id: 'status',
      header: 'Trạng thái',
      enableSorting: false,
      cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]}>{DESIGN_STATUS_LABEL[row.original.status]}</Badge>,
    },
    { id: 'priority', header: 'Ưu tiên', cell: ({ row }) => (row.original.priority ? <PriorityChip priority={row.original.priority} /> : '—') },
    { id: 'deadline', header: 'Hạn', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{row.original.deadline ? <DueText card={row.original} /> : '—'}</span> },
    { id: 'rounds_count', header: 'Lần gửi', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{formatNumber(row.original.rounds_count)}</span> },
    ...(withSales ? [sales] : []),
    {
      id: 'points',
      header: 'Điểm',
      enableSorting: false,
      cell: ({ row }) => <span className="tabular-nums">{row.original.points === null || row.original.status !== 'done' ? '—' : formatNumber(row.original.points)}</span>,
    },
  ]
}

/**
 * What the count of a list view covers, said above it. The views count different tasks (the board leaves the void and,
 * by default, the done tasks of past months out; the list, the grid and the pictures count every status and the Lark
 * history), which otherwise reads as a wrong count. The pictures view's pager already says its tasks have a picture.
 * "Quá hạn" keeps only the open tasks past their deadline (`design_board._where`); a status in the free filter narrows
 * the statuses in a way too long to say here.
 */
export function countScope(url: { status?: DesignTaskStatus | null; open?: number | null; legacy?: number | null; due?: string | null }, free: FreeCond | null): string {
  const overdue = url.due === 'overdue'
  const statuses = url.status
    ? `chỉ ${DESIGN_STATUS_LABEL[url.status]}${overdue ? ', quá hạn' : ''}`
    : overdue
      ? 'chỉ task quá hạn chưa xong'
      : free?.rows.some((row) => row.field === 'status')
        ? 'theo bộ lọc trạng thái'
        : url.open
          ? 'chưa xong'
          : 'mọi trạng thái, gồm Xong cũ'
  return [statuses, url.legacy == null ? 'gồm lịch sử Lark' : url.legacy ? 'chỉ lịch sử Lark' : 'chỉ task ERP'].join(' · ')
}

export function Toggle({ pressed, onChange, keys, children }: { pressed: boolean; onChange: (next: boolean) => void; keys?: string; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-keyshortcuts={keys}
      onClick={() => onChange(!pressed)}
      className={cn(
        'inline-flex min-h-9 shrink-0 items-center rounded-pill border px-3 text-[13px] transition-colors mobile:min-h-11',
        pressed ? 'border-ink bg-ink font-medium text-on-ink' : 'border-line bg-surface text-fg hover:bg-selected',
      )}
    >
      {children}
    </button>
  )
}

function columnsOf(board: DesignBoardColumns): ColumnView[] {
  return DESIGN_COLUMNS.map((status) => ({ status, ...board.columns[status] }))
}

/**
 * Bảng thiết kế (`/design/board`): every design task of the person's stores by status, or as a list, under filters kept
 * in the address. A card opens the task's sheet (`?task=`); a move made there shows on the board at once and comes
 * back if the server refuses it. A card dragged onto another column takes the move that leads there, and the Ctrl+K
 * palette of the Workspace finds a task (`DesignTaskResults`). "Tạo task" for people who ask for design. With a `scope`
 * (`/design/templates`, `/video`, `/orders`, `/internal`) it is the same board locked to a part of the tasks by its route.
 */
export function DesignBoard({ scope }: { scope?: DesignBoardScope } = {}) {
  const boot = useBoot()
  const allowed = hasFeature(boot.data, DESIGN_FEATURE.read)
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <BoardSkeleton />
  if (!allowed) return hasFeature(boot.data, DESIGN_FEATURE.fulfillment) ? <OrderTaskOnly /> : <NotFound />
  return <BoardScreen scope={scope} mayCreate={hasFeature(boot.data, DESIGN_FEATURE.create)} mayManage={hasFeature(boot.data, DESIGN_FEATURE.manage)} mayWork={hasFeature(boot.data, DESIGN_FEATURE.work)} mayDecide={hasFeature(boot.data, DESIGN_FEATURE.decide)} />
}

function BoardScreen({ scope, mayCreate: mayAsk, mayManage, mayWork, mayDecide }: { scope?: DesignBoardScope; mayCreate: boolean; mayManage: boolean; mayWork: boolean; mayDecide: boolean }) {
  const session = useSession()
  // An order task comes from its order: nobody makes one here.
  const mayCreate = mayAsk && scope !== 'order'
  const [density] = useDensity(session.user, session.roles)
  const [cardDensity, setCardDensity] = useCardDensity(session.user)
  const [collapsed, toggleColumn] = useCollapsedColumns(session.user, scope, scope ? SCOPE_SETUP[scope].folded : [])
  const [larkFoldedStored, toggleLark] = useLarkFolds(session.user)
  const [url, setUrl] = useQueryStates(urlParsers, { history: 'push' })
  // Lark is all the person asked to see: its group stays open.
  const larkFolded = (status: DesignColumnStatus) => url.legacy !== 1 && larkFoldedStored(status)
  const [toast, setToast] = useState<(Toast & { task?: string; filters?: string; undo?: UndoMove; undoKey?: string }) | null>(null)
  const [creating, setCreating] = useState<{ prefill: TaskPrefill | null } | null>(null)
  // The cards "Xem thêm" loaded, per column, for the filters in force: the board is read with them (`shown`), so a read
  // again (a move, a change elsewhere, the window's focus) keeps them and a move of one of them shows at once.
  const [shown, setShown] = useState<{ key: string; counts: ShownCards } | null>(null)
  const [loadingMore, setLoadingMore] = useState<DesignColumnStatus | null>(null)
  const [loads, setLoads] = useState(0)
  // A page that brought cards ends when the board read with the new counts answers (see `loadMore`).
  const [awaiting, setAwaiting] = useState(false)
  // What the last page brought, for a screen reader: one line for the board, said only when a load ends.
  const [loadSaid, setLoadSaid] = useState('')
  // The first card a page brought, for the keyboard's focus when "Xem thêm" went with that page.
  const focusAfter = useRef<string | null>(null)
  const [stopped, setStopped] = useState<{ key: string; by: Partial<Record<DesignColumnStatus, UiError | true>> } | null>(null)
  // One load at a time, decided at once: columns whose ends show together all ask in the same moment, before a render.
  const loadingNow = useRef(false)
  const phone = useMediaQuery(MOBILE_QUERY)
  // Lanes by designer are for the board on a computer; the lanes a person shut are theirs for this visit, not in the address.
  const lanes = url.lanes === 'designer' && !phone
  const [shutLanes, setShutLanes] = useState<ReadonlySet<string>>(new Set())
  // The gallery shows the list's rows as pictures: it reads, filters and pages them as the list does.
  // The grid is the table of a computer: a link or a saved view of the list opens it there, and the phone keeps the list.
  const view = !phone && url.view === 'list' ? 'grid' : url.view
  const gallery = view === 'gallery'
  // The grid reads the list's rows too, several pages at once, and lays them out as a Lark Base grid.
  const grid = view === 'grid'
  const list = view === 'list' || gallery || grid
  // The grid sorts by columns the list's server read does not know: the list and the gallery fall back to their default.
  const listSort = LIST_SORTS.includes((url.sort ?? '').split(' ')[0] ?? '') ? (url.sort as string) : ''
  const sort = listSort || (gallery ? GALLERY_DEFAULT_SORT : '')
  const presetId = presetFor(session.roles, scope ? SCOPE_SETUP[scope].presets : undefined)
  const preset = presetId ? PRESETS[presetId] : null
  const presetOn = preset?.active({ ...url, view }) ?? false
  const queueOn = presetOn && (presetId === 'mine' || presetId === 'queue')
  const free = parseCond(url.cond)
  const partner = session.roles.includes(PARTNER_ROLE)
  // An address that names a view (`?view=`) is as explicit as one that names a filter.
  // A scoped screen has no work type to choose: the one in its address is not a filter of it.
  const workType = scope ? null : url.type
  const options = useDesignBoardOptions()
  const allStores = options.data?.stores ?? []
  // The screen offers the stores its tasks sit in, in its filter and in "Tạo task".
  const stores = storesOf(scope, allStores)
  // A store of the address that is not one of the screen's is no filter of it, as a work type is not (a link or a view of another screen).
  const store = scope && options.data && url.store && !stores.some((entry) => entry.name === url.store) ? null : url.store
  const noFilter = !(url.view || url.lanes || store || url.designer || url.unassigned || url.assigned || url.asked || url.open || workType || url.due || url.priority || url.mine || url.legacy != null || url.q?.trim() || url.status || url.done || url.from || url.to || url.done_from || url.done_to || url.category || url.product || url.by || url.theme?.trim() || url.cond)

  const shared: DesignBoardFilters = {
    ...(scope ? { scope } : {}),
    ...(store ? { design_store: store } : {}),
    ...(url.designer ? { designer: url.designer } : {}),
    ...(url.unassigned ? { unassigned: 1 as const } : {}),
    ...(url.assigned ? { assigned: url.assigned } : {}),
    ...(url.asked ? { asked: url.asked } : {}),
    ...(url.open ? { open: 1 as const } : {}),
    ...(workType ? { work_type: workType } : {}),
    ...(url.due ? { due: url.due } : {}),
    ...(url.priority ? { priority: Number(url.priority) as 1 | 2 } : {}),
    ...(url.mine ? { mine: 1 as const } : {}),
    ...(url.legacy != null ? { legacy: url.legacy ? (1 as const) : (0 as const) } : {}),
    ...(url.q?.trim() ? { q: url.q.trim() } : {}),
    ...(url.from ? { from: url.from } : {}),
    ...(url.to ? { to: url.to } : {}),
    ...(url.done_from ? { done_from: url.done_from } : {}),
    ...(url.done_to ? { done_to: url.done_to } : {}),
    ...(url.category ? { category: url.category } : {}),
    ...(url.product ? { product: url.product } : {}),
    ...(url.by ? { requested_by: url.by } : {}),
    ...(url.theme?.trim() ? { theme: url.theme.trim() } : {}),
    ...(free ? { cond: condFilter(free) } : {}),
  }
  const boardFilters: DesignBoardFilters = {
    ...shared,
    ...(url.done === 'all' ? { all_done: 1 as const } : {}),
    ...(url.sort === PRIORITY_FIRST ? { sort: 'priority' as const } : {}),
  }
  const listFilters: DesignBoardFilters = { ...shared, ...(url.status ? { status: url.status } : {}) }
  // The scope is the screen, not a filter of the person.
  const filtered = Object.keys(list ? listFilters : shared).some((key) => key !== 'scope')
  // The gallery shows the tasks that have a picture, unless the person turns "Có ảnh" off.
  const coverOnly = gallery && url.cover !== 'all'
  const rowFilters: DesignBoardFilters = coverOnly ? { ...listFilters, cover: 1 } : listFilters

  const filterKey = boardKey(boardFilters)
  const counts = shown?.key === filterKey ? shown.counts : {}
  const halted = stopped?.key === filterKey ? stopped.by : {}
  const board = useDesignBoard(boardFilters, !list, counts)
  const pageRows = useDesignRows(rowFilters, url.page, sort, list && !grid)
  const gridRead = useDesignGrid(listFilters, url.sort ?? '', url.group ?? '', grid)
  // The toolbar's total says what the view's own filters match, whichever view it is. A design partner is not let read it (`vet_contract.PARTNER_METHODS`, which erp lists too).
  const filterTotals = useDesignFilterTotals(list ? rowFilters : boardFilters, !partner, !list)
  // The grid keeps its rows by group, and reads its totals apart from them; the other views read a page.
  const rows = grid ? { data: gridRead.totals && { rows: Object.values(gridRead.rows).flat(), total: gridRead.totals.total }, loading: gridRead.totals === null && !gridRead.error, error: gridRead.error, offline: gridRead.offline, reload: gridRead.reload } : pageRows
  const listTop = useRef<HTMLDivElement>(null)
  // A page past the last one (its tasks left it, say the last one just decided): go to the last page there is.
  const lastPage = Math.max(1, Math.ceil((rows.data?.total ?? 0) / DESIGN_ROWS_PAGE))
  useEffect(() => {
    if (list && !grid && rows.data && !rows.loading && url.page > lastPage) void setUrl({ page: lastPage }, { history: 'replace' })
  }, [list, grid, rows.data, rows.loading, url.page, lastPage, setUrl])
  const columnPage = useDesignColumnPage()
  // What the search boxes offer under them, read only for the box in use and with the filters of the view, so a theme's
  // count is the cards a pick shows (the list holds every done task). Rows of an older text are never offered.
  const [suggesting, setSuggesting] = useState<'theme' | 'q' | null>(null)
  const suggestFilters: DesignBoardFilters = list ? { ...rowFilters, all_done: 1 } : boardFilters
  const themeSuggest = useDesignSuggest('theme', suggestFilters, suggesting === 'theme')
  const skuSuggest = useDesignSuggest('q', suggestFilters, suggesting === 'q')
  const suggestFocus = (field: 'theme' | 'q') => (focused: boolean) => setSuggesting((now) => (focused ? field : now === field ? null : now))
  const move = useOptimisticMove(list ? null : boardFilters, counts)

  // A toast that offers a task the filters hid says nothing true once they change: it shows only under the filters it was made for.
  const filtersNow = JSON.stringify(list ? listFilters : shared)
  const shownToast = toast?.filters === undefined || toast.filters === filtersNow ? toast : null
  // An undo is for the board it was offered on: it is gone for good once the filters or the view change, not just hidden.
  const undoKey = `${filtersNow}|${url.view ?? ''}`
  if (toast?.undo && toast.undoKey !== undoKey) setToast(null)

  const reload = () => {
    filterTotals.reload()
    return list ? rows.reload() : board.reload()
  }
  const patch = useBoardPatch(list ? null : boardFilters, counts)
  // When the board last read everything: a patch reads only moved cards, so a cover, a sale or a late badge that
  // changed without a move waits for the next full read.
  const readAll = useRef(0)
  useEffect(() => {
    readAll.current = Date.now()
  }, [])
  const reloadAll = () => {
    readAll.current = Date.now()
    reload()
  }
  // Tasks moved elsewhere: the board reads only their cards; the list, a move it cannot place, or a board whose last
  // full read is old, reads everything. As often as a full read (`SCREEN_GAP_MS`): `changed` asks the same counts.
  useDesignTaskMoves((moved) => {
    if (list || !moved || Date.now() - readAll.current > FULL_READ_MS) return reloadAll()
    // The board reads only the moved cards: the total follows the move too.
    filterTotals.reload()
    patch(moved).then((result) => result === 'fallback' && reloadAll(), reloadAll)
  }, SCREEN_GAP_MS)

  useEffect(() => {
    // A toast with a button stays until it is used or closed: a person needs time to read it and reach the button.
    if (!toast || toast.next) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  const say = (text: string) => setToast({ id: Date.now(), text })
  // A move with a way back offers it in the toast, for the filters and the view it was made on.
  const done = (text: string, undo?: UndoMove) => setToast({ id: Date.now(), text, ...(undo ? { next: 'Hoàn tác', undo, undoKey } : {}) })
  const takeBack = async (undo: UndoMove) => {
    let moved: string | null = null
    // The toast's own button holds the focus until the toast goes.
    const pressed = document.activeElement
    try {
      await undo((task, to, run) => {
        moved = task
        return move(task, to, run)
      })
      say('Đã hoàn tác')
      // The toast with the button goes: the focus stays with the card the undo moved, unless the person went elsewhere.
      if (moved && (document.activeElement === document.body || document.activeElement === pressed)) cardElement(moved)?.focus()
    } catch (error) {
      say(errorText(error as UiError))
    }
  }
  // The grid's edits in place are the sheet's own moves, with the status the row showed; the rows are read again after.
  const setPriority = useSetDesignPriority().run
  const assign = useAssignDesignTask().run
  const updateBrief = useUpdateDesignTask().run
  const rescore = useChangeDesignCategory().run
  // Bound once, so the memoised rows of the grid keep their render; it reads what is current when it runs.
  const saveNow = useRef<GridEdit['save']>(async () => undefined)
  const reloadNow = useRef<() => void>(() => undefined)
  useEffect(() => {
    reloadNow.current = reloadAll
    const send = (row: DesignTaskRow, change: GridChange) =>
      'priority' in change ? setPriority({ task: row.name, priority: change.priority }) : 'designer' in change ? assign({ task: row.name, designer: change.designer, seen_status: row.status }) : 'category' in change && rescores(row) ? rescore({ task: row.name, category: change.category, seen_status: row.status }).then((changed) => changed.status) : updateBrief({ task: row.name, seen_status: row.status, changes: JSON.stringify(change) })
    saveNow.current = async (row, change) => {
      try {
        await send(row, change)
      } catch (failure) {
        say(errorText(failure as UiError))
        throw failure
      }
      // These moves keep the status, so the way back is sent with the one the row showed.
      const { text, back } = describeChange(row, change, options.data ?? null)
      done(text, back ? (again) => again(row.name, null, () => send(row, back)).finally(reloadAll) : undefined)
      reloadAll()
    }
  })
  const gridEdit = useMemo<GridEdit>(() => ({ save: (row, change) => saveNow.current(row, change), reload: () => reloadNow.current() }), [])
  // Stable, so the memoised cards (`BoardCard`) keep their render while the board changes around them.
  const open = useCallback((name: string | null) => void setUrl({ task: name, decide: null, step: null }), [setUrl])
  const claim = useClaimDesignTask().run
  const unclaim = useUnclaimDesignTask().run
  // The button on a card ("Nhận việc"): the same call as the sheet's, the server's refusal said in the toast. Bound
  // once, so the memoised cards keep their render; it reads what is current when it is pressed.
  const claimNow = useRef<(card: DesignTaskCard, category?: string) => Promise<void>>(async () => undefined)
  useEffect(() => {
    // The focus is the person's own when it is still somewhere on the page; only a focus the move dropped is given back.
    const lost = () => !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected
    claimNow.current = async (card, category) => {
      const next = nextInColumn(card.name)
      try {
        const said = await claimWithUndo({ task: card.name, sku: card.sku, seen: card.status, move, claim, unclaim, category })
        done(said.message, said.undo)
        // The claimed card has left "Chờ làm": the focus goes to the card that took its place, else to the claimed card.
        requestAnimationFrame(() => lost() && (next ? cardElement(next) : cardElement(card.name))?.focus())
      } catch (error) {
        say(errorText(error as UiError))
        // The refused card went back where it was, as a new element: the focus returns to it.
        requestAnimationFrame(() => lost() && cardElement(card.name)?.focus())
      }
    }
  })
  const claimCard = useCallback((card: DesignTaskCard, category?: string) => claimNow.current(card, category), [])
  const drag = useBoardDrag({
    move,
    onSay: say,
    onStep: (task, step) => void setUrl(step === 'decide' ? { task, decide: 1, step: null } : { task, decide: null, step }),
    // The move itself reads the board again (`useOptimisticMove`): no second read here.
    onDone: done,
  })
  // A change of view or of filters cross-fades where the browser can (`withViewTransition`); the rest is applied at once.
  const go = (patch: Parameters<typeof setUrl>[0]) => withViewTransition(() => setUrl(patch))
  const setFilter = (patch: Partial<FilterValues>) => go({ ...patch, page: 1 })

  // An address with no filter opens the view of the person's role, unless they chose "all" last time; an address that
  // names a filter or a task wins. It replaces the entry, so Back does not return to the empty board.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    // A link or a saved view of before the queue: a designer's "mine" meant what they were given or asked, now their queue.
    if (presetId === 'mine' && preset && url.mine && !url.assigned && !url.open) {
      void setUrl({ ...preset.on, page: null }, { history: 'replace' })
      return
    }
    if (!preset || !noFilter || url.task || readPresetChoice(session.user, scope) === 'all') return
    void setUrl({ ...preset.on, page: null }, { history: 'replace' })
    // Runs once, on the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const choosePreset = (on: boolean) => {
    if (!preset) return
    writePresetChoice(session.user, on ? 'preset' : 'all', scope)
    // The review preset is a list of rows: the gallery and the grid show the same rows, so a person in one stays there.
    const next = preset.on
    // The queue's own sort goes with it; a sort the person chose stays.
    const off = { ...preset.off, ...(url.sort === QUEUE_SORT ? { sort: null } : {}) }
    const patch = !on ? off : (gallery || grid) && next.view ? { ...next, view: grid ? ('grid' as const) : ('gallery' as const) } : next
    go({ ...patch, page: 1 })
  }
  const clear = () => go({ ...CLEARED, page: 1 })

  // What a load reads is the board as the last render left it.
  const latest = useRef({ data: board.data })
  useEffect(() => {
    latest.current = { data: board.data }
  })
  const halt = (status: DesignColumnStatus, why: UiError | true | null) =>
    setStopped((now) => {
      const by = { ...(now?.key === filterKey ? now.by : {}) }
      if (why === null) delete by[status]
      else by[status] = why
      return { key: filterKey, by }
    })
  const finishLoad = () => {
    setAwaiting(false)
    setLoadingMore(null)
    setLoads((now) => now + 1)
  }
  // Until the board read with the new counts answers, the button stays busy (seen again, it would ask for the same
  // page) and the cards already shown stay as they are, not dimmed.
  if (awaiting && !board.loading) {
    const loaded = loadingMore ? board.data?.columns[loadingMore] : undefined
    if (loadingMore && loaded) setLoadSaid(`${DESIGN_STATUS_LABEL[loadingMore]}: đang hiện ${formatNumber(loaded.cards.length)}/${formatNumber(loaded.count)}`)
    finishLoad()
  }
  useEffect(() => {
    const name = focusAfter.current
    if (!name || loadingMore !== null) return
    focusAfter.current = null
    // Only when the button left with the column's last page: else the focus stays on it.
    if (document.activeElement === document.body) cardElement(name)?.focus()
  }, [loads, loadingMore])
  const loadMore = async (status: DesignColumnStatus, start: number) => {
    const { data: base } = latest.current
    if (!base || loadingNow.current) return
    loadingNow.current = true
    const fromButton = document.activeElement?.closest('[data-more]') != null
    setLoadingMore(status)
    halt(status, null)
    let waits = false
    try {
      const page = await columnPage.run({ status, filters: JSON.stringify(boardFilters), start })
      const column = base.columns[status]
      const seen = new Set(column.cards.map((card) => card.name))
      const added = page.cards.filter((card) => !seen.has(card.name))
      const cards = [...column.cards, ...added].slice(0, DESIGN_SHOWN_MAX)
      // The board is read again with the new counts; until it answers it keeps showing the cards it has.
      setShown((now) => ({ key: filterKey, counts: { ...(now?.key === filterKey ? now.counts : {}), [status]: cards.length } }))
      // A page of cards already shown would be asked for again from the same place: leave the next one to the button.
      if (!added.length) halt(status, true)
      else {
        focusAfter.current = fromButton ? added[0]!.name : null
        waits = true
        setAwaiting(true)
      }
    } catch (error) {
      halt(status, error as UiError)
    } finally {
      loadingNow.current = false
      if (!waits) finishLoad()
    }
  }

  // "Tạo task" starts on the store the board is narrowed to, when the form offers it (a live store), and on the work type of the video screen.
  const create = () => {
    const prefill: TaskPrefill = { ...(scope === 'video' ? { work_type: 'video' as const } : {}), ...(store && allStores.some((entry) => entry.name === store && entry.status === 'live') ? { design_store: store } : {}) }
    setCreating({ prefill: Object.keys(prefill).length ? prefill : null })
  }
  const designers = options.data?.designers ?? []
  const categories = options.data?.categories ?? []
  const products = options.data?.products ?? []
  const requesters = options.data?.requesters ?? []
  // One date filter holds one range: the days the task was asked for, or the days it was approved.
  const dateField: DateField = url.done_from || url.done_to ? 'done' : 'created'
  const dateFrom = (dateField === 'done' ? url.done_from : url.from) ?? ''
  const dateTo = (dateField === 'done' ? url.done_to : url.to) ?? ''
  const doneRanged = Boolean(url.done_from || url.done_to)
  const setDates = (field: DateField, range: { from: string; to: string }) =>
    setFilter(field === 'done' ? { done_from: range.from || null, done_to: range.to || null, from: null, to: null } : { from: range.from || null, to: range.to || null, done_from: null, done_to: null })
  const columns = useMemo(() => (board.data ? columnsOf(board.data) : null), [board.data])
  const boardEmpty = columns?.every((column) => column.count === 0) ?? false
  // The order the lead sees: the loaded "Chờ duyệt" cards of the board, or the submitted rows of the list page.
  const submitted = list ? rows.data?.rows.filter((entry) => entry.status === 'submitted') : columns?.find((entry) => entry.status === 'submitted')?.cards
  const nextReview = submitted?.find((entry) => entry.name !== url.task)?.name ?? null
  const withSales = grid ? gridRead.totals?.sums.sales !== undefined : (rows.data?.rows.some((row) => row.sales !== undefined) ?? false)
  const tableColumns = useMemo(() => listColumns(options.data, open, withSales), [options.data, open, withSales])
  const activeFilters = [store, url.designer, url.unassigned, url.assigned, url.asked, url.open, workType, url.due, url.priority, url.mine, url.legacy != null, list ? url.status : null, list ? null : url.done, gallery ? url.cover : null, url.from || url.to || url.done_from || url.done_to, url.category, url.product, url.by, url.theme, free].filter(Boolean).length
  // The role preset's own filters (a status for the lead, the designer and the open statuses for a designer, mine for a
  // seller) are the person's default view, not filters to count or clear.
  const reviewPreset = presetOn && presetId === 'review'
  const moreActive = [url.legacy != null, url.unassigned, workType, url.due, url.priority, list && !reviewPreset ? url.status : null, list ? null : url.done, url.from || url.to || url.done_from || url.done_to, url.category, url.product, url.by, url.theme, free].filter(Boolean).length
  const ownFilters = activeFilters - (presetOn && preset ? preset.counted : 0)
  const emptyText = scope ? SCOPE_SETUP[scope].empty : EMPTY
  // No task at all (a first run): not a filter to clear, but a first task to create for a person who may.
  const empty = options.data?.has_tasks === false ? (
    <span className="flex flex-col items-start gap-2">
      {emptyText}
      {mayCreate ? (
        <Button size="sm" variant="primary" className="mobile:h-11" onClick={() => create()}>
          Tạo task
        </Button>
      ) : null}
    </span>
  ) : queueOn && ownFilters === 0 ? (
    <span className="flex flex-col items-start gap-2">
      {presetId === 'queue' ? OPEN_EMPTY : QUEUE_EMPTY}
      <Button size="sm" className="mobile:h-11" onClick={() => choosePreset(false)}>
        Xem tất cả task
      </Button>
    </span>
  ) : coverOnly ? (
    <span className="flex flex-col items-start gap-2">
      {filtered ? NO_MATCH : NO_PICTURE}
      <Button size="sm" className="mobile:h-11" onClick={() => setFilter({ cover: 'all' })}>
        Hiện cả task chưa có ảnh
      </Button>
    </span>
  ) : filtered ? (
    <span className="flex flex-col items-start gap-2">
      {NO_MATCH}
      <Button size="sm" className="mobile:h-11" onClick={clear}>
        Xoá bộ lọc
      </Button>
    </span>
  ) : (
    emptyText
  )
  // The lanes are a layout, not a filter: not counted, but they open the row too, as it holds their toggle.
  const moreOn = moreActive > 0 || (lanes && !list)
  const [moreOpen, setMoreOpen] = useState(() => moreOn)
  // A filter of the row set from outside it (a saved view, the company default, Back) opens the row: with the row shut
  // nobody can set one from inside it.
  const [hadMore, setHadMore] = useState(moreOn)
  if (moreOn !== hadMore) {
    setHadMore(moreOn)
    if (moreOn) setMoreOpen(true)
  }
  // Keeps the role preset, and gives the focus back to the row: the button pressed leaves with the filters.
  // The preset's sort is only a default: the sort the person chose stays.
  const clearOwn = () => go({ ...CLEARED, ...(presetOn && preset ? { ...preset.on, ...(url.sort ? { sort: url.sort } : {}) } : {}), page: 1 })
  const clearOwnButton = () => {
    clearOwn()
    // On a phone the row is in the filter sheet: its "Xong" button takes the focus.
    ;(document.getElementById('board-more-button') ?? document.getElementById('board-filter-done'))?.focus()
  }
  const boardCards = columns?.flatMap((column) => column.cards) ?? []
  // The cards of a folded column are out of sight: they leave the selection.
  // So are those of a shut lane.
  const shownCards = columns?.filter((column) => phone || !collapsed.has(column.status)).flatMap((column) => (lanes ? column.cards.filter((card) => !shutLanes.has(laneKey(card))) : column.cards)) ?? null
  const selection = useBoardSelection(shownCards, `${list}|${filterKey}`)
  const selecting = selection.picked.length > 0 || selection.busy
  const keys = useBoardKeys({
    cards: boardCards,
    enabled: !list && columns !== null,
    mayDecide,
    mayCreate: mayCreate && Boolean(options.data),
    selecting: selection.picked.length > 0 && !selection.busy,
    move,
    onSay: say,
    onDone: done,
    onDecide: (task) => void setUrl({ task, decide: 1, step: null }),
    onClaimStep: (task) => void setUrl({ task, decide: null, step: 'claim' }),
    onSelect: mayManage && !selection.busy ? selection.toggle : null,
    onAction: (action) => {
      // Where the role's first view is the person's own work the toggle is that view's button: the key turns it as the button does, and remembers it.
      if (action === 'mine') {
        if (preset?.keyed) choosePreset(!presetOn)
        else setFilter({ mine: url.mine ? null : 1 })
      } else if (action === 'search') document.querySelector<HTMLElement>('input[aria-label="Tìm SKU"]')?.focus()
      else if (action === 'create') create()
      else if (action === 'deselect') selection.clear()
      else if (ownFilters > 0) clearOwn()
    },
  })
  const search = (
    <SuggestSearch
      value={url.q ?? ''}
      onSearch={(text) => void setUrl({ q: text.trim() || null, page: 1 }, { history: 'replace' })}
      label="Tìm SKU"
      placeholder="Tìm SKU"
      keys="/"
      rows={skuSuggest.loading ? [] : (skuSuggest.data ?? [])}
      onFocusChange={suggestFocus('q')}
      rowKey={(row) => row.name}
      onPick={(row) => open(row.name)}
      renderRow={(row) => (
        <>
          <span className="shrink-0 font-mono text-[12.5px] font-medium">{row.sku}</span>
          <span className="min-w-0 flex-1 truncate text-muted">{row.theme ?? ''}</span>
          {row.is_legacy ? <Badge tone="neutral">Lark</Badge> : null}
          <Badge tone={STATUS_TONE[row.status]}>{DESIGN_STATUS_LABEL[row.status]}</Badge>
        </>
      )}
    />
  )
  // The filters a person reaches for every day stay in one row; the rest wait behind "Bộ lọc khác", which opens by
  // itself when the address sets one of them. A phone shows them all in its sheet "Bộ lọc".
  const primary = (
    <>
      {preset ? (
        <div role="group" aria-label="Chế độ xem" className="flex gap-1">
          <Button size="sm" className="mobile:h-11" variant={presetOn ? 'secondary' : 'ink'} aria-pressed={!presetOn} onClick={() => choosePreset(false)}>
            Tất cả
          </Button>
          <Button size="sm" className="mobile:h-11" variant={presetOn ? 'ink' : 'secondary'} aria-pressed={presetOn} aria-keyshortcuts={preset.keyed ? 'Q' : undefined} onClick={() => choosePreset(true)}>
            {preset.label}
          </Button>
        </div>
      ) : null}
      <Select aria-label="Store" className={FILTER_SELECT} value={store ?? ''} onChange={(event) => setFilter({ store: event.target.value || null })}>
        <option value="">Mọi store</option>
        {stores.map((store) => (
          <option key={store.name} value={store.name}>
            {store.label || store.name}
          </option>
        ))}
      </Select>
      <Select aria-label="Designer" className={FILTER_SELECT} value={url.designer ?? ''} onChange={(event) => setFilter({ designer: event.target.value || null, unassigned: null })}>
        <option value="">Mọi designer</option>
        {designers.map((designer) => (
          <option key={designer.name} value={designer.name}>
            {designer.full_name || designer.name}
          </option>
        ))}
      </Select>
      {preset?.keyed ? null : (
        <Toggle pressed={Boolean(url.mine)} keys="Q" onChange={(next) => setFilter({ mine: next ? 1 : null })}>
          Của tôi
        </Toggle>
      )}
      {gallery ? (
        // On by default: a gallery of frames with no picture shows nothing to look at.
        <Toggle pressed={coverOnly} onChange={(next) => setFilter({ cover: next ? null : 'all' })}>
          Có ảnh
        </Toggle>
      ) : null}
      {presetId === 'mine' && mayCreate ? (
        // A designer who also asks for designs: the tasks they asked for, apart from their queue.
        <Toggle pressed={url.asked === 'me'} onChange={(next) => go({ ...(next ? { asked: 'me' as const, assigned: null, open: null, ...(url.sort === QUEUE_SORT ? { sort: null } : {}) } : { asked: null }), page: 1 })}>
          Tôi yêu cầu
        </Toggle>
      ) : null}
    </>
  )
  // Filters few people reach for: in the panel "Lọc nâng cao" on a computer, so the open row stays short; each one
  // that is on also shows as a chip under the bar. A phone keeps them in its sheet "Bộ lọc".
  const rare = (
    <>
      {products.length ? (
        <Select aria-label="Sản phẩm" className={FILTER_SELECT} value={url.product ?? ''} onChange={(event) => setFilter({ product: event.target.value || null })}>
          <option value="">Mọi sản phẩm</option>
          {products.map((product) => (
            <option key={product.name} value={product.name}>
              {product.label ? `${product.name} · ${product.label}` : product.name}
            </option>
          ))}
        </Select>
      ) : null}
      {requesters.length ? (
        <Select aria-label="Người yêu cầu" className={FILTER_SELECT} value={url.by ?? ''} onChange={(event) => setFilter({ by: event.target.value || null })}>
          <option value="">Mọi người yêu cầu</option>
          {requesters.map((person) => (
            <option key={person.name} value={person.name}>
              {person.full_name || person.name}
            </option>
          ))}
        </Select>
      ) : null}
      <CreatedDaysFilter field={dateField} from={dateFrom} to={dateTo} scope={scope} onChange={setDates} />
      <Select aria-label="Hạn" className={FILTER_SELECT} value={url.due ?? ''} onChange={(event) => setFilter({ due: (event.target.value || null) as DesignBoardFilters['due'] | null })}>
        <option value="">Mọi hạn</option>
        {DUE.map((entry) => (
          <option key={entry.key} value={entry.key}>
            {entry.label}
          </option>
        ))}
      </Select>
      <Select aria-label="Mức ưu tiên" className={FILTER_SELECT} value={url.priority ?? ''} onChange={(event) => setFilter({ priority: (event.target.value || null) as '1' | '2' | null })}>
        <option value="">Mọi mức ưu tiên</option>
        {PRIORITY_FILTER.map((entry) => (
          <option key={entry.key} value={entry.key}>
            {entry.label}
          </option>
        ))}
      </Select>
    </>
  )
  const rareChips = [
    url.product ? { key: 'product', text: `Sản phẩm: ${products.find((product) => product.name === url.product)?.label || url.product}`, clear: { product: null } } : null,
    url.by ? { key: 'by', text: `Người yêu cầu: ${requesters.find((person) => person.name === url.by)?.full_name || url.by}`, clear: { by: null } } : null,
    dateFrom || dateTo ? { key: 'created', text: createdText(dateFrom, dateTo, dateField, scope), clear: { from: null, to: null, done_from: null, done_to: null } } : null,
    url.due ? { key: 'due', text: `Hạn: ${DUE.find((entry) => entry.key === url.due)?.label ?? url.due}`, clear: { due: null } } : null,
    url.priority ? { key: 'priority', text: `Mức ưu tiên: ${PRIORITY_FILTER.find((entry) => entry.key === url.priority)?.label ?? url.priority}`, clear: { priority: null } } : null,
  ].filter((chip) => chip !== null)
  // Filters of the address that no control of the head shows when the queue is off: a chip drops each, so "Xoá lọc" is never the only way.
  const ownChips = [
    url.assigned && !queueOn ? { key: 'assigned', text: url.assigned === 'me' ? 'Giao cho tôi' : 'Của tôi hoặc chưa giao', clear: { assigned: null } } : null,
    url.open && !queueOn ? { key: 'open', text: 'Chưa xong', clear: { open: null } } : null,
    url.asked && !(presetId === 'mine' && mayCreate) ? { key: 'asked', text: 'Do tôi yêu cầu', clear: { asked: null } } : null,
  ].filter((chip) => chip !== null)
  const chips = [...ownChips, ...rareChips]
  const secondary = (
    <>
      {/* Lark rows show by default, after the board's own tasks in each column (`_page`); a source narrows to one. It
          waits here rather than in the first row: once every store is on ERP it is old history few people ask for. */}
      <Select aria-label="Nguồn" className={FILTER_SELECT} value={url.legacy == null ? '' : String(url.legacy ? 1 : 0)} onChange={(event) => setFilter({ legacy: event.target.value === '' ? null : Number(event.target.value) })}>
        <option value="">Mọi nguồn</option>
        <option value="0">Task ERP</option>
        <option value="1">Lịch sử Lark</option>
      </Select>
      <Toggle pressed={Boolean(url.unassigned)} onChange={(next) => setFilter({ unassigned: next ? 1 : null, designer: null })}>
        Chưa giao
      </Toggle>
      {scope ? null : (
        <Select aria-label="Loại việc" className={FILTER_SELECT} value={url.type ?? ''} onChange={(event) => setFilter({ type: (event.target.value || null) as DesignWorkType | null })}>
          <option value="">Mọi loại việc</option>
          {WORK_TYPES.map((type) => (
            <option key={type} value={type}>
              {DESIGN_WORK_TYPE_LABEL[type]}
            </option>
          ))}
        </Select>
      )}
      <Select aria-label="Loại thiết kế" className={FILTER_SELECT} value={url.category ?? ''} onChange={(event) => setFilter({ category: event.target.value || null })}>
        <option value="">Mọi loại thiết kế</option>
        {categories.map((category) => (
          <option key={category.name} value={category.name}>
            {category.category_name}
          </option>
        ))}
      </Select>
      {phone ? rare : null}
      {list ? (
        <Select aria-label="Trạng thái" className={FILTER_SELECT} value={url.status ?? ''} onChange={(event) => setFilter({ status: (event.target.value || null) as DesignTaskStatus | null })}>
          <option value="">Mọi trạng thái</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {DESIGN_STATUS_LABEL[status]}
            </option>
          ))}
        </Select>
      ) : null}
      <SuggestSearch
        className="w-[240px] flex-none mobile:w-full"
        value={url.theme ?? ''}
        onSearch={(text) => void setUrl({ theme: text.trim() || null, page: 1 }, { history: 'replace' })}
        label="Tìm chủ đề"
        placeholder="Tìm chủ đề"
        rows={themeSuggest.loading ? [] : (themeSuggest.data ?? [])}
        onFocusChange={suggestFocus('theme')}
        rowKey={(row) => row.theme}
        onPick={(row) => void setUrl({ theme: row.theme, page: 1 }, { history: 'replace' })}
        renderRow={(row) => (
          <>
            <span className="min-w-0 flex-1 truncate">{row.theme}</span>
            <span className="shrink-0 font-mono text-[11.5px] text-muted tabular-nums">{formatNumber(row.count)} task</span>
          </>
        )}
      />
      <FreeFilter
        cond={free}
        options={options.data}
        partner={partner}
        onChange={(next) => setFilter({ cond: condToUrl(next) })}
        quick={phone ? undefined : rare}
        quickCount={phone ? 0 : rareChips.length}
      />
      {list || phone ? null : (
        <Toggle pressed={url.lanes === 'designer'} onChange={(next) => go({ lanes: next ? 'designer' : null })}>
          Làn theo designer
        </Toggle>
      )}
      {list ? null : (
        <Toggle pressed={url.sort === PRIORITY_FIRST} onChange={(next) => go({ sort: next ? PRIORITY_FIRST : queueOn && presetId === 'mine' ? QUEUE_SORT : null })}>
          Ưu tiên trước
        </Toggle>
      )}
      {list || queueOn || doneRanged ? null : (
        // The queue leaves the done tasks out, so the done column would only be empty; a range of approval days says how far back to look.
        <Toggle pressed={url.done !== 'all'} onChange={(next) => setFilter({ done: next ? null : 'all' })}>
          Xong 30 ngày
        </Toggle>
      )}
      {list ? null : (
        <Toggle pressed={cardDensity === 'compact'} onChange={(next) => setCardDensity(next ? 'compact' : 'wide')}>
          Gọn
        </Toggle>
      )}
    </>
  )
  const controls = (
    <>
      {primary}
      {secondary}
    </>
  )
  // On a phone it is the 44px "+" beside the SKU search, not a button of the header's row.
  const createButton = mayCreate ? (
    <Button variant="primary" size="touch" aria-keyshortcuts="N" disabled={!options.data} onClick={() => create()} className="mobile:w-11 mobile:px-0">
      <Plus className="size-4" aria-hidden />
      <span className="mobile:sr-only">Tạo task</span>
    </Button>
  ) : null
  return (
    <div className="vet-board-wide grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* The shell's top bar already names the page on a phone: the title stays for screen readers only, so the actions fit one row. */}
      <div className="contents mobile:[&_h1]:sr-only mobile:[&>div>div:first-child]:absolute">
      <PageHeader
        title={scope ? SCOPE_SETUP[scope].title : 'Bảng thiết kế'}
        actions={
          <>
            <div role="group" aria-label="Cách xem" className="flex gap-1">
              {(
                [
                  { view: 'board', label: 'Bảng', Icon: Columns3 },
                  { view: 'grid', label: 'Lưới', Icon: Table2 },
                  { view: 'list', label: 'Danh sách', Icon: List },
                  { view: 'gallery', label: 'Ảnh', Icon: Images },
                ] as const
              )
                // The list is for the phone; a computer has the grid.
                .filter((entry) => phone || entry.view !== 'list')
                .map((entry) => (
                // On a phone each view is its sign alone, 44px square, so the three fit the bar beside the other actions.
                <Button
                  key={entry.label}
                  size="sm"
                  className="mobile:size-11 mobile:px-0"
                  variant={(view ?? 'board') === entry.view ? 'ink' : 'secondary'}
                  aria-pressed={(view ?? 'board') === entry.view}
                  // The grid's setup belongs to the grid: other views keep it out of their address, so a saved view of theirs stays current.
                  onClick={() => go({ view: entry.view, page: 1, ...(entry.view === 'grid' ? {} : { cols: null, csize: null, rowh: null }) })}
                >
                  <entry.Icon className="hidden size-4 mobile:block" aria-hidden />
                  <span className="mobile:sr-only">{entry.label}</span>
                </Button>
              ))}
            </div>
            {partner ? null : <SavedViewsMenu list={scope ? `design_board_${scope}` : 'design_board'} skipDefault={Boolean(url.task || presetId)} />}
            {list ? null : <ShortcutHint open={keys.help} onOpenChange={keys.setHelp} mayDecide={mayDecide} mayCreate={mayCreate} maySelect={mayManage} mineLabel={preset?.keyed ? preset.label : 'Của tôi'} />}
            {phone ? null : createButton}
          </>
        }
      />
      </div>
      {phone ? (
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 flex-1">{search}</div>
          {createButton}
          <Dialog>
            <DialogTrigger asChild>
              <Button size="touch">{activeFilters ? `Bộ lọc (${activeFilters})` : 'Bộ lọc'}</Button>
            </DialogTrigger>
            <DialogContent placement="bottom" title="Bộ lọc">
              <DialogBody>
                <div role="group" aria-label="Bộ lọc" className="flex min-w-0 flex-wrap items-center gap-2">
                  {controls}
                </div>
              </DialogBody>
              <DialogFooter>
                {ownFilters > 0 ? (
                  <Button size="lg" variant="ghost" onClick={clearOwnButton}>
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
      ) : (
        <>
          <div role="group" aria-label="Bộ lọc" className="flex min-w-0 flex-wrap items-center gap-2">
            {primary}
            <Button id="board-more-button" size="sm" aria-expanded={moreOpen} aria-controls="board-more-filters" onClick={() => setMoreOpen((open) => !open)}>
              {moreActive ? `Bộ lọc khác (${moreActive})` : 'Bộ lọc khác'}
              <ChevronDown aria-hidden className={cn('size-4 transition-transform duration-150 ease-out', moreOpen && 'rotate-180')} />
            </Button>
            <div className="flex min-w-[200px] flex-1">{search}</div>
            {ownFilters > 0 ? (
              <Button size="sm" variant="ghost" onClick={clearOwnButton}>
                Xoá lọc
              </Button>
            ) : null}
          </div>
          {moreOpen ? (
            <div id="board-more-filters" role="group" aria-label="Bộ lọc khác" className="flex min-w-0 flex-wrap items-center gap-2">
              {secondary}
            </div>
          ) : null}
        </>
      )}
      <FilterTotals totals={filterTotals.data} />
      {chips.length ? (
        <div role="group" aria-label="Lọc thêm đang bật" className="flex min-w-0 flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <FilterChip
              key={chip.key}
              text={chip.text}
              drop="Bỏ lọc"
              onDrop={() => {
                setFilter(chip.clear)
                // The chip's own button leaves the page: the keyboard moves to the next chip, else to the filters.
                requestAnimationFrame(() =>
                  (document.querySelector<HTMLElement>('[aria-label="Lọc thêm đang bật"] button') ?? document.getElementById('board-more-button') ?? document.getElementById('board-filter-done'))?.focus(),
                )
              }}
            />
          ))}
        </div>
      ) : null}
      <FreeFilterChips cond={free} options={options.data} onChange={(next) => setFilter({ cond: condToUrl(next) })} />
      {options.error ? <ErrorNotice error={options.error} /> : null}
      {list && !grid && rows.data?.truncated ? (
        <Notice tone="info" title="Có quá nhiều task để xếp thứ tự hàng đợi">
          Quá {formatNumber(DESIGN_GRID_SORT_LIMIT)} task thì hàng đợi chỉ xếp {formatNumber(DESIGN_GRID_SORT_LIMIT)} task đầu theo hạn. Lọc thêm để thấy hết.
        </Notice>
      ) : null}
      {list && !rows.error ? <p className="m-0 text-[12.5px] text-muted">Phạm vi: {countScope(url, free)}</p> : null}
      {list ? (
        rows.error ? (
          <Retry error={rows.error} onRetry={rows.reload} onClear={noFilter ? undefined : clear} />
        ) : grid && rows.offline && !rows.data ? (
          <OfflineNotice onRetry={rows.reload} />
        ) : grid ? (
          <BoardGrid
            user={session.user}
            grid={gridRead}
            options={options.data}
            withSales={withSales}
            group={url.group}
            sort={url.sort ?? ''}
            setup={{ cols: url.cols, csize: url.csize, rowh: url.rowh }}
            openRow={url.task}
            empty={empty}
            edit={gridEdit}
            onGroup={(next) => void setUrl({ group: next })}
            onSort={(next) => void setUrl({ sort: next || null })}
            onSetup={(next) => void setUrl(next, { history: 'replace' })}
            onOpen={open}
          />
        ) : gallery ? (
          <BoardGallery
            rows={rows.data?.rows ?? null}
            total={rows.data?.total ?? 0}
            page={url.page}
            pageSize={DESIGN_ROWS_PAGE}
            sort={sort}
            loading={rows.loading}
            options={options.data}
            empty={empty}
            withPicture={coverOnly}
            onOpen={open}
            onPage={(next) => withViewTransition(() => void setUrl({ page: next }))}
            onSort={(next) => go({ sort: next === GALLERY_DEFAULT_SORT ? null : next, page: 1 })}
          />
        ) : (
          <div ref={listTop} className="scroll-mt-4">
          <DataTable<DesignTaskRow>
            label="Task thiết kế"
            columns={tableColumns}
            rows={rows.data?.rows ?? []}
            total={rows.data?.total ?? 0}
            page={url.page}
            pageSize={DESIGN_ROWS_PAGE}
            onPageChange={(next) => {
              void setUrl({ page: next })
              // The pager sits under the rows: the new page starts at their top.
              listTop.current?.scrollIntoView?.({ block: 'start' })
            }}
            sort={url.sort ?? ''}
            onSortChange={(sort) => void setUrl({ sort: sort || null, page: 1 })}
            getRowId={(row) => row.name}
            density={density}
            loading={rows.loading && !rows.data}
            openRow={url.task}
            onOpenRow={open}
            openOnRowClick
            renderCard={(row) => <CardBody card={row} options={options.data} />}
            empty={empty}
            totalNoun="task"
          />
          </div>
        )
      ) : board.error ? (
        <Retry error={board.error} onRetry={board.reload} onClear={noFilter ? undefined : clear} />
      ) : board.offline ? (
        <OfflineNotice onRetry={board.reload} />
      ) : !columns ? (
        <BoardSkeleton />
      ) : boardEmpty ? (
        <div className="rounded-card border border-line p-4 text-[13.5px] text-fg-2">{empty}</div>
      ) : (
        // Another filter is being read: the cards of the last one stay, dimmed, until the new ones arrive (not for a page of
        // "Xem thêm": its button says it is loading).
        // While the bulk bar shows, room under the last card and "Xem thêm" keeps them out from under it.
        <div aria-busy={board.loading || undefined} data-selecting={selecting || undefined} className={cn('grid min-w-0 gap-4 transition-opacity duration-150 ease-out', board.loading && !(awaiting && shown?.key === filterKey) && 'opacity-60', selecting && phone && 'pb-40')}>
          <p aria-live="polite" className="sr-only">
            {loadSaid}
          </p>
          <Board
            columns={columns}
            options={options.data}
            density={cardDensity}
            phone={phone}
            collapsed={collapsed}
            loadingMore={loadingMore}
            loads={loads}
            halted={halted}
            drag={drag}
            onToggle={toggleColumn}
            larkFolded={larkFolded}
            onToggleLark={toggleLark}
            onMore={(status, start) => void loadMore(status, start)}
            onOpen={open}
            selected={selection.names}
            onSelect={mayManage && !selection.busy ? selection.toggle : undefined}
            lanes={lanes}
            shut={shutLanes}
            onShutLane={(lane) => setShutLanes((now) => new Set(now.has(lane) ? [...now].filter((entry) => entry !== lane) : [...now, lane]))}
            onClaim={mayWork ? claimCard : undefined}
          />
        </div>
      )}
      <DesignTaskSheet
        task={url.task}
        decide={url.decide === 1}
        step={url.step}
        options={options.data}
        move={move}
        onClose={() => open(null)}
        onOpenTask={open}
        onSearch={(text) => void setUrl({ task: null, decide: null, step: null, q: text.trim() || null, page: 1 })}
        onCreateFrom={(prefill) => {
          open(null)
          setCreating({ prefill })
        }}
        reviewer={mayDecide}
        nextReview={nextReview}
        // The open sheet says what was done itself; a toast beside it would say it twice.
        onDone={() => reload()}
      />
      <CreateTaskDialog
        open={creating !== null}
        // The form offers the stores of the screen: a task made in another would leave it.
        options={options.data && scope ? { ...options.data, stores } : options.data}
        prefill={creating?.prefill ?? null}
        onClose={() => setCreating(null)}
        onCreated={(created, _prefill, brief) => {
          setCreating(null)
          if (hiddenByFilters(list ? rowFilters : shared, brief, created.sku, todayInVietnam(), list, session.user, allStores.find((entry) => entry.name === brief.design_store)?.internal)) {
            setToast({ id: Date.now(), text: `Đã tạo task ${created.sku}. Bộ lọc đang ẩn task này.`, next: 'Mở task', task: created.task, filters: filtersNow })
          } else say(`Đã tạo task ${created.sku}`)
          reload()
        }}
        onOpenTask={(task) => {
          setCreating(null)
          open(task)
        }}
      />
      {keys.quickLook}
      {mayManage ? <BulkBar selection={selection} designers={designers} onSay={say} onDone={reload} /> : null}
      <ActionToast
        toast={shownToast}
        onNext={() => {
          if (shownToast?.task) open(shownToast.task)
          if (shownToast?.undo) void takeBack(shownToast.undo)
          setToast(null)
        }}
        onClose={() => setToast(null)}
      />
    </div>
  )
}

/** "Xoá bộ lọc" beside "Thử lại": a filter of a shared link the server refuses would otherwise fail again on every try. */
function Retry({ error, onRetry, onClear }: { error: UiError; onRetry: () => void; onClear?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <ErrorNotice error={error} />
      <div className="flex gap-2">
        <Button size="touch" onClick={onRetry}>Thử lại</Button>
        {onClear ? <Button size="touch" onClick={onClear}>Xoá bộ lọc</Button> : null}
      </div>
    </div>
  )
}
