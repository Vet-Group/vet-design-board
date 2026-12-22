import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { NameOf } from './design-task-decide-dialogs'
import type { TaskPrefill } from './design-task-dialogs'
import { SheetDrop } from './design-sheet-drop'
import { TaskActivity } from './design-task-activity'
import { LarkFilesBlock } from './design-task-lark-files'
import { ActionBar } from './task/action-bar'
import { BUTTONS, type OpenStep } from './task/actions'
import { DueSoonBadge, FixBanner, PriorityChip, ReturnBanner, SheetSales } from './task/banners'
import { BriefBlock, peopleNames } from './task/brief'
import { OrderBlock } from './task/order-block'
import { RelatedBlock, ResultBlock, RoundsBlock } from './task/rounds'
import { StepView } from './task/step-view'
import { useTaskActions } from './task/use-task-actions'
import { StatusTag } from './task-tags'
import { Badge, Button, Dialog, DialogBody, DialogContent, ErrorNotice, formatNumber, MOBILE_QUERY, Notice, QueryState, type Tone, useMediaQuery } from '@vet/ui'
import { DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, isOrderTask, type MoveRunner, skuLabel, useDesignTask } from '../lib/design-board-api'
import { useDesignTaskChanged } from '../lib/design-board-realtime'
import { WORK_STATUS } from '../lib/task-look'
import type { DesignBoardOptions, DesignTaskSheet as SheetData, DesignTaskStatus } from '../types/design-board'

export { briefLock, buttonStates, foldActions, mainActions, type OpenStep } from './task/actions'
export { DueSoonBadge, lateDays, PriorityChip, SalesChip } from './task/banners'
export { briefShapeText } from './task/order-block'

/** The tone of a column of the board (its heading and its count); the badge of one task is `StatusTag`. */
export const STATUS_TONE = Object.fromEntries(Object.entries(WORK_STATUS).map(([status, { tone }]) => [status, tone])) as Record<DesignTaskStatus, Tone>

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
  const { bar, pinnedBar, states, step, busy, failure, dropped, review, drop, back, done, press, editable, changePriority, copyLink } = useTaskActions({
    data,
    decide,
    opening,
    options,
    move,
    reviewer,
    onCreateFrom,
    onDone,
    onSay,
  })
  const reviewing = task.status === 'submitted' || task.status === 'returned'
  const phone = useMediaQuery(MOBILE_QUERY)
  // On a phone the main moves of the person stand in a bar at the foot of the sheet, in sight whatever is scrolled.
  const entries = BUTTONS.filter((entry) => states[entry.key])
  const pinned = phone ? entries.filter((entry) => entry.variant === 'primary' && states[entry.key]?.allowed) : []
  const names = peopleNames(data)
  const nameOf: NameOf = (user) => (user ? names.get(user) || options?.designers.find((entry) => entry.name === user)?.full_name || user : '—')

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

  // The times the task was sent back for changes, as the card counts them.
  const returns = data.rounds.filter((round) => round.decision === 'returned' || round.decision === 'withdrawn').length
  const roundsBlock = <RoundsBlock data={data} nameOf={nameOf} review={review} onPinned={onPinned} onEdit={states.edit && !step ? () => press('edit') : undefined} onRecall={states.recall && !step ? () => press('recall') : undefined} compare={!step} busy={busy} />
  return (
    <>
      <div className="grid min-w-0 gap-3.5 min-[1100px]:grid-cols-[minmax(0,1fr)_340px] min-[1100px]:gap-5">
        <div className="flex min-w-0 flex-col gap-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusTag task={task} labels={DESIGN_STATUS_LABEL} />
            <PriorityChip priority={task.priority} />
            <DueSoonBadge task={task} />
            <SheetSales task={task} />
            {task.is_legacy ? <Badge tone="line">Lark</Badge> : null}
            {isOrderTask(task) ? <Badge tone="neutral">Trả đơn</Badge> : null}
            {task.fix_requested ? <Badge tone="warn">Cần sửa file</Badge> : null}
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
            <ActionBar barRef={bar} entries={entries.filter((entry) => !pinned.includes(entry))} states={states} busy={busy || !options} onPress={press} fold={phone ? 'phone' : 'desktop'} onCopyLink={copyLink} />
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
      {step ? null : <ActionBar pinned barRef={pinnedBar} entries={pinned} states={states} busy={busy || !options} onPress={press} />}
    </>
  )
}

