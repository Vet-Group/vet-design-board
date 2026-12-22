import { useCallback, useContext } from 'react'
import { FrappeContext, type FrappeConfig } from 'frappe-react-sdk'
import { toUiError } from '@vet/ui'
import type { DesignBoardFilters, DesignTaskRows } from '../types/design-board'
import { DESIGN_BOARD_METHOD, DESIGN_ROWS_PAGE } from './design-board-api'

const SOURCES = ['queue', 'board', 'team'] as const

/**
 * Where a task was opened from, sent along in the router's `state`: the way back, and the tasks before and after it. Two
 * tabs never share one, and it lives through a reload of its tab. It says nothing of whose a task is or how it stands.
 */
export interface ListContext {
  from: (typeof SOURCES)[number]
  /** The whole address of the list, with its tab, page and search. */
  back: string
  /** The tasks of the page shown, in its order. */
  names: string[]
  /** What `rows` was asked; without it the list has an order of its own that nothing can read on from. */
  params?: DesignBoardFilters
  order?: string
  /** The place of the first of `names` in the whole list, and how many tasks that holds. */
  start?: number
  total?: number
}

/** The page of one task. */
export const taskPagePath = (task: string): string => `/design/task/${encodeURIComponent(task)}`

/** The context in the router's `state`; null when there is none, or when it is not one (the history may hold anything). */
export function readListContext(state: unknown): ListContext | null {
  if (!state || typeof state !== 'object') return null
  const { from, back, names, params, order, start, total } = state as Partial<Record<keyof ListContext, unknown>>
  if (!SOURCES.some((source) => source === from) || typeof back !== 'string' || !back.startsWith('/design/')) return null
  if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')) return null
  const read = params !== null && typeof params === 'object' && !Array.isArray(params)
  return {
    from: from as ListContext['from'],
    back,
    names,
    ...(read && {
      params: params as DesignBoardFilters,
      order: typeof order === 'string' ? order : '',
      start: typeof start === 'number' ? start : 0,
      total: typeof total === 'number' ? total : names.length,
    }),
  }
}

/** Whether there may be a task on that side: in the page at hand, or in the list around it when that can be read. */
export function mayStep(context: ListContext, task: string, by: 1 | -1): boolean {
  const at = context.names.indexOf(task)
  if (at < 0) return context.params !== undefined
  if (context.names[at + by] !== undefined) return true
  if (!context.params) return false
  return by > 0 ? (context.start ?? 0) + context.names.length < (context.total ?? 0) : (context.start ?? 0) > 0
}

/**
 * The task beside `task` in the list as it is now (`fresh`), found by name: the list moves as tasks leave it. A task no
 * longer there is stood in for by the nearest one of the page it was opened from (`old`). Null: nobody on that side.
 * Undefined: nothing of the page is left to go by.
 */
export function besideTask(fresh: readonly string[], old: readonly string[], task: string, by: 1 | -1): string | null | undefined {
  const at = fresh.indexOf(task)
  if (at >= 0) return fresh[at + by] ?? null
  const was = old.indexOf(task)
  for (let away = 1; was >= 0 && away < old.length; away += 1) {
    const before = fresh.indexOf(old[was - away] ?? '')
    if (before >= 0) return (by > 0 ? fresh[before + 1] : fresh[before]) ?? null
    const after = fresh.indexOf(old[was + away] ?? '')
    if (after >= 0) return (by > 0 ? fresh[after] : fresh[after - 1]) ?? null
  }
  return undefined
}

/** One read when a person asks for it, never from a cache; it rejects with a `UiError`. */
export function useReadNow(): <T>(method: string, params?: Record<string, unknown>) => Promise<T> {
  const call = (useContext(FrappeContext) as FrappeConfig | null)?.call
  return useCallback(
    async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
      if (!call || !navigator.onLine) throw toUiError({ httpStatus: 0 }, false)
      try {
        return ((await call.get(method, params)) as { message: T }).message
      } catch (failure) {
        throw toUiError(failure, navigator.onLine)
      }
    },
    [call],
  )
}

const rowsOf = (filters: DesignBoardFilters, order: string | undefined, start: number, length: number) => ({
  filters: JSON.stringify(filters),
  start,
  page_length: length,
  order_by: order || 'deadline',
})

/** Two pages of the lists at once: the most `rows` gives. */
const STEP_ROWS = DESIGN_ROWS_PAGE * 2

/**
 * The task before or after `task`, with the context to send on. Inside the page at hand nothing is read; at its edge the
 * list is read again around it. Null: there is none, or no telling where the task stood.
 */
export function useStepTask(): (context: ListContext, task: string, by: 1 | -1) => Promise<{ name: string; context: ListContext } | null> {
  const read = useReadNow()
  return useCallback(
    async (context, task, by) => {
      const at = context.names.indexOf(task)
      const near = at < 0 ? undefined : context.names[at + by]
      if (near !== undefined) return { name: near, context }
      if (!context.params) return null
      const start = context.start ?? 0
      const before = Math.max(0, start - DESIGN_ROWS_PAGE)
      // The page itself and the one after it; for a step back, or once the list has moved up, from the page before.
      for (const from of new Set(by > 0 ? [start, before] : [before])) {
        const answer = await read<DesignTaskRows>(DESIGN_BOARD_METHOD.rows, rowsOf(context.params, context.order, from, STEP_ROWS))
        const names = answer.rows.map((row) => row.name)
        const name = besideTask(names, context.names, task, by)
        if (name === undefined) continue
        return name === null ? null : { name, context: { ...context, names, start: from, total: answer.total } }
      }
      return null
    },
    [read],
  )
}

/** A task that waits for a decision, other than `task`, among those of the list it was opened from or of the whole board. */
export function useNextReview(): (context: ListContext | null, task: string) => Promise<string | null> {
  const read = useReadNow()
  return useCallback(
    async (context, task) => {
      const answer = await read<DesignTaskRows>(DESIGN_BOARD_METHOD.rows, rowsOf({ ...(context?.params ?? { legacy: 0 }), status: 'submitted' }, context?.params && context.order, 0, 2))
      return answer.rows.find((row) => row.name !== task)?.name ?? null
    },
    [read],
  )
}
