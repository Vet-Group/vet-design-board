import { DESIGN_STATUS_LABEL, ORDER_REFUSED } from '../../lib/design-board-api'
import type { ReasonAction } from '../design-task-decide-dialogs'
import type { DesignActionState, DesignTaskSheet as SheetData, DesignTaskStatus } from '../../types/design-board'

/** The answer `lock_points` gives for a task changed meanwhile (`design_points.MOVED`). */
export const MOVED = 'Task đã đổi trạng thái, tải lại để xem.'

/**
 * Reasons that say only that the person never takes this move, or not in this state (`design_board._actions`): such a
 * button is left out rather than shown disabled. Any other reason (given to someone else, not your own round) stands
 * beside its disabled button.
 */
/** The server's reason for a move refused in this state (`design_board.NOT_NOW`). */
export const NOT_NOW = 'Không làm được ở trạng thái này.'
/** The server's refusal of a move the person has no right to (`design_board.NO_RIGHT`). */
export const NO_RIGHT = 'Bạn không có quyền này.'
const QUIET_REASONS = new Set([NO_RIGHT, NOT_NOW, 'Task nhập từ Lark chỉ để xem.', 'Điểm đã chốt.', ORDER_REFUSED])

export type Step = 'decide' | 'claim' | 'submit' | 'edit' | 'recall' | 'assign' | 'update' | 'annotate' | 'revise' | 'category' | 'withdraw' | ReasonAction
export type ButtonKey = Step | 'claim' | 'unclaim' | 'resume' | 'sibling' | 'lock' | 'cancel_fix'
/** The steps a link may open the sheet at besides the decision (`?step=`): a card dropped on "Chờ duyệt" or "Tạm ngưng". */
export type OpenStep = 'submit' | 'pause' | 'claim'

export type EditKey = 'update' | 'assign' | 'annotate' | 'category'
/** Opens the step of a field's move; `verb` names the pencil that did, which takes the focus back after. */
export type EditOpen = (verb: string) => void

/** The buttons of the sheet in the order they stand, with their words. */
export const BUTTONS: readonly { key: ButtonKey; label: string; variant?: 'primary' | 'danger' }[] = [
  { key: 'claim', label: 'Nhận việc', variant: 'primary' },
  { key: 'submit', label: 'Gửi kết quả', variant: 'primary' },
  { key: 'edit', label: 'Sửa kết quả' },
  { key: 'recall', label: 'Rút kết quả về làm' },
  { key: 'unclaim', label: 'Trả lại việc' },
  { key: 'decide', label: 'Duyệt kết quả', variant: 'primary' },
  { key: 'assign', label: 'Giao cho' },
  { key: 'update', label: 'Sửa yêu cầu' },
  { key: 'pause', label: 'Tạm ngưng' },
  { key: 'resume', label: 'Tiếp tục' },
  { key: 'revise', label: 'Yêu cầu sửa thêm' },
  { key: 'sibling', label: 'Thêm SKU khác' },
  { key: 'annotate', label: 'Cập nhật đánh giá' },
  { key: 'withdraw_approval', label: 'Rút duyệt' },
  { key: 'category', label: 'Đổi loại thiết kế' },
  { key: 'lock', label: 'Chốt điểm' },
  { key: 'cancel_fix', label: 'Huỷ yêu cầu sửa' },
  { key: 'void', label: 'Huỷ task', variant: 'danger' },
  { key: 'void_sku', label: 'Huỷ SKU', variant: 'danger' },
]

const ALLOWED: DesignActionState = { allowed: true, reason: null }
/** The statuses in which nobody has handed in work yet: only there may the requester take a task back. */
const WITHDRAWABLE = new Set<DesignTaskStatus>(['todo', 'in_progress', 'paused'])
const shown = (state: DesignActionState): DesignActionState | null => (state.allowed || !state.reason || !QUIET_REASONS.has(state.reason) ? state : null)

/**
 * What each button is for this person on this task: the server's answer for its move. Null: no button.
 */
