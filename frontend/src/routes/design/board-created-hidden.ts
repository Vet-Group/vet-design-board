import type { CreateArgs } from '../../lib/design-board-api'
import type { DesignBoardFilters } from '../../types/design-board'

/** A text as the server's collation reads it, as `_fold` of `design_board.py` does: no marks, `đ` as `d`, lower case, single spaces. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().split(/\s+/u).filter(Boolean).join(' ')
const has = (text: string | undefined, part: string) => fold(text ?? '').includes(fold(part))

/**
 * Whether the filters in force surely hide the task just created from `args` (it is new: "Chờ làm", not from Lark,
 * asked for `today` by the person who made it). Only what the dialog knows is tested, and only to a certain "no": the
 * requester, the free filter, the kind of day a deadline falls on and the product of a design task are left alone.
 * `list` is true where the status filter applies (the list and the gallery).
 */
export function hiddenByFilters(filters: DesignBoardFilters, args: CreateArgs, sku: string, today: string, list: boolean): boolean {
  const { design_store, designer, work_type, status, due, unassigned, legacy, q, priority, from, to, category, product, theme } = filters
  return (
    (design_store !== undefined && design_store !== args.design_store) ||
    (work_type !== undefined && work_type !== args.work_type) ||
    (category !== undefined && category !== args.category) ||
    (designer !== undefined && designer !== args.designer) ||
    (unassigned !== undefined && Boolean(args.designer)) ||
    (list && status !== undefined && status !== 'todo') ||
    legacy === 1 ||
    (priority !== undefined && (args.priority ?? 0) < priority) ||
    (due !== undefined && !args.deadline) ||
    (q !== undefined && !has(sku, q)) ||
    (theme !== undefined && !has(args.theme, theme)) ||
    (product !== undefined && args.product !== undefined && args.product !== product) ||
    (from !== undefined && today < from) ||
    (to !== undefined && today > to)
  )
}
