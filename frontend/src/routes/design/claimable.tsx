import { Inbox } from 'lucide-react'
import { createSerializer, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import {
  Button,
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  ErrorNotice,
  formatNumber,
  hasFeature,
  LoadingRows,
  NotFound,
  OfflineNotice,
  PageHeader,
  QueryState,
  SCREEN_GAP_MS,
  Skeleton,
  useBoot,
  useSession,
  type UiError,
} from '@vet/ui'
import { OrderClaimStep } from '../../components/design-task-dialogs'
import { briefShapeText } from '../../components/task/order-facts'
import { KindTag } from '../../components/task-tags'
import { TilePicture } from '../../components/task-tile'
import { TimeAxis } from '../../components/time-axis'
import { ToastBar, type BarToast } from '../../components/toast-bar'
import { FilterChips, ListEnd, ListSearch } from '../../components/work-list'
import { claimEntry, claimWithUndo, DESIGN_BOARD_METHOD, DESIGN_FEATURE, designTaskPath, type MoveRunner, type UndoMove, useClaimDesignTask, useDesignBoardOptions, useOptimisticMove, useUnclaimDesignTask } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { useClaimableRows, useQueueSummary } from '../../lib/design-queue-api'
import { DESIGN_REQUEST_PARAM, useDesignRequestWork } from '../../lib/design-request-api'
import { dueGroup, dueNote, isDueSoon, shortDue, useMinute } from '../../lib/due'
import { useReadNow, type ListContext } from '../../lib/list-context'
import { matches, searchWords, storeLabel, taskTitle } from '../../lib/task-look'
import type { DesignStoreOption, DesignTaskRow, DesignTaskSheet } from '../../types/design-board'

const LABEL = 'Yêu cầu thiết kế'
const OLD_PATH = '/design/requests/old'
const COLUMNS = 'grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3'
/** How long a card stays once someone else has the task, or once its claim was taken back and the list is read again. */
const LINGER_MS = 4000

const KINDS = ['all', 'order', 'video'] as const
const KIND_LABEL: Record<(typeof KINDS)[number], string> = { all: 'Tất cả', order: 'Trả đơn', video: 'Video' }
const URL_STATE = {
  kind: parseAsStringLiteral(KINDS).withDefault('all'),
  q: parseAsString.withDefault(''),
}
const addressOf = createSerializer(URL_STATE)
const NO_STORES: DesignStoreOption[] = []

export function DesignClaimable() {
  const boot = useBoot()
  const { search } = useLocation()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  if (!hasFeature(boot.data, DESIGN_FEATURE.work)) return <NotFound />
  // The link of a design request, sent while this address was the list of those.
  if (new URLSearchParams(search).has(DESIGN_REQUEST_PARAM)) return <Navigate replace to={OLD_PATH + search} />
  return <ClaimableScreen />
}

/** What became of a task while its card is on the screen: claimed by the reader, taken by someone else, or given back. */
type Fate = { how: 'mine' } | { how: 'lost'; by: string | null } | { how: 'back' }
type Held = { row: DesignTaskRow; fate: Fate }

/** The list with the cards that stay after their task left it, each in the place of its deadline. */
function withHeld(rows: readonly DesignTaskRow[], held: ReadonlyMap<string, Held>): DesignTaskRow[] {
  const all = [...rows]
  const there = new Set(rows.map((row) => row.name))
  for (const { row } of held.values()) {
    if (there.has(row.name)) continue
    const at = all.findIndex((other) => (other.deadline ?? '~') > (row.deadline ?? '~'))
    all.splice(at < 0 ? all.length : at, 0, row)
  }
  return all
}

const errorText = (error: UiError): string => error.detail || error.title

function ClaimableScreen() {
  const now = useMinute()
  const navigate = useNavigate()
  const { user } = useSession()
  const [url, setUrl] = useQueryStates(URL_STATE)
  const list = useClaimableRows()
  const summary = useQueueSummary()
  const options = useDesignBoardOptions()
  const stores = options.data?.stores ?? NO_STORES
  const read = useReadNow()
  const claim = useClaimDesignTask().run
  const unclaim = useUnclaimDesignTask().run
  // No board is on this screen, so a move only runs.
  const move = useOptimisticMove(null)
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map())
  const [toast, setToast] = useState<BarToast | null>(null)
  /** The order task whose claim asks for a category. */
  const [picking, setPicking] = useState<DesignTaskRow | null>(null)
  const [claiming, setClaiming] = useState<string | null>(null)
  // Set at once, before the button is drawn off: a second press in the same moment claims nothing.
  const running = useRef(false)

  const { reload: reloadSummary } = summary
  const { reload: reloadRows } = list
  const reload = () => {
    reloadSummary()
    reloadRows()
  }
  useDesignTaskChanged(reload, SCREEN_GAP_MS)

  const shown = withHeld(list.rows ?? [], held)
  const isFree = (row: DesignTaskRow) => ['back', undefined].includes(held.get(row.name)?.fate.how)
  const free = shown.filter(isFree)
  const waiting = list.complete ? free.length : list.total

  const say = (text: string, actions?: BarToast['actions']) => setToast((last) => ({ id: (last?.id ?? 0) + 1, text, actions }))
  const closeToast = useCallback((id: number) => setToast((current) => (current?.id === id ? null : current)), [])
  const hold = (row: DesignTaskRow, fate: Fate) => {
    const entry: Held = { row, fate }
    setHeld((was) => new Map(was).set(row.name, entry))
    if (fate.how === 'mine') return
    setTimeout(() => setHeld((was) => (was.get(row.name) === entry ? new Map([...was].filter(([name]) => name !== row.name)) : was)), LINGER_MS)
  }

  // What a task opened from here takes along: the way back to this very screen, and the tasks in the order of the axis.
  const context: ListContext = { from: 'requests', back: addressOf('/design/requests', url), names: shown.map((row) => row.name) }
  const open = (name: string) => void navigate(designTaskPath(name), { state: context })

  const claimed = (row: DesignTaskRow, undo?: UndoMove) => {
    hold(row, { how: 'mine' })
    say(`Bạn đã nhận “${taskTitle(row)}”.${row.deadline ? ` Hạn ${shortDue(row.deadline, now)}.` : ''}`, [
      ...(undo ? [{ label: 'Hoàn tác', run: () => void takeBack(row, undo) }] : []),
      { label: 'Mở việc', run: () => open(row.name) },
    ])
    reload()
  }
  const takeBack = async (row: DesignTaskRow, undo: UndoMove) => {
    setToast(null)
    try {
      await undo(move)
      hold(row, { how: 'back' })
      say(`Đã trả lại “${taskTitle(row)}”.`)
    } catch (error) {
      say(errorText(error as UiError))
    }
    reload()
  }

  /** After a refused claim: whether the task is with someone now, which the card and the toast then say. */
  const settled = async (row: DesignTaskRow, error: UiError): Promise<boolean> => {
    if (error.kind === 'offline' || error.kind === 'session') return false
    let by: string | null = null
    try {
      const { task } = await read<DesignTaskSheet>(DESIGN_BOARD_METHOD.task, { name: row.name })
      if (!task.designer) return false
      if (task.designer === user) {
        claimed(row)
        return true
      }
      by = task.designer_name ?? null
    } catch (failure) {
      const { kind } = failure as UiError
      if (kind === 'offline' || kind === 'session') return false
    }
    hold(row, { how: 'lost', by })
    const next = free.find((other) => other.name !== row.name)
    say(
      `${by ?? 'Người khác'} đã nhận “${taskTitle(row)}” trước bạn.${next ? ` Gấp nhất còn lại: ${taskTitle(next)}${next.deadline ? `, hạn ${shortDue(next.deadline, now)}` : ''}.` : ''}`,
      next && [{ label: 'Nhận việc này', run: () => void take(next) }],
    )
    reload()
    return true
  }

  const take = async (row: DesignTaskRow) => {
    const entry = claimEntry(row, options.data)
    if (entry.way === 'wait' || running.current) return
    if (entry.way === 'step') {
      setToast(null)
      setPicking(row)
      return
    }
    running.current = true
    setClaiming(row.name)
    try {
      const { undo } = await claimWithUndo({ task: row.name, sku: row.sku, seen: row.status, move, claim, unclaim, category: entry.category })
      claimed(row, undo)
    } catch (error) {
      if (!(await settled(row, error as UiError))) {
        say(errorText(error as UiError))
        reload()
      }
    } finally {
      running.current = false
      setClaiming(null)
    }
  }
  // The step says a refusal itself, but for a task someone else has by now: that closes it, and the card says who.
  const moveInStep: MoveRunner = async (task, to, run) => {
    try {
      return await move(task, to, run)
    } catch (error) {
      if (picking && (await settled(picking, error as UiError))) setPicking(null)
      throw error
    }
  }
  const stopPicking = () => {
    setPicking(null)
    reload()
  }

  const find = searchWords(url.q)
  const kept = find || url.kind !== 'all' ? (row: DesignTaskRow) => (url.kind === 'all' || row.work_type === url.kind) && (!find || matches(row, find)) : undefined
  const nothing = list.complete && !shown.length
  return (
    <div className="min-w-0">
      <div className="[&>div]:mb-1 [&>div]:items-center">
        <PageHeader title={LABEL} actions={<OldRequests />} />
      </div>
      <FirstSentence waiting={list.rows ? waiting : null} failed={Boolean(list.first.error || list.first.offline)} summary={summary.data} />
      {nothing ? (
        <p className="m-0 mt-5 rounded-card border border-line bg-surface px-4 py-12 text-center text-[16px] font-semibold">Không còn việc nào chờ nhận.</p>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <FilterChips
              label="Làm nổi loại việc"
              value={url.kind}
              chips={KINDS.map((key) => ({ key, label: KIND_LABEL[key], count: !list.rows ? undefined : key === 'all' ? waiting : list.complete ? free.filter((row) => row.work_type === key).length : undefined }))}
              onChange={(kind) => void setUrl({ kind: kind === 'all' ? null : kind })}
            />
            <ListSearch label="Tìm việc chờ nhận theo số đơn, SKU, tên" value={url.q} onSearch={(q) => void setUrl({ q: q.trim() || null })} list={list} found={find && kept ? shown.filter(kept).length : null} />
          </div>
          <div className="mt-3.5">
            {list.rows ? (
              <TimeAxis
                rows={shown}
                now={now}
                kept={kept}
                columns={COLUMNS}
                empty="Không có việc nào hạn hôm nay."
                cell={(row, faint) => (
                  <ClaimCard
                    task={row}
                    stores={stores}
                    now={now}
                    context={context}
                    faint={faint}
                    fate={held.get(row.name)?.fate}
                    busy={claiming === row.name}
                    disabled={!options.data || claiming !== null}
                    onClaim={() => void take(row)}
                  />
                )}
              >
                <ListEnd list={list} />
              </TimeAxis>
            ) : list.first.error || list.first.offline ? (
              <QueryState query={list.first}>{() => null}</QueryState>
            ) : (
              <CardsSkeleton />
            )}
          </div>
        </>
      )}
      <Dialog open={picking !== null} onOpenChange={(next) => (next ? undefined : stopPicking())}>
        {picking ? (
          <DialogContent title="Nhận việc" description={taskTitle(picking)}>
            <DialogBody>
              <OrderClaimStep
                popup
                task={picking}
                options={options.data}
                move={moveInStep}
                onBack={stopPicking}
                onDone={(_message, undo) => {
                  setPicking(null)
                  claimed(picking, undo)
                }}
              />
            </DialogBody>
          </DialogContent>
        ) : null}
      </Dialog>
      <ToastBar toast={toast} onClose={closeToast} />
    </div>
  )
}

