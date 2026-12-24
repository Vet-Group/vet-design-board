import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, cn, ErrorNotice, formatNumber, hasFeature, LoadingRows, NotFound, Notice, OfflineNotice, parseServerDatetime, QueryState, Skeleton, useBoot, type UiError } from '@vet/ui'
import { SheetDrop } from '../../components/design-sheet-drop'
import { CommentForm } from '../../components/design-task-comments'
import { pinnedRound } from '../../components/design-round-pins'
import type { NameOf } from '../../components/design-task-decide-dialogs'
import { CreateTaskDialog, type TaskPrefill } from '../../components/design-task-dialogs'
import { LarkFilesBlock } from '../../components/design-task-lark-files'
import { ActionBar } from '../../components/task/action-bar'
import { BUTTONS, type OpenStep } from '../../components/task/actions'
import { DueSoonBadge, FixBanner, PriorityChip, ReturnBanner, SheetSales } from '../../components/task/banners'
import { peopleNames } from '../../components/task/brief'
import { BriefPanel } from '../../components/task/brief-panel'
import { useFreshFiles } from '../../components/task/fresh-files'
import { useLeaveGuard } from '../../components/task/leave-guard'
import { Panel } from '../../components/task/panel'
import { RelatedBlock, ResultBlock } from '../../components/task/rounds'
import { StepDialog } from '../../components/task/step-dialog'
import { SubmitBar } from '../../components/task/submit-bar'
import { SubmitPanel } from '../../components/task/submit-panel'
import { TaskToast, type TaskMessage } from '../../components/task/task-toast'
import { Timeline } from '../../components/task/timeline'
import { useTaskActions } from '../../components/task/use-task-actions'
import { WorkPanel } from '../../components/task/version-stage'
import { Due, KindTag, StatusTag } from '../../components/task-tags'
import { claimEntry, DESIGN_BOARD_PATH, DESIGN_FEATURE, isOrderTask, type MoveRunner, useDesignBoardOptions, useDesignTask, useRemoveDesignPin, designTaskPath } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { useNextWork } from '../../lib/design-queue-api'
import { mayStep, readListContext, useNextReview, useStepTask, type ListContext } from '../../lib/list-context'
import { taskTitle, workStatusOf } from '../../lib/task-look'
import { boardKey } from './board-keys'
import type { DesignBoardOptions, DesignTaskFields, DesignTaskSheet as SheetData } from '../../types/design-board'

const QUEUE_PATH = '/design/queue'
const FROM: Record<ListContext['from'], { back: string; within: string }> = {
  queue: { back: 'Việc thiết kế', within: 'trong hàng việc' },
  requests: { back: 'Yêu cầu thiết kế', within: 'trong yêu cầu' },
  board: { back: 'Bảng thiết kế', within: 'trong bộ lọc' },
  team: { back: 'Tải việc của nhóm', within: 'trong danh sách' },
  library: { back: 'Thư viện thiết kế', within: 'trong thư viện' },
}
const STEPS: readonly string[] = ['submit', 'pause', 'claim'] satisfies OpenStep[]

/** What the page takes as the board's options for a person who reads no board: nothing to choose from. */
const NO_OPTIONS: DesignBoardOptions = { stores: [], categories: [], video_products: [], designers: [], features: [] }

/** No board is on this page, so a move only runs. */
const move: MoveRunner = (_task, _to, run) => run()

const errorText = (error: UiError): string => error.detail || error.title

interface Rights {
  /** Reads the board. Without it, a Fulfillment person sees the order tasks they gave, one at a time. */
  board: boolean
  work: boolean
  decide: boolean
}

/** One task as a page of its own (`/design/task/<name>`): what is asked, the work, the feedback, and the moves at the foot. */
export function DesignTaskPage() {
  const boot = useBoot()
  const { name = '' } = useParams()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  const may = (feature: string) => hasFeature(boot.data, feature)
  const rights: Rights = { board: may(DESIGN_FEATURE.read), work: may(DESIGN_FEATURE.work), decide: may(DESIGN_FEATURE.decide) }
  if (!rights.board && !may(DESIGN_FEATURE.fulfillment)) return <NotFound />
  // A task apiece: nothing typed, picked or opened on one is still there on the next.
  return <TaskScreen key={name} name={name} rights={rights} />
}

