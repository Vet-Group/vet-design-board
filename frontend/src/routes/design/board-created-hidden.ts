import type { CreateArgs } from '../../lib/design-board-api'
import type { DesignBoardFilters } from '../../types/design-board'

/**
 * The server matches the theme and the SKU with SQL LIKE through the database collation, which ignores case and marks.
 * This fold is at least as loose (compatibility forms such as full-width letters, no marks or soft hyphens, `đ` as `d`,
 * one space between words), so a text it finds in another is never one the server would miss: "hidden" is always sure.
 */
const fold = (text: string) => text.normalize('NFKD').replace(/[\p{M}\u00ad]/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().split(/\s+/u).filter(Boolean).join(' ')
const has = (text: string | undefined, part: string) => fold(text ?? '').includes(fold(part))

/**
 * Whether the filters in force surely hide the task just created from `args` (it is new: "Chờ làm", not from Lark,
 * asked for `today` by the person who made it). Only what the dialog knows is tested, and only to a certain "no": the
 * requester, the free filter, the kind of day a deadline falls on and the product of a design task are left alone.
 * `list` is true where the status filter applies (the list and the gallery); `user` is the person who made it;
 * `internalStore` is the `internal` flag of the store it was made in, when the options know it.
 */
export function hiddenByFilters(filters: DesignBoardFilters, args: CreateArgs, sku: string, today: string, list: boolean, user: string, internalStore?: 0 | 1): boolean {
  const { scope, design_store, designer, work_type, status, due, unassigned, assigned, legacy, q, priority, from, to, done_from, done_to, category, product, theme, cover } = filters
  return (
    (design_store !== undefined && design_store !== args.design_store) ||
    (work_type !== undefined && work_type !== args.work_type) ||
    // The screen's work type: a task made here is a design or a video, never an order task.
    (scope !== undefined && (scope === 'order' || args.work_type !== (scope === 'video' ? 'video' : 'design'))) ||
    // The store the task is made in is the company's own or not: only a store the options name is known.
    (internalStore !== undefined && scope === 'templates' && Boolean(internalStore)) ||
    (internalStore !== undefined && scope === 'internal' && !internalStore) ||
    // A task just made is not approved.
    done_from !== undefined ||
    done_to !== undefined ||
    (category !== undefined && category !== args.category) ||
    (designer !== undefined && designer !== args.designer) ||
    (unassigned !== undefined && Boolean(args.designer)) ||
    // Given to someone else: not the person's queue. With no designer named the server may still give it to one.
    (assigned !== undefined && Boolean(args.designer) && args.designer !== user) ||
    (list && status !== undefined && status !== 'todo') ||
    legacy === 1 ||
    // A task just made has no picture yet.
    cover === 1 ||
    (priority !== undefined && (args.priority ?? 0) < priority) ||
    (due !== undefined && !args.deadline) ||
    (q !== undefined && !has(sku, q)) ||
    (theme !== undefined && !has(args.theme, theme)) ||
    (product !== undefined && args.product !== undefined && args.product !== product) ||
    (from !== undefined && today < from) ||
    (to !== undefined && today > to)
  )
}
