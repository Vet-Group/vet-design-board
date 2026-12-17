import { DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL } from '../../lib/design-board-api'
import { condToUrl, describeRow, type FreeCond } from './board-free-filter'
import type { DesignBoardFilters, DesignBoardOptions, DesignTaskStatus, DesignWorkType } from '../../types/design-board'

/** The choices of the groups of the panel "Lọc", as the address names them. */
export const DUE: { key: NonNullable<DesignBoardFilters['due']>; label: string }[] = [
  { key: 'overdue', label: 'Quá hạn' },
  { key: 'today', label: 'Hôm nay' },
  { key: 'week', label: '7 ngày tới' },
]
/** The priority filter: the lowest level kept (`design_board._where`). */
export const PRIORITY_FILTER = [
  { key: '1', label: `${DESIGN_PRIORITY_LABEL[1]} trở lên` },
  { key: '2', label: `Chỉ ${DESIGN_PRIORITY_LABEL[2].toLowerCase()}` },
] as const
export const SOURCES = [
  { key: '0', label: 'Task ERP' },
  { key: '1', label: 'Lịch sử Lark' },
] as const

/** What of the address the chips read. */
export interface FilterUrl {
  store: string | null
  designer: string | null
  unassigned: number | null
  mine: number | null
  assigned: 'me' | 'me_or_none' | null
  asked: 'me' | null
  open: number | null
  type: DesignWorkType | null
  due: DesignBoardFilters['due'] | null
  priority: '1' | '2' | null
  legacy: number | null
  status: DesignTaskStatus | null
  done: 'all' | null
  category: string | null
  product: string | null
  by: string | null
  theme: string | null
}

/** What decides which filters are in force for this screen and this view, as the head of the board knows it. */
export interface FilterScope {
  url: FilterUrl
  options: DesignBoardOptions | null
  free: FreeCond | null
  /** The list, the gallery or the grid: they have a status filter and no "Xong 30 ngày". */
  list: boolean
  /** The role's own queue is the first view: its filters are the view, not chips. */
  queueOn: boolean
  /** The lead's "Chờ duyệt" is a status of the list: the view, not a filter. */
  reviewPreset: boolean
  /** A designer who also asks: "Tôi yêu cầu" is a button of the row. */
  askedButton: boolean
  /** A range of approval days says how far back to look: "Xong 30 ngày" does not apply. */
  doneRanged: boolean
  /** A phone keeps the store, the designer and the role's buttons in its sheet, out of sight: each that is on is a chip. */
  inSheet: boolean
  /** "Của tôi" is a button of the row (the role has no queue key for it). */
  mineToggle: boolean
}

/** A change of the address the filters make: a key set, or null to drop it. */
export type FilterPatch = Partial<FilterUrl> & { store?: string | null; designer?: string | null; unassigned?: number | null; from?: string | null; to?: string | null; done_from?: string | null; done_to?: string | null; cond?: string | null }

/** One filter that is on, as the chip says it, with the change of the address that drops it. */
export interface Chip {
  key: string
  text: string
  clear: FilterPatch
}

const label = <T extends string>(list: readonly { key: T; label: string }[], key: string | null) => list.find((entry) => entry.key === key)?.label ?? key ?? ''

/**
 * The filters that are on and have no control of their own in the first row: every filter of the panel "Lọc", the queue
 * filters of an address when the queue is off, and each condition of the builder. The count of the button "Lọc" is the number of
 * these chips, so it is always the rows a person sees under it. The date, the store, the designer and the buttons of the row
 * show their value in place, and are no chips; on a phone, where the sheet holds them, they are.
 */
export function filterChips({ url, options, free, list, queueOn, reviewPreset, askedButton, doneRanged, inSheet, mineToggle }: FilterScope): Chip[] {
  const chips: (Chip | null)[] = [
    inSheet && url.store ? { key: 'store', text: `Store: ${options?.stores.find((entry) => entry.name === url.store)?.label || url.store}`, clear: { store: null } } : null,
    inSheet && url.unassigned ? { key: 'unassigned', text: 'Chưa giao', clear: { unassigned: null } } : null,
    inSheet && url.designer ? { key: 'designer', text: `Designer: ${options?.designers.find((entry) => entry.name === url.designer)?.full_name || url.designer}`, clear: { designer: null } } : null,
    inSheet && mineToggle && url.mine ? { key: 'mine', text: 'Của tôi', clear: { mine: null } } : null,
    url.assigned && !queueOn ? { key: 'assigned', text: url.assigned === 'me' ? 'Giao cho tôi' : 'Của tôi hoặc chưa giao', clear: { assigned: null } } : null,
    url.open && !queueOn ? { key: 'open', text: 'Chưa xong', clear: { open: null } } : null,
    url.asked && !askedButton ? { key: 'asked', text: 'Do tôi yêu cầu', clear: { asked: null } } : null,
    url.theme ? { key: 'theme', text: `Chủ đề: ${url.theme}`, clear: { theme: null } } : null,
    url.type ? { key: 'type', text: `Loại việc: ${DESIGN_WORK_TYPE_LABEL[url.type]}`, clear: { type: null } } : null,
    url.category ? { key: 'category', text: `Loại thiết kế: ${options?.categories.find((entry) => entry.name === url.category)?.category_name ?? url.category}`, clear: { category: null } } : null,
    url.product ? { key: 'product', text: `Sản phẩm: ${options?.products?.find((entry) => entry.name === url.product)?.label || url.product}`, clear: { product: null } } : null,
    list && url.status && !reviewPreset ? { key: 'status', text: `Trạng thái: ${DESIGN_STATUS_LABEL[url.status]}`, clear: { status: null } } : null,
    url.by ? { key: 'by', text: `Người yêu cầu: ${options?.requesters?.find((entry) => entry.name === url.by)?.full_name || url.by}`, clear: { by: null } } : null,
    url.due ? { key: 'due', text: `Hạn: ${label(DUE, url.due)}`, clear: { due: null } } : null,
    url.priority ? { key: 'priority', text: `Mức ưu tiên: ${label(PRIORITY_FILTER, url.priority)}`, clear: { priority: null } } : null,
    url.legacy != null ? { key: 'legacy', text: `Nguồn: ${url.legacy ? SOURCES[1].label : SOURCES[0].label}`, clear: { legacy: null } } : null,
    !list && url.done === 'all' && !queueOn && !doneRanged ? { key: 'done', text: 'Xong 30 ngày: Tắt', clear: { done: null } } : null,
  ]
  // A condition keeps its key when another one before it goes (the same condition twice is told by its place among its twins).
  const twins = new Map<string, number>()
  const conditions = (free?.rows ?? []).map<Chip>((row, index) => {
    const rows = (free?.rows ?? []).filter((_, at) => at !== index)
    const same = JSON.stringify([row.field, row.op, row.value])
    const nth = twins.get(same) ?? 0
    twins.set(same, nth + 1)
    return { key: `cond:${same}#${nth}`, text: describeRow(row, options), clear: { cond: free && rows.length ? condToUrl({ ...free, rows }) : null } }
  })
  return [...chips.filter((chip) => chip !== null), ...conditions]
}
