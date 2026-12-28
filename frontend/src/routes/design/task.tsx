import { ArrowLeft, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ErrorNotice, formatNumber, hasFeature, LoadingRows, NotFound, Notice, OfflineNotice, parseServerDatetime, QueryState, Skeleton, useBoot, useSession, type UiError } from '@vet/ui'
import { SheetDrop } from '../../components/design-sheet-drop'
import { CommentForm } from '../../components/design-task-comments'
import { downloadLink, fileName, roundPictures } from '../../components/design-round-images'
import { pinnedRound, usePinning } from '../../components/design-round-pins'
import type { NameOf } from '../../components/design-task-decide-dialogs'
import { CreateTaskDialog, type TaskPrefill } from '../../components/design-task-dialogs'
import { LarkFilesBlock } from '../../components/design-task-lark-files'
import { ActionBar, FOOT_BUTTON } from '../../components/task/action-bar'
import { BUTTONS, wordsOf, type OpenStep } from '../../components/task/actions'
import { SheetSales } from '../../components/task/banners'
import { peopleNames } from '../../components/task/brief'
import { BriefPanel } from '../../components/task/brief-panel'
import { DecidePanel, pinnedReason } from '../../components/task/decide-panel'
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
import { WorkStage } from '../../components/task/version-stage'
import { Due, KindTag, StatusTag } from '../../components/task-tags'
import { claimEntry, DESIGN_BOARD_METHOD, DESIGN_BOARD_PATH, DESIGN_FEATURE, DESIGN_PRIORITY_LABEL, isOrderTask, type MoveRunner, useDesignBoardOptions, skuLabel, useDesignTask, designTaskPath } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { useNextWork } from '../../lib/design-queue-api'
import { shortDue } from '../../lib/due'
import { holdStep, LateSendSlot, useLateAnswered, useLateStep } from '../../lib/late-send'
import { mayStep, readListContext, useStepTask, type ListContext } from '../../lib/list-context'
import { taskTitle, WORK_STATUS_LABEL, workStatusOf } from '../../lib/task-look'
import { boardKey } from './board-keys'
import type { DesignBoardOptions, DesignTaskFields, DesignTaskRound, DesignTaskSheet as SheetData } from '../../types/design-board'

const QUEUE_PATH = '/design/queue'
const FROM: Record<ListContext['from'], { back: string }> = {
  queue: { back: 'Việc thiết kế' },
  requests: { back: 'Yêu cầu thiết kế' },
  board: { back: 'Bảng thiết kế' },
  team: { back: 'Tải việc của nhóm' },
  library: { back: 'Thư viện thiết kế' },
}
/** The state of a task whose decision has no answer yet. */
const DOING = { approve: 'Đang duyệt', return: 'Đang trả sửa' } as const
const STEPS: readonly string[] = ['pause', 'claim'] satisfies OpenStep[]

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
  /** A step on this task was answered, and what is on the page is from before it. */
  const [settling, setSettling] = useState(false)
  useLateAnswered((tasks) => {
    if (!tasks.includes(name)) return
    setSettling(true)
    void Promise.resolve(sheet.refetch?.()).finally(() => setSettling(false))
  })
  const read = useDesignBoardOptions(board)
  const options = board ? read.data : NO_OPTIONS
  const page = useRef<HTMLDivElement>(null)
  /** Something in the open step was changed. */
  const writtenRef = useRef(false)
  /** The next version was begun and not sent. */
  const unsentRef = useRef(false)
  const guard = useLeaveGuard(() => writtenRef.current || unsentRef.current || [...(page.current?.querySelectorAll('textarea:not([data-held])') ?? [])].some((field) => (field as HTMLTextAreaElement).value.trim() !== ''))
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
              settling={settling}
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

