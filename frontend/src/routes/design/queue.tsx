import { ChartColumn, Search } from 'lucide-react'
import { createSerializer, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useEffect, useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Button,
  cn,
  ErrorNotice,
  formatNumber,
  hasFeature,
  LoadingRows,
  NotFound,
  OfflineNotice,
  PageHeader,
  QueryState,
  SCREEN_GAP_MS,
  SearchBox,
  Skeleton,
  todayInVietnam,
  useBoot,
  useSession,
} from '@vet/ui'
import { TilePicture } from '../../components/task-tile'
import { KindTag, StatusTag } from '../../components/task-tags'
import { AxisSection, TimeAxis } from '../../components/time-axis'
import { DESIGN_FEATURE, designTaskPath, useDesignBoardOptions, useDesignTask } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { DESIGN_POINTS_PATH, useDesignerMonth, useDesignPointsMonth } from '../../lib/design-points-api'
import { useClaimableCount, useQueueRows, useQueueSummary, type WholeList } from '../../lib/design-queue-api'
import { dueGroup, dueNote, isDueSoon, shortDue, useMinute } from '../../lib/due'
import type { ListContext } from '../../lib/list-context'
import { kindOf, OWN_STATUS_LABEL, taskTitle, WORK_KIND_LABEL, workStatusOf } from '../../lib/task-look'
import type { DesignPin, DesignQueueSummary, DesignStoreOption, DesignTaskCard, DesignTaskSheet, DesignTaskStatus } from '../../types/design-board'

const LABEL = 'Việc thiết kế'
const REQUESTS_PATH = '/design/requests'
/** The numbers of the first sentence depend on the clock too: they are read again this often while the tab shows. */
const SUMMARY_MS = 5 * 60_000

/** The groups a designer picks out, each a status; what is not in it stays in its place on the axis, faint. */
const CHIPS = ['all', 'returned', 'in_progress', 'todo', 'submitted', 'paused'] as const
type Chip = (typeof CHIPS)[number]

const URL_STATE = {
  tab: parseAsStringLiteral(CHIPS).withDefault('all'),
  q: parseAsString.withDefault(''),
}
const addressOf = createSerializer(URL_STATE)

const NO_STORES: DesignStoreOption[] = []

export function DesignQueue() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  // The server answers `summary` for the same people.
  if (!hasFeature(boot.data, DESIGN_FEATURE.work)) return <NotFound />
  return <QueueScreen />
}

/** Letters without their marks, so "vong hoa" finds "Vòng hoa". */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()
const wordsOf = (task: DesignTaskCard) => plain([task.sku, task.order, task.theme, taskTitle(task), task.name].filter(Boolean).join(' '))

/** What is handed in or paused waits for someone else; the rest waits for the designer. */
const waitsForOthers = (task: DesignTaskCard) => ['submitted', 'paused'].includes(workStatusOf(task))

