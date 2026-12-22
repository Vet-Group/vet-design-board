import { useCallback } from 'react'
import { useQuery, type Query } from '@vet/ui'
import type { DesignQueueSummary } from '../types/design-board'
import { useReadNow } from './list-context'

const SUMMARY = 'vet_design_board.screens.design_queue.summary'

/** What stands around a designer's queue. `find` is the text of the search box: the counts of the tabs are under it, as the rows are. */
export const useQueueSummary = (find: string): Query<DesignQueueSummary> => useQuery(SUMMARY, find ? { find } : undefined, true, { keepPrevious: true })

/** The task to do next as the server says now, never as it was read before the last hand-in. */
export function useNextWork(): () => Promise<DesignQueueSummary['next']> {
  const read = useReadNow()
  return useCallback(async () => (await read<DesignQueueSummary>(SUMMARY)).next, [read])
}
