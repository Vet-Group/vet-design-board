import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Ellipsis, Lock, Pencil, Undo2, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { CategoryStep, DecisionStep, ReasonStep, ReviseStep, type NameOf, type ReasonAction } from './design-task-decide-dialogs'
import { addImages, AnnotateStep, AssignStep, EditBriefStep, OrderClaimStep, resultTakes, skippedText, SubmitStep, type TaskPrefill } from './design-task-dialogs'
import { downloadLink, Pictures, RoundCompare, RoundFileCheck, roundPictures, type Review } from './design-round-images'
import { editedPictures, RoundBefore } from './design-round-edit'
import { FixedChecklist, pinnedRound, RoundPins } from './design-round-pins'
import { ReferenceCompare, referencePictures } from './design-reference-compare'
import { SheetDrop } from './design-sheet-drop'
import { TaskActivity } from './design-task-activity'
import { LarkFilesBlock } from './design-task-lark-files'
import { WithdrawStep } from './design-task-withdraw'
import { RecallStep } from './design-task-recall'
import {
  ErrorNotice,
  FieldRow,
  QueryState,
  Badge,
  type Tone,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  Notice,
  cn,
  type UiError,
  formatClock,
  formatNumber,
  formatServerDatetime,
  parseServerDatetime,
  MOBILE_QUERY,
  orderPath,
  useMediaQuery,
} from '@vet/ui'
import { AMAZON_LISTING_LABEL, CREATIVE_RATIO_LABEL, DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, claimCategory, claimWithUndo, designTaskPath, isOrderTask, type MoveRunner, ORDER_REFUSED, skuLabel, type Undoable, unclaimWithUndo, type UndoMove, useApproveDesignTask, useCancelDesignFix, useClaimDesignTask, useDesignTask, useLockDesignPoints, useResumeDesignTask, useSetDesignPriority, useUnclaimDesignTask, VIDEO_REVIEW_LABEL } from '../lib/design-board-api'
import { useDesignTaskChanged } from '../lib/design-board-realtime'
import type { DesignActionState, DesignBoardOptions, DesignBriefShape, DesignOrderSheet, DesignPriority, DesignPrintSpec, DesignTaskFields, DesignTaskLink, DesignTaskSheet as SheetData, DesignTaskStatus } from '../types/design-board'

export const STATUS_TONE: Record<DesignTaskStatus, Tone> = {
  todo: 'info',
  in_progress: 'review',
  submitted: 'attention',
  returned: 'blocked',
  done: 'success',
  paused: 'neutral',
  void: 'neutral',
}

/** Whole days a task is late, at least one: a deadline passed this morning reads "Quá hạn 1 ngày". */
export function lateDays(deadline: string, now: Date = new Date()): number {
  return Math.max(1, Math.ceil((now.getTime() - parseServerDatetime(deadline).getTime()) / 86_400_000))
}

/**
 * "Có sales · 12": how many orders hold the SKU of the task. Without any, the plain "Có Sales" a person marked on the
 * task, if they did. The server leaves `sales` out for a design partner, who is shown no count.
 */
export function SalesChip({ task }: { task: { sales?: number; has_sales: 0 | 1 } }) {
  if (task.sales) {
    return (
      <Badge tone="success" title={`${formatNumber(task.sales)} đơn có SKU này (không tính dòng đã huỷ)`}>
        Có sales · {formatNumber(task.sales)}
      </Badge>
    )
  }
  return task.has_sales ? <Badge tone="success">Có Sales</Badge> : null
}

/**
 * The sales of a task in its sheet, as two facts with their own words: how many orders hold its SKU (read live, the order
 * an order task was made from among them), and the "Có Sales" a person marked on the task (`Đánh giá`). The card's chip
 * joins them as "Có sales · 12", which beside a mark of "Không" reads as a contradiction. A done task shows its mark in
 * "Đánh giá", so only the others carry it here.
 */
function SheetSales({ task }: { task: { sales?: number; has_sales: 0 | 1; status: DesignTaskStatus } }) {
  return (
    <>
      {task.sales ? (
        <Badge tone="neutral" title="Không tính dòng đã huỷ">
          {formatNumber(task.sales)} đơn có SKU này
        </Badge>
      ) : null}
      {task.has_sales && task.status !== 'done' ? <Badge tone="success">Có Sales</Badge> : null}
    </>
  )
}

/** "Ưu tiên khẩn" or "Ưu tiên cao" on a task; a normal task shows nothing. The words say it, the tone only helps. */
export function PriorityChip({ priority }: { priority: DesignPriority }) {
  if (priority < 1) return null
  return <Badge tone={priority === 2 ? 'critical' : 'attention'}>Ưu tiên {DESIGN_PRIORITY_LABEL[priority].toLowerCase()}</Badge>
}

/** The answer `lock_points` gives for a task changed meanwhile (`design_points.MOVED`). */
const MOVED = 'Task đã đổi trạng thái, tải lại để xem.'

/**
 * Reasons that say only that the person never takes this move, or not in this state (`design_board._actions`): such a
 * button is left out rather than shown disabled. Any other reason (given to someone else, not your own round) stands
 * beside its disabled button.
 */
/** The server's reason for a move refused in this state (`design_board.NOT_NOW`). */
const NOT_NOW = 'Không làm được ở trạng thái này.'
/** The server's refusal of a move the person has no right to (`design_board.NO_RIGHT`). */
const NO_RIGHT = 'Bạn không có quyền này.'
const QUIET_REASONS = new Set([NO_RIGHT, NOT_NOW, 'Task nhập từ Lark chỉ để xem.', 'Điểm đã chốt.', ORDER_REFUSED])

type Step = 'decide' | 'claim' | 'submit' | 'edit' | 'recall' | 'assign' | 'update' | 'annotate' | 'revise' | 'category' | 'withdraw' | ReasonAction
type ButtonKey = Step | 'claim' | 'unclaim' | 'resume' | 'sibling' | 'lock' | 'cancel_fix'
/** The steps a link may open the sheet at besides the decision (`?step=`): a card dropped on "Chờ duyệt" or "Tạm ngưng". */
export type OpenStep = 'submit' | 'pause' | 'claim'

