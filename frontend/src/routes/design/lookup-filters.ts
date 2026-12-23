import { parseAsInteger, parseAsString, parseAsStringLiteral } from 'nuqs'
import type { FilterChip } from '@vet/ui'
import { DESIGN_COLUMNS, DESIGN_WORK_TYPE_LABEL } from '../../lib/design-board-api'
import { WORK_KIND_LABEL, WORK_STATUS_LABEL, type WorkKind } from '../../lib/task-look'
import type { DesignBoardFilters, DesignBoardOptions, DesignStoreOption, DesignTaskStatus } from '../../types/design-board'
import { DUE, PRIORITY_FILTER, SOURCES } from './board-filter-defs'
import { condFilter, condToUrl, describeRow, parseCond } from './board-free-filter'
import { storesOf } from './board-scope'

export const KINDS: readonly WorkKind[] = ['order', 'templates', 'video', 'internal']
/** The kind of an address, when it is one; another is left for the server to refuse. */
export const kindFrom = (kind: string | null | undefined): WorkKind | null => KINDS.find((known) => known === kind) ?? null

const STATUSES: readonly DesignTaskStatus[] = [...DESIGN_COLUMNS, 'void']

/**
 * The filters of the address, by the names links and saved views have carried since the board of columns; each is optional.
 * Those with no control of their own (`LookupUrl` past `legacy`) still narrow the list and show as a tag that can be taken off.
 */
export const FILTER_STATE = {
  /** The part of the tasks shown, `scope` of the server. Any text: the server says when it is none. */
  kind: parseAsString,
  q: parseAsString,
  store: parseAsString,
  status: parseAsStringLiteral(STATUSES),
  open: parseAsInteger,
  designer: parseAsString,
  unassigned: parseAsInteger,
  due: parseAsStringLiteral(DUE.map((entry) => entry.key)),
  legacy: parseAsInteger,
  type: parseAsStringLiteral(['design', 'video', 'order'] as const),
  assigned: parseAsStringLiteral(['me', 'me_or_none'] as const),
  asked: parseAsStringLiteral(['me'] as const),
  mine: parseAsInteger,
  priority: parseAsStringLiteral(PRIORITY_FILTER.map((entry) => entry.key)),
  category: parseAsString,
  product: parseAsString,
  by: parseAsString,
  theme: parseAsString,
  from: parseAsString,
  to: parseAsString,
  done_from: parseAsString,
  done_to: parseAsString,
  /** 1 keeps the tasks with a picture. `all`, of an older address, is no filter. */
  cover: parseAsString,
  cond: parseAsString,
}

export type LookupUrl = {
  [K in keyof typeof FILTER_STATE]: ReturnType<(typeof FILTER_STATE)[K]['parse']>
}
export type LookupPatch = Partial<LookupUrl>

export const NO_FILTER = Object.fromEntries(Object.keys(FILTER_STATE).map((key) => [key, null])) as { [K in keyof LookupUrl]: null }

/** What the server is asked for the filters of an address (`design_board.FILTERS`). */
export function filtersOf(url: LookupUrl): DesignBoardFilters {
  const free = parseCond(url.cond)
  const find = url.q?.trim()
  const theme = url.theme?.trim()
  return {
    ...(url.kind && { scope: url.kind as WorkKind }),
    ...(find && { find }),
    ...(url.store && { design_store: url.store }),
    ...(url.status && { status: url.status }),
    ...(url.open && { open: 1 as const }),
    ...(url.designer && { designer: url.designer }),
    ...(url.unassigned && { unassigned: 1 as const }),
    ...(url.due && { due: url.due }),
    ...(url.legacy !== null && { legacy: url.legacy ? (1 as const) : (0 as const) }),
    ...(url.type && { work_type: url.type }),
    ...(url.assigned && { assigned: url.assigned }),
    ...(url.asked && { asked: url.asked }),
    ...(url.mine && { mine: 1 as const }),
    ...(url.priority && { priority: Number(url.priority) as 1 | 2 }),
    ...(url.category && { category: url.category }),
    ...(url.product && { product: url.product }),
    ...(url.by && { requested_by: url.by }),
    ...(theme && { theme }),
    ...(url.from && { from: url.from }),
    ...(url.to && { to: url.to }),
    ...(url.done_from && { done_from: url.done_from }),
    ...(url.done_to && { done_to: url.done_to }),
    ...(url.cover === '1' && { cover: 1 as const }),
    ...(free && { cond: condFilter(free) }),
  }
}