/** The way to the design requests from before the order tasks: always there, since nothing else leads to them. */
function OldRequests() {
  const count = useDesignRequestWork().data?.to_design.length
  return (
    <Button variant="ghost" size="touch" className="mobile:-ml-4" asChild>
      <Link to={OLD_PATH}>
        <Inbox className="size-4" aria-hidden />
        <span>
          Yêu cầu kiểu cũ {count === undefined ? null : <span className="tabular-nums text-muted">{formatNumber(count)}</span>}
        </span>
      </Link>
    </Button>
  )
}

/** How many tasks wait to be taken, beside what the reader already holds. */
function FirstSentence({ waiting, failed, summary }: { waiting: number | null; failed: boolean; summary: ReturnType<typeof useQueueSummary>['data'] }) {
  if (waiting === null) return failed ? null : <Skeleton className="h-[21px] w-80 max-w-full" />
  const holding = summary ? summary.counts.todo + summary.counts.in_progress + summary.counts.returned : null
  return (
    <p className="m-0 min-h-[21px] text-[14px] leading-[21px] text-fg-2">
      {waiting ? `${formatNumber(waiting)} yêu cầu chờ người nhận. ` : null}
      {holding === null ? null : holding ? `Bạn đang giữ ${formatNumber(holding)} việc` : 'Bạn chưa giữ việc nào.'}
      {holding && summary?.overdue ? (
        <>
          , <b className="font-semibold text-danger-strong">{formatNumber(summary.overdue)} việc trễ</b>
        </>
      ) : null}
      {holding ? '.' : null}
    </p>
  )
}