export function buttonStates(data: SheetData): Record<ButtonKey, DesignActionState | null> {
  const { actions } = data
  const decide = actions.approve.allowed || actions.return.allowed ? ALLOWED : shown(actions.approve)
  // The same people as the priority (`design_withdraw`); the server refuses once a round exists, so the button is not offered then.
  const withdraw = actions.priority.allowed && WITHDRAWABLE.has(data.task.status) && !data.rounds.length ? ALLOWED : null
  return {
    claim: shown(actions.claim),
    // Only the designer who holds the task is offered it: no disabled button beside a reason for anyone else.
    unclaim: actions.unclaim.allowed ? ALLOWED : null,
    submit: shown(actions.submit),
    // Only the designer of the round waiting for a decision is offered it, as for "Trả lại việc".
    edit: actions.edit_submission?.allowed ? ALLOWED : null,
    recall: actions.recall_submission?.allowed ? ALLOWED : null,
    decide: data.rounds.length ? decide : null,
    assign: shown(actions.assign),
    update: shown(actions.update),
    pause: shown(actions.pause),
    resume: shown(actions.resume),
    withdraw,
    // One "Huỷ task": the void when the person may void (it keeps the offer of a new task); only a requester who may
    // not void, and may still take the task back, is offered it as a withdrawal.
    void: actions.void.allowed ? ALLOWED : (withdraw ?? shown(actions.void)),
    revise: shown(actions.revise),
    sibling: shown(actions.sibling),
    annotate: shown(actions.annotate),
    category: shown(actions.change_category),
    lock: shown(actions.lock_points),
    cancel_fix: shown(actions.cancel_fix),
    void_sku: shown(actions.void_sku),
    withdraw_approval: shown(actions.withdraw_approval),
  }
}

/**
 * Why the brief ("Sửa yêu cầu") cannot be changed now, in one line; null when it can. A refusal for the state says the
 * states the server takes it in (`MOVES["update"]`: Chờ làm, Tạm ngưng), and the pause that opens it when the person
 * may pause; any other reason is the server's, word for word.
 */
export function briefLock(data: SheetData): string | null {
  const { allowed, reason } = data.actions.update
  if (allowed) return null
  const { status } = data.task
  if (reason !== NOT_NOW) return reason
  if (status === 'done') return 'Task đã xong, không sửa yêu cầu được.'
  if (status === 'void') return 'Task đã huỷ, không sửa yêu cầu được.'
  return `Task đang ${DESIGN_STATUS_LABEL[status]}: chỉ sửa yêu cầu khi Chờ làm hoặc Tạm ngưng.${data.actions.pause.allowed ? ' Tạm ngưng task để sửa.' : ''}`
}

export const MORE = 'more'
/** The moves a field opens with its pencil: in a bar they wait in the "Thêm" menu, with the reason when refused. */
const FIELD_MOVES = new Set<ButtonKey>(['assign', 'update', 'annotate', 'category'])
/** How many moves a phone keeps as buttons above the sheet before the rest go in its "Thêm" menu. */
const FOLD_AFTER = 2

/** Whether the next of `entries` is refused for the same reason as the one at `index`: the reason is said once, under the last. */
export function sameReasonNext(entries: typeof BUTTONS, states: Record<ButtonKey, DesignActionState | null>, index: number): boolean {
  const here = states[entries[index]!.key]
  const next = entries[index + 1] ? states[entries[index + 1]!.key] : null
  // Not across the line the menu draws before the moves that end the task.
  const sameKind = entries[index]!.variant === entries[index + 1]?.variant
  return Boolean(here && next && sameKind && !here.allowed && !next.allowed && here.reason === next.reason)
}

/**
 * On a phone: the first moves the person may make stay buttons; the others the person may make, then the moves refused
 * with their reason (it shows under each in the menu, said once for a row of the same), then the ones that end the
 * task go in the "Thêm" menu, so a refused move never pushes an open one out of sight. A single move left over stays
 * a button, a menu of one being a tap more for nothing, unless a field's pencil makes it too (`FIELD_MOVES`).
 */
