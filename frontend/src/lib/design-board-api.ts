import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { FrappeContext, useFrappeGetCall, useSWRConfig, type FrappeConfig } from 'frappe-react-sdk'
import { DEFAULT_PAGE_SIZE, queryKey as readKey, toUiError, useMutation, useQuery, type Mutation, type Query, type UiError } from '@vet/ui'
import type {
  AmazonListing,
  CreativeRatio,
  DesignBoardChanges,
  DesignBoardColumns,
  DesignBoardFilters,
  DesignBoardOptions,
  DesignColumnPage,
  DesignColumnStatus,
  DesignerStats,
  DesignOrderTakeIn,
  DesignOverview,
  DesignOverviewQuery,
  DesignDuplicate,
  DesignFilterTotals,
  DesignGridTotals,
  DesignPriority,
  DesignSkuMatch,
  DesignSkuSuggestion,
  DesignTaskCreated,
  DesignTaskEventKind,
  DesignTaskRow,
  DesignTaskRows,
  DesignTaskSheet,
  DesignTaskStatus,
  DesignThemeSuggestion,
  DesignWorkType,
  LeadStats,
  LeadStatsQuery,
  VideoReview,
} from '../types/design-board'

const SCREEN = 'vet_design_board.screens.design_board'
const TASK = 'vet_design_board.design_task'

/** Server methods of the design board: the reads of the screen, the moves of a task, and the points a Creative Lead keeps. */
export const DESIGN_BOARD_METHOD = {
  options: `${SCREEN}.options`,
  board: `${SCREEN}.board`,
  column: `${SCREEN}.column`,
  changed: `${SCREEN}.changed`,
  rows: `${SCREEN}.rows`,
  grid: `${SCREEN}.grid`,
  filterTotals: `${SCREEN}.filter_totals`,
  task: `${SCREEN}.task`,
  duplicates: `${SCREEN}.duplicates`,
  suggest: `${SCREEN}.suggest`,
  create:`${TASK}.create`,
  update: `${TASK}.update`,
  assign: `${TASK}.assign`,
  claim: `${TASK}.claim`,
  unclaim: `${TASK}.unclaim`,
  submit: `${TASK}.submit`,
  editSubmission: `${TASK}.edit_submission`,
  recallSubmission: `${TASK}.recall_submission`,
  approve: `${TASK}.approve`,
  return: `${TASK}.return_`,
  pause: `${TASK}.pause`,
  resume: `${TASK}.resume`,
  void: `${TASK}.void`,
  cancelFix: `${TASK}.cancel_fix`,
  voidSku: `${TASK}.void_sku`,
  withdrawApproval: `${TASK}.withdraw_approval`,
  withdraw: 'vet_design_board.design_withdraw.withdraw',
  revise: `${TASK}.revise`,
  annotate: `${TASK}.annotate`,
  setPriority: `${TASK}.set_priority`,
  addPin: 'vet_design_board.design_pins.add_pin',
  addComment: 'vet_design_board.design_comment.add_comment',
  removePin: 'vet_design_board.design_pins.remove_pin',
  changeCategory: 'vet_design_board.design_points.change_category',
  lockPoints: 'vet_design_board.design_points.lock_points',
  lookup: 'vet_design_board.design_sku.lookup',
  overview: 'vet_design_board.screens.design_overview.overview',
  designerStats: 'vet_design_board.screens.design_overview.designer_stats',
  leadStats: 'vet_design_board.screens.design_overview.lead_stats',
} as const

export const DESIGN_BOARD_PATH = '/design/board'

/** The page of one task; `decide` opens the decision too. */
export const designTaskPath = (task: string, decide = false): string => `/design/task/${encodeURIComponent(task)}${decide ? '?decide=1' : ''}`

/** The address of a task for other people: the one the server sends (`design_board_hooks.task_link`), which leads to its page (`TaskLinkRedirect`). */
export const taskShareLink = (task: string): string => `${DESIGN_BOARD_PATH}?task=${encodeURIComponent(task)}`

/** The feature keys of the design board (`core/feature_access.py`). */
export const DESIGN_FEATURE = {
  read: 'design.board.read',
  create: 'design.task.create',
  manage: 'design.task.manage',
  work: 'design.task.work',
  decide: 'design.task.decide',
  /** The Fulfillment people who ask the board for the print file of an order item: they open that task's sheet. */
  fulfillment: 'fulfillment.design_task',
  pointsRead: 'design.points.read',
  pointsManage: 'design.points.manage',
  catalogManage: 'design.catalog.manage',
  productManage: 'design.product.manage',
} as const

export const DESIGN_COLUMNS: readonly DesignColumnStatus[] = ['todo', 'in_progress', 'submitted', 'returned', 'done', 'paused']

/** The column of the board a task stands in (`design_task_flow.column_of`): its status, but "Cần sửa" for an order task done with a fix asked of it. */
export const columnOf = (task: { status: DesignTaskStatus; fix_requested?: 0 | 1 }): DesignTaskStatus => (task.status === 'done' && task.fix_requested ? 'returned' : task.status)

export const DESIGN_STATUS_LABEL: Record<DesignTaskStatus, string> = {
  todo: 'Chờ làm',
  in_progress: 'Đang thiết kế',
  submitted: 'Chờ duyệt',
  returned: 'Cần sửa',
  done: 'Xong',
  paused: 'Tạm ngưng',
  void: 'Đã huỷ',
}

/** A task taken over from Lark may have no SKU. */
export const skuLabel = (sku: string | null): string => sku || 'Chưa có SKU'

export const DESIGN_WORK_TYPE_LABEL: Record<DesignWorkType, string> = {
  design: 'Thiết kế',
  video: 'Video',
  order: 'Trả đơn',
}

/**
 * A task Fulfillment gave from an order item ("Trả đơn"): one file, taken into the order when the designer submits it, with
 * no decision of a seller. Not a row taken over from Lark, which carries the same work type and only reads.
 */
export const isOrderTask = (task: { work_type: DesignWorkType; is_legacy: 0 | 1 }): boolean => task.work_type === 'order' && !task.is_legacy

/** What the server says of a move an order task does not have (`design_order.NOT_FOR_ORDER`): the sheet leaves its button out. */
export const ORDER_REFUSED = 'Task trả đơn không dùng thao tác này.'

/** The three levels in the order of their number; the words of the card, the sheet and the filter. */
export const DESIGN_PRIORITY_LABEL: Record<DesignPriority, string> = { 0: 'Bình thường', 1: 'Cao', 2: 'Khẩn' }
export const DESIGN_PRIORITIES: readonly DesignPriority[] = [0, 1, 2]

