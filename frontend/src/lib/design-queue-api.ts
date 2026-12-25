import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, type Query, type UiError } from '@vet/ui'
import type { DesignBoardFilters, DesignQueueSummary, DesignTaskRow, DesignTaskRows } from '../types/design-board'
import { DESIGN_BOARD_METHOD } from './design-board-api'
import { useReadNow } from './list-context'

const SCREEN = 'vet_design_board.screens.design_queue'
const SUMMARY = `${SCREEN}.summary`

/** What stands around a designer's queue: how many tasks each group holds, what is late, and the task to do next. */
export const useQueueSummary = (): Query<DesignQueueSummary> => useQuery(SUMMARY, undefined, true, { keepPrevious: true })

/** How many tasks nobody holds yet the person may claim. */
export const useClaimableCount = (enabled = true): Query<number> => useQuery(`${SCREEN}.claimable_count`, undefined, enabled)

/** The task to do next as the server says now, never as it was read before the last hand-in. */
export function useNextWork(): () => Promise<DesignQueueSummary['next']> {
  const read = useReadNow()
  return useCallback(async () => (await read<DesignQueueSummary>(SUMMARY)).next, [read])
}

/** The queue as `design_queue.QUEUE` counts it: given to me, still open, the board's own. */
const QUEUE = { assigned: 'me', open: 1, legacy: 0 } as const satisfies DesignBoardFilters
/** The tasks nobody holds that the person may claim, as `design_queue.CLAIMABLE` counts them. */
const CLAIMABLE = { assigned: 'claimable', legacy: 0 } as const satisfies DesignBoardFilters
/** The most rows the server gives in one answer. */
const PAGE = 100
const pageParams = (filters: DesignBoardFilters, start: number) => ({ filters: JSON.stringify(filters), start, page_length: PAGE, order_by: 'due asc' })

export interface WholeList {
  /** The rows read so far, in the order of the server; null before the first page. */
  rows: DesignTaskRow[] | null
  total: number
  /** Every row is here. */
  complete: boolean
  /** The first page, for what to say when it cannot be read. */
  first: Query<DesignTaskRows>
  /** Why a later page could not be read; `resume` goes on from there. */
  failed: UiError | null
  resume: () => void
  reload: () => void
}

interface Later {
  rows: DesignTaskRow[]
  total: number
  complete: boolean
  failed: UiError | null
}
const NOTHING: Later = { rows: [], total: 0, complete: false, failed: null }

export const useQueueRows = (): WholeList => useWholeList(QUEUE)
export const useClaimableRows = (): WholeList => useWholeList(CLAIMABLE)

/**
 * Every task under `filters` (one object for good), the earliest deadline first, page after page until the last one: a search in the browser reaches them
 * all. Read again, the rows on the screen stay until the new ones are all there.
 */
export function useWholeList(filters: DesignBoardFilters): WholeList {
  const first = useQuery<DesignTaskRows>(DESIGN_BOARD_METHOD.rows, pageParams(filters, 0), true, { keepPrevious: true })
  const { data, refetch } = first
  const read = useReadNow()
  const [later, setLater] = useState<Later>(NOTHING)
  const held = useRef(later)
  useEffect(() => {
    held.current = later
  })
  // A new one for each read asked for: of the same first page, the pages after it may still have changed.
  const [asked, setAsked] = useState({ goOn: false })

  useEffect(() => {
    if (!data || data.total <= data.rows.length) return
    let wanted = true
    const before = held.current
    void (async () => {
      let rows = asked.goOn ? before.rows : []
      let total = data.total
      try {
        while (data.rows.length + rows.length < total) {
          const page = await read<DesignTaskRows>(DESIGN_BOARD_METHOD.rows, pageParams(filters, data.rows.length + rows.length))
          if (!wanted) return
          // The list got shorter while it was read.
          if (!page.rows.length) break
          rows = [...rows, ...page.rows]
          total = page.total
          // Each page shows as it comes, unless the screen already has more from the read before.
          if (!before.complete && rows.length > before.rows.length) setLater({ rows, total, complete: false, failed: null })
        }
        if (wanted) setLater({ rows, total, complete: true, failed: null })
      } catch (error) {
        if (wanted) setLater((was) => ({ ...was, total: was.total || total, failed: error as UiError }))
      }
    })()
    return () => {
      wanted = false
    }
  }, [data, asked, read, filters])

  const paged = data !== null && data.total > data.rows.length
  const rows = useMemo(() => {
    if (!data || !paged) return data?.rows ?? null
    // A task whose place moved between two pages comes in both.
    const seen = new Map([...data.rows, ...later.rows].map((row) => [row.name, row]))
    return [...seen.values()]
  }, [data, paged, later.rows])

  const complete = data !== null && (!paged || later.complete)
  return {
    rows,
    total: complete ? (rows?.length ?? 0) : Math.max(later.total, data?.total ?? 0),
    complete,
    first,
    failed: paged ? later.failed : null,
    resume: useCallback(() => setAsked({ goOn: true }), []),
    reload: useCallback(() => {
      const after = () => setAsked({ goOn: false })
      void (refetch?.() ?? Promise.resolve(null)).then(after, after)
    }, [refetch]),
  }
}
