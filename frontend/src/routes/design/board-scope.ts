import type { DesignBoardScope, DesignColumnStatus, DesignStoreOption } from '../../types/design-board'

/** What a screen of the board is: the same board locked to a part of the tasks (`design_board.SCOPES`). */
export interface ScopeSetup {
  title: string
  /** The stores the screen's tasks sit in: the company's own, the others, or any (null). */
  internal: boolean | null
  /** The columns that start folded, for a person who has not folded or opened one here. */
  folded: readonly DesignColumnStatus[]
}

export const SCOPE_SETUP: Record<DesignBoardScope, ScopeSetup> = {
  templates: { title: 'Mẫu thiết kế store', internal: false, folded: [] },
  video: { title: 'Video', internal: null, folded: [] },
  // An order task is done by its designer alone: nobody reviews it, so "Chờ duyệt" stays empty. "Cần sửa" holds the done tasks Fulfillment asked a fix of.
  order: { title: 'Trả đơn khách', internal: null, folded: ['submitted'] },
  internal: { title: 'Thiết kế công ty', internal: true, folded: [] },
}

/** The stores a screen offers in its filter: only those its tasks can sit in. */
export function storesOf(scope: DesignBoardScope | undefined, stores: DesignStoreOption[]): DesignStoreOption[] {
  const internal = scope ? SCOPE_SETUP[scope].internal : null
  return internal === null ? stores : stores.filter((store) => Boolean(store.internal) === internal)
}