/** What the list may be ordered by (`design_board.rows`), also by links and saved views from before; named when no column shows it. */
const ORDER_LABEL: Record<string, string> = {
  theme: 'Task',
  work: 'Trạng thái',
  designer: 'Designer',
  due: 'Hạn',
  deadline: 'Hạn',
  sku: 'SKU',
  priority: 'Ưu tiên',
  requested_at: 'Ngày yêu cầu',
  done_day: 'Ngày xong',
}
const COLUMNS = ['theme', 'work', 'designer', 'due']

export interface LookupOrder {
  /** What the server is asked. */
  order: string
  /** The column that shows it, as `DataTable` names a sort; empty when none does. */
  column: string
  /** The order in words when no column shows it. */
  text: string | null
}

/**
 * The order of the list for `sort` of the address. Without one, or with one the server does not know: the open tasks by deadline,
 * then the closed ones, which is no plain order of "Hạn", so that column is not marked.
 */
export function orderFrom(sort: string | null, assigned: LookupUrl['assigned']): LookupOrder {
  const [field = '', way = 'asc', ...rest] = (sort ?? '').trim().split(/\s+/)
  const direction = way.toLowerCase()
  const known = !rest.length && (direction === 'asc' || direction === 'desc')
  // A designer's queue has one order, and only their own tasks have it; elsewhere the server reads it as none.
  if (known && field === 'queue' && assigned === 'me') return { order: 'queue', column: '', text: 'Xếp theo hạn, việc chờ duyệt sau cùng' }
  // The bare "deadline" was the order of a list nobody had sorted.
  if (!known || !Object.hasOwn(ORDER_LABEL, field) || sort?.trim() === 'deadline') return { order: 'open_first', column: '', text: 'Việc đang mở trước, xếp theo hạn' }
  // The server's own "deadline asc" puts the tasks with no deadline first; "due" has them last both ways, as the column says.
  const order = `${field === 'deadline' ? 'due' : field} ${direction}`
  if (COLUMNS.includes(order.split(' ')[0] ?? '')) return { order, column: order, text: null }
  return { order, column: '', text: `Xếp theo ${ORDER_LABEL[field]}, ${direction === 'asc' ? 'tăng dần' : 'giảm dần'}` }
}

export interface PickFilter {
  key: 'store' | 'kind' | 'status' | 'designer' | 'due' | 'legacy'
  label: string
  /** The class of its width in the row: it stays, whatever is picked. */
  width: string
  options: { value: string; label: string }[]
  value: string
  /** What picking `value` changes in the address; '' drops the filter. */
  patch: (value: string) => LookupPatch
}

const OPEN = 'open'
const NOBODY = 'none'

/** The six controls of the row. A value of the address the list does not know (a store out of reach) is named as it is. */
export function pickFilters(url: LookupUrl, options: DesignBoardOptions | null): PickFilter[] {
  const stores: DesignStoreOption[] = storesOf(kindFrom(url.kind) ?? undefined, options?.stores ?? [])
  const picks: PickFilter[] = [
    {
      key: 'store',
      label: 'Store',
      width: 'w-[126px]',
      options: stores.map((store) => ({ value: store.name, label: store.label || store.name })),
      value: url.store ?? '',
      patch: (value) => ({ store: value || null }),
    },
    {
      key: 'kind',
      label: 'Loại',
      width: 'w-[111px]',
      options: KINDS.map((kind) => ({ value: kind, label: WORK_KIND_LABEL[kind] })),
      value: url.kind ?? '',
      patch: (value) => ({ kind: value || null }),
    },
    {
      key: 'status',
      label: 'Trạng thái',
      width: 'w-[140px]',
      options: [{ value: OPEN, label: 'Đang mở' }, ...STATUSES.map((status) => ({ value: status, label: WORK_STATUS_LABEL[status] }))],
      value: url.status ?? (url.open ? OPEN : ''),
      patch: (value) => (value === OPEN ? { open: 1, status: null } : { open: null, status: (value || null) as DesignTaskStatus | null }),
    },
    {
      key: 'designer',
      label: 'Designer',
      width: 'w-[126px]',
      options: [{ value: NOBODY, label: 'Chưa giao' }, ...(options?.designers ?? []).map((person) => ({ value: person.name, label: person.full_name || person.name }))],
      value: url.unassigned ? NOBODY : (url.designer ?? ''),
      patch: (value) => (value === NOBODY ? { unassigned: 1, designer: null } : { unassigned: null, designer: value || null }),
    },
    {
      key: 'due',
      label: 'Hạn',
      width: 'w-[111px]',
      options: DUE.map((entry) => ({ value: entry.key, label: entry.label })),
      value: url.due ?? '',
      patch: (value) => ({ due: (value || null) as LookupUrl['due'] }),
    },
    {
      key: 'legacy',
      label: 'Nguồn',
      width: 'w-[126px]',
      options: SOURCES.map((entry) => ({ value: entry.key, label: entry.label })),
      value: url.legacy === null ? '' : url.legacy ? '1' : '0',
      patch: (value) => ({ legacy: value === '' ? null : Number(value) }),
    },
  ]
  return picks.map((pick) => (pick.value && !pick.options.some((option) => option.value === pick.value) ? { ...pick, options: [...pick.options, { value: pick.value, label: pick.value }] } : pick))
}

