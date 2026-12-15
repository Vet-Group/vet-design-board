import { parseAsString, useQueryStates } from 'nuqs'
import { NotFound } from '@vet/ui'
import { DesignTaskSheet } from '../../components/design-task-sheet'
import type { MoveRunner } from '../../lib/design-board-api'
import type { DesignBoardOptions } from '../../types/design-board'

/** What the sheet takes as the board's options for a person who reads no board: nothing to choose from. */
const NO_OPTIONS: DesignBoardOptions = { stores: [], categories: [], video_products: [], designers: [], features: [] }

/** No board is shown, so no card moves: the sheet runs the move itself. */
const move: MoveRunner = (_task, _to, run) => run()

/**
 * `/design/board?task=` for a Fulfillment person the board does not let in: the sheet of that order task alone, with no board
 * behind it (its reads would be refused), as the order's page opens it. Without a task there is nothing here to show.
 */
export function OrderTaskOnly() {
  const [url, setUrl] = useQueryStates({ task: parseAsString }, { history: 'push' })
  if (!url.task) return <NotFound />
  return (
    <DesignTaskSheet
      task={url.task}
      decide={false}
      options={NO_OPTIONS}
      move={move}
      onClose={() => void setUrl({ task: null })}
      onOpenTask={(task) => void setUrl({ task })}
      onCreateFrom={() => undefined}
      onDone={() => undefined}
    />
  )
}