export const DESIGN_EVENT_LABEL: Record<DesignTaskEventKind, string> = {
  created: 'Tạo task',
  updated: 'Sửa yêu cầu',
  assigned: 'Giao việc',
  claimed: 'Nhận việc',
  unclaimed: 'Trả lại việc',
  submitted: 'Gửi kết quả',
  approved: 'Duyệt',
  approval_withdrawn: 'Rút duyệt',
  submission_edited: 'Sửa kết quả',
  submission_recalled: 'Rút kết quả về làm',
  returned: 'Trả sửa',
  paused: 'Tạm ngưng',
  resumed: 'Tiếp tục',
  voided: 'Huỷ task',
  sku_voided: 'Huỷ SKU',
  revised: 'Tạo task sửa',
  category_changed: 'Đổi loại thiết kế',
  points_locked: 'Chốt điểm',
  annotated: 'Cập nhật đánh giá',
  prioritized: 'Đổi mức ưu tiên',
  withdrawn: 'Rút yêu cầu',
  imported: 'Nhập từ Lark',
  file_taken_in: 'File đã vào đơn',
  file_waits: 'Đã gửi file, chờ Fulfillment duyệt',
  file_kept: 'File đã có sẵn, giữ nguyên',
  file_linked: 'Đã gửi link Print file',
  fix_requested: 'Yêu cầu sửa file',
  fix_cancelled: 'Huỷ yêu cầu sửa file',
}

/** The words of the fields a task's own moves name in their history notes. */
const NOTE_FIELD_LABEL: Record<string, string> = {
  category: 'Loại thiết kế',
  quantity: 'Số lượng',
  theme: 'Chủ đề',
  deadline: 'Hạn',
  request_text: 'Yêu cầu thiết kế',
  reference_links: 'Link tham khảo',
  reference_files: 'Ảnh tham khảo',
  priority: 'Mức ưu tiên',
  designer: 'Designer',
  has_sales: 'Có Sales',
  amazon_listing: 'Đăng Amazon',
  creative_ratio: 'Mức sáng tạo',
  video_review: 'Đánh giá video',
  note: 'Ghi chú',
  requested_by: 'Người yêu cầu',
  sku: 'SKU',
  status: 'Trạng thái',
  points: 'Điểm',
  done_day: 'Ngày xong',
  started_at: 'Lúc nhận việc',
  done_at: 'Lúc xong',
  customer_confirmation: 'Khách xác nhận',
}

/** The moves whose note the server writes from field keys and raw values ("priority: 0 → 1", "quantity: 1 → 2, reference_links"). */
const KEYED_NOTES = new Set<DesignTaskEventKind>(['updated', 'prioritized', 'assigned', 'claimed', 'annotated', 'imported', 'file_taken_in', 'file_waits', 'file_kept', 'file_linked'])
const NAMED_CATEGORY = new Set<DesignTaskEventKind>(['claimed', 'file_taken_in', 'file_waits', 'file_kept', 'file_linked'])

/**
 * The note of a history line in words: a keyed note names each field by its label and each value by its words, a
 * person by their name; a category change names categories by id, so it says nothing more than its title. Any other
 * note (a person's reason) and a keyed note this does not read are shown as written. A Lark import's note only lists
 * the Lark columns it brought over: the ones without a label (the Lark designer code, the raw Lark row) are left out,
 * and a note left with none says nothing more than its title, so a field key never shows.
 */
export function historyNote(event: DesignTaskEventKind, note: string | null | undefined, nameOf: (user: string) => string): string | null {
  if (!note) return null
  if (event === 'category_changed') return null
  if (!KEYED_NOTES.has(event)) return note
  if (event === 'imported') {
    const known = note.split(', ').filter((part) => NOTE_FIELD_LABEL[/^([a-z_]+)/.exec(part)?.[1] ?? ''])
    return known.length ? historyNote('updated', known.join(', '), nameOf) : null
  }
  const parts = note.split(', ').map((part) => {
    const [, filesField = '', count] = /^([a-z_]+) (\+\d+)$/.exec(part) ?? []
    if (count) return NOTE_FIELD_LABEL[filesField] ? `${NOTE_FIELD_LABEL[filesField]} ${count}` : null
    const changed = /^([a-z_]+)(?:: (.*) → (.*))?$/.exec(part)
    const [, field = '', from = '', to] = changed ?? []
    const label = NOTE_FIELD_LABEL[field]
    if (!label) return null
    // Only the moves of an order task name its categories by their names (`design_order.category_note`).
    if (to === undefined || (field === 'category' && !NAMED_CATEGORY.has(event))) return label
    return `${label}: ${noteValue(field, from, nameOf)} → ${noteValue(field, to, nameOf)}`
  })
  return parts.every((part) => part !== null) ? parts.join(', ') : note
}

function noteValue(field: string, value: string, nameOf: (user: string) => string): string {
  // A check box unset is written as nothing ("has_sales:  → 1").
  if (field === 'has_sales') return value === '1' ? 'Có' : 'Không'
  if (value === '' || value === 'None') return field === 'designer' ? 'Chưa giao' : '—'
  if (field === 'priority') return DESIGN_PRIORITY_LABEL[Number(value) as DesignPriority] ?? value
  if (field === 'designer') return nameOf(value)
  if (field === 'amazon_listing') return AMAZON_LISTING_LABEL[value as AmazonListing] ?? value
  if (field === 'creative_ratio') return CREATIVE_RATIO_LABEL[value as CreativeRatio] ?? value
  if (field === 'video_review') return VIDEO_REVIEW_LABEL[value as VideoReview] ?? value
  return value
}

/** The choices of the notes on a done task, in the words of the Lark Base they come from. */
export const AMAZON_LISTING_LABEL: Record<AmazonListing, string> = { allowed: 'Được phép', not_allowed: 'Không được phép' }
export const CREATIVE_RATIO_LABEL: Record<CreativeRatio, string> = {
  original: 'Sáng tạo 100%',
  redesign_70: 'Redesign trên 70%',
  redesign_50: 'Redesign trên 50%',
  redesign_under_50: 'Redesign dưới 50%',
  not_listed: 'Chưa listing',
}
export const VIDEO_REVIEW_LABEL: Record<VideoReview, string> = {
  analyzed: 'Đã phân tích chỉ số',
  awaiting_analysis: 'Chờ phân tích chỉ số',
  tracking: 'Đang theo dõi kết quả',
  not_run: 'Chưa chạy',
}

/** Rows a page of a list of tasks holds, as every list of the Workspace. */
export const DESIGN_ROWS_PAGE = DEFAULT_PAGE_SIZE
/** The most cards a board read keeps in one column (the server's `SHOWN_MAX`): "Xem thêm" stops there. */
export const DESIGN_SHOWN_MAX = 300