const dayText = (day: string) => day.split('-').reverse().join('/')
const rangeText = (label: string, from: string | null, to: string | null) => `${label} ${[from && `từ ${dayText(from)}`, to && `đến ${dayText(to)}`].filter(Boolean).join(' ')}`

/** Every filter in force as a tag that takes it off, the ones with a control and the ones with none. */
export function filterTags(url: LookupUrl, options: DesignBoardOptions | null, drop: (patch: LookupPatch) => void): FilterChip[] {
  const tag = (key: string, label: string, patch: LookupPatch): FilterChip => ({ key, label, onRemove: () => drop(patch) })
  const find = url.q?.trim()
  const free = parseCond(url.cond)
  const tags = [
    find && tag('q', `Tìm: ${find}`, { q: null }),
    ...pickFilters(url, options).map((pick) => pick.value && tag(pick.key, `${pick.label}: ${pick.options.find((option) => option.value === pick.value)?.label ?? pick.value}`, pick.patch(''))),
    // Both in one address: the control shows the status and the designer, and these still narrow the list.
    url.status && url.open ? tag('open', 'Đang mở', { open: null }) : null,
    url.unassigned && url.designer ? tag('person', `Designer: ${options?.designers.find((person) => person.name === url.designer)?.full_name || url.designer}`, { designer: null }) : null,
    url.type && tag('type', `Loại việc: ${DESIGN_WORK_TYPE_LABEL[url.type]}`, { type: null }),
    url.assigned && tag('assigned', url.assigned === 'me' ? 'Giao cho tôi' : 'Của tôi hoặc chưa giao', { assigned: null }),
    url.asked && tag('asked', 'Do tôi yêu cầu', { asked: null }),
    url.mine ? tag('mine', 'Của tôi', { mine: null }) : null,
    url.priority && tag('priority', `Ưu tiên: ${PRIORITY_FILTER.find((entry) => entry.key === url.priority)?.label ?? url.priority}`, { priority: null }),
    url.category && tag('category', `Loại thiết kế: ${options?.categories.find((entry) => entry.name === url.category)?.category_name ?? url.category}`, { category: null }),
    url.product && tag('product', `Sản phẩm: ${options?.products?.find((entry) => entry.name === url.product)?.label || url.product}`, { product: null }),
    url.by && tag('by', `Người yêu cầu: ${options?.requesters?.find((entry) => entry.name === url.by)?.full_name || url.by}`, { by: null }),
    url.theme?.trim() && tag('theme', `Chủ đề: ${url.theme.trim()}`, { theme: null }),
    (url.from || url.to) && tag('asked-day', rangeText('Ngày tạo', url.from, url.to), { from: null, to: null }),
    (url.done_from || url.done_to) && tag('done-day', rangeText('Ngày xong', url.done_from, url.done_to), { done_from: null, done_to: null }),
    url.cover === '1' && tag('cover', 'Có ảnh', { cover: null }),
    ...(free?.rows ?? []).map((row, index) => {
      const rows = (free?.rows ?? []).filter((_, at) => at !== index)
      return tag(`cond:${index}`, `${free?.match === 'any' && index > 0 ? 'hoặc ' : ''}${describeRow(row, options)}`, { cond: free && rows.length ? condToUrl({ ...free, rows }) : null })
    }),
  ]
  return tags.filter((entry): entry is FilterChip => Boolean(entry))
}