export function foldActions(
  entries: typeof BUTTONS,
  states: Record<ButtonKey, DesignActionState | null>,
): { shown: typeof BUTTONS; more: typeof BUTTONS } {
  const open = entries.filter((entry) => states[entry.key]?.allowed)
  const kept = open.filter((entry) => entry.variant !== 'danger' && !FIELD_MOVES.has(entry.key)).slice(0, FOLD_AFTER)
  const refused = entries.filter((entry) => !states[entry.key]?.allowed)
  const spare = [
    ...open.filter((entry) => entry.variant !== 'danger' && !kept.includes(entry)),
    ...refused.filter((entry) => entry.variant !== 'danger'),
    ...entries.filter((entry) => entry.variant === 'danger'),
  ]
  if (spare.length < 2 && !spare.some((entry) => FIELD_MOVES.has(entry.key))) return { shown: entries, more: [] }
  return { shown: kept, more: spare }
}

/** What a task waits for next, by the status a person reads (`columnOf`). */
const NEXT_MOVE: Partial<Record<DesignTaskStatus, ButtonKey>> = { todo: 'claim', in_progress: 'submit', returned: 'submit', submitted: 'decide', paused: 'resume' }
/** A refusal that names whose move it is: another person's, so it is no step of the reader's. */
const OTHERS_MOVE = /^(Chỉ (người yêu cầu|designer)|Task đã giao cho|Không tự duyệt|.*chờ Creative Lead giao)/

/**
 * The moves at the foot of the task page. Those the person may make: the main one, one more beside it, the rest in the
 * "Thêm" menu, so the bar stays one row. Of those refused, only the reader's own next step stands, with its reason: a
 * move that is another person's is left out.
 */
export function pageActions(entries: typeof BUTTONS, states: Record<ButtonKey, DesignActionState | null>, status: DesignTaskStatus): { shown: typeof BUTTONS; more: typeof BUTTONS } {
  const open = entries.filter((entry) => states[entry.key]?.allowed)
  const waiting = entries.filter((entry) => entry.key === NEXT_MOVE[status] && !open.includes(entry) && !OTHERS_MOVE.test(states[entry.key]?.reason ?? ''))
  const calm = open.filter((entry) => entry.variant !== 'danger')
  const main = [...calm.filter((entry) => entry.variant === 'primary'), ...waiting].slice(0, 1)
  const beside = calm.filter((entry) => !main.includes(entry)).slice(0, main.length ? 1 : 2)
  const shown = entries.filter((entry) => main.includes(entry) || beside.includes(entry))
  return { shown, more: [...calm.filter((entry) => !shown.includes(entry)), ...open.filter((entry) => entry.variant === 'danger')] }
}

/** The moves of the main flow: on a computer only those the person may make stand as buttons, the others wait in the menu. */
const MAIN_MOVES = new Set<ButtonKey>(['claim', 'submit', 'unclaim', 'decide', 'cancel_fix'])
const MAIN_MAX = 3

/**
 * On a computer: the main moves stay buttons, at most three, the ones the server allows now first, then the ones it
 * refuses with a reason (the reason stays beside the disabled button). The rest, a refused one with its reason too, go
 * in the "Thêm" menu; a menu of one allowed move would be a tap more for nothing, so that move stays a button, unless a field's pencil
 * makes it too (`FIELD_MOVES`).
 */
export function mainActions(
  entries: typeof BUTTONS,
  states: Record<ButtonKey, DesignActionState | null>,
): { shown: typeof BUTTONS; more: typeof BUTTONS } {
  const main = entries.filter((entry) => MAIN_MOVES.has(entry.key))
  const picked = [...main.filter((entry) => states[entry.key]?.allowed), ...main.filter((entry) => !states[entry.key]?.allowed)].slice(0, MAIN_MAX)
  const more = entries.filter((entry) => !picked.includes(entry))
  if (more.length === 1 && states[more[0]!.key]?.allowed && !FIELD_MOVES.has(more[0]!.key)) return { shown: entries, more: [] }
  return { shown: entries.filter((entry) => !more.includes(entry)), more }
}
