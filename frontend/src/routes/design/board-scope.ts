import { BOARD_PRESETS, type ScreenPresets } from '../../lib/remembered-design-board'
import type { DesignBoardScope, DesignColumnStatus, DesignStoreOption } from '../../types/design-board'

/** What a screen of the board is: the same board locked to a part of the tasks (`design_board.SCOPES`). */
export interface ScopeSetup {
  title: string
  /** What the screen says when none of its tasks exist. */
  empty: string
  /** The stores the screen's tasks sit in: the company's own, the others, or any (null). */
  internal: boolean | null
  /** The columns that start folded, for a person who has not folded or opened one here. */
  folded: readonly DesignColumnStatus[]
  /** The first view of the Creative Lead and of a Designer here. */
  presets: ScreenPresets
}

/** Order and video work is an open queue: a designer takes the task nobody holds, so their first view is theirs and the unheld ones. */
const OPEN_QUEUE: ScreenPresets = { ...BOARD_PRESETS, designer: 'queue' }

export const SCOPE_SETUP: Record<DesignBoardScope, ScopeSetup> = {
  templates: { title: 'Mẫu thiết kế store', empty: 'Chưa có task mẫu thiết kế store nào.', internal: false, folded: [], presets: BOARD_PRESETS },
  video: { title: 'Video', empty: 'Chưa có task video nào.', internal: null, folded: [], presets: OPEN_QUEUE },
  // An order task is done by its designer alone: nobody reviews it, so "Chờ duyệt" stays empty; "Cần sửa" holds the done tasks Fulfillment asked a fix of.
  // Whoever asks for a design has none of their own here: the Lead and the requesters start on the board.
  order: { title: 'Trả đơn khách', empty: 'Chưa có task trả đơn khách nào.', internal: null, folded: ['submitted'], presets: { lead: null, designer: 'queue', requester: null } },
  internal: { title: 'Thiết kế công ty', empty: 'Chưa có task thiết kế công ty nào.', internal: true, folded: [], presets: BOARD_PRESETS },
}

/** The stores a screen offers in its filter: only those its tasks can sit in. */
export function storesOf(scope: DesignBoardScope | undefined, stores: DesignStoreOption[]): DesignStoreOption[] {
  const internal = scope ? SCOPE_SETUP[scope].internal : null
  return internal === null ? stores : stores.filter((store) => Boolean(store.internal) === internal)
}