function QueueScreen() {
  const now = useMinute()
  const [url, setUrl] = useQueryStates(URL_STATE)
  const summary = useQueueSummary()
  const list = useQueueRows()
  const stores = useDesignBoardOptions().data?.stores ?? NO_STORES
  const { reload: reloadSummary } = summary
  const { reload: reloadRows } = list
  useDesignTaskChanged(() => {
    reloadSummary()
    reloadRows()
  }, SCREEN_GAP_MS)
  useWhileShown(reloadSummary, SUMMARY_MS)

  const rows = list.rows ?? []
  const mine = rows.filter((task) => !waitsForOthers(task))
  const others = rows.filter(waitsForOthers)
  const next = summary.data?.next ?? null
  // What a task opened from here takes along: the way back to this very screen, and the tasks in the order of the axis.
  const context: ListContext = { from: 'queue', back: addressOf('/design/queue', url), names: [...mine, ...others].map((task) => task.name) }

  const find = plain(url.q.trim().replace(/\s+/g, ' '))
  const kept = find || url.tab !== 'all' ? (task: DesignTaskCard) => (url.tab === 'all' || workStatusOf(task) === url.tab) && (!find || wordsOf(task).includes(find)) : undefined
  const cell = (task: DesignTaskCard, faint: boolean) => <QueueTile task={task} stores={stores} now={now} context={context} faint={faint} />

  const nothing = list.complete && !rows.length
  return (
    <div className="min-w-0">
      <div className="[&>div]:mb-1 [&>div]:items-center">
        <PageHeader title={LABEL} actions={<MonthPoints />} />
      </div>
      <FirstSentence summary={summary} />
      {nothing || (list.complete && !mine.length) ? <NoWork others={others.length} /> : null}
      {nothing ? null : (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <Chips value={url.tab} counts={summary.data?.counts} onChange={(tab) => void setUrl({ tab: tab === 'all' ? null : tab })} />
            <div className="relative w-60 mobile:w-full [&_input]:w-full [&_input]:min-w-0 [&_input]:pl-9">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-icon" aria-hidden />
              <SearchBox value={url.q} onSearch={(q) => void setUrl({ q: q.trim() || null })} label="Tìm việc của bạn theo số đơn, SKU, tên" placeholder="Tìm số đơn, SKU, tên" />
              {/* In the gap under the box, so nothing moves when it speaks. */}
              <p role="status" className="absolute right-0 top-full m-0 whitespace-nowrap text-[12.5px] leading-5 text-muted">
                {find && list.rows ? searchNote(list, kept ? rows.filter(kept).length : 0) : null}
              </p>
            </div>
          </div>
          <div className="mt-3.5">
            {list.rows ? (
              <TimeAxis
                rows={mine}
                now={now}
                kept={kept}
                cell={cell}
                empty="Không có việc nào hạn hôm nay."
                lead={next && { name: next.name, card: <NextTask key={next.name} task={next} stores={stores} now={now} context={context} /> }}
              >
                {others.length ? <AxisSection title="Chờ người khác" look="dashed" count={others.length} rows={others} kept={kept} cell={cell} /> : null}
                <ListEnd list={list} />
              </TimeAxis>
            ) : list.first.error || list.first.offline ? (
              <QueryState query={list.first}>{() => null}</QueryState>
            ) : (
              <AxisSkeleton />
            )}
          </div>
        </>
      )}
    </div>
  )
}

/** Calls `run` every `ms` while the tab is shown. */
function useWhileShown(run: () => void, ms: number) {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') run()
    }, ms)
    return () => clearInterval(timer)
  }, [run, ms])
}

const searchNote = (list: WholeList, found: number): string =>
  list.complete ? (found ? `${formatNumber(found)} việc khớp` : 'Không có việc nào khớp') : `Đang tìm trong ${formatNumber(list.rows?.length ?? 0)}/${formatNumber(list.total)} việc`

/** What waits for the designer, and how much of it is late or due today: the tasks handed in or paused are not in these numbers. */
function FirstSentence({ summary }: { summary: ReturnType<typeof useQueueSummary> }) {
  const line = 'm-0 min-h-[21px] text-[14px] leading-[21px] text-fg-2'
  if (!summary.data) {
    if (!summary.error && !summary.offline) return <Skeleton className="h-[21px] w-80 max-w-full" />
    return (
      <p role="alert" className={cn(line, 'flex flex-wrap items-center gap-x-3 gap-y-1')}>
        {summary.offline ? 'Đang mất mạng, chưa đếm được việc.' : 'Chưa đếm được việc của bạn.'}
        <Button size="touch" onClick={summary.reload}>
          Thử lại
        </Button>
      </p>
    )
  }
  const { counts, overdue, due_today: today } = summary.data
  const waiting = counts.todo + counts.in_progress + counts.returned
  if (!waiting) return <p className={line}>Không còn việc nào đến lượt bạn.</p>
  return (
    <p className={line}>
      {formatNumber(waiting)} việc đến lượt bạn{overdue || today ? ': ' : '.'}
      {overdue ? <b className="font-semibold text-danger-strong">{formatNumber(overdue)} việc trễ</b> : null}
      {overdue && today ? ', ' : null}
      {today ? `${formatNumber(today)} việc phải xong hôm nay` : null}
      {overdue || today ? '.' : null}
    </p>
  )
}