function TaskScreen({ name, rights }: { name: string; rights: Rights }) {
  const { board } = rights
  const location = useLocation()
  const navigate = useNavigate()
  const context = board ? readListContext(location.state) : null
  const sheet = useDesignTask(name)
  useDesignTaskChanged(sheet.reload)
  const read = useDesignBoardOptions(board)
  const options = board ? read.data : NO_OPTIONS
  const page = useRef<HTMLDivElement>(null)
  /** Something in the open step was changed. */
  const writtenRef = useRef(false)
  /** The next version was begun and not sent. */
  const unsentRef = useRef(false)
  const guard = useLeaveGuard(() => writtenRef.current || unsentRef.current || [...(page.current?.querySelectorAll('textarea') ?? [])].some((field) => field.value.trim() !== ''))
  const [message, setMessage] = useState<TaskMessage | null>(null)
  const say = (text: string, buttons: TaskMessage['buttons'] = []) => setMessage((last) => ({ id: (last?.id ?? 0) + 1, text, buttons }))
  const quiet = useCallback(() => setMessage(null), [])

  const open = (task: string, state: ListContext | null = null, replace = false) => guard.leave(() => void navigate(designTaskPath(task), { state, replace }))
  const from = context?.from ?? (rights.work ? 'queue' : 'board')
  const back = context?.back ?? (rights.work ? QUEUE_PATH : DESIGN_BOARD_PATH)
  return (
    <div
      ref={page}
      className="flex min-h-[calc(100dvh-var(--vet-header-h)-var(--vet-main-pad-y))] min-w-0 flex-col mobile:min-h-[calc(100dvh-var(--vet-header-h-mobile)-var(--vet-tabbar-h)-2*var(--vet-main-pad-y))]"
    >
      {board ? (
        <div className="-mt-2 mb-2 flex min-h-9 items-center justify-between gap-3">
          <Button variant="ghost" size="touch" className="-ml-2.5 px-2.5" asChild>
            <Link to={back}>
              <ArrowLeft className="size-4" aria-hidden />
              {FROM[from].back}
            </Link>
          </Button>
          {/* Replaced, not pushed: a walk through fifteen tasks must not take fifteen Backs to leave. */}
          {context && (context.params || context.names.length > 1) ? <Neighbours context={context} task={name} onOpen={(task, next) => open(task, next, true)} onSay={say} /> : null}
        </div>
      ) : null}
      {sheet.error?.kind === 'permission' && !sheet.data ? (
        // The server answers a name it does not know as it answers a task out of the person's stores.
        <section className="rounded-card border border-line bg-surface">
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center">
            <h1 className="m-0 text-[14px] font-medium text-fg">Không có task này</h1>
            {board ? (
              <Button asChild>
                <Link to={back}>Về {FROM[from].back}</Link>
              </Button>
            ) : null}
          </div>
        </section>
      ) : !sheet.data && !sheet.error && !sheet.offline ? (
        <TaskSkeleton />
      ) : (
        <QueryState query={sheet}>
          {(data) => (
            <TaskBody
              data={data}
              rights={rights}
              options={options}
              context={context}
              writtenRef={writtenRef}
              unsentRef={unsentRef}
              message={message}
              onSay={say}
              onQuiet={quiet}
              reload={sheet.reload}
              onOpen={open}
            />
          )}
        </QueryState>
      )}
      {guard.question}
    </div>
  )
}