/** The parameters of a read that filters, as the screen and the cache key both write them. */
const filterParams = (filters: DesignBoardFilters) => ({ filters: JSON.stringify(filters) })

/** The cache key `useQuery` gives a read: an optimistic move writes the same entry. */
export const queryKey = (method: string, params: Record<string, unknown>): string => JSON.stringify([method, params])

/** How many cards each column shows once "Xem thêm" loaded more: a board read again keeps them (`shown`). */
export type ShownCards = Partial<Record<DesignColumnStatus, number>>

const boardParams = (filters: DesignBoardFilters, shown: ShownCards = {}) => ({
  ...filterParams(filters),
  ...(Object.keys(shown).length ? { shown: JSON.stringify(shown) } : {}),
})

export const boardKey = (filters: DesignBoardFilters, shown?: ShownCards): string => queryKey(DESIGN_BOARD_METHOD.board, boardParams(filters, shown))

export const useDesignBoardOptions = (enabled = true): Query<DesignBoardOptions> =>
  useQuery(DESIGN_BOARD_METHOD.options, undefined, enabled)

export const useDesignBoard = (filters: DesignBoardFilters, enabled = true, shown?: ShownCards): Query<DesignBoardColumns> =>
  useQuery(DESIGN_BOARD_METHOD.board, boardParams(filters, shown), enabled, { keepPrevious: true })

export const designRowsParams = (filters: DesignBoardFilters, page: number, sort: string) => ({
  ...filterParams(filters),
  start: (page - 1) * DESIGN_ROWS_PAGE,
  page_length: DESIGN_ROWS_PAGE,
  order_by: sort || 'deadline',
})

export const useDesignRows = (filters: DesignBoardFilters, page: number, sort: string, enabled = true): Query<DesignTaskRows> =>
  useQuery(DESIGN_BOARD_METHOD.rows, designRowsParams(filters, page, sort), enabled, { keepPrevious: true })

/** The tasks and points of the filters in force, for the toolbar of every view; the board's own and the Lark rows apart. `byColumn`: the tasks the board's columns hold, not every one the filters match. */
export const useDesignFilterTotals = (filters: DesignBoardFilters, enabled = true, byColumn = false): Query<DesignFilterTotals> =>
  useQuery(DESIGN_BOARD_METHOD.filterTotals, { ...filterParams(filters), ...(byColumn ? { by_column: 1 } : {}) }, enabled, { keepPrevious: true })

/** Rows a read of the grid asks for at a time. */
export const DESIGN_GRID_PAGE = 100
/** The most rows the server gives in one answer: the same number as `design_board.GRID_MAX`, a page asks for no more. */
const DESIGN_GRID_MAX = 500
/** The rows a sorted or grouped grid reaches, as `design_board.GRID_LEAN_MAX`: past them the server says `truncated`. */
export const DESIGN_GRID_SORT_LIMIT = 5000

/** What the grid draws: what its bar and group headers add up, and the rows of each group read so far. */
export interface DesignGrid {
  /** Over every row the filters match; null until read. */
  totals: DesignGridTotals | null
  /** The rows read so far of each group (key `""` when the grid groups by nothing), in the order the grid sorts. */
  rows: Readonly<Record<string, DesignTaskRow[]>>
  /** The groups a page is on its way for, and why a page did not come. */
  loading: ReadonlySet<string>
  failed: Readonly<Record<string, UiError>>
  /** The groups a page came back short for: there is nothing more to read there, whatever the totals say. */
  done: ReadonlySet<string>
  error: UiError | null
  offline: boolean
  /** Reads everything again: the totals, and the rows already read. */
  reload: () => void
  /** Reads the next page of a group. */
  more: (key: string) => void
  /** The rereads asked so far (`reload`, a change of the totals): a change saved before `asked()` is in the rows once `fresh` reaches it. */
  asked: () => number
  /** The rereads answered by a whole read of the rows that started after them. */
  fresh: number
}

const NO_ROWS: Readonly<Record<string, DesignTaskRow[]>> = {}
const NO_KEYS: ReadonlySet<string> = new Set()

/**
 * The grid view: what it adds up over all the rows (one read, at the start and again when it changes), and the rows
 * themselves by page, as far as the person scrolls, for each group. The server sorts and groups (`design_board.grid`), so
 * no row is out of reach; a read of other filters, sort or group starts the rows over.
 */