/** The buttons of the sheet in the order they stand, with their words. "Sửa kết quả" and "Rút kết quả về làm" stand on the round they act on (`RoundsBlock`). */
const BUTTONS: readonly { key: ButtonKey; label: string; variant?: 'primary' | 'danger' }[] = [
  { key: 'claim', label: 'Nhận việc', variant: 'primary' },
  { key: 'submit', label: 'Gửi kết quả', variant: 'primary' },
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

/**
 * The sheet of one design task over the board (`?task=`), as a dialog: its SKU and state, the moves the server lets the
 * person take (a disabled one says why beside it), the brief, the rounds newest first, the notes of a done task, its
 * history and the tasks around it. A move asks what it needs inside the same dialog. `decide` opens "Duyệt kết quả"
 * at once when the person may decide, and `step` the step of its move ("Gửi kết quả", "Tạm ngưng") when the person may
 * take it; otherwise only the sheet.
 */
export function DesignTaskSheet(props: {
  task: string | null
  decide: boolean
  step?: OpenStep | null
  options: DesignBoardOptions | null
  move: MoveRunner
  /** Who may decide (`design.task.decide`): the lightbox of a round waiting for a decision offers "Duyệt" and "Trả sửa". */
  reviewer?: boolean
  onClose: () => void
  onOpenTask: (name: string) => void
  /** J (1) and K (-1) in the open sheet: the board opens the next or the previous task of the column, and does nothing at its end. */
  onStep?: (step: 1 | -1) => void
  /** Looks the link's name up as a SKU on the board, offered when no task answers to it. */
  onSearch?: (text: string) => void
  onCreateFrom: (prefill: TaskPrefill) => void
  onDone: (message: string) => void
  /** The next task waiting for a decision, other than the open one: "Task tiếp" in the sheet offers it after a decision. */
  nextReview?: string | null
}) {
  return props.task ? <OpenSheet key={props.task} {...props} task={props.task} /> : null
}

/** What lies over the sheet and keeps its keys: a confirmation, an open menu or list, the lightbox of a picture, a pin being placed. */
const OVER_SHEET = '[role="alertdialog"], [role="menu"], [role="listbox"], .yarl__portal, [data-pin-composer]'

/** How long a message of the sheet stays when it has no button. */
const TOAST_MS = 6000

/** The name Frappe gives a task (`autoname: hash`): ten lowercase letters and digits. */
const TASK_HASH = /^[0-9a-z]{10}$/

/** Back on the board, focus goes to the card the sheet was opened from, when it is still there. */
function focusCard(event: Event, task: string) {
  const card = Array.from(document.querySelectorAll<HTMLElement>('[data-task]')).find((element) => element.dataset.task === task)
  if (!card) return
  event.preventDefault()
  card.focus()
}

function OpenSheet({
  task,
  decide,
  step = null,
  options,
  move,
  reviewer = false,
  onClose,
  onOpenTask,
  onStep,
  onSearch,
  onCreateFrom,
  onDone,
  nextReview = null,
}: Parameters<typeof DesignTaskSheet>[0] & { task: string }) {
  const sheet = useDesignTask(task)
  useDesignTaskChanged(sheet.reload)
  const [said, setSaid] = useState('')
  const [decided, setDecided] = useState(false)
  // What takes back the move the message tells of, while it is the last thing said.
  const [undo, setUndo] = useState<(() => void) | null>(null)
  // Counts the messages, so that the same words said again restart the time they stay.
  const [saidCount, setSaidCount] = useState(0)
  // The pointer or the focus on the message holds it, so that a person has time to read it and reach its button.
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const say = (message: string, wasDecision = false, takeBack?: () => void) => {
    setSaid(message)
    setSaidCount((count) => count + 1)
    setDecided(wasDecision)
    setUndo(() => takeBack ?? null)
    // The message goes away under the pointer or the focus without a leave or a blur.
    if (!message) {
      setHovered(false)
      setFocused(false)
    }
  }
  const data = sheet.data
  const canUndo = Boolean(undo && data && !sheet.error)
  // A message with a button stays until it is used or closed; any other goes by itself.
  useEffect(() => {
    if (!said || canUndo || (decided && nextReview) || hovered || focused) return
    const timer = setTimeout(() => setSaid(''), TOAST_MS)
    return () => clearTimeout(timer)
  }, [said, saidCount, canUndo, decided, nextReview, hovered, focused])
  return (
    <Dialog open onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent
        placement="center"
        size="wide"
        title={data ? skuLabel(data.task.sku) : 'Task thiết kế'}
        description={data ? `${storeText(options, data.task.design_store)} · ${DESIGN_WORK_TYPE_LABEL[data.task.work_type]}` : undefined}
        className={`${PHONE_SHEET} ${TWO_COLUMNS_WIDE}`}
        onCloseAutoFocus={(event) => focusCard(event, task)}
        // Escape in the lightbox of a picture closes the lightbox only, and in a new pin drops the pin only.
        onEscapeKeyDown={(event) =>
          event.target instanceof Element && event.target.closest('.yarl__portal, [data-pin-composer]') ? event.preventDefault() : undefined
        }
      >
        <DialogBody>
          {sheet.error?.kind === 'permission' && !sheet.data ? (
            // The server answers a name it does not know as it answers a task out of the person's stores, so neither
            // tells the other apart; the words cover both, and a link that carried a SKU is one click from its search.
            <Notice
              tone="warn"
              title="Không tìm thấy task này"
              action={
                // A task's own name is a random hash (`autoname: hash`): searched as a SKU it finds nothing.
                onSearch && !TASK_HASH.test(task) ? (
                  <Button size="sm" className="mobile:h-11 max-w-full" onClick={() => onSearch(task)}>
                    <span className="truncate">Tìm SKU “{task}”</span>
                  </Button>
                ) : (
                  <Button size="sm" className="mobile:h-11" onClick={onClose}>
                    Về bảng
                  </Button>
                )
              }
            >
              Mã trong đường link có thể sai, hoặc task thuộc store bạn không được xem.
            </Notice>
          ) : (
          <QueryState query={sheet} rows={6}>
            {(loaded) => (
              <SheetBody
                data={loaded}
                decide={decide}
                opening={step}
                options={options}
                move={move}
                reviewer={reviewer}
                onOpenTask={onOpenTask}
                onStep={onStep}
                onCreateFrom={onCreateFrom}
                onDone={(message, wasDecision, takeBack) => {
                  say(message, wasDecision, takeBack)
                  sheet.reload()
                  onDone(message)
                }}
                onPinned={(message) => {
                  say(message)
                  sheet.reload()
                }}
                onCommented={(message) => {
                  say(message)
                  sheet.reload()
                }}
                onSay={say}
              />
            )}
          </QueryState>
          )}
        </DialogBody>
        {/*
          The board's toast sits under this modal, so the sheet says what was done itself, floating over the foot of the
          dialog: a zero-height sticky row, so the message never moves the content. It stays inside the dialog, within the
          focus trap, so "Hoàn tác" can be reached with the keyboard.
        */}
        <div className="pointer-events-none sticky bottom-0 z-20 h-0 shrink-0">
          <div
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={(event) => setFocused(event.currentTarget.contains(event.relatedTarget))}
            className={
              said
                ? 'animate-fade-in pointer-events-auto absolute inset-x-[18px] bottom-4 ml-auto flex max-w-[min(520px,100%)] flex-wrap items-center gap-3 rounded-control bg-ink px-3.5 py-2.5 text-[13px] text-on-ink shadow-pop mobile:bottom-[calc(96px+env(safe-area-inset-bottom))] mobile:mx-auto'
                : 'sr-only'
            }
          >
            <p role="status" aria-label="Kết quả thao tác" className="m-0 min-w-0 flex-1 basis-[240px] break-words">
              {said}
            </p>
            {said ? (
              <span className="flex shrink-0 items-center gap-2">
                {canUndo ? (
                  <Button size="sm" variant="secondary" className="mobile:h-11" onClick={undo ?? undefined}>
                    Hoàn tác
                  </Button>
                ) : null}
                {decided && nextReview ? (
                  <Button size="sm" variant="secondary" className="mobile:h-11" onClick={() => onOpenTask(nextReview)}>
                    Task tiếp
                  </Button>
                ) : null}
                <button
                  type="button"
                  title="Đóng"
                  aria-label="Đóng thông báo"
                  onClick={() => say('')}
                  className="grid size-8 shrink-0 place-items-center rounded-control opacity-80 hover:opacity-100 mobile:size-11"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </span>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** From 1100px the sheet is wider, for the talk about the task beside its work (`SheetBody`); below that it stands under. */
const TWO_COLUMNS_WIDE = 'min-[1100px]:w-[min(1160px,calc(100vw-48px))]'

/** On a phone the sheet is the whole screen (its head and its main action stay in view, `DialogContent` and `ActionBar`). */
const PHONE_SHEET =
  'mobile:left-0 mobile:top-0 mobile:h-dvh mobile:max-h-none mobile:w-screen mobile:max-w-none mobile:translate-x-0 mobile:translate-y-0 mobile:overflow-x-hidden mobile:rounded-none mobile:border-0'

const storeText = (options: DesignBoardOptions | null, store: string): string =>
  options?.stores.find((entry) => entry.name === store)?.label || store

function SheetBody({
  data,
  decide,
  opening,
  options,
  move,
  reviewer,
  onOpenTask,
  onStep,
  onCreateFrom,
  onDone,
  onPinned,
  onCommented,
  onSay,
}: {
  data: SheetData
  decide: boolean
  opening: OpenStep | null
  options: DesignBoardOptions | null
  move: MoveRunner
  reviewer: boolean
  onOpenTask: (name: string) => void
  onStep?: (step: 1 | -1) => void
  onCreateFrom: (prefill: TaskPrefill) => void
  onDone: (message: string, decided?: boolean, takeBack?: () => void) => void
  onPinned: (message: string) => void
  onCommented: (message: string) => void
  onSay: (message: string) => void
}) {
  const { task } = data
  const [asking, setAsking] = useState<Step | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  // Image files dropped on the sheet, which the step they opened takes as picked.
  const [dropped, setDropped] = useState<File[] | null>(null)
  // One undo at a time: a second click while the first is on its way sends nothing.
  const undoing = useRef(false)
  const [failure, setFailure] = useState<UiError | null>(null)
  const claim = useClaimDesignTask()
  const unclaim = useUnclaimDesignTask()
  const resume = useResumeDesignTask()
  const cancelFix = useCancelDesignFix()
  const lock = useLockDesignPoints()
  const setPriority = useSetDesignPriority()
  const phone = useMediaQuery(MOBILE_QUERY)
  const approve = useApproveDesignTask()
  const opener = useRef<ButtonKey | null>(null)
  // The words of the field pencil that opened the step, when one did (`Editable`'s `data-edit`).
  const pencilOpener = useRef<string | null>(null)
  // After an undo, the button of the move taken back goes back to the bar: the focus goes there once it is drawn.
  const refocus = useRef<ButtonKey | null>(null)
  const states = buttonStates(data)
  const lastRound = data.rounds.at(-1) ?? null
  const reviewing = task.status === 'submitted' || task.status === 'returned'
  // A link from a submission's notice opens the decision at once, for a person who may decide, and a card dropped on a
  // column opens the step of its move, for a person who may take it; once only.
  const asked = decide ? (data.actions.approve.allowed && lastRound ? 'decide' : null) : opening && data.actions[opening].allowed ? opening : null
  const step: Step | null = asking ?? (dismissed ? null : asked)
  // On a phone the main moves of the person stand in a bar at the foot of the sheet, in sight whatever is scrolled.
  const entries = BUTTONS.filter((entry) => states[entry.key])
  const pinned = phone ? entries.filter((entry) => entry.variant === 'primary' && states[entry.key]?.allowed) : []
  const names = peopleNames(data)
  const nameOf: NameOf = (user) => (user ? names.get(user) || options?.designers.find((entry) => entry.name === user)?.full_name || user : '—')

  // In a bar of the sheet or on the latest round: a move has one button.
  const find = (selector: string) => document.querySelector<HTMLElement>(selector)
  useEffect(() => {
    if (!refocus.current) return
    const button = find(`[data-action="${refocus.current}"]`)
    if (!button) return
    button.focus()
    refocus.current = null
  })
  useEffect(() => {
    if (step || !opener.current) return
    const target = `[data-action="${opener.current}"]`
    // A step opened from a field's pencil gives the focus back to that pencil, drawn again once the step closes.
    const pencil = pencilOpener.current ? document.querySelector<HTMLElement>(`[data-edit="${pencilOpener.current}"]`) : null
    // A move picked from the phone's "Thêm" menu has no button of its own: the focus goes back to that menu's button.
    ;(pencil ?? find(target) ?? find(`[data-action="${MORE}"]`))?.focus()
    opener.current = null
    pencilOpener.current = null
  }, [step])

  // J and K go to the next and the previous task of the column, while the person is only reading: no step open or on its
  // way, no field with the focus or with words in it (a comment being written), nothing laid over the sheet.
  useEffect(() => {
    if (!onStep || step || busy) return
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if ((key !== 'j' && key !== 'k') || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      if (document.querySelectorAll('[role="dialog"]').length !== 1 || document.querySelector(OVER_SHEET)) return
      const written = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[role="dialog"] textarea, [role="dialog"] input:is(:not([type]), [type="text"], [type="search"], [type="url"], [type="number"], [type="email"])'))
      if (written.some((field) => field.value.trim() !== '')) return
      event.preventDefault()
      onStep(key === 'j' ? 1 : -1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onStep, step, busy])

  const back = () => {
    setAsking(null)
    setDismissed(true)
    setDropped(null)
  }
  // From the lightbox of the last round: "Duyệt" through the call of the decision step, "Trả sửa" opens that step for its reason.
  const review: Review | undefined =
    reviewer && task.status === 'submitted' && lastRound && !step
      ? {
          onApprove: data.actions.approve.allowed
            ? () =>
                void direct(async () => {
                  await move(task.name, 'done', () => approve.run({ task: task.name, seen_round: lastRound.round_no, seen_edits: lastRound.edits }))
                  return `Đã duyệt ${skuLabel(task.sku)}`
                }, true)
            : undefined,
          onReturn: data.actions.return.allowed
            ? () => {
                setFailure(null)
                setAsking('decide')
              }
            : undefined,
        }
      : undefined
  const done = (message: string, undo?: UndoMove) => {
    back()
    // A pause is taken back by resuming: the board shows the card back where it was at once, as it showed it paused.
    const pauseUndo: UndoMove | undefined = step === 'pause' ? (again) => again(task.name, task.status, () => resume.run({ task: task.name })) : undefined
    const way = undo ?? pauseUndo
    onDone(message, step === 'decide', way ? () => takeBack(way, step === 'pause' ? 'pause' : 'edit') : undefined)
  }
  // `reverse`: the button of the move taken back. A refusal replaces the message (and its button) with the server's words.
  const takeBack = async (undo: UndoMove, reverse?: ButtonKey) => {
    if (undoing.current) return
    undoing.current = true
    // A step open beside the message is for a state the undo is about to change.
    back()
    setBusy(true)
    setFailure(null)
    try {
      await undo(move)
      refocus.current = reverse ?? null
      onDone('Đã hoàn tác')
    } catch (error) {
      const refused = error as UiError
      onDone(refused.detail || refused.title)
    } finally {
      setBusy(false)
      undoing.current = false
    }
  }
  // A move that can be taken back says so with the way back, which the message offers as "Hoàn tác"; `reverse` is the
  // button of that move once it is back in the bar.
  const direct = async (work: () => Promise<string | Undoable>, decided = false, reverse?: ButtonKey) => {
    setBusy(true)
    setFailure(null)
    try {
      const said = await work()
      if (typeof said === 'string') onDone(said, decided)
      else onDone(said.message, decided, () => takeBack(said.undo, reverse))
    } catch (error) {
      setFailure(error as UiError)
    } finally {
      setBusy(false)
    }
  }
  // True once the server has taken the level; a refusal is shown by `direct` and the control goes back to the server's.
  const changePriority = async (priority: DesignPriority) => {
    let saved = false
    await direct(async () => {
      await setPriority.run({ task: task.name, priority })
      saved = true
      return `Đã đổi mức ưu tiên ${skuLabel(task.sku)}: ${DESIGN_PRIORITY_LABEL[priority]}`
    })
    return saved
  }
  // Through a promise, so that a browser with no clipboard (a page that is not secure) is told as a refusal is. The shell
  // serves its screens under /workspace (the router's basename), as the link of the Lark card does.
  const copyLink = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(`${location.origin}/workspace${designTaskPath(task.name)}`))
      .then(
        () => onSay('Đã chép link task.'),
        () => onSay('Không chép được link. Hãy chép từ thanh địa chỉ.'),
      )
  const press = (key: ButtonKey) => {
    opener.current = key
    if (key === 'claim' && isOrderTask(task) && options?.order_categories?.length) {
      setFailure(null)
      setAsking('claim')
    } else if (key === 'claim') {
      void direct(() => claimWithUndo({ task: task.name, sku: task.sku, seen: task.status, move, claim: claim.run, unclaim: unclaim.run, category: claimCategory(task) }), false, 'claim')
    } else if (key === 'unclaim') {
      void direct(() => unclaimWithUndo({ task: task.name, sku: task.sku, seen: task.status, move, claim: claim.run, unclaim: unclaim.run, category: claimCategory(task) }), false, 'unclaim')
    } else if (key === 'resume') {
      void direct(async () => {
        await resume.run({ task: task.name })
        return `Đã tiếp tục ${skuLabel(task.sku)}`
      })
    } else if (key === 'cancel_fix') {
      void direct(async () => {
        await cancelFix.run({ task: task.name, seen_status: task.status })
        return `Đã huỷ yêu cầu sửa file ${skuLabel(task.sku)}`
      })
    } else if (key === 'lock') {
      void direct(async () => {
        const answer = await lock.run({ tasks: JSON.stringify([task.name]) })
        if (!answer.locked.includes(task.name)) throw { kind: 'server', status: 0, title: 'Máy chủ báo lỗi', detail: MOVED } satisfies UiError
        return `Đã chốt điểm ${skuLabel(task.sku)}`
      })
    } else if (key === 'sibling') {
      onCreateFrom({
        work_type: task.work_type === 'video' ? 'video' : 'design',
        design_store: task.design_store,
        personalized: task.personalized,
        reuse: { name: task.sku_ref ?? '', sku: task.sku ?? '' },
      })
    } else {
      setFailure(null)
      setAsking(key === 'void' && !data.actions.void.allowed && states.withdraw ? 'withdraw' : key)
    }
  }

  // Files dropped on the sheet hand in the work, or add to the round waiting for a decision, for whoever may do that.
  const dropTo = step || busy || !options ? null : data.actions.submit.allowed ? 'submit' : states.edit && lastRound ? 'edit' : null
  const takes = dropTo ? resultTakes(task, dropTo === 'edit' ? (lastRound ?? undefined) : undefined) : null
  // A round that already holds the most images takes no more by a drop.
  const drop =
    dropTo && takes && takes.max > 0
      ? {
          label: `Thả ${takes.types ? 'file' : 'ảnh'} để ${dropTo === 'submit' ? 'gửi kết quả' : 'thêm vào kết quả'}`,
          onDrop: (files: File[]) => {
            // Nothing the step would take: say so, and open nothing.
            const { skipped } = addImages([], files, takes.max, takes.types)
            if (skipped === files.length) return onSay(skippedText(skipped, takes.max, takes.types))
            press(dropTo)
            setDropped(files)
          },
        }
      : null
  // A field of the brief opens the step of its move, for a person who may take it now (no step open, nothing on its way).
  const editable = (key: EditKey): EditOpen | undefined =>
    states[key]?.allowed && !step && !busy && options
      ? (verb) => {
          press(key)
          pencilOpener.current = verb
        }
      : undefined
  // The times the task was sent back for changes, as the card counts them.
  const returns = data.rounds.filter((round) => round.decision === 'returned' || round.decision === 'withdrawn').length
  const roundsBlock = <RoundsBlock data={data} nameOf={nameOf} review={review} onPinned={onPinned} onEdit={states.edit && !step ? () => press('edit') : undefined} onRecall={states.recall && !step ? () => press('recall') : undefined} compare={!step} busy={busy || !options} />
  return (
    <>
      <div className="grid min-w-0 gap-3.5 min-[1100px]:grid-cols-[minmax(0,1fr)_340px] min-[1100px]:gap-5">
        <div className="flex min-w-0 flex-col gap-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[task.status]}>{DESIGN_STATUS_LABEL[task.status]}</Badge>
            {/* Said once: a high priority by its field, Lark and "Cần sửa file" by their notices, the kind of work under the title. */}
            {task.priority === 2 ? <PriorityChip priority={task.priority} /> : null}
            <DueSoonBadge task={task} />
            <SheetSales task={task} />
            {returns ? <Badge tone="neutral">Lần sửa {formatNumber(returns)}</Badge> : null}
          </div>
          {task.is_legacy ? (
            <Notice
              tone="info"
              // The one move the server leaves a Lark task (`_actions`): its review, once done.
              title={data.actions.annotate.allowed ? 'Task nhập từ Lark, chỉ xem. Riêng phần đánh giá vẫn cập nhật được.' : 'Task nhập từ Lark, chỉ xem.'}
              action={
                task.legacy_url ? (
                  <Button size="sm" className="mobile:h-11" asChild>
                    <a href={task.legacy_url} target="_blank" rel="noreferrer noopener">
                      Mở trên Lark
                    </a>
                  </Button>
                ) : undefined
              }
            />
          ) : null}
          <ReturnBanner data={data} nameOf={nameOf} />
          <FixBanner task={task} />
          {task.status === 'void' ? (
            <Notice tone="warn" title={`${data.events.some((event) => event.event === 'withdrawn') ? 'Đã rút yêu cầu' : 'Đã huỷ task'}: ${task.void_reason ?? ''}`} />
          ) : null}
          {failure ? <ErrorNotice error={failure} /> : null}
          <SheetDrop drop={drop} />
          {step && options ? (
            // A step takes the place of the buttons: it fades in, so the swap reads as one thing turning into another.
            <div key={step} className="animate-fade-in min-w-0">
            <StepView
              step={step}
              data={data}
              options={options}
              nameOf={nameOf}
              move={move}
              dropped={dropped}
              onBack={back}
              onDone={done}
              onCreateFrom={onCreateFrom}
            />
            </div>
          ) : (
            <ActionBar entries={entries.filter((entry) => !pinned.includes(entry))} states={states} busy={busy || !options} onPress={press} fold={phone ? 'phone' : 'desktop'} onCopyLink={copyLink} />
          )}
          {/* A task waiting on its Creative Lead puts the hand-ins first, so the work shows without a scroll; DOM order = visual order. */}
          {reviewing ? roundsBlock : null}
          {isOrderTask(task) ? <OrderBlock task={task} order={data.order} /> : null}
          <BriefBlock data={data} options={options} nameOf={nameOf} onPriority={changePriority} onEdit={editable} />
          <LarkFilesBlock groups={data.lark_files} />
          {reviewing ? null : roundsBlock}
          {task.status === 'done' ? <ResultBlock data={data} onEdit={editable} /> : null}
          <RelatedBlock data={data} onOpenTask={onOpenTask} />
        </div>
        {/* Beside the work from 1100px, and in sight as it scrolls: the box to write a comment never waits at the foot of a long sheet. */}
        <TaskActivity
          task={task.name}
          comments={data.comments}
          events={data.events}
          closed={Boolean(task.is_legacy)}
          nameOf={nameOf}
          onAdded={onCommented}
          className="min-[1100px]:sticky min-[1100px]:top-4 min-[1100px]:max-h-[calc(90vh-7.5rem)] min-[1100px]:self-start"
        />
      </div>
      {step ? null : <ActionBar pinned entries={pinned} states={states} busy={busy || !options} onPress={press} />}
    </>
  )
}

/**
 * "Cần sửa", at the top of a returned task: who sent the last round back, when, and the reason the designer has to act on.
 * A warning notice, which a screen reader announces when the sheet opens.
 */
function ReturnBanner({ data, nameOf }: { data: SheetData; nameOf: NameOf }) {
  const round = data.rounds.at(-1)
  if (data.task.status !== 'returned' || (round?.decision !== 'returned' && round?.decision !== 'withdrawn')) return null
  return (
    <Notice tone="warn" title="Cần sửa">
      <p className="m-0">
        {round.decision === 'withdrawn' ? 'Rút duyệt' : 'Trả sửa'} lần {round.round_no} · {nameOf(round.decided_by)}
        {round.decided_at ? ` · ${formatServerDatetime(round.decided_at)}` : ''}
      </p>
      <p className="m-0 mt-1 whitespace-pre-wrap font-medium">{round.return_reason ?? '—'}</p>
    </Notice>
  )
}

/** "Cần sửa file", at the top of an order task Fulfillment sent back: what to fix, which the designer's next submit replaces. */
function FixBanner({ task }: { task: DesignTaskFields }) {
  if (!task.fix_requested) return null
  return (
    <Notice tone="warn" title="Cần sửa file">
      <p className="m-0 whitespace-pre-wrap font-medium">{task.fix_note ?? '—'}</p>
    </Notice>
  )
}

/** A Print Spec as a line: the size, the density, the background and the formats to draw at. */
function specText(spec: DesignPrintSpec): string {
  const size = spec.min_width_px && spec.min_height_px ? `tối thiểu ${formatNumber(spec.min_width_px)}×${formatNumber(spec.min_height_px)} px` : null
  const dpi = spec.dpi ? `${formatNumber(spec.dpi)} DPI` : null
  const ratio = spec.aspect_ratio ? `tỷ lệ ${spec.aspect_ratio}` : null
  return [size, dpi, ratio, spec.background, spec.formats].filter(Boolean).join(' · ') || '—'
}

/**
 * "Mặt hàng": the item an order task draws the print file of, as the order shows it (read live, never copied onto the
 * task): the picture, what it is, the placement and the Print Specs. The customer's brief shows only to the person the
 * server gives it to (the designer who claimed the task, or whoever reads the customer's words on the line).
 */
/** "Gấp": an order task due within hours (`flow.is_due_soon`), on the card, the grid and the sheet. */
export function DueSoonBadge({ task }: { task: { due_soon?: boolean } }) {
  return task.due_soon ? <Badge tone="critical">Gấp</Badge> : null
}

/** The shape of a customer's brief, in counts only: "3 thông tin của khách · 1 ảnh khách". */
export function briefShapeText(shape: DesignBriefShape | null | undefined): string | null {
  if (!shape) return null
  const parts = [
    shape.fields ? `${formatNumber(shape.fields)} thông tin của khách` : null,
    shape.photos ? `${formatNumber(shape.photos)} ảnh khách` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** A value of the brief that is a link to a picture, the same pattern as `core.design_order.PHOTO`; the browser shows all but HEIC. */
const PHOTO = /^https?:\/\/\S+\.(?:jpe?g|png|webp|avif|gif|heic)(?:[?#]\S*)?$/i
const SHOWN_PHOTO = /\.(?:jpe?g|png|webp|avif|gif)(?:[?#]|$)/i

/** One line of the customer's brief: its value to copy, or the customer's picture to look at and download. */
function BriefLine({ name, value }: { name: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const url = value.trim()
  const photo = PHOTO.test(url)
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {name}: {photo ? null : <span className="font-medium">{value}</span>}
      </span>
      {photo ? (
        <>
          {SHOWN_PHOTO.test(url) ? <img src={url} alt={`Ảnh khách: ${name}`} loading="lazy" referrerPolicy="no-referrer" className="max-h-24 w-fit max-w-full rounded-control border border-line object-contain" /> : null}
          <a {...downloadLink(url)} referrerPolicy="no-referrer" className="text-[13px] font-medium underline">
            Tải ảnh
          </a>
        </>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Chép ${name}`}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? 'Đã chép' : 'Chép'}
      </Button>
    </li>
  )
}

/** What an order task hands in (`design_order.submit_order`). */
const ORDER_DELIVERS = '1 file PNG/JPG/PDF ≤ 50 MB đúng Print Spec, hoặc ảnh xem trước + link NAS'

function OrderBlock({ task, order }: { task: DesignTaskFields; order: DesignOrderSheet | null }) {
  if (!order) {
    const shape = briefShapeText(task.brief_shape)
    return (
      <Block title="Mặt hàng">
        <FieldRow label="Vị trí in">{dash(task.placement)}</FieldRow>
        {shape ? <FieldRow label="Yêu cầu của khách">{shape}</FieldRow> : null}
        <FieldRow label="Cần giao">{ORDER_DELIVERS}</FieldRow>
        <Notice tone="info" title="Bạn không xem được mặt hàng của task này." />
      </Block>
    )
  }
  const brief = order.brief.filter((property) => !property.hidden)
  return (
    <Block title="Mặt hàng">
      {order.picture ? <img src={order.picture} alt={`Ảnh sản phẩm ${skuLabel(order.sku)}`} loading="lazy" referrerPolicy="no-referrer" className="max-h-48 w-fit max-w-full rounded-control border border-line object-contain" /> : null}
      {order.order ? (
        <FieldRow label="Số đơn">
          {order.order_open ? (
            <Link to={orderPath(order.order)} className="underline">
              {order.order}
            </Link>
          ) : (
            order.order
          )}
        </FieldRow>
      ) : null}
      <FieldRow label="SKU">{dash(order.sku)}</FieldRow>
      <FieldRow label="Sản phẩm">{dash([order.variant, order.colour, order.size].filter(Boolean).join(' · '))}</FieldRow>
      <FieldRow label="Vị trí in">{dash(task.placement)}</FieldRow>
      {order.print_specs.map((spec) => (
        <FieldRow key={spec.offering} label="Kích thước in">
          {specText(spec)}
        </FieldRow>
      ))}
      {brief.length ? (
        <FieldRow label="Yêu cầu của khách">
          <ul className="flex flex-col gap-1">
            {brief.map((property) => (
              <BriefLine key={property.name} name={property.name} value={property.value} />
            ))}
          </ul>
        </FieldRow>
      ) : null}
      <FieldRow label="Cần giao">{ORDER_DELIVERS}</FieldRow>
    </Block>
  )
}

function StepView({
  step,
  data,
  options,
  nameOf,
  move,
  dropped,
  onBack,
  onDone,
  onCreateFrom,
}: {
  step: Step
  data: SheetData
  options: DesignBoardOptions
  nameOf: NameOf
  move: MoveRunner
  dropped: File[] | null
  onBack: () => void
  onDone: (message: string, undo?: UndoMove) => void
  onCreateFrom: (prefill: TaskPrefill) => void
}) {
  const { task } = data
  const round = data.rounds.at(-1)
  switch (step) {
    case 'decide':
      return round ? <DecisionStep task={task} round={round} references={referencePictures(data)} nameOf={nameOf} move={move} onBack={onBack} onDone={onDone} /> : null
    case 'claim':
      return <OrderClaimStep task={task} options={options} move={move} onBack={onBack} onDone={onDone} />
    case 'submit':
      return <SubmitStep task={task} options={options} pinned={pinnedRound(data.rounds, (round?.round_no ?? 0) + 1)} dropped={dropped ?? undefined} move={move} onBack={onBack} onDone={onDone} />
    case 'edit':
      return round ? <SubmitStep task={task} round={round} dropped={dropped ?? undefined} move={move} onBack={onBack} onDone={onDone} /> : null
    case 'recall':
      return round ? <RecallStep task={task} round={round} move={move} onBack={onBack} onDone={onDone} /> : null
    case 'assign':
      return <AssignStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'update':
      return <EditBriefStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'annotate':
      return <AnnotateStep task={task} onBack={onBack} onDone={onDone} />
    case 'revise':
      return <ReviseStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'category':
      return <CategoryStep task={task} options={options} onBack={onBack} onDone={onDone} />
    case 'withdraw':
      return <WithdrawStep task={task} move={move} onBack={onBack} onDone={onDone} />
    default:
      return <ReasonStep action={step} task={task} move={move} onBack={onBack} onDone={onDone} onReplace={onCreateFrom} />
  }
}

/**
 * The buttons of the sheet. `pinned` is the bar of the main moves a phone keeps at the foot of the sheet (the last thing
 * in the body, so that it sticks to the bottom of the scrolling dialog); every button is at least 44px high there.
 */
function ActionBar({
  entries,
  states,
  busy,
  onPress,
  pinned = false,
  fold,
  onCopyLink,
}: {
  entries: typeof BUTTONS
  states: Record<ButtonKey, DesignActionState | null>
  busy: boolean
  onPress: (key: ButtonKey) => void
  pinned?: boolean
  /** Past the main moves, the others wait in a "Thêm" menu: by `foldActions` on a phone, by `mainActions` on a computer. */
  fold?: 'phone' | 'desktop'
  /** The link of the task, as the last item of the "Thêm" menu when the bar has one. */
  onCopyLink?: () => void
}) {
  if (!entries.length) return null
  const { shown, more } = fold === 'phone' ? foldActions(entries, states) : fold === 'desktop' ? mainActions(entries, states) : { shown: entries, more: [] }
  return (
    <div
      role="group"
      aria-label={pinned ? 'Thao tác chính' : 'Thao tác'}
      className={cn(
        'flex flex-wrap items-start gap-2',
        pinned && 'sticky bottom-0 z-10 -mx-[18px] -mb-4 border-t border-divider bg-surface px-[18px] pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]',
      )}
    >
      {shown.map((entry, index) => {
        const state = states[entry.key] as DesignActionState
        return (
          <span key={entry.key} className={cn('inline-flex max-w-full flex-wrap items-center gap-1.5', pinned && 'flex-1')}>
            <Button
              size="sm"
              className={cn(
                'mobile:min-h-11',
                pinned && 'w-full',
                // A refused move reads as one in both themes: no fill, a dashed edge, muted words and a lock, not only
                // the kit's half opacity, which on the dark surface looks like an enabled button.
                !state.allowed && 'disabled:border-dashed disabled:border-line-strong disabled:bg-transparent disabled:text-muted disabled:opacity-100',
              )}
              data-action={entry.key}
              variant={state.allowed ? (entry.variant ?? 'secondary') : 'secondary'}
              disabled={!state.allowed || busy}
              onClick={() => onPress(entry.key)}
            >
              {state.allowed ? null : <Lock aria-hidden className="size-3" />}
              {entry.label}
            </Button>
            {state.allowed || sameReasonNext(shown, states, index) ? null : <span className="text-[12.5px] text-muted">{state.reason}</span>}
          </span>
        )
      })}
      {more.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="secondary" className="mobile:min-h-11" data-action={MORE} disabled={busy}>
              <Ellipsis aria-hidden className="size-4" />
              Thêm
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-w-[min(340px,calc(100vw-24px))]">
            {more.map((entry, index) => {
              const state = states[entry.key] as DesignActionState
              return (
                <Fragment key={entry.key}>
                  {index > 0 && entry.variant === 'danger' && more[index - 1]?.variant !== 'danger' ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem
                    // A refused move is muted and has a lock, never faded: its reason has to stay readable.
                    className={cn('mobile:min-h-11', !state.allowed ? 'text-muted' : entry.variant === 'danger' && 'text-danger-strong')}
                    // Not `disabled`: the keyboard and a screen reader reach the item and read the reason.
                    aria-disabled={!state.allowed}
                    onSelect={(event) => (state.allowed ? onPress(entry.key) : event.preventDefault())}
                  >
                    {/* A move refused with its reason keeps the reason beside it, as a disabled button does; refused moves in
                        a row for the same reason show it once, under the last. */}
                    {state.allowed ? (
                      entry.label
                    ) : (
                      <span className="flex min-w-0 flex-col">
                        <span className="inline-flex items-center gap-1.5">
                          <Lock aria-hidden className="size-3 shrink-0" />
                          {entry.label}
                        </span>
                        {/* Each item is read alone by a screen reader, so one the shared line sits under still speaks it. */}
                        <span className={sameReasonNext(more, states, index) ? 'sr-only' : 'text-[12px] font-normal text-muted'}>{state.reason}</span>
                      </span>
                    )}
                  </DropdownMenuItem>
                </Fragment>
              )
            })}
            {onCopyLink ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="mobile:min-h-11" onSelect={onCopyLink}>
                  Chép link task
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

const MORE = 'more'
/** The moves a field of the sheet opens with its pencil: in the bar they wait in the "Thêm" menu, with the reason when refused. */
const FIELD_MOVES = new Set<ButtonKey>(['assign', 'update', 'annotate', 'category'])
/** How many moves a phone keeps as buttons above the sheet before the rest go in its "Thêm" menu. */
const FOLD_AFTER = 2

/** Whether the next of `entries` is refused for the same reason as the one at `index`: the reason is said once, under the last. */
function sameReasonNext(entries: typeof BUTTONS, states: Record<ButtonKey, DesignActionState | null>, index: number): boolean {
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

/** The moves of the main flow: on a computer only those the person may make stand as buttons, the others wait in the menu. */
const MAIN_MOVES = new Set<ButtonKey>(['claim', 'submit', 'unclaim', 'decide', 'cancel_fix'])
const MAIN_MAX = 3

/**
 * On a computer: the main moves stay buttons, at most three, the ones the server allows now first, then the ones it
 * refuses with a reason (the reason stays beside the disabled button). The rest, a refused one with its reason too, go
 * in the "Thêm" menu; a menu of one allowed move would be a tap more for nothing, so that move stays a button, unless a
 * field's pencil makes it too (`FIELD_MOVES`).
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

function Block({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    // A wider label column than the kit's 88px, so "Designer đầu tiên" and "Yêu cầu thiết kế" stay on one line.
    <section aria-label={title} className="flex flex-col gap-1 border-t border-divider pt-3.5 [&>[data-tone]]:grid-cols-[120px_minmax(0,1fr)]">
      {/* The head of a block reads above its field labels: the main text colour, not the muted one of a label. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className="m-0 text-[13.5px] font-semibold text-fg">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Why a block's fields cannot be changed now, once for all of them, beside its title. */
function LockLine({ reason }: { reason: string }) {
  return (
    <p className="m-0 inline-flex min-w-0 items-start gap-1 text-[12.5px] text-muted">
      <Lock aria-hidden className="mt-[3px] size-3 shrink-0" />
      <span className="min-w-0">{reason}</span>
    </p>
  )
}

/** The edge a field has while a person may change it: the surface of a field with a pencil, which a locked value never has. */
const EDITABLE_FIELD = 'rounded-control border border-line-strong bg-surface transition-[border-color,background-color] duration-150 ease-out'

/**
 * A value of the sheet as the person may treat it now. `onEdit`: the value on the surface of a field, with a pencil button
 * at its end that opens the step of its move (a hover and a focus show the field is live); the value stays text a person
 * can select and copy. `lock`: the value plain, for the block's line says why it is locked, once; only a reason of the
 * field's own (`speak`) that is no plain "not now" keeps a small lock with its title, and `speak` gives a screen reader the
 * reason too. A refusal for want of a right leaves the value plain. Neither: the value alone.
 */
function Editable({ verb, onEdit, lock, speak = false, children }: { verb: string; onEdit?: EditOpen; lock?: string | null; speak?: boolean; children: ReactNode }) {
  if (onEdit) {
    return (
      <span className={cn(EDITABLE_FIELD, 'group/edit -mb-0.5 -mt-1 flex w-full min-w-0 max-w-[28rem] items-start gap-1 py-0.5 pl-2 hover:border-muted hover:bg-selected focus-within:border-fg mobile:items-center')}>
        <span className="min-w-0 flex-1 py-px [overflow-wrap:anywhere]">{children}</span>
        <button
          type="button"
          aria-label={verb}
          data-edit={verb}
          onClick={() => onEdit(verb)}
          className="-my-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-control text-muted transition-colors duration-150 hover:text-fg group-hover/edit:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-fg mobile:size-11"
        >
          <Pencil aria-hidden className="size-3.5" />
        </button>
      </span>
    )
  }
  // A refusal for want of a right is no news to the person (the bar leaves such moves out too): the value reads plain.
  if (!lock || lock === NO_RIGHT) return <>{children}</>
  return (
    <span className="inline-flex max-w-full items-start gap-1.5">
      <span className="min-w-0">{children}</span>
      {speak && lock !== NOT_NOW ? (
        <span title={lock} className="inline-flex shrink-0 pt-[3px] text-muted">
          <Lock aria-hidden className="size-3" />
        </span>
      ) : null}
      {speak ? <span className="sr-only">Không sửa được: {lock}</span> : null}
    </span>
  )
}

const isLink = (value: string): boolean => /^https?:\/\/\S+$/i.test(value)

/** Links typed one a line (or separated by spaces): each a link that opens in a new tab, anything else as it was typed. */
function Links({ text }: { text: string | null }) {
  const parts = (text ?? '').split(/\s+/).filter(Boolean)
  if (!parts.length) return <>—</>
  return (
    <span className="flex flex-col gap-0.5">
      {parts.map((part, index) =>
        isLink(part) ? (
          <a key={`${index}-${part}`} href={part} target="_blank" rel="noreferrer noopener" className="underline [overflow-wrap:anywhere]">
            {part}
          </a>
        ) : NAS_PATH.test(part) ? (
          <NasPath key={`${index}-${part}`} path={part} />
        ) : (
          <span key={`${index}-${part}`} className="[overflow-wrap:anywhere]">
            {part}
          </span>
        ),
      )}
    </span>
  )
}

/** A path on the NAS a browser does not open (`core.design_order.is_nas_link`): a Windows path or an smb link. */
const NAS_PATH = /^(?:\\\\|smb:\/\/)/i

/** A NAS path as text with a button to copy it, never a link. */
function NasPath({ path }: { path: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{path}</span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Chép đường dẫn ${path}`}
        onClick={() =>
          void navigator.clipboard.writeText(path).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? 'Đã chép' : 'Chép'}
      </Button>
    </span>
  )
}

/** The names the server gives beside each person field of the sheet, by the value of that field. */
function peopleNames({ task, rounds, events }: SheetData): Map<string, string> {
  const pairs: [string | null | undefined, string | null | undefined][] = [
    [task.designer, task.designer_name],
    [task.first_designer, task.first_designer_name],
    [task.requested_by, task.requested_by_name],
    ...rounds.flatMap((round): [string | null, string | null | undefined][] => [
      [round.designer, round.designer_name],
      [round.decided_by, round.decided_by_name],
    ]),
    ...events.map((event): [string | null, string | null | undefined] => [event.by_user, event.by_user_name]),
  ]
  return new Map(pairs.filter((pair): pair is [string, string] => Boolean(pair[0] && pair[1])))
}

/** The other Lark columns of a legacy task by key; nothing when the server sent none or they do not read as JSON. */
function larkData(text: string | null | undefined): { level?: string; result_link?: string } {
  try {
    const data: unknown = JSON.parse(text || '{}')
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

const dash = (value: string | number | null | undefined): ReactNode => (value === null || value === undefined || value === '' ? '—' : value)

/**
 * The priority of a task as a select that saves when the person leaves it or presses Enter, not at each step: arrow keys on
 * a closed select fire a change for every level they pass. It stays enabled while saving (a disabled control drops focus)
 * and a second save is ignored while one is in flight. The picked level is local; it goes back to the server's when the
 * server's changes or refuses.
 */
function PriorityControl({ value, onSave }: { value: DesignPriority; onSave: (priority: DesignPriority) => Promise<boolean> }) {
  const [picked, setPicked] = useState(value)
  const saving = useRef(false)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setPicked(value)
  }
  const save = async () => {
    if (picked === value || saving.current) return
    saving.current = true
    try {
      if (!(await onSave(picked))) setPicked(value)
    } finally {
      saving.current = false
    }
  }
  return (
    <Select
      aria-label="Mức ưu tiên"
      className="-mb-0.5 -mt-1 h-7 w-full max-w-[28rem] border-line-strong py-0 mobile:h-11"
      value={String(picked)}
      onChange={(event) => setPicked(Number(event.target.value) as DesignPriority)}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        void save()
      }}
    >
      {DESIGN_PRIORITIES.map((level) => (
        <option key={level} value={level}>
          {DESIGN_PRIORITY_LABEL[level]}
        </option>
      ))}
    </Select>
  )
}

type EditKey = 'update' | 'assign' | 'annotate' | 'category'
/** Opens the step of a field's move; `verb` names the pencil that did, which takes the focus back after. */
type EditOpen = (verb: string) => void

function BriefBlock({
  data,
  options,
  nameOf,
  onPriority,
  onEdit,
}: {
  data: SheetData
  options: DesignBoardOptions | null
  nameOf: NameOf
  onPriority: (priority: DesignPriority) => Promise<boolean>
  /** The way to change a field now, by its move; nothing while it is not open to the person. */
  onEdit: (key: EditKey) => EditOpen | undefined
}) {
  const { task } = data
  const category = options?.categories.find((entry) => entry.name === task.category)?.category_name ?? task.category
  const late = task.deadline && (['todo', 'in_progress', 'submitted', 'returned'].includes(task.status) || Boolean(task.fix_requested)) && parseServerDatetime(task.deadline) < new Date()
  const lark = larkData(task.legacy_data)
  const lastDesigner = data.rounds.at(-1)?.designer
  const edit = onEdit('update')
  const lock = briefLock(data)
  // Fields that only show to be filled in: by whether the brief may change at all, not by whether a step is open, so the
  // rows stay put while one is.
  const fillable = data.actions.update.allowed
  // The Creative Lead changes the design type through its own move ("Đổi loại thiết kế", in any status but void), not the brief.
  const recategorise = data.actions.change_category.allowed
  // One field of the brief: open to "Sửa yêu cầu" now, or locked for the reason the block's head says once.
  const brief = (verb: string, value: ReactNode) => (
    <Editable verb={verb} onEdit={edit} lock={lock}>
      {value}
    </Editable>
  )
  return (
    // A Lark task says it only reads in the notice at the top of the sheet: no second line here.
    <Block title="Yêu cầu" aside={lock && lock !== NO_RIGHT && !task.is_legacy ? <LockLine reason={lock} /> : null}>
      {task.theme || fillable ? <FieldRow label="Chủ đề">{brief('Sửa chủ đề', dash(task.theme))}</FieldRow> : null}
      {task.request_text || fillable ? (
        <FieldRow label="Yêu cầu thiết kế">{brief('Sửa yêu cầu thiết kế', <span className="whitespace-pre-wrap">{dash(task.request_text)}</span>)}</FieldRow>
      ) : null}
      {task.reference_links ? (
        <FieldRow label="Link tham khảo">
          <Links text={task.reference_links} />
        </FieldRow>
      ) : null}
      {data.reference_files.length ? (
        <FieldRow label="Ảnh tham khảo">
          <Pictures pictures={data.reference_files.map((url, index) => ({ url, label: `Ảnh tham khảo ${index + 1}` }))} />
        </FieldRow>
      ) : null}
      {task.note ? (
        <FieldRow label="Ghi chú">
          <span className="whitespace-pre-wrap">{task.note}</span>
        </FieldRow>
      ) : null}
      {lark.result_link ? (
        <FieldRow label="Link kết quả">
          <Links text={lark.result_link} />
        </FieldRow>
      ) : null}
      <FieldRow label="Loại thiết kế">
        {recategorise ? (
          <Editable verb="Đổi loại thiết kế" onEdit={onEdit('category')}>
            {dash(category)}
          </Editable>
        ) : task.status === 'done' ? (
          // A done task's type changes only by its own move: its refusal, not the brief's, says why.
          <Editable verb="Đổi loại thiết kế" lock={data.actions.change_category.reason} speak>
            {dash(category)}
          </Editable>
        ) : (
          brief('Sửa loại thiết kế', dash(category))
        )}
      </FieldRow>
      {/* An order task shows its product under "Mặt hàng": an empty one here would say it twice. */}
      {task.product || !isOrderTask(task) ? <FieldRow label="Sản phẩm">{dash(task.product)}</FieldRow> : null}
      {task.personalized ? <FieldRow label="Cá nhân hoá">Có</FieldRow> : null}
      {task.quantity !== null && (task.quantity !== 1 || fillable) ? <FieldRow label="Số lượng">{brief('Sửa số lượng', formatNumber(task.quantity))}</FieldRow> : null}
      {task.deadline || fillable ? (
        <FieldRow label="Hạn">
          {brief(
            'Sửa hạn',
            task.deadline ? (
              <>
                {formatServerDatetime(task.deadline)}
                {late ? <span className="font-medium text-danger-strong"> · Quá hạn {lateDays(task.deadline)} ngày</span> : null}
              </>
            ) : (
              'Chưa có hạn'
            ),
          )}
        </FieldRow>
      ) : null}
      <FieldRow label="Mức ưu tiên">
        {data.actions.priority.allowed ? (
          <PriorityControl value={task.priority} onSave={onPriority} />
        ) : (
          <Editable verb="Đổi mức ưu tiên" lock={data.actions.priority.reason} speak>
            {DESIGN_PRIORITY_LABEL[task.priority]}
          </Editable>
        )}
      </FieldRow>
      <FieldRow label="Designer">
        <Editable verb="Đổi designer" onEdit={onEdit('assign')} lock={data.actions.assign.reason} speak>
          {task.designer ? nameOf(task.designer) : 'Chưa giao'}
        </Editable>
      </FieldRow>
      {task.first_designer && task.first_designer !== task.designer ? <FieldRow label="Designer đầu tiên">{nameOf(task.first_designer)}</FieldRow> : null}
      {lastDesigner && lastDesigner !== task.designer ? <FieldRow label="Designer gần nhất">{nameOf(lastDesigner)}</FieldRow> : null}
      <FieldRow label="Người yêu cầu">{[task.requested_by ? nameOf(task.requested_by) : null, task.requested_at ? formatServerDatetime(task.requested_at) : null].filter(Boolean).join(' · ') || '—'}</FieldRow>
      {task.status === 'done' && task.points !== null ? <FieldRow label="Điểm">{formatNumber(task.points)}</FieldRow> : null}
      {lark.level ? <FieldRow label="Cấp độ">{lark.level}</FieldRow> : null}
    </Block>
  )
}

/** The decision on a round in words, with a tone that only helps. */
const DECISION: Record<NonNullable<SheetData['rounds'][number]['decision']>, { label: string; tone: Tone }> = {
  approved: { label: 'Đã duyệt', tone: 'success' },
  returned: { label: 'Trả sửa', tone: 'blocked' },
  withdrawn: { label: 'Đã rút duyệt', tone: 'warn' },
  recalled: { label: 'Đã rút về', tone: 'neutral' },
}

type Round = SheetData['rounds'][number]

/**
 * "Lần 2", the decision chip, who sent it and when, and when it was last changed. The chip is for an older round, folded
 * under its head: the latest one has its decision line in sight, or the task's own state while it waits. An order task's
 * rounds are never decided, so they carry no chip.
 */
function RoundHead({ round, task, latest, nameOf }: { round: Round; task: DesignTaskFields; latest: boolean; nameOf: NameOf }) {
  const decision = latest || isOrderTask(task) || !round.decision ? null : DECISION[round.decision]
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
      <span className="rounded-full border border-line-strong px-2 py-px text-[12px] font-semibold tabular-nums">Lần {round.round_no}</span>
      {decision ? <Badge tone={decision.tone}>{decision.label}</Badge> : null}
      <span className="text-muted">
        {nameOf(round.designer)} · {formatServerDatetime(round.submitted_at)}
        {round.edits > 0 && round.edited_at ? ` · đã sửa ${formatClock(parseServerDatetime(round.edited_at))}` : ''}
      </span>
    </span>
  )
}

function DecisionLine({ round, nameOf }: { round: Round; nameOf: NameOf }) {
  if (!round.decision) return null
  return (
    <span className={cn('block text-[13px]', round.decision === 'approved' && 'text-success')}>
      {DECISION[round.decision].label} · {nameOf(round.decided_by)} · {round.decided_at ? formatServerDatetime(round.decided_at) : '—'}
    </span>
  )
}

/**
 * What a round holds: its links, its images with their names, the check of the images, the pins, the notes of the earlier
 * round it answers while it waits for a decision, and the reason it was sent back.
 */
function RoundBody({ data, round, latest, review, onPinned }: { data: SheetData; round: Round; latest: boolean; review?: Review; onPinned: (message: string) => void }) {
  const answered = latest && !round.decision && !isOrderTask(data.task) ? pinnedRound(data.rounds, round.round_no) : undefined
  return (
    <>
      {round.result_links ? <Links text={round.result_links} /> : null}
      <Pictures size="medium" pictures={latest && !round.decision ? editedPictures(round) : roundPictures(round)} review={latest ? review : undefined} />
      <RoundFileCheck round={round} />
      <RoundPins task={data.task.name} round={round} canPin={latest && data.actions.return.allowed} onChanged={onPinned} />
      {answered ? <FixedChecklist round={answered} /> : null}
      {(round.decision === 'returned' || round.decision === 'withdrawn') && !(data.task.status === 'returned' && latest) ? (
        <FieldRow as="section" aria-label={`Lý do ${round.decision === 'withdrawn' ? 'rút duyệt' : 'trả sửa'} lần ${round.round_no}`} tone="info" label="Lý do">
          <span className="whitespace-pre-wrap">{round.return_reason ?? '—'}</span>
        </FieldRow>
      ) : null}
    </>
  )
}

/**
 * "Kết quả thiết kế": the latest round open, with "Sửa kết quả" and "Rút kết quả về làm" for its designer while it waits
 * for a decision and "Xem bản trước khi sửa" once edited; each older
 * round folded under it (a native disclosure), its head and its decision in sight.
 */
function RoundsBlock({
  data,
  nameOf,
  review,
  onPinned,
  onEdit,
  onRecall,
  compare,
  busy,
}: {
  data: SheetData
  nameOf: NameOf
  review?: Review
  onPinned: (message: string) => void
  onEdit?: () => void
  onRecall?: () => void
  /** "So sánh với ảnh tham khảo" on the latest round; not while a step (the decision has its own) is open. */
  compare: boolean
  busy: boolean
}) {
  const [comparing, setComparing] = useState(false)
  const latest = data.rounds.at(-1)
  if (!latest) return null
  const older = data.rounds.slice(0, -1).reverse()
  return (
    <Block title="Kết quả thiết kế">
      {data.rounds.length > 1 ? (
        <Button size="sm" className="self-start mobile:h-11" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
          So sánh các lần gửi
        </Button>
      ) : null}
      {comparing ? <RoundCompare rounds={data.rounds} /> : null}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        <li className="flex flex-col gap-2 rounded-card border border-line-strong bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RoundHead round={latest} task={data.task} latest nameOf={nameOf} />
            {onEdit || onRecall ? (
              <span className="flex flex-wrap gap-2">
                {onEdit ? (
                  <Button size="sm" className="mobile:h-11" data-action="edit" aria-label={`Sửa kết quả lần ${latest.round_no}`} disabled={busy} onClick={onEdit}>
                    <Pencil className="size-3.5" aria-hidden />
                    Sửa kết quả
                  </Button>
                ) : null}
                {onRecall ? (
                  <Button size="sm" className="mobile:h-11" data-action="recall" aria-label={`Rút kết quả lần ${latest.round_no} về làm`} disabled={busy} onClick={onRecall}>
                    <Undo2 className="size-3.5" aria-hidden />
                    Rút kết quả về làm
                  </Button>
                ) : null}
              </span>
            ) : null}
          </div>
          <DecisionLine round={latest} nameOf={nameOf} />
          {latest.decision ? null : <RoundBefore round={latest} />}
          <RoundBody data={data} round={latest} latest review={review} onPinned={onPinned} />
          {compare ? <ReferenceCompare references={referencePictures(data)} round={latest} /> : null}
        </li>
        {older.map((round) => (
          <li key={round.round_no}>
            <details className="group rounded-card border border-line">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-card px-2.5 py-2 hover:bg-selected focus-visible:outline focus-visible:outline-2 focus-visible:outline-fg [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 shrink-0 text-muted group-open:rotate-90 transition-transform duration-150" aria-hidden />
                <RoundHead round={round} task={data.task} latest={false} nameOf={nameOf} />
              </summary>
              <div className="flex flex-col gap-1.5 px-2.5 pb-2.5 animate-fade-in">
                <DecisionLine round={round} nameOf={nameOf} />
                <RoundBody data={data} round={round} latest={false} onPinned={onPinned} />
              </div>
            </details>
          </li>
        ))}
      </ol>
    </Block>
  )
}

function ResultBlock({ data, onEdit }: { data: SheetData; onEdit: (key: EditKey) => EditOpen | undefined }) {
  const { task } = data
  const edit = onEdit('annotate')
  const { allowed, reason } = data.actions.annotate
  // Refused for the state on a done task only when its review is someone else's to write: the reason is the server's.
  const lock = allowed ? null : reason
  const field = (verb: string, value: ReactNode) => (
    <Editable verb={verb} onEdit={edit} lock={lock}>
      {value}
    </Editable>
  )
  return (
    <Block title="Đánh giá" aside={lock && lock !== NO_RIGHT ? <LockLine reason={lock} /> : null}>
      <FieldRow label="Có Sales">{field('Sửa Có Sales', task.has_sales ? 'Có' : 'Không')}</FieldRow>
      <FieldRow label="Đăng Amazon">{field('Sửa Đăng Amazon', task.amazon_listing ? AMAZON_LISTING_LABEL[task.amazon_listing] : '—')}</FieldRow>
      <FieldRow label="Mức sáng tạo">{field('Sửa mức sáng tạo', task.creative_ratio ? CREATIVE_RATIO_LABEL[task.creative_ratio] : '—')}</FieldRow>
      {task.work_type === 'video' ? (
        <FieldRow label="Đánh giá video">{field('Sửa đánh giá video', task.video_review ? VIDEO_REVIEW_LABEL[task.video_review] : '—')}</FieldRow>
      ) : null}
    </Block>
  )
}

function RelatedBlock({ data, onOpenTask }: { data: SheetData; onOpenTask: (name: string) => void }) {
  const groups: [string, DesignTaskLink[]][] = [
    ['Task gốc', data.related.parent],
    [`Task sửa thêm (${data.related.revisions.length})`, data.related.revisions],
    [`SKU cùng mã thiết kế (${data.related.siblings.length})`, data.related.siblings],
    ['Thay cho', data.related.replaces],
  ]
  const filled = groups.filter(([, links]) => links.length)
  if (!filled.length) return null
  return (
    <Block title="Liên quan">
      {filled.map(([label, links]) => (
        <FieldRow key={label} label={label}>
          <span className="flex flex-wrap gap-1.5">
            {links.map((link) => (
              <Button key={link.name} size="sm" variant="ghost" className="font-mono mobile:h-11" onClick={() => onOpenTask(link.name)}>
                {skuLabel(link.sku)} · {DESIGN_STATUS_LABEL[link.status]}
              </Button>
            ))}
          </span>
        </FieldRow>
      ))}
    </Block>
  )
}