/** "Task 3/12 trong hàng việc", "Trước" and "Sau" of the list the task was opened from; K and J do the same, as on the board. */
function Neighbours({ context, task, onOpen, onSay }: { context: ListContext; task: string; onOpen: (task: string, context: ListContext) => void; onSay: (text: string) => void }) {
  const step = useStepTask()
  const [busy, setBusy] = useState(false)
  /** The sides the list turned out to have nobody on. */
  const [ended, setEnded] = useState<readonly number[]>([])
  const at = context.names.indexOf(task)
  const go = async (by: 1 | -1) => {
    setBusy(true)
    try {
      const next = await step(context, task, by)
      if (next) onOpen(next.name, next.context)
      else setEnded((sides) => [...sides, by])
    } catch (failure) {
      onSay(errorText(failure as UiError))
    } finally {
      setBusy(false)
    }
  }
  const off = (by: 1 | -1) => busy || ended.includes(by) || !mayStep(context, task, by)
  const press = useRef<(by: 1 | -1) => void>(() => undefined)
  useEffect(() => {
    press.current = (by) => (off(by) ? undefined : void go(by))
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.repeat ? null : boardKey(event, null, false)
      if (key !== 'next' && key !== 'prev') return
      event.preventDefault()
      press.current(key === 'next' ? 1 : -1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <span className="flex items-center gap-2 text-[13px] text-muted">
      {at < 0 ? null : (
        <span className="mr-1 mobile:hidden">
          Task {formatNumber((context.start ?? 0) + at + 1)}/{formatNumber(context.total ?? context.names.length)} {context.params ? FROM[context.from].within : 'đang hiện'}
        </span>
      )}
      <Button size="touch" className="px-2.5" disabled={off(-1)} onClick={() => void go(-1)}>
        <ChevronLeft className="size-4" aria-hidden />
        Trước
      </Button>
      <Button size="touch" className="px-2.5" disabled={off(1)} onClick={() => void go(1)}>
        Sau
        <ChevronRight className="size-4" aria-hidden />
      </Button>
    </span>
  )
}

/** Past its deadline while someone still has to work on it, as the task's sheet tells it. */
const isLate = (task: DesignTaskFields): boolean =>
  task.deadline !== null && (['todo', 'in_progress', 'submitted', 'returned'].includes(task.status) || Boolean(task.fix_requested)) && parseServerDatetime(task.deadline) < new Date()

function TaskBody({
  data,
  rights,
  options,
  context,
  writtenRef,
  unsentRef,
  message,
  onSay,
  onQuiet,
  reload,
  onOpen,
}: {
  data: SheetData
  rights: Rights
  options: DesignBoardOptions | null
  context: ListContext | null
  writtenRef: RefObject<boolean>
  unsentRef: RefObject<boolean>
  message: TaskMessage | null
  onSay: (text: string, buttons?: TaskMessage['buttons']) => void
  onQuiet: () => void
  reload: () => void
  onOpen: (task: string, context?: ListContext | null) => void
}) {
  const { task } = data
  const [query] = useSearchParams()
  const asked = query.get('step')
  const [creating, setCreating] = useState<TaskPrefill | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const nextReview = useNextReview()
  const removePin = useRemoveDesignPin()
  const images = useFreshFiles()
  const [refusal, setRefusal] = useState<string | null>(null)
  /** The task as it was when its result went: the form comes back only with what the server says after that. */
  const [sent, setSent] = useState<SheetData | null>(null)
  const [noteSlot, setNoteSlot] = useState<HTMLElement | null>(null)
  const [buttonSlot, setButtonSlot] = useState<HTMLElement | null>(null)
  const takeRef = useRef<((files: File[]) => void) | null>(null)
  const legacy = Boolean(task.is_legacy)

  const done = (text: string, decided = false, takeBack?: () => void) => {
    const undo = takeBack ? [{ label: 'Hoàn tác', onClick: takeBack }] : []
    onSay(text, undo)
    reload()
    if (!decided || !rights.decide) return
    // The next one to decide is offered once it is known; without it the message stands as it is.
    void nextReview(context, task.name).then(
      (next) => (next ? onSay(text, [...undo, { label: 'Task tiếp', onClick: () => onOpen(next, context) }]) : undefined),
      () => undefined,
    )
  }
  const { bar, states, step, busy, failure, dropped, review, drop, back, done: stepDone, press, editable, changePriority, copyLink } = useTaskActions({
    data,
    decide: query.get('decide') === '1',
    opening: asked !== null && STEPS.includes(asked) ? (asked as OpenStep) : null,
    options,
    move,
    reviewer: rights.decide,
    claimVia: claimEntry,
    submitHere: (files) => takeRef.current?.(files),
    onCreateFrom: setCreating,
    onDone: done,
    onSay,
  })
  // A step that closes takes what was typed in it along; one opened by dropped files holds them from the start.
  useEffect(() => {
    writtenRef.current = step !== null && dropped !== null
  }, [step, dropped, writtenRef])
  // A move refused was asked for on a task that has changed since: the page reads what it is now.
  const latestReload = useRef(reload)
  useEffect(() => {
    latestReload.current = reload
  })
  useEffect(() => {
    if (failure) latestReload.current()
  }, [failure])

  const names = peopleNames(data)
  const nameOf: NameOf = (user) => (user ? names.get(user) || options?.designers.find((entry) => entry.name === user)?.full_name || user : '—')
  const sending = data.actions.submit.allowed && options !== null && sent !== data
  // Just after the result went, that move is over.
  const entries = BUTTONS.filter((entry) => states[entry.key] && !(entry.key === 'submit' && sent === data))
  const fresh = sending ? images.fresh : []
  const stores = options?.stores ?? NO_OPTIONS.stores
  const category = [...(options?.categories ?? []), ...(options?.order_categories ?? [])].find((entry) => entry.name === task.category)
  const title = taskTitle({ theme: task.theme, sku: task.sku, category_name: category?.category_name ?? '' })
  const canPin = data.actions.return.allowed
  const taken = (text: string) => {
    onSay(text)
    reload()
  }
  const mainMove = entries.some((entry) => entry.variant === 'primary' && states[entry.key]?.allowed)
  const handedIn = workStatusOf(task) === 'submitted' || workStatusOf(task) === 'done'
  const reviewed = task.status === 'done' && rights.board && (data.actions.annotate.allowed || workStatusOf(task) === 'done')
  const round = data.rounds.at(-1)
  const form = sending ? (
    <SubmitPanel
      data={data}
      options={options}
      pinned={pinnedRound(data.rounds, (round?.round_no ?? 0) + 1)}
      images={{
        ...images,
        setFiles: (files) => {
          setRefusal(null)
          images.setFiles(files)
        },
      }}
      refusal={refusal}
      slots={{ note: noteSlot, button: buttonSlot }}
      next={nextText(data, nameOf)}
      quiet={step !== null || creating !== null}
      focused={asked === 'submit'}
      unsentRef={unsentRef}
      takeRef={takeRef}
      move={move}
      onDone={(text) => {
        setSent(data)
        setRefusal(null)
        images.setFiles([])
        done(text)
      }}
      onFail={(error) => {
        setRefusal(errorText(error))
        reload()
      }}
    />
  ) : undefined

  return (
    <>
      <header className="mb-4 flex items-start justify-between gap-4">
        <div className="grid min-w-0 gap-2">
          <h1 style={{ fontSize: 'var(--vet-text-h1)' }} className="m-0 font-semibold leading-tight tracking-tight [overflow-wrap:anywhere]">
            {title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-muted">
            <StatusTag task={task} />
            {/* Said once: a high priority by its field, Lark by its notice. */}
            {task.priority === 2 ? <PriorityChip priority={task.priority} /> : null}
            <DueSoonBadge task={task} />
            <KindTag task={task} stores={stores} />
            <SheetSales task={task} reviewed={reviewed} />
            <span>Từ {isOrderTask(task) ? 'Fulfillment' : nameOf(task.requested_by)}</span>
            <span className="font-mono text-[12.5px]">{task.name}</span>
          </div>
        </div>
        {task.deadline ? (
          <div className="shrink-0 text-right">
            <div className="text-[12.5px] text-muted">Hạn</div>
            <Due big task={{ ...task, due_soon: Boolean(task.due_soon), overdue: isLate(task), rounds_count: data.rounds.length }} />
          </div>
        ) : null}
      </header>
      <div className="mb-4 grid gap-3 empty:hidden">
        {legacy ? (
          <Notice
            tone="info"
            title={data.actions.annotate.allowed ? 'Task nhập từ Lark chỉ để xem. Riêng phần đánh giá vẫn cập nhật được.' : 'Task nhập từ Lark chỉ để xem.'}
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
        {task.status === 'void' ? <Notice tone="warn" title={`${data.events.some((event) => event.event === 'withdrawn') ? 'Đã rút yêu cầu' : 'Đã huỷ task'}: ${task.void_reason ?? ''}`} /> : null}
      </div>
      <SheetDrop drop={drop} />

      <div className="mb-4 grid grid-cols-1 items-start gap-4 min-[821px]:max-[1180px]:grid-cols-[270px_minmax(0,1fr)] wide:max-[1760px]:grid-cols-[288px_minmax(0,1fr)_288px] min-[1760px]:grid-cols-[320px_minmax(0,1fr)_320px]">
        <BriefPanel data={data} options={options} nameOf={nameOf} onPriority={changePriority} onSay={onSay} />
        <WorkPanel data={data} nameOf={nameOf} review={review} comparable={!step} onPinned={taken} active={active} setActive={setActive} fresh={fresh} submit={form}>
          <LarkFilesBlock groups={data.lark_files} />
          {reviewed ? <ResultBlock data={data} onEdit={editable} /> : null}
          <RelatedBlock data={data} onOpenTask={(name) => onOpen(name)} />
        </WorkPanel>
        <Panel title="Góp ý và lịch sử" className="mid:col-span-full">
          <div className="grid gap-4 p-4">
            <Timeline
              comments={data.comments}
              events={data.events}
              rounds={data.rounds}
              nameOf={nameOf}
              active={active}
              setActive={setActive}
              removing={removePin.busy}
              onRemovePin={
                canPin
                  ? (pin) =>
                      void removePin.run({ task: task.name, pin: pin.name }).then(
                        () => taken('Đã xoá ghim'),
                        (error: UiError) => onSay(errorText(error)),
                      )
                  : undefined
              }
            />
            {legacy || !rights.board ? null : <CommentForm quiet label="Viết trả lời" task={task.name} onAdded={taken} />}
          </div>
        </Panel>
      </div>

      <SubmitBar note={legacy ? null : sending ? <span ref={setNoteSlot} /> : nextText(data, nameOf)} over={<TaskToast message={message} onClose={onQuiet} />}>
        {failure ? (
          <div className="w-full">
            <ErrorNotice error={failure} />
          </div>
        ) : null}
        {/* The form is gone with the move it was for: its refusal still has to be read. */}
        {refusal && !sending ? (
          <div className="w-full">
            <Notice tone="danger" title={refusal} />
          </div>
        ) : null}
        <ActionBar tail={sending ? <span ref={setButtonSlot} className="contents" /> : null} foot={workStatusOf(task)} barRef={bar} entries={entries} states={states} busy={busy || !options} onPress={press} onCopyLink={copyLink} />
        {rights.work && handedIn ? <NextWork key={workStatusOf(task)} task={task.name} main={!mainMove} onOpen={onOpen} /> : null}
      </SubmitBar>
      {step && options ? <StepDialog key={step} about={title} writtenRef={writtenRef} step={step} data={data} options={options} nameOf={nameOf} move={move} dropped={dropped} onBack={back} onDone={stepDone} onCreateFrom={setCreating} /> : null}
      <CreateTaskDialog
        open={creating !== null}
        options={options}
        prefill={creating}
        onClose={() => setCreating(null)}
        onCreated={(created) => {
          setCreating(null)
          onSay(`Đã tạo task ${created.sku}`, [{ label: 'Mở task', onClick: () => onOpen(created.task) }])
          reload()
        }}
        onOpenTask={(name) => {
          setCreating(null)
          onOpen(name)
        }}
      />
    </>
  )
}

/** What comes next on this task, for the person who reads it. */
function nextText({ task, actions, order, events }: SheetData, nameOf: NameOf): string {
  const isOrder = isOrderTask(task)
  if (task.status === 'void') return 'Task đã huỷ.'
  if (task.status === 'paused') return 'Task đang tạm ngưng.'
  if (actions.claim.allowed) return isOrder ? 'Nhận việc để xem yêu cầu và bắt đầu.' : 'Nhận việc để bắt đầu.'
  if (actions.submit.allowed) return isOrder ? 'Gửi xong, Print file vào thẳng đơn. Không cần ai duyệt.' : 'Gửi xong, người yêu cầu sẽ duyệt.'
  if (task.status === 'submitted') return actions.approve.allowed ? 'Kết quả đã gửi, đang chờ bạn duyệt.' : 'Đang chờ người yêu cầu duyệt.'
  if (workStatusOf(task) === 'done') {
    if (!isOrder) return 'Task đã xong.'
    // The file may also have been sent as a link, or left beside one the order had already.
    const delivered = events.findLast((event) => ['file_taken_in', 'file_kept', 'file_linked'].includes(event.event))
    return `${delivered?.event === 'file_taken_in' ? `File đã vào đơn${order?.order ? ` ${order.order}` : ''}.` : 'Task đã xong.'} Fulfillment có thể xin sửa.`
  }
  return task.designer ? `${nameOf(task.designer)} đang làm.` : 'Việc này chờ Lead giao.'
}

/** "Mở việc tiếp theo": the task the queue says to do next, read when this one was handed in; nothing when there is none. */
function NextWork({ task, main, onOpen }: { task: string; main: boolean; onOpen: (task: string) => void }) {
  const read = useNextWork()
  const [next, setNext] = useState<string | null>(null)
  useEffect(() => {
    let here = true
    read().then(
      (found) => (here ? setNext(found && found.name !== task ? found.name : null) : undefined),
      () => undefined,
    )
    return () => {
      here = false
    }
  }, [read, task])
  return next ? (
    <Button size="lg" variant={main ? 'primary' : 'secondary'} className="mobile:flex-auto" onClick={() => onOpen(next)}>
      Mở việc tiếp theo
    </Button>
  ) : null
}

/** The page before its task: the same three cards, so nothing moves when it comes. */
function TaskSkeleton(): ReactNode {
  return (
    <div role="status" aria-label="Đang tải task">
      <Skeleton className="mb-2 h-7 w-2/5" />
      <Skeleton className="mb-4 h-6 w-1/3" />
      <div className="grid grid-cols-1 items-start gap-4 min-[821px]:max-[1180px]:grid-cols-[270px_minmax(0,1fr)] wide:max-[1760px]:grid-cols-[288px_minmax(0,1fr)_288px] min-[1760px]:grid-cols-[320px_minmax(0,1fr)_320px]">
        {['h-[420px]', 'h-[433px]', 'h-[420px] mid:col-span-full'].map((height) => (
          <Skeleton key={height} className={cn('rounded-card', height)} />
        ))}
      </div>
    </div>
  )
}