export function useDesignGrid(filters: DesignBoardFilters, sort: string, group: string, enabled: boolean): DesignGrid {
  const base = { ...filterParams(filters), group }
  const totals = useQuery<DesignGridTotals>(DESIGN_BOARD_METHOD.grid, { ...base, page_length: 0 }, enabled, { keepPrevious: true })
  const { reload: reloadTotals } = totals
  const { run } = useMutation<Record<string, unknown>, DesignTaskRows>(DESIGN_BOARD_METHOD.grid)
  const read = JSON.stringify([base, sort])
  const [held, setHeld] = useState<{ read: string; by: Record<string, DesignTaskRow[]>; done: ReadonlySet<string> }>({ read, by: {}, done: NO_KEYS })
  const [busy, setBusy] = useState<ReadonlySet<string>>(NO_KEYS)
  const [failed, setFailed] = useState<{ read: string; by: Record<string, UiError> }>({ read, by: {} })
  const rows = held.read === read ? held.by : NO_ROWS
  const done = held.read === read ? held.done : NO_KEYS
  // The totals of these filters: none while they are read, not those of the filters before (`keepPrevious`).
  const current = totals.loading ? undefined : totals.data
  const latest = useRef({ read, rows, done, base, sort, totals: current })
  useEffect(() => {
    latest.current = { read, rows, done, base, sort, totals: current }
  })
  const asking = useRef(new Set<string>())
  const rereading = useRef(false)
  const rereadAgain = useRef(false)
  const asked = useRef(0)
  const [fresh, setFresh] = useState(0)
  // The groups a reread passed by while a page of theirs was on its way: they are read again once it came.
  const afterPage = useRef(new Set<string>())
  const rereadLater = useRef<() => Promise<void>>(async () => undefined)

  const more = useCallback(
    (key: string) => {
      const now = latest.current
      const mark = `${now.read}|${key}`
      if (asking.current.has(mark) || now.done.has(key)) return
      asking.current.add(mark)
      setBusy((was) => new Set([...was, mark]))
      const start = now.rows[key]?.length ?? 0
      run({ ...now.base, sort: now.sort, key, start, page_length: DESIGN_GRID_PAGE })
        .then(
          (answer) => {
            // Another sort, group or filter was asked meanwhile: this answer is of rows nobody is looking at.
            if (latest.current.read !== now.read) return
            setHeld((was) => {
              const by = was.read === now.read ? was.by : {}
              // A page read from where these rows no longer end (a reread came between) would leave a gap or a repeat.
              if ((by[key]?.length ?? 0) !== start) return was
              const have = new Set((by[key] ?? []).map((one) => one.name))
              const done = answer.rows.length < DESIGN_GRID_PAGE ? new Set([...(was.read === now.read ? was.done : NO_KEYS), key]) : was.read === now.read ? was.done : NO_KEYS
              return { read: now.read, by: { ...by, [key]: [...(by[key] ?? []), ...answer.rows.filter((one) => !have.has(one.name))] }, done }
            })
            setFailed((was) => (was.read === now.read && was.by[key] ? { read: now.read, by: Object.fromEntries(Object.entries(was.by).filter(([name]) => name !== key)) } : was))
            // The rows there are say another count than the totals did: the totals are old.
            const expected = key === '' ? latest.current.totals?.total : latest.current.totals?.groups?.find((one) => one.key === key)?.count
            if (expected !== undefined && answer.total !== expected) reloadTotals()
          },
          (failure: UiError) => {
            if (latest.current.read !== now.read) return
            setFailed((was) => ({ read: now.read, by: { ...(was.read === now.read ? was.by : {}), [key]: failure } }))
          },
        )
        .finally(() => {
          asking.current.delete(mark)
          if (afterPage.current.delete(mark)) void rereadLater.current()
          setBusy((was) => new Set([...was].filter((one) => one !== mark)))
        })
    },
    [run, reloadTotals],
  )

  // The first page of a grid of no groups needs nothing the totals say: it is asked beside them, not after them.
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (!enabled || group !== '' || started.current === read) return
    started.current = read
    if (!latest.current.rows['']?.length) more('')
  }, [enabled, group, read, more])

  // The rows already read are read again as they were, a page of the most the server gives at a time, and replace the
  // old ones when they all came. One at a time: a reload and the change of the totals it brings are one read.
  const rereadRows = useCallback(async () => {
    asked.current += 1
    // A reread asked while one is under way may be of a change that one read before: it reads once more after it.
    if (rereading.current) {
      rereadAgain.current = true
      return
    }
    rereading.current = true
    try {
      do {
        rereadAgain.current = false
        const covers = asked.current
        let whole = true
        const now = latest.current
        for (const [key, old] of Object.entries(now.rows)) {
          // A page of this group is on its way: it reads the group's end, and a reread of it would meet that page half way.
          if (asking.current.has(`${now.read}|${key}`)) {
            afterPage.current.add(`${now.read}|${key}`)
            whole = false
            continue
          }
          let got: DesignTaskRow[] = []
          try {
            while (got.length < old.length) {
              const answer = await run({ ...now.base, sort: now.sort, key, start: got.length, page_length: Math.min(DESIGN_GRID_MAX, old.length - got.length) })
              if (!answer.rows.length) break
              got = [...got, ...answer.rows]
            }
          } catch (failure) {
            whole = false
            if (latest.current.read === now.read) setFailed((was) => ({ read: now.read, by: { ...(was.read === now.read ? was.by : {}), [key]: failure as UiError } }))
            continue
          }
          // The group may have more to read now that its rows were read again; a page that came meanwhile stays after them.
          setHeld((was) => {
            if (was.read !== now.read) return was
            const have = new Set(got.map((one) => one.name))
            const since = (was.by[key] ?? []).slice(old.length).filter((one) => !have.has(one.name))
            return { read: now.read, by: { ...was.by, [key]: [...got, ...since] }, done: new Set([...was.done].filter((one) => one !== key)) }
          })
        }
        if (whole && latest.current.read === now.read) setFresh((was) => Math.max(was, covers))
      } while (rereadAgain.current)
    } finally {
      rereading.current = false
    }
  }, [run])
  useEffect(() => {
    rereadLater.current = rereadRows
  })
  const reload = useCallback(() => {
    reloadTotals()
    void rereadRows()
  }, [reloadTotals, rereadRows])
  // A change of what the totals say (a move, an edit, another person's work) is a change of the rows too.
  // The totals of other filters are not a change: the rows of these were read for them, the first page beside them.
  const seen = useRef(current)
  useEffect(() => {
    if (seen.current && current && seen.current !== current) void rereadRows()
    seen.current = current
  }, [current, rereadRows])

  return useMemo(
    () => ({
      totals: totals.loading ? null : totals.data,
      rows,
      loading: new Set([...busy].filter((mark) => mark.startsWith(`${read}|`)).map((mark) => mark.slice(read.length + 1))),
      failed: failed.read === read ? failed.by : {},
      done,
      error: totals.error,
      offline: totals.offline,
      reload,
      more,
      asked: () => asked.current,
      fresh,
    }),
    [totals.loading, totals.data, totals.error, totals.offline, rows, busy, failed, done, read, reload, more, fresh],
  )
}

/** The next cards of one column ("Xem thêm"). */
export const useDesignColumnPage = (): Mutation<{ status: DesignColumnStatus; filters: string; start: number }, DesignColumnPage> =>
  useMutation(DESIGN_BOARD_METHOD.column)

export const useDesignTask = (name: string | null): Query<DesignTaskSheet> => {
  const query = useQuery<DesignTaskSheet>(DESIGN_BOARD_METHOD.task, name ? { name } : undefined, name !== null)
  // A task read before (ahead, or on an earlier open) shows at once, with no skeleton: the read that follows replaces it.
  return query.data && query.loading ? { ...query, loading: false } : query
}

/** A sheet read ahead stays as it was read for this long: asking again within it sends nothing. */
const PREFETCH_FRESH_MS = 30_000
const prefetched = new Map<string, number>()

/**
 * Reads the sheet of a task into the cache that `useDesignTask` reads from, so that opening it shows the task at once
 * (the sheet still reads again as it opens). Only an answer that came back is written, and never over one already
 * there: a read ahead still on its way must not make SWR drop the sheet's own read. A task read ahead in the last
 * `PREFETCH_FRESH_MS` is not read again; a read that fails is left for the sheet to do.
 */
export function usePrefetchDesignTask(): (name: string) => void {
  const call = (useContext(FrappeContext) as FrappeConfig | null)?.call
  const { mutate } = useSWRConfig()
  return useCallback(
    (name: string) => {
      const key = queryKey(DESIGN_BOARD_METHOD.task, { name })
      const at = prefetched.get(key)
      if (!call || (at !== undefined && Date.now() - at < PREFETCH_FRESH_MS)) return
      prefetched.set(key, Date.now())
      call
        .get(DESIGN_BOARD_METHOD.task, { name })
        .then((answer) => mutate(key, (current: unknown) => current ?? answer, { revalidate: false }))
        .catch(() => prefetched.delete(key))
    },
    [call, mutate],
  )
}

