import { DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, isOrderTask, ORDER_REFUSED } from '../../lib/design-board-api'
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

export type Step = 'claim' | 'submit' | 'edit' | 'recall' | 'assign' | 'update' | 'priority' | 'annotate' | 'revise' | 'category' | 'withdraw' | ReasonAction
export type ButtonKey = Step | 'approve' | 'return' | 'claim' | 'unclaim' | 'resume' | 'sibling' | 'lock' | 'cancel_fix'
/** The steps a link may open the page at (`?step=`): a card dropped on "Chờ duyệt" or "Tạm ngưng". */
export type OpenStep = 'submit' | 'pause' | 'claim'

export type EditKey = 'update' | 'assign' | 'annotate' | 'category'
/** Opens the step of a field's move; `verb` names the pencil that did, which takes the focus back after. */
export type EditOpen = (verb: string) => void

/** The moves with their words: the ones a bar shows as buttons first, then the menu's in its order, the ones that end a task last. */
export const BUTTONS: readonly { key: ButtonKey; label: string; variant?: 'primary' | 'danger' }[] = [
  { key: 'claim', label: 'Nhận việc', variant: 'primary' },
  { key: 'submit', label: 'Gửi duyệt', variant: 'primary' },
  { key: 'return', label: 'Trả sửa' },
  { key: 'approve', label: 'Duyệt', variant: 'primary' },
  { key: 'resume', label: 'Làm tiếp', variant: 'primary' },
  { key: 'recall', label: 'Rút về làm tiếp' },
  { key: 'update', label: 'Sửa yêu cầu' },
  { key: 'priority', label: 'Ưu tiên' },
  { key: 'assign', label: 'Giao cho' },
  { key: 'sibling', label: 'Thêm SKU khác' },
  { key: 'pause', label: 'Tạm ngưng' },
  { key: 'unclaim', label: 'Trả lại việc' },
  { key: 'edit', label: 'Gửi file khác thay' },
  { key: 'withdraw_approval', label: 'Rút duyệt' },
  { key: 'category', label: 'Đổi loại thiết kế' },
  { key: 'revise', label: 'Yêu cầu sửa thêm' },
  { key: 'cancel_fix', label: 'Huỷ yêu cầu sửa' },
  { key: 'annotate', label: 'Cập nhật đánh giá' },
  { key: 'lock', label: 'Chốt điểm' },
  { key: 'void', label: 'Huỷ task', variant: 'danger' },
  { key: 'void_sku', label: 'Huỷ SKU', variant: 'danger' },
]

/** The words a move takes on this task, where they are not the plain ones of `BUTTONS`. `mine`: the reader holds it. */
export function wordsOf({ task, order, rounds }: SheetData, mine: boolean): Partial<Record<ButtonKey, string>> {
  return {
    ...(mine && task.status === 'todo' ? { claim: 'Bắt đầu làm' } : {}),
    submit: isOrderTask(task) ? `Gửi vào đơn${order?.order ? ` ${order.order}` : ''}` : `Gửi duyệt V${rounds.length + 1}`,
    ...(mine ? {} : { resume: 'Mở lại' }),
    assign: task.designer ? 'Đổi người làm' : 'Giao việc',
    priority: `Ưu tiên: ${DESIGN_PRIORITY_LABEL[task.priority]}`,
  }
}

const ALLOWED: DesignActionState = { allowed: true, reason: null }
/** The statuses in which nobody has handed in work yet: only there may the requester take a task back. */
const WITHDRAWABLE = new Set<DesignTaskStatus>(['todo', 'in_progress', 'paused'])
const shown = (state: DesignActionState): DesignActionState | null => (state.allowed || !state.reason || !QUIET_REASONS.has(state.reason) ? state : null)

/**
 * What each button is for this person on this task: the server's answer for its move. Null: no button.
 */
export function buttonStates(data: SheetData): Record<ButtonKey, DesignActionState | null> {
  const { actions } = data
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
    return: data.rounds.length && actions.return.allowed ? ALLOWED : null,
    approve: data.rounds.length ? shown(actions.approve) : null,
    assign: shown(actions.assign),
    update: shown(actions.update),
    // As the control it replaces: offered to whoever may change it, never as a refused move.
    priority: actions.priority.allowed ? ALLOWED : null,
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

/** What a task waits for next, by the status a person reads (`columnOf`). */
const NEXT_MOVE: Partial<Record<DesignTaskStatus, ButtonKey>> = { todo: 'claim', in_progress: 'submit', returned: 'submit', submitted: 'approve', paused: 'resume' }
/** A refusal that names whose move it is: another person's, so it is no step of the reader's. */
const OTHERS_MOVE = /^(Chỉ (người yêu cầu|designer)|Task đã giao cho|Không tự duyệt|.*chờ Creative Lead giao)/

/** Where a task still has somebody to work on it, and the one who gives it out does so from the bar. */
const GIVEN_OUT = new Set<DesignTaskStatus>(['todo', 'in_progress', 'returned'])

/**
 * The moves at the foot of the task page. The main one stands as a button, and beside it the one that goes with this state:
 * sending the work back, taking it back while it waits, or giving the task to somebody. All else the person may do is in the menu. Of the
 * moves refused only the reader's own next step stands, with its reason: a move that is another person's is left out.
 */
export function pageActions(entries: typeof BUTTONS, states: Record<ButtonKey, DesignActionState | null>, status: DesignTaskStatus): { shown: typeof BUTTONS; more: typeof BUTTONS } {
  const open = entries.filter((entry) => states[entry.key]?.allowed)
  const waiting = entries.filter((entry) => entry.key === NEXT_MOVE[status] && !open.includes(entry) && !OTHERS_MOVE.test(states[entry.key]?.reason ?? ''))
  const main = [...open.filter((entry) => entry.variant === 'primary'), ...waiting].slice(0, 1)
  const beside = open.filter((entry) => entry.key === 'recall' || entry.key === 'return' || (entry.key === 'assign' && GIVEN_OUT.has(status) && main[0]?.key !== 'submit'))
  const shown = [...beside, ...main]
  const calm = open.filter((entry) => entry.variant !== 'danger' && !shown.includes(entry))
  return { shown, more: [...calm, ...open.filter((entry) => entry.variant === 'danger')] }
}