/** "Việc 3/12", and the tasks before and after it in the list the task was opened from; K and J do the same, as on the board. */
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
        <span className="mr-0.5 tabular-nums">
          Việc {formatNumber((context.start ?? 0) + at + 1)}/{formatNumber(context.total ?? context.names.length)}
        </span>
      )}
      <Button size="icon" className="h-[30px] w-[38px] mobile:size-11" aria-label="Việc trước" title="Phím K" disabled={off(-1)} onClick={() => void go(-1)}>
        <ChevronLeft className="size-4" aria-hidden />
      </Button>
      <Button size="icon" className="h-[30px] w-[38px] mobile:size-11" aria-label="Việc sau" title="Phím J" disabled={off(1)} onClick={() => void go(1)}>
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
  settling,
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
  /** The answer to a decision is in, and the task is being read again. */
  settling: boolean
  writtenRef: RefObject<boolean>
  unsentRef: RefObject<boolean>
  message: TaskMessage | null
  onSay: (text: string, buttons?: TaskMessage['buttons']) => void
  onQuiet: () => void
  reload: () => void
  onOpen: (task: string, context?: ListContext | null) => void
}) {
  const { task } = data
  const { user } = useSession()
  const mine = task.designer !== null && task.designer === user
  const [query] = useSearchParams()
  const asked = query.get('step')
  const [creating, setCreating] = useState<TaskPrefill | null>(null)
  const images = useFreshFiles()
  const mockups = useFreshFiles()
  const [refusal, setRefusal] = useState<string | null>(null)
  /** The task as it was when its result went: the form comes back only with what the server says after that. */
  const [sent, setSent] = useState<SheetData | null>(null)
  const [zoneSlot, setZoneSlot] = useState<HTMLElement | null>(null)
  const [noteSlot, setNoteSlot] = useState<HTMLElement | null>(null)
  const [buttonSlot, setButtonSlot] = useState<HTMLElement | null>(null)
  const takeRef = useRef<((files: File[]) => void) | null>(null)
  const sendingRef = useRef(false)
  const legacy = Boolean(task.is_legacy)
  // What the picked files are for: this round, of this person. Another one takes none of them, not even once the task is
  // back with the same person. While a hand-in is on its way the new round may be the one it makes, so its answer comes first.
  const [turn, setTurn] = useState({ round: data.rounds.length, designer: task.designer })
  /** The notes marked as fixed for this turn. */
  const [marked, setMarked] = useState<{ turn: typeof turn; names: string[] } | null>(null)
  const latestTurn = useRef<() => void>(() => undefined)
  useEffect(() => {
    latestTurn.current = () => {
      if (sendingRef.current || (turn.round === data.rounds.length && turn.designer === task.designer)) return
      setTurn({ round: data.rounds.length, designer: task.designer })
      if (!images.files.length && !mockups.files.length) return
      images.setFiles([])
      mockups.setFiles([])
      onSay(`Đã bỏ file vừa chọn vì task ${turn.designer === task.designer ? 'đã có lần gửi mới' : 'đã đổi người giữ'}.`)
    }
  })
  useEffect(() => latestTurn.current())

  const done = (text: string, takeBack?: () => void) => {
    onSay(text, takeBack ? [{ label: 'Hoàn tác', onClick: takeBack }] : [])
    reload()
  }

  // The decision: what the page holds to say of the work, and the step it makes, which goes out a while after the press.
  const last = data.rounds.at(-1)
  const deciding = task.status === 'submitted' && last !== undefined && (data.actions.approve.allowed || data.actions.return.allowed)
  const late = useLateStep(task.name)
  const lateKind = late?.kind === 'approve' || late?.kind === 'return' ? late.kind : null
  const pinning = usePinning({ task: task.name, round: last, onChanged: reload, onRefused: onSay })
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const pressing = useRef(false)
  const decide = async (kind: 'approve' | 'return') => {
    if (!last || late || settling || pressing.current) return
    pressing.current = true
    try {
      // A spot begun with no words says nothing to the one who approves; whoever sends the work back has to finish it.
      if (kind === 'approve' && !pinning.words.trim()) pinning.drop()
      const pins = await pinning.finish()
      if (!pins) return
      const held = pins.filter((pin) => (last.result_files ?? '').split('\n').includes(pin.file_url)).length
      if (kind === 'return' && !held && !note.trim()) {
        setMissing(true)
        noteRef.current?.focus()
        return
      }
      const seen = { task: task.name, seen_round: last.round_no, seen_edits: last.edits }
      onQuiet()
      holdStep({
        kind,
        members: [
          {
            task: task.name,
            name: skuLabel(task.sku),
            method: kind === 'approve' ? DESIGN_BOARD_METHOD.approve : DESIGN_BOARD_METHOD.return,
            args: kind === 'approve' ? seen : { ...seen, reason: note.trim() || pinnedReason(held) },
          },
        ],
        review: rights.board ? { context } : undefined,
      })
    } finally {
      pressing.current = false
    }
  }
  const { bar, states, step, busy, failure, dropped, review, drop, back, done: stepDone, press, editable, copyLink } = useTaskActions({
    data,
    opening: asked !== null && STEPS.includes(asked) ? (asked as OpenStep) : null,
    options,
    move,
    onDecide: deciding && !late && !settling ? (kind) => void decide(kind) : undefined,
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
  const holding = `${mine ? 'Bạn' : nameOf(task.designer)} ${workStatusOf(task) === 'done' ? 'đã làm' : 'đang giữ'}`
  const holder = task.status === 'void' ? null : task.designer ? holding : 'Chưa có người làm'
  const words = wordsOf(data, mine)
  const requester = task.requested_by ? nameOf(task.requested_by) : 'người yêu cầu'
  const sending = data.actions.submit.allowed && options !== null && sent !== data
  // Just after the result went, that move is over.
  const entries = BUTTONS.filter((entry) => states[entry.key] && !(entry.key === 'submit' && sent === data))
  const fresh = sending ? images.fresh : []
  const stores = options?.stores ?? NO_OPTIONS.stores
  const category = [...(options?.categories ?? []), ...(options?.order_categories ?? [])].find((entry) => entry.name === task.category)
  const title = taskTitle({ theme: task.theme, sku: task.sku, category_name: category?.category_name ?? '' })
  const asker = isOrderTask(task) ? 'Fulfillment' : task.requested_by && task.requested_by !== user ? nameOf(task.requested_by) : null
  // The two people of a task write to each other; anybody else writes to who works on it.
  const writesTo = task.designer && !mine ? nameOf(task.designer) : asker
  const taken = (text: string) => {
    onSay(text)
    reload()
  }
  // What was just marked or removed shows before the task is read again.
  const shown = deciding ? { ...data, rounds: data.rounds.map((round) => (round === last ? { ...round, pins: [...pinning.pins] } : round)) } : data
  const mainMove = entries.some((entry) => entry.variant === 'primary' && states[entry.key]?.allowed)
  const handedIn = workStatusOf(task) === 'submitted' || workStatusOf(task) === 'done'
  const reviewed = task.status === 'done' && rights.board && (data.actions.annotate.allowed || workStatusOf(task) === 'done')
  const round = data.rounds.at(-1)
  const pinned = isOrderTask(task) ? undefined : pinnedRound(data.rounds, (round?.round_no ?? 0) + 1)
  const ticks = marked?.turn === turn ? marked.names : (pinned?.pins ?? []).filter((pin) => pin.resolved_at).map((pin) => pin.name)
  const form = sending ? (
    <SubmitPanel
      key={`${turn.round} ${turn.designer}`}
      data={data}
      options={options}
      pinned={pinned}
      ticks={ticks}
      images={{
        ...images,
        setFiles: (files) => {
          setRefusal(null)
          images.setFiles(files)
        },
      }}
      mockups={{
        ...mockups,
        setFiles: (files) => {
          setRefusal(null)
          mockups.setFiles(files)
        },
      }}
      refusal={refusal}
      slots={{ zone: zoneSlot, note: noteSlot, button: buttonSlot }}
      next={isOrderTask(task) ? (data.order?.waits_for_approval ? 'Gửi xong file chờ Fulfillment duyệt.' : 'Gửi xong là file vào thẳng đơn, không ai duyệt lại.') : `Gửi xong ${requester} sẽ duyệt.`}
      quiet={step !== null || creating !== null}
      focused={asked === 'submit'}
      unsentRef={unsentRef}
      takeRef={takeRef}
      sendingRef={sendingRef}
      action={words.submit ?? 'Gửi duyệt'}
      noteTo={isOrderTask(task) ? 'Fulfillment' : requester}
      move={move}
      onDone={(text) => {
        setSent(data)
        setRefusal(null)
        images.setFiles([])
        mockups.setFiles([])
        done(text)
      }}
      onFail={(error) => {
        setRefusal(errorText(error))
        reload()
      }}
      onSay={onSay}
    />
  ) : undefined

  return (
    <>
      <header className="mb-3.5 mt-0.5 flex items-start justify-between gap-4 mobile:gap-3">
        <div className="min-w-0">
          <h1 className="m-0 text-[26px] font-bold leading-tight tracking-[-0.015em] [overflow-wrap:anywhere] mobile:text-[22px]">{title}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-muted">
            <StatusTag task={task} labels={lateKind ? { ...WORK_STATUS_LABEL, submitted: DOING[lateKind] } : undefined} />
            {task.priority > 0 ? <b className={cn('font-semibold', task.priority > 1 ? 'text-danger-strong' : 'text-fg')}>Ưu tiên {DESIGN_PRIORITY_LABEL[task.priority].toLowerCase()}</b> : null}
            <KindTag task={task} stores={stores} />
            <SheetSales task={task} reviewed={reviewed} />
            {holder ? <span>{holder}</span> : null}
          </div>
        </div>
        {task.deadline ? (
          <div className="shrink-0 text-right">
            <span className="sr-only">Hạn </span>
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
        {task.status === 'void' ? <Notice tone="warn" title={`${data.events.some((event) => event.event === 'withdrawn') ? 'Đã rút yêu cầu' : 'Đã huỷ task'}: ${task.void_reason ?? ''}`} /> : null}
      </div>
      <SheetDrop drop={drop} />

      <div className={BODY}>
        <WorkStage
          data={shown}
          nameOf={nameOf}
          mine={mine}
          review={review}
          pinning={deciding && data.actions.return.allowed && !late && !settling ? pinning : undefined}
          decision={
            deciding && last && data.actions.return.allowed
              ? (marks) => (
                  <DecidePanel
                    round={shown.rounds.at(-1)!}
                    pinning={pinning}
                    marks={marks}
                    note={note}
                    onNote={(text) => {
                      setNote(text)
                      setMissing(false)
                    }}
                    noteRef={noteRef}
                    missing={missing && !pinning.pins.length && !pinning.draft}
                    held={late !== null || settling}
                  />
                )
              : undefined
          }
          toAfter={query.get('decide') === '1'}
          ticks={sending && pinned ? { fixed: ticks, setFixed: (names) => setMarked({ turn, names }) } : undefined}
          fresh={fresh}
          zoneRef={sending ? setZoneSlot : undefined}
          start={mine && task.status === 'todo' && data.actions.claim.allowed ? { busy: busy || !options, onStart: () => press('claim') } : undefined}
        >
          {form}
          <LarkFilesBlock groups={data.lark_files} />
          {reviewed ? <ResultBlock data={data} onEdit={editable} /> : null}
          <RelatedBlock data={data} onOpenTask={(name) => onOpen(name)} />
        </WorkStage>
        <div className="min-w-0 rounded-card border border-line bg-surface">
          <BriefPanel data={data} options={options} requester={task.requested_by ? nameOf(task.requested_by) : null} />
          <Panel title="Trao đổi">
            {legacy || !rights.board ? null : (
              <div className="mb-3">
                <CommentForm to={writesTo ? `Viết cho ${writesTo}` : 'Viết lời nhắn'} task={task.name} onAdded={taken} />
              </div>
            )}
            <Timeline comments={data.comments} events={data.events} rounds={data.rounds} nameOf={nameOf} />
          </Panel>
        </div>
      </div>

      <SubmitBar note={legacy ? null : sending ? <span ref={setNoteSlot} /> : footText(data, { mine, requester, holder: nameOf(task.designer), marked: deciding ? pinning.pins.length : 0, late: lateKind })} over={
          <>
            <LateSendSlot />
            <TaskToast message={message} onClose={onQuiet} />
          </>
        }>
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
        <ActionBar tail={sending ? <span ref={setButtonSlot} className="contents" /> : null} status={workStatusOf(task)} barRef={bar} entries={entries} states={states} words={words} unheld={!task.designer} main={deciding && pinning.pins.length && states.return ? 'return' : undefined} busy={busy || !options || late !== null || settling} onPress={press} onCopyLink={rights.board ? copyLink : undefined} />
        {workStatusOf(task) === 'done' && round ? <DownloadButton round={round} /> : null}
        {rights.work && handedIn ? <NextWork key={workStatusOf(task)} task={task.name} main={!mainMove} more={mine} onOpen={onOpen} /> : null}
      </SubmitBar>
      {step && options ? <StepDialog key={step} about={title} writtenRef={writtenRef} step={step} data={data} options={options} move={move} dropped={dropped} onBack={back} onDone={stepDone} onCreateFrom={setCreating} /> : null}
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

/** Where the task stands, for the person who reads it: whose move it is, or why it waits. */
function footText({ task, actions, order, events, rounds }: SheetData, { mine, requester, holder, marked, late }: { mine: boolean; requester: string; holder: string; /** The spots the reader marked. */ marked: number; /** The decision made and not answered yet. */ late: 'approve' | 'return' | null }): string {
  if (task.status === 'void') return 'Task đã huỷ.'
  if (task.status === 'paused') {
    const why = events.findLast((event) => event.event === 'paused')?.note
    return why ? `Đang tạm ngưng: ${why}` : 'Đang tạm ngưng.'
  }
  const status = workStatusOf(task)
  if (late) return `${DOING[late]} V${rounds.length}.`
  if (status === 'submitted') {
    // Who may decide reads that it is up to them, also for a task of their own.
    if (actions.approve.allowed || actions.return.allowed) {
      if (marked) return `Trả lại ${mine ? '' : `${holder} `}với ${formatNumber(marked)} chỗ cần sửa.`
      return mine ? 'Task của chính bạn đang chờ bạn quyết.' : `${holder} đang chờ bạn quyết.`
    }
    return mine ? `Đã gửi, đang chờ ${requester} duyệt.` : `Đang chờ ${requester} duyệt.`
  }
  if (status === 'done') {
    // The file may also wait for Fulfillment, have been sent as a link, or be left beside one the order had already.
    const delivered = events.findLast((event) => ['file_taken_in', 'file_waits', 'file_kept', 'file_linked'].includes(event.event))
    const points = task.points === null ? '' : `, ${formatNumber(task.points)} điểm`
    if (delivered?.event === 'file_taken_in') return `File đã vào đơn${order?.order ? ` ${order.order}` : ''}${points}.`
    if (delivered?.event === 'file_waits') return `Đã gửi file, chờ Fulfillment duyệt${points}.`
    return `Đã xong${task.done_at ? ` ${shortDue(task.done_at)}` : ''}${points}.`
  }
  if (!task.designer) return isOrderTask(task) || actions.claim.allowed ? 'Chưa có người nhận.' : actions.assign.allowed ? 'Chưa có người làm.' : 'Việc này chờ Creative Lead giao người.'
  if (mine) return status === 'todo' ? 'Chưa bắt đầu.' : 'Bạn đang giữ việc này.'
  return `${holder} đang giữ việc này${Object.values(actions).some((action) => action?.allowed) ? '' : ', bạn chỉ xem'}.`
}

/** "Tải file" of what was handed in. Several stand in a menu: a browser drops all but one of the downloads a page starts at once. */
function DownloadButton({ round }: { round: DesignTaskRound }) {
  const files = roundPictures(round)
  const [only] = files
  if (!only) return null
  const face = (
    <>
      <Download className="size-4" aria-hidden />
      Tải file
    </>
  )
  if (files.length === 1)
    return (
      <Button size="lg" className={FOOT_BUTTON} asChild>
        <a {...downloadLink(only.url)}>{face}</a>
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="lg" className={FOOT_BUTTON}>
          {face}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="max-w-[min(340px,calc(100vw-24px))]">
        {files.map((file) => (
          <DropdownMenuItem key={file.url} asChild>
            <a {...downloadLink(file.url)}>
              <span className="truncate">{file.name ?? fileName(file.url)}</span>
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * "Việc tiếp theo": the task the queue says to do next, read when this one was handed in. With none, `more` offers the
 * person the tasks that wait for somebody.
 */
function NextWork({ task, main, more, onOpen }: { task: string; main: boolean; more: boolean; onOpen: (task: string) => void }) {
  const read = useNextWork()
  const [next, setNext] = useState<string | null | undefined>(undefined)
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
  const variant = main ? 'primary' : 'secondary'
  if (next)
    return (
      <Button size="lg" variant={variant} className={FOOT_BUTTON} onClick={() => onOpen(next)}>
        Việc tiếp theo
      </Button>
    )
  return next === null && more ? (
    <Button size="lg" variant={variant} className={FOOT_BUTTON} asChild>
      <Link to="/design/requests">Xem yêu cầu đang chờ</Link>
    </Button>
  ) : null
}

/** The stage beside what there is to know of the task; under it where there is no room. */
const BODY = 'mb-4 grid grid-cols-[minmax(0,1fr)_312px] items-start gap-4 min-[1600px]:grid-cols-[minmax(0,1fr)_372px] mid:grid-cols-[minmax(0,1fr)]'

/** The page before its task: the same two cards, so nothing moves when it comes. */
function TaskSkeleton(): ReactNode {
  return (
    <div role="status" aria-label="Đang tải task">
      <Skeleton className="mb-2 h-8 w-2/5" />
      <Skeleton className="mb-3.5 h-6 w-1/3" />
      <div className={BODY}>
        {['h-[480px]', 'h-[480px]'].map((height, index) => (
          <Skeleton key={index} className={cn('rounded-card', height)} />
        ))}
      </div>
    </div>
  )
}