/** The sheet of a card read as it starts to be dragged: the server's answer for each move says where it may drop. */
export const useDesignTaskRead = (): Mutation<{ name: string }, DesignTaskSheet> => useMutation(DESIGN_BOARD_METHOD.task)

/** Active SKUs that start with `query`, in the person's stores; nothing is asked for an empty query. */
export const useSkuLookup = (query: string): Query<DesignSkuMatch[]> =>
  useQuery(DESIGN_BOARD_METHOD.lookup, { query }, query.trim() !== '')

/** What a search box of the board offers for its typed text under the other filters; asked only while `enabled` (the
 * box has the focus) and there is text. */
export function useDesignSuggest(field: 'theme', filters: DesignBoardFilters, enabled: boolean): Query<DesignThemeSuggestion[]>
export function useDesignSuggest(field: 'q', filters: DesignBoardFilters, enabled: boolean): Query<DesignSkuSuggestion[]>
export function useDesignSuggest(field: 'theme' | 'q', filters: DesignBoardFilters, enabled: boolean): Query<DesignThemeSuggestion[] | DesignSkuSuggestion[]> {
  return useQuery(DESIGN_BOARD_METHOD.suggest, { field, ...filterParams(filters) }, enabled && Boolean(filters[field]?.trim()))
}

export const DESIGN_OVERVIEW_PATH = '/design/overview'

/** The board's tasks counted per designer and store (`design_overview.overview`). */
export const useDesignOverview = (params: DesignOverviewQuery, enabled = true): Query<DesignOverview> =>
  useQuery(DESIGN_BOARD_METHOD.overview, params, enabled, { keepPrevious: true })

/** How many days back a task may be the same work as a new brief (`design_board.DUPLICATE_DAYS`). */
export const DESIGN_DUPLICATE_DAYS = 90

/**
 * The recent tasks of the store and category (and theme, when typed) that may be the same work as a brief being filled
 * in. The previous answer stays while the next one is read, so the notice does not blink as the theme is typed.
 */
export const useDesignDuplicates = (store: string, category: string, theme: string): Query<DesignDuplicate[]> =>
  useQuery(DESIGN_BOARD_METHOD.duplicates, { design_store: store, category, theme: theme || undefined }, true, { keepPrevious: true })

/** The performance of each designer in a month (`design_overview.designer_stats`); asked only while `enabled`, which is
 * for a person with `design.points.read` looking at it. */
export const useDesignerStats = (params: DesignOverviewQuery, enabled: boolean): Query<DesignerStats> =>
  useQuery(DESIGN_BOARD_METHOD.designerStats, params, enabled, { keepPrevious: true })

/** The Creative Lead's figures of a month (`design_overview.lead_stats`); asked only while `enabled`, which is for a person
 * with `design.points.read` looking at them. */
export const useDesignLeadStats = (params: LeadStatsQuery, enabled: boolean): Query<LeadStats> =>
  useQuery(DESIGN_BOARD_METHOD.leadStats, params, enabled, { keepPrevious: true })

export interface CreateArgs extends Record<string, unknown> {
  work_type: 'design' | 'video'
  design_store: string
  category: string
  personalized: 0 | 1
  quantity: number
  deadline?: string
  theme?: string
  request_text?: string
  reference_links?: string
  /** A JSON list of the person's own File names, uploaded before (`uploadPrivateImage`). */
  reference_files?: string
  designer?: string
  product?: string
  reuse_sku?: string
  replaces?: string
  priority?: DesignPriority
  /** One per opened form (`newRequestKey`): a create sent again after a lost answer gets the task it made, not a second. */
  request_key?: string
}

/** The key `create` and `revise` take so a request sent again makes no second task (`design_task._sent_before`). */
export const newRequestKey = (): string => crypto.randomUUID()

/** The brief fields `update` takes; files are added, never removed. */
export interface BriefChanges {
  category?: string
  quantity?: number
  theme?: string
  deadline?: string | null
  request_text?: string
  reference_links?: string
  reference_files?: string[]
}

export const useCreateDesignTask = (): Mutation<CreateArgs, DesignTaskCreated> => useMutation(DESIGN_BOARD_METHOD.create)
export const useUpdateDesignTask = (): Mutation<{ task: string; seen_status: string; changes: string }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.update)
/** The numbers beside "Việc thiết kế" and "Yêu cầu thiết kế" in the menu (`space-data.ts`): what the shell reads them under. */
const MENU_COUNTS = ['menu_count', 'claimable_count'].map((name) => readKey(`vet_design_board.screens.design_queue.${name}`))

/** A move that changes who holds a task: once the server made it, the numbers in the menu are read again. */
function useHolderMove<A extends Record<string, unknown>, R>(method: string): Mutation<A, R> {
  const { run: move, busy } = useMutation<A, R>(method)
  const { mutate } = useSWRConfig()
  const run = useCallback(
    async (args: A) => {
      const answer = await move(args)
      MENU_COUNTS.forEach((key) => void mutate(key))
      return answer
    },
    [move, mutate],
  )
  return { run, busy }
}

export const useAssignDesignTask = (): Mutation<{ task: string; designer: string; seen_status: string; seen_round?: number; priority?: DesignPriority; note?: string }, DesignTaskStatus> =>
  useHolderMove(DESIGN_BOARD_METHOD.assign)
export const useClaimDesignTask = (): Mutation<{ task: string; seen_status: string; category?: string }, DesignTaskStatus> =>
  useHolderMove(DESIGN_BOARD_METHOD.claim)
export const useUnclaimDesignTask = (): Mutation<{ task: string; seen_status: string }, DesignTaskStatus> =>
  useHolderMove(DESIGN_BOARD_METHOD.unclaim)
export const useSubmitDesignTask = (): Mutation<
  /** `fixed_pins`: a JSON list of the pins of the earlier round the designer ticked as fixed. */
  { task: string; seen_status: string; result_links?: string; result_files?: string; mockups?: string; note?: string; fixed_pins?: string; category?: string },
  DesignTaskStatus | { status: DesignTaskStatus; state: DesignOrderTakeIn }
> => useMutation(DESIGN_BOARD_METHOD.submit)

/** What "Sửa kết quả" sends: the whole new round, each image a URL it keeps or the File name of a fresh upload, for the round and the edit the designer saw. */
export interface EditSubmissionArgs extends Record<string, unknown> {
  task: string
  seen_round: number
  seen_edits: number
  result_links?: string
  /** A JSON list: URLs of the round's images (or of images an earlier edit took out) and File names of new uploads. */
  result_files: string
  note?: string
}