/** One task to take. The link of its title covers the card; the button lies above it. */
function ClaimCard({
  task,
  stores,
  now,
  context,
  faint,
  fate,
  busy,
  disabled,
  onClaim,
}: {
  task: DesignTaskRow
  stores: readonly DesignStoreOption[]
  now: Date
  context: ListContext
  faint: boolean
  fate: Fate | undefined
  busy: boolean
  disabled: boolean
  onClaim: () => void
}) {
  const title = taskTitle(task)
  const lost = fate?.how === 'lost'
  const shape = briefShapeText(task.brief_shape, ', ')
  const late = dueGroup(task.deadline, now) === 'late'
  const skip = faint ? -1 : undefined
  return (
    <article
      className={cn(
        'relative grid h-full grid-cols-[112px_minmax(0,1fr)] gap-3 rounded-card border border-line p-2.5 transition-colors focus-within:border-line-control hover:border-line-control',
        lost ? 'bg-selected' : 'bg-surface',
      )}
    >
      <span className={cn('relative grid h-[134px] place-items-center overflow-hidden rounded-control bg-app transition-opacity duration-150 motion-reduce:transition-none', lost && 'opacity-45')}>
        <TilePicture task={task} />
      </span>
      <div className="flex min-w-0 flex-col items-start gap-0.5 text-[13px] leading-5">
        <h3 title={title} className="m-0 line-clamp-2 text-[14.5px] font-semibold leading-snug [overflow-wrap:anywhere]">
          <Link to={designTaskPath(task.name)} state={context} tabIndex={skip} className="text-fg after:absolute after:inset-0 after:rounded-card hover:text-fg">
            {title}
          </Link>
        </h3>
        <KindTag task={task} stores={stores} />
        <span className="max-w-full text-muted [overflow-wrap:anywhere]">
          {[task.order ? `Đơn ${task.order}` : '', storeLabel(task, stores)].filter(Boolean).join(', ')}
        </span>
        {shape ? <span className="text-muted">{shape}</span> : null}
        {task.deadline ? (
          <span className={cn('tabular-nums', late ? 'font-semibold text-danger-strong' : isDueSoon(task.deadline, now) ? 'font-semibold text-warn' : 'text-fg')}>
            {shortDue(task.deadline, now)}, {dueNote(task.deadline, now)}
          </span>
        ) : null}
        <div className="relative z-[1] mt-auto pt-1.5">
          {fate?.how === 'mine' ? (
            <span className="flex min-h-9 flex-wrap items-center gap-x-2.5 mobile:min-h-11">
              <b className="font-semibold text-success">Bạn đã nhận</b>
              <OpenTaken to={designTaskPath(task.name)} context={context} tabIndex={skip} title={title} />
            </span>
          ) : lost ? (
            <b className="flex min-h-9 items-center font-semibold mobile:min-h-11">{fate.by ?? 'Người khác'} đã nhận trước bạn</b>
          ) : task.claimable ? (
            <Button size="touch" disabled={disabled} tabIndex={skip} aria-label={`Nhận việc ${title}`} onClick={onClaim}>
              {busy ? 'Đang nhận…' : 'Nhận việc'}
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  )
}

/** Takes the place of the button that was pressed, and its focus when nothing else has it. */
function OpenTaken({ to, context, tabIndex, title }: { to: string; context: ListContext; tabIndex: number | undefined; title: string }) {
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) link.current?.focus({ preventScroll: true })
  }, [])
  return (
    <Link ref={link} to={to} state={context} tabIndex={tabIndex} aria-label={`Mở việc ${title}`} className="inline-flex min-h-9 items-center font-semibold underline mobile:min-h-11">
      Mở việc
    </Link>
  )
}

function CardsSkeleton() {
  return (
    <div role="status" aria-label="Đang tải việc" className={cn('grid pl-[158px] pt-9 mobile:pl-0', COLUMNS)}>
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} className="h-[182px] w-full rounded-card" />
      ))}
    </div>
  )
}