/** The person's points of this month out of those it asks for, which lead to the page of points. A dash when they cannot be read. */
function MonthPoints() {
  const month = todayInVietnam().slice(0, 7)
  const { user } = useSession()
  const { data } = useDesignerMonth(month, user)
  const needed = useDesignPointsMonth(month).data?.rows.find((row) => row.designer === user)?.required_points
  const points = useMemo(() => data?.days.reduce((sum, day) => sum + day.points, 0), [data])
  return (
    <Button variant="ghost" size="touch" className="mobile:-ml-4" asChild>
      <Link to={DESIGN_POINTS_PATH}>
        <ChartColumn className="size-4" aria-hidden />
        <span>
          Tháng {Number(month.slice(5))}: {points === undefined ? '—' : `${formatNumber(points)}${needed ? `/${formatNumber(needed)}` : ''} điểm`}
        </span>
      </Link>
    </Button>
  )
}

function Chips({ value, counts, onChange }: { value: Chip; counts: DesignQueueSummary['counts'] | undefined; onChange: (chip: Chip) => void }) {
  return (
    <div
      role="group"
      aria-label="Làm nổi nhóm việc"
      className="flex min-w-0 flex-wrap gap-1.5 mobile:-mx-(--vet-main-pad-x) mobile:flex-1 mobile:basis-[calc(100%+2*var(--vet-main-pad-x))] mobile:flex-nowrap mobile:overflow-x-auto mobile:px-(--vet-main-pad-x) mobile:py-0.5 mobile:[scrollbar-width:none]"
    >
      {CHIPS.map((chip) => {
        const on = chip === value
        return (
          <button
            key={chip}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(chip)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium transition-colors mobile:h-11 mobile:px-3.5',
              on ? 'border-ink bg-ink text-on-ink' : 'border-line bg-surface text-fg hover:border-line-control',
            )}
          >
            {chip === 'all' ? 'Tất cả' : OWN_STATUS_LABEL[chip]}
            {counts ? <span className={cn('tabular-nums', on ? 'opacity-80' : 'text-muted')}>{formatNumber(counts[chip])}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

const storeLabel = (task: DesignTaskCard, stores: readonly DesignStoreOption[]) => stores.find((store) => store.name === task.design_store)?.label || task.design_store

/** The quiet line of a tile: the order a file is for, else the kind of work; for one sent back more than once, how often. */
function tileNote(task: DesignTaskCard, stores: readonly DesignStoreOption[]): string {
  const store = storeLabel(task, stores)
  if (workStatusOf(task) === 'returned' && (task.returns ?? 0) > 1) return `Trả sửa lần ${formatNumber(task.returns ?? 0)}, ${store}`
  const kind = kindOf(task, stores)
  return `${kind === 'order' && task.order ? `Đơn ${task.order}` : WORK_KIND_LABEL[kind]}, ${store}`
}

/** The deadline in short; for what waits for someone else, what it waits for. Late says so in words, not in red alone. */
function tileDue(task: DesignTaskCard, now: Date): { text: string; look: string } {
  const quiet = 'text-muted'
  switch (workStatusOf(task)) {
    case 'submitted':
      return { text: `đã gửi V${formatNumber(task.rounds_count)}`, look: quiet }
    case 'paused':
      return { text: task.deadline ? `hạn ${shortDue(task.deadline, now).split(' ')[0]}` : '', look: quiet }
    default:
      if (!task.deadline) return { text: '', look: quiet }
      if (dueGroup(task.deadline, now) === 'late') return { text: dueNote(task.deadline, now), look: 'font-semibold text-danger-strong' }
      return { text: shortDue(task.deadline, now), look: isDueSoon(task.deadline, now) ? 'font-semibold text-warn' : quiet }
  }
}

/** One task on the axis: its picture, its name, how it stands and until when. The whole of it is one link. */
function QueueTile({ task, stores, now, context, faint }: { task: DesignTaskCard; stores: readonly DesignStoreOption[]; now: Date; context: ListContext; faint: boolean }) {
  const title = taskTitle(task)
  const due = tileDue(task, now)
  const note = tileNote(task, stores)
  return (
    <Link to={designTaskPath(task.name)} state={context} title={title} tabIndex={faint ? -1 : undefined} className="group block rounded-card text-fg hover:text-fg hover:no-underline">
      <span className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-card border border-line bg-surface transition-colors group-hover:border-line-control">
        <TilePicture task={task} />
      </span>
      <span className="mt-2 line-clamp-2 text-[14px] font-semibold leading-snug [overflow-wrap:anywhere] group-hover:underline">{title}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        <StatusTag task={task} labels={OWN_STATUS_LABEL} />
        <span className={cn('tabular-nums', due.look)}>{due.text}</span>
      </span>
      <span title={note} className="mt-1 block truncate text-[13px] text-muted">
        {note}
      </span>
    </Link>
  )
}

const OPEN_LABEL: Partial<Record<DesignTaskStatus, string>> = { returned: 'Mở để sửa', in_progress: 'Làm tiếp việc này' }

/** Why this task comes next, from its card alone, so the sentence is there from the start. */
function whyNext(task: DesignTaskCard, now: Date): string {
  const late = dueGroup(task.deadline, now) === 'late'
  const until = !task.deadline ? 'chưa có hạn' : late ? dueNote(task.deadline, now) : `hạn ${shortDue(task.deadline, now)}, ${dueNote(task.deadline, now)}`
  const status = workStatusOf(task)
  if (status === 'returned') return `${(task.returns ?? 0) > 1 ? `Bị trả sửa lần ${formatNumber(task.returns ?? 0)}` : 'Bị trả sửa'}, ${until}.`
  if (task.work_type === 'order') return `Đơn ${task.order ? `${task.order} ` : ''}đang chờ file này, ${until}.`
  return `${status === 'todo' ? 'Việc mới giao cho bạn' : 'Bạn đang làm dở'}, ${until}.`
}

/** The pins still to be fixed on the picture the card shows. */
function pinsOn(task: DesignTaskCard, sheet: DesignTaskSheet | null): DesignPin[] {
  if (workStatusOf(task) !== 'returned' || !task.cover) return []
  return (sheet?.rounds.at(-1)?.pins ?? []).filter((pin) => pin.file_url === task.cover_full)
}

/** What was last said of the task: why it came back, else the latest message, else what was asked for. */
function lastWords({ task, rounds, comments, order }: DesignTaskSheet): { who: string; text: string } | null {
  if (task.fix_requested && task.fix_note) return { who: 'Fulfillment dặn sửa', text: task.fix_note }
  const round = rounds.at(-1)
  if (task.status === 'returned' && round?.return_reason) return { who: `${round.decided_by_name || 'Người duyệt'} dặn`, text: round.return_reason }
  const message = comments.at(-1)
  if (message) return { who: `${message.author_name} nhắn`, text: message.body }
  const asked = (order?.brief ?? []).filter((line) => !line.hidden).map((line) => `${line.name}: ${line.value}`)
  if (asked.length) return { who: 'Khách ghi', text: asked.join('. ') }
  const line = task.request_text?.split('\n').find((part) => part.trim())
  return line ? { who: task.requested_by_name ? `${task.requested_by_name} yêu cầu` : 'Yêu cầu', text: line } : null
}

/** The task to do next, in its place on the axis. Its last words come with a read of their own, into a room kept for them. */
function NextTask({ task, stores, now, context }: { task: DesignTaskCard; stores: readonly DesignStoreOption[]; now: Date; context: ListContext }) {
  const { data } = useDesignTask(task.name)
  const said = data ? lastWords(data) : null
  const pins = pinsOn(task, data)
  return (
    <section aria-label="Việc làm tiếp" className="grid grid-cols-[216px_minmax(0,1fr)] items-center gap-5.5 rounded-card border border-line bg-surface p-3.5 mobile:grid-cols-1 mobile:gap-3">
      <NextPicture task={task} pins={pins} />
      <div className="min-w-0">
        <span className="flex flex-wrap gap-1.5">
          <StatusTag task={task} labels={OWN_STATUS_LABEL} />
          <KindTag task={task} stores={stores} />
        </span>
        <h2 title={taskTitle(task)} className="m-0 mb-1 mt-1.5 line-clamp-2 text-[26px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere] [text-wrap:balance] mobile:text-[20px]">
          {taskTitle(task)}
        </h2>
        <p className="m-0 max-w-[60ch] text-[16px] text-fg-2 mobile:text-[15px]">{whyNext(task, now)}</p>
        <div className="mt-2.5 h-[78px]">
          {said ? (
            <blockquote className="m-0 max-w-[58ch] rounded-control bg-selected px-3 py-2">
              <span className="block text-[13px] leading-5 text-muted">
                {said.who}
                {pins.length ? `, còn ${formatNumber(pins.length)} chỗ phải sửa` : ''}
              </span>
              <span title={said.text} className="line-clamp-2 text-[14px] leading-[21px] [overflow-wrap:anywhere]">
                {said.text}
              </span>
            </blockquote>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button variant="primary" size="lg" className="mobile:w-full" asChild>
            <Link to={designTaskPath(task.name)} state={context}>
              {OPEN_LABEL[workStatusOf(task)] ?? 'Mở việc này'}
            </Link>
          </Button>
          <span className="text-[14px] text-muted">{storeLabel(task, stores)}</span>
        </div>
      </div>
    </section>
  )
}

/** The picture whole in a frame of one size; the box around the picture itself is what the pins are measured on. */
function NextPicture({ task, pins }: { task: DesignTaskCard; pins: readonly DesignPin[] }) {
  return (
    <div className="relative grid h-[260px] w-full place-items-center overflow-hidden rounded-control bg-app mobile:h-[168px]">
      <TilePicture task={task} />
      <PinnedOver pins={pins} src={task.cover} />
    </div>
  )
}

function PinnedOver({ pins, src }: { pins: readonly DesignPin[]; src: string | null }): ReactNode {
  if (!pins.length || !src) return null
  return (
    // A copy of the picture nobody sees gives the pins a box of its very shape, inside the same frame.
    <span aria-hidden className="absolute inset-0 grid place-items-center">
      <span className="relative inline-grid max-h-full max-w-full">
        <img src={src} alt="" referrerPolicy="no-referrer" className="invisible block max-h-[260px] max-w-full mobile:max-h-[168px]" />
        {pins.map((pin, index) => (
          <span
            key={pin.name}
            style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
            className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-on-accent bg-accent text-[12px] font-semibold text-on-accent"
          >
            {index + 1}
          </span>
        ))}
      </span>
    </span>
  )
}

/** Nothing waits for the designer: with work handed in or paused they are done for now, else none was given to them yet. */
function NoWork({ others }: { others: number }) {
  const free = useClaimableCount().data ?? 0
  return (
    <section aria-label="Hết việc" className="mt-5 grid justify-items-center gap-2 rounded-card border border-line bg-surface px-4 py-10 text-center">
      <h2 className="m-0 text-[18px] font-semibold">{others ? 'Bạn đã làm hết việc' : 'Chưa có việc nào giao cho bạn'}</h2>
      <p className="m-0 max-w-[76ch] text-[14px] text-fg-2">
        {others ? `${formatNumber(others)} việc còn lại đang chờ người khác. ` : 'Việc của bạn sẽ nằm ở đây, xếp theo hạn. '}
        {free ? `${formatNumber(free)} yêu cầu đang chờ người nhận.` : ''}
      </p>
      {free ? (
        <Button variant="primary" size="lg" className="mt-2" asChild>
          <Link to={REQUESTS_PATH}>Xem yêu cầu đang chờ</Link>
        </Button>
      ) : null}
    </section>
  )
}

/** Under the axis: how far the list is read, or where it stopped. */
function ListEnd({ list }: { list: WholeList }) {
  const far = `${formatNumber(list.rows?.length ?? 0)}/${formatNumber(list.total)}`
  if (list.failed)
    return (
      <div role="alert" className="ml-[158px] flex flex-wrap items-center gap-3 py-3 text-[14px] text-fg-2 mobile:ml-0">
        {list.complete ? 'Danh sách có thể đã cũ.' : `Chưa tải hết (${far}).`}
        <Button size="touch" onClick={list.complete ? list.reload : list.resume}>
          {list.complete ? 'Tải lại danh sách' : 'Tải tiếp danh sách'}
        </Button>
      </div>
    )
  return list.complete ? null : (
    <p role="status" className="m-0 ml-[158px] py-3 text-[14px] text-muted mobile:ml-0">
      Đang tải thêm ({far})
    </p>
  )
}

/** The axis before its first page: the large card and tiles of their sizes. */
function AxisSkeleton() {
  return (
    <div role="status" aria-label="Đang tải việc" className="grid gap-5 pl-[158px] pt-3 mobile:pl-0">
      <Skeleton className="h-[290px] w-full rounded-card mobile:h-[424px]" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(164px,1fr))] gap-3.5 mobile:grid-cols-2">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="grid gap-2">
            <Skeleton className="aspect-square w-full rounded-card" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        ))}
      </div>
    </div>
  )
}