/** "Sửa kết quả": the designer changes the round waiting for a decision (`design_task.edit_submission`); `edits` is the round's count after it, the one sent when nothing changed. */
export const useEditSubmission = (): Mutation<EditSubmissionArgs, { status: DesignTaskStatus; edits: number }> => useMutation(DESIGN_BOARD_METHOD.editSubmission)

/** "Rút kết quả về làm": the designer takes the round waiting for a decision back to keep working (`design_task.recall_submission`), for the round and the edit they saw. */
export const useRecallSubmission = (): Mutation<{ task: string; seen_round: number; seen_edits: number }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.recallSubmission)

/** The images of a round, one URL a line, as a list. */
export const roundFiles = (round: { result_files: string | null }): string[] => (round.result_files ?? '').split('\n').filter(Boolean)

/**
 * Sends an edit of the round and gives what to say with the way back: the same call with the round as it was, against the
 * edit the server says it made, so a change of the round meanwhile refuses the undo rather than overwriting it. An edit
 * the server found changed nothing has no way back.
 */
export async function editWithUndo({
  sku,
  before,
  args,
  edit,
  move,
}: {
  sku: string | null
  before: { result_links: string | null; result_files: string | null }
  args: EditSubmissionArgs
  edit: (args: EditSubmissionArgs) => Promise<{ edits: number }>
  move: MoveRunner
}): Promise<Undoable | string> {
  const { edits } = await move(args.task, null, () => edit(args))
  if (edits === args.seen_edits) return `Kết quả ${skuLabel(sku)} không đổi`
  return {
    message: `Đã sửa kết quả ${skuLabel(sku)}`,
    undo: (again) =>
      again(args.task, null, () =>
        edit({
          task: args.task,
          seen_round: args.seen_round,
          seen_edits: edits,
          result_links: before.result_links ?? '',
          result_files: JSON.stringify(roundFiles(before)),
        }),
      ),
  }
}

/** "Huỷ yêu cầu sửa": Fulfillment takes back the fix asked of an order task, which stays done. */
export const useCancelDesignFix = (): Mutation<{ task: string; seen_status: string }, DesignTaskStatus> => useMutation(DESIGN_BOARD_METHOD.cancelFix)
/** A decision names the round the person saw and the edit of it (`seen_edits`): a round changed since is never decided unseen. */
export const useApproveDesignTask = (): Mutation<{ task: string; seen_round: number; seen_edits: number }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.approve)
export const usePauseDesignTask = (): Mutation<{ task: string; seen_status: string; reason: string }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.pause)
export const useResumeDesignTask = (): Mutation<{ task: string }, DesignTaskStatus> => useMutation(DESIGN_BOARD_METHOD.resume)
export const useVoidDesignTask = (): Mutation<{ task: string; seen_status: string; reason: string }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.void)
export const useWithdrawDesignTask = (): Mutation<{ task: string; seen_status: string; reason: string }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.withdraw)
export const useWithdrawDesignApproval = (): Mutation<{ task: string; seen_round: number; reason: string }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.withdrawApproval)
export const useVoidDesignSku = (): Mutation<{ task: string; reason: string }, DesignTaskStatus> => useMutation(DESIGN_BOARD_METHOD.voidSku)
export const useReviseDesignTask = (): Mutation<
  { task: string; request_text: string; category?: string; deadline?: string; designer?: string; request_key?: string },
  DesignTaskCreated
> => useMutation(DESIGN_BOARD_METHOD.revise)
export const useSetDesignPriority = (): Mutation<{ task: string; priority: DesignPriority }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.setPriority)
export const useAnnotateDesignTask = (): Mutation<{ task: string; field: string; value: string | number }, DesignTaskStatus> =>
  useMutation(DESIGN_BOARD_METHOD.annotate)
export const useAddDesignPin = (): Mutation<{ task: string; round_no: number; file_url: string; x: number; y: number; note: string }, string> =>
  useMutation(DESIGN_BOARD_METHOD.addPin)
export const useAddDesignComment = (): Mutation<{ name: string; body: string }, string> => useMutation(DESIGN_BOARD_METHOD.addComment)
export const useRemoveDesignPin = (): Mutation<{ task: string; pin: string }, null> => useMutation(DESIGN_BOARD_METHOD.removePin)
/** What `change_category` answers: the points after and before, for a done task only (nothing scores a task before its approval). */
export interface DesignCategoryChanged {
  status: DesignTaskStatus
  points: number | null
  was_points: number | null
}
export const useChangeDesignCategory = (): Mutation<{ task: string; category: string; reason?: string; seen_status?: string }, DesignCategoryChanged> =>
  useMutation(DESIGN_BOARD_METHOD.changeCategory)
export const useLockDesignPoints = (): Mutation<{ tasks: string }, { locked: string[]; skipped: string[] }> =>
  useMutation(DESIGN_BOARD_METHOD.lockPoints)

/**
 * Uploads a picked image as the person's own private File and answers its name, which `create`, `update` and `submit`
 * attach. Only the file and `is_private` are sent: a design partner's account is refused any other upload.
 */
/**
 * The heaviest file one upload takes: nginx `client_max_body_size 50m` and the site's `max_file_size` of 50 MB, which is
 * also the print file cap of Merchize and PrintDoors. A heavier file is refused before anything is sent.
 */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024

/** The heaviest mockup the server takes: it makes the small picture of it (`task_cover.MAX_BYTES`). */
export const MAX_MOCKUP_BYTES = 40 * 1024 * 1024

export function tooLarge(file: File, most = MAX_UPLOAD_BYTES): UiError {
  const size = (file.size / 1024 / 1024).toFixed(1).replace('.', ',')
  const limit = most / 1024 / 1024
  return {
    kind: 'server',
    status: 413,
    title: `File quá ${limit} MB`,
    detail: `${file.name} nặng ${size} MB. Giảm dung lượng file xuống dưới ${limit} MB${most === MAX_UPLOAD_BYTES ? ', hoặc gửi link file thay cho file' : ''}.`,
  }
}

export function uploadPrivateImage(file: File, onProgress?: (share: number) => void): Promise<string> {
  if (file.size > MAX_UPLOAD_BYTES) return Promise.reject(tooLarge(file))
  if (!navigator.onLine) return Promise.reject(toUiError({ httpStatus: 0 }, false))
  const body = new FormData()
  body.set('file', file, file.name)
  body.set('is_private', '1')
  // XMLHttpRequest rather than fetch: only it reports how much of the body is sent.
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', '/api/method/upload_file')
    request.setRequestHeader('X-Frappe-CSRF-Token', window.csrf_token ?? '')
    request.setRequestHeader('Accept', 'application/json')
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total)
    }
    request.onerror = () => reject(toUiError(new TypeError('Failed to fetch'), navigator.onLine))
    request.onload = () => {
      let answer: Record<string, unknown> = {}
      try {
        answer = JSON.parse(request.responseText) as Record<string, unknown>
      } catch {
        // Not JSON: the status says what happened.
      }
      // 413 from nginx carries no detail: the file is too heavy, whatever the rest of the request.
      if (request.status === 413) return reject(tooLarge(file))
      if (request.status < 200 || request.status >= 300) return reject(toUiError({ ...answer, httpStatus: request.status }, true))
      const name = (answer.message as { name?: unknown } | undefined)?.name
      if (typeof name !== 'string') return reject(toUiError({ httpStatus: 500, message: 'Máy chủ không trả tên file đã tải lên' }, true))
      onProgress?.(1)
      resolve(name)
    }
    request.send(body)
  })
}

/** How many images go up at once. */
export const UPLOADS_AT_ONCE = 3

/**
 * Uploads the images `UPLOADS_AT_ONCE` at a time and answers the JSON list of their File names in the order picked, or
 * undefined when there is none. `onProgress(index, share)` tells how much of each is sent. After a failure no other image
 * starts; it rejects with the first failure once the uploads already under way have ended, so nothing is still sending.
 */
export async function uploadImages(files: readonly File[], onProgress?: (index: number, share: number) => void): Promise<string | undefined> {
  // One file too heavy refuses the whole lot before any is sent: no half-sent set to clean up.
  const heavy = files.find((file) => file.size > MAX_UPLOAD_BYTES)
  if (heavy) throw tooLarge(heavy)
  const names: string[] = []
  let next = 0
  let failed = false
  const worker = async () => {
    while (!failed && next < files.length) {
      const at = next++
      try {
        names[at] = await uploadPrivateImage(files[at]!, (share) => onProgress?.(at, share))
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  const ends = await Promise.allSettled(Array.from({ length: Math.min(UPLOADS_AT_ONCE, files.length) }, worker))
  const refused = ends.find((end) => end.status === 'rejected')
  if (refused) throw refused.reason
  return names.length ? JSON.stringify(names) : undefined
}

/**
 * The board as it stands once `task` moves to `to`: its card leaves its column (one less there) and heads the column
 * of `to` (one more there); a void task leaves the board. The board itself when the card is not on it or stays.
 */
export function moveCard(board: DesignBoardColumns, task: string, to: DesignTaskStatus): DesignBoardColumns {
  const from = DESIGN_COLUMNS.find((status) => board.columns[status].cards.some((card) => card.name === task))
  if (!from || from === to) return board
  const card = board.columns[from].cards.find((entry) => entry.name === task)
  if (!card) return board
  const columns = { ...board.columns }
  const late = card.overdue ? 1 : 0
  columns[from] = { ...columns[from], count: Math.max(0, columns[from].count - 1), late: Math.max(0, columns[from].late - late), cards: columns[from].cards.filter((entry) => entry.name !== task) }
  // A task moved to "Xong" or "Tạm ngưng" is no longer late, and it has just entered its status
  // (`status_since`, which the board read again after the move tells).
  if (to !== 'void') columns[to] = { ...columns[to], count: columns[to].count + 1, late: columns[to].late + (to === 'done' || to === 'paused' ? 0 : late), cards: [{ ...card, status: to, status_since: null }, ...columns[to].cards] }
  return { columns }
}

/** The most moved tasks one `changed` read takes (`design_board.CHANGED_MAX`); more, and the board reads all again. */
export const CHANGED_MAX = 50

/**
 * The board once `changed` answered about the tasks `moved`: each column holds the cards it names, in its order, the
 * answer's card where it sent one and else the one the board holds (a moved task's old card is never kept). Null when
 * a name is in neither: the board must read everything again.
 */
export function patchBoard(board: DesignBoardColumns, answer: DesignBoardChanges, moved: string[]): DesignBoardColumns | null {
  const held = new Map(DESIGN_COLUMNS.flatMap((status) => board.columns[status].cards.map((card) => [card.name, card] as const)))
  for (const name of moved) held.delete(name)
  const seen = new Set<string>()
  const columns = { ...board.columns }
  for (const status of DESIGN_COLUMNS) {
    const { names, ...counts } = answer.columns[status]
    const cards = names.map((name) => answer.cards[name] ?? held.get(name))
    if (!cards.every((card) => card !== undefined)) return null
    // Each column is read at its own instant: a task that moved in between is named twice.
    for (const name of names) {
      if (seen.has(name)) return null
      seen.add(name)
    }
    columns[status] = { ...counts, cards }
  }
  return { columns }
}

/** Per board read (its cache key), the moves on their way: a patch then would show the board from before the move. */
const movesUnderway = new Map<string, number>()
/** Per board read, how many moves ever started there: a move that came and went during a patch changes it. */
const movesStarted = new Map<string, number>()

/**
 * How a patch ended: `patched`; `skip` when a move of the person's own read the whole board meanwhile, which covers
 * these tasks too; `fallback` when the caller must read the board again.
 */
export type PatchResult = 'patched' | 'skip' | 'fallback'

/** The board's read under `filters` and `shown` as SWR caches it, for a hook that writes it; no read on mount. */
function useBoardCache(filters: DesignBoardFilters | null, shown?: ShownCards) {
  const params = filters ? boardParams(filters, shown) : undefined
  const key = params ? queryKey(DESIGN_BOARD_METHOD.board, params) : null
  const { data, mutate } = useFrappeGetCall<{ message: DesignBoardColumns }>(DESIGN_BOARD_METHOD.board, params, key, {
    revalidateOnMount: false,
    revalidateIfStale: false,
  })
  return { params, key, data, mutate }
}

/**
 * Brings the open board up to date after tasks `moved` elsewhere, reading only their cards (`changed`) instead of the
 * whole board (`PatchResult`). It falls back when no board is open or read yet, too many tasks moved, a card is
 * missing, or a later patch was asked before this one answered.
 */
export function useBoardPatch(filters: DesignBoardFilters | null, shown?: ShownCards): (moved: string[]) => Promise<PatchResult> {
  const { params, key, data, mutate } = useBoardCache(filters, shown)
  const { run } = useMutation<Record<string, unknown>, DesignBoardChanges>(DESIGN_BOARD_METHOD.changed)
  const asked = useRef(0)
  return async (moved: string[]): Promise<PatchResult> => {
    if (!params || !key || !data || moved.length > CHANGED_MAX) return 'fallback'
    // A move on its way, or one that came and went during the read, reads the whole board itself; this answer may
    // predate it.
    const started = movesStarted.get(key) ?? 0
    const moving = () => Boolean(movesUnderway.get(key)) || (movesStarted.get(key) ?? 0) !== started
    if (moving()) return 'skip'
    const mine = ++asked.current
    const answer = await run({ ...params, names: JSON.stringify(moved) })
    if (moving()) return 'skip'
    // An older answer must not land over a newer one, which does not name these tasks: read everything.
    if (mine !== asked.current) return 'fallback'
    let patched = false
    await mutate(
      (current) => {
        const next = current ? patchBoard(current.message, answer, moved) : null
        patched = next !== null
        return next ? { message: next } : current
      },
      { revalidate: false },
    )
    return patched ? 'patched' : 'fallback'
  }
}

export type MoveRunner = <R>(task: string, to: DesignTaskStatus | null, run: () => Promise<R>) => Promise<R>

/** Takes back a move that just ran, through the runner of the board the person is on when they ask. */
export type UndoMove = (move: MoveRunner) => Promise<unknown>

/** What a move says once done, and the way back from it. */
export type Undoable = { message: string; undo: UndoMove }

type ClaimMoves = {
  task: string
  sku: string | null
  seen: DesignTaskStatus
  move: MoveRunner
  claim: (args: { task: string; seen_status: string; category?: string }) => Promise<unknown>
  unclaim: (args: { task: string; seen_status: string }) => Promise<unknown>
  /** The category an order task is claimed with (`design_order.order_category`); the way back of a give-back reuses it. */
  category?: string
}

/**
 * Takes a task waiting in "Chờ làm" through the claim call, which the board shows at once (`move`), then gives what to
 * say with the way back: the one place the card's button, the T key, a drop on "Đang thiết kế" and the sheet share.
 * `seen` is the status the person saw; a refusal rejects, and the caller says it.
 */
/** The category an order task is claimed with (`design_order.order_category`); undefined for any other task. */
export const claimCategory = (task: { work_type: DesignWorkType; is_legacy: 0 | 1; category: string | null }): string | undefined =>
  isOrderTask(task) ? (task.category ?? undefined) : undefined

/**
 * Whether a task is claimed from its sheet: an order task with no category yet, where the step asks for one (and lets
 * it go without one when there is none to pick, `design_order.category_needed`).
 */
export const claimNeedsStep = (task: { work_type: DesignWorkType; is_legacy: 0 | 1; category: string | null }): boolean => isOrderTask(task) && !task.category

/** How "Nhận việc" takes a task: not yet, at once with the category to send, or through the step that asks for one. */
export type ClaimEntry = { way: 'wait' } | { way: 'direct'; category?: string } | { way: 'step' }

/**
 * The one place that decides how a designer's queue claims a task. `options` null: not read yet. An order task keeps the
 * category the Creative Lead chose, or its own while that is still offered; one with none, or with one no longer in use (a
 * claim taken back leaves it on the task), asks for another, and goes without when there is none to pick
 * (`design_order.category_needed`).
 */
export function claimEntry(task: { work_type: DesignWorkType; is_legacy: 0 | 1; category: string | null; category_locked?: boolean }, options: Pick<DesignBoardOptions, 'order_categories'> | null): ClaimEntry {
  if (!options) return { way: 'wait' }
  if (!isOrderTask(task)) return { way: 'direct' }
  const choices = options.order_categories ?? []
  if (task.category && (task.category_locked || choices.some((choice) => choice.name === task.category))) return { way: 'direct', category: task.category }
  return choices.length ? { way: 'step' } : { way: 'direct' }
}

export async function claimWithUndo({ task, sku, seen, move, claim, unclaim, category }: ClaimMoves): Promise<Undoable> {
  await move(task, 'in_progress', () => claim({ task, seen_status: seen, ...(category && { category }) }))
  return { message: `Đã nhận việc ${skuLabel(sku)}`, undo: (again) => again(task, 'todo', () => unclaim({ task, seen_status: 'in_progress' })) }
}

/** The same for giving a task in design back to "Chờ làm"; the way back claims it again. */
export async function unclaimWithUndo({ task, sku, seen, move, claim, unclaim, category }: ClaimMoves): Promise<Undoable> {
  await move(task, 'todo', () => unclaim({ task, seen_status: seen }))
  return { message: `Đã trả lại việc ${skuLabel(sku)}`, undo: (again) => again(task, 'in_progress', () => claim({ task, seen_status: 'todo', ...(category && { category }) })) }
}

/**
 * Runs a move while the open board already shows the card where the move takes it. A refused move puts the board
 * back and rejects with the server's words; either way the board is read again. Without a board open, or for a move
 * that keeps the status, it only runs.
 *
 * The board is read through the SWR that `frappe-react-sdk` carries inside it (`useQuery`), not the `swr` package: only
 * a mutate bound to that same read reaches the cache the board shows, so the move takes it from a second hook on the
 * read's key. That hook never reads on its first mount (a later key folds into the board's own read); it keeps SWR's
 * reads on focus and reconnect, because SWR asks only the first hook of a key and this one can be first (the board's
 * own read leaves while offline).
 */
export function useOptimisticMove(filters: DesignBoardFilters | null, shown?: ShownCards): MoveRunner {
  const { key, data, mutate } = useBoardCache(filters, shown)
  // The board on screen, read when a move starts: the runner keeps one identity while the board reads again.
  const onScreen = useRef(data)
  useEffect(() => {
    onScreen.current = data
  })
  return useCallback(
    async <R,>(task: string, to: DesignTaskStatus | null, run: () => Promise<R>): Promise<R> => {
      if (!key || !to) return run()
      // The board of these filters not read yet (it still shows the previous ones): nothing to show moved, but the
      // read that answers may predate the move, so the board is read again after it.
      const shownBoard = onScreen.current
      if (!shownBoard) {
        const answer = await run()
        void mutate()
        return answer
      }
      let answer: R | undefined
      movesUnderway.set(key, (movesUnderway.get(key) ?? 0) + 1)
      movesStarted.set(key, (movesStarted.get(key) ?? 0) + 1)
      try {
        await mutate(
          async () => {
            answer = await run()
            return undefined
          },
          {
            optimisticData: (current) => ({ message: moveCard((current ?? shownBoard).message, task, to) }),
            rollbackOnError: true,
            populateCache: false,
            revalidate: true,
          },
        )
      } finally {
        const left = (movesUnderway.get(key) ?? 1) - 1
        if (left) movesUnderway.set(key, left)
        else movesUnderway.delete(key)
      }
      return answer as R
    },
    [key, mutate],
  )
}
