import type { ColumnDef } from '@tanstack/react-table'
import { Plus, X } from 'lucide-react'
import { createSerializer, parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Button,
  cn,
  DataTable,
  Dialog,
  DialogBody,
  DialogContent,
  ErrorNotice,
  formatNumber,
  hasFeature,
  LoadingRows,
  MOBILE_QUERY,
  NotFound,
  OfflineNotice,
  PageHeader,
  QueryState,
  SCREEN_GAP_MS,
  SearchBox,
  Skeleton,
  TablePager,
  todayInVietnam,
  useBoot,
  useMediaQuery,
  useSession,
  type UiError,
} from '@vet/ui'
import { CreateTaskDialog, OrderClaimStep } from '../../components/design-task-dialogs'
import { SortedTable } from '../../components/sorted-table'
import { SteadyTabs } from '../../components/steady-tabs'
import { TaskCards, TaskCell, TaskPicture } from '../../components/task-cell'
import { Due, KindTag, StatusTag } from '../../components/task-tags'
import {
  claimEntry,
  claimWithUndo,
  DESIGN_FEATURE,
  DESIGN_ROWS_PAGE,
  designTaskPath,
  useClaimDesignTask,
  useDesignBoardOptions,
  useDesignRows,
  useOptimisticMove,
  useUnclaimDesignTask,
  type UndoMove,
} from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { useDesignerMonth } from '../../lib/design-points-api'
import { useQueueSummary } from '../../lib/design-queue-api'
import type { ListContext } from '../../lib/list-context'
import { taskTitle } from '../../lib/task-look'
import type { DesignBoardFilters, DesignQueueSummary, DesignStoreOption, DesignTaskRow } from '../../types/design-board'

const TOAST_MS = 6000
const LABEL = 'Việc của tôi'

/** The groups of the queue, each with the status it asks the rows for; its count is the one of the same key (`summary`). */
const TABS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'active', label: 'Cần tôi làm' },
  { key: 'todo', label: 'Mới, chờ nhận' },
  { key: 'returned', label: 'Cần sửa' },
  { key: 'submitted', label: 'Chờ duyệt' },
  { key: 'paused', label: 'Tạm ngưng' },
] as const
type Tab = (typeof TABS)[number]['key']

/** The queue as `design_queue.QUEUE` counts it: given to me or mine to claim, still open, the board's own. */
const QUEUE = { assigned: 'me_or_claimable', open: 1, legacy: 0 } as const satisfies DesignBoardFilters
const SORTS = ['due asc', 'due desc', 'work asc', 'work desc'] as const
const DEFAULT_SORT = 'due asc'

const URL_STATE = {
  tab: parseAsStringLiteral(TABS.map((tab) => tab.key)).withDefault('all'),
  q: parseAsString.withDefault(''),
  sort: parseAsStringLiteral(SORTS).withDefault(DEFAULT_SORT),
  page: parseAsInteger.withDefault(1),
}
const addressOf = createSerializer(URL_STATE)

const NO_STORES: DesignStoreOption[] = []
const errorText = (error: UiError): string => error.detail || error.title

export function DesignQueue() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  // The server answers `summary` for the same people.
  if (!hasFeature(boot.data, DESIGN_FEATURE.work)) return <NotFound />
  return <QueueScreen mayCreate={hasFeature(boot.data, DESIGN_FEATURE.create)} />
}

function QueueScreen({ mayCreate }: { mayCreate: boolean }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const navigate = useNavigate()
  const [url, setUrl] = useQueryStates(URL_STATE)
  const find = url.q.trim()
  const page = Math.max(1, url.page)
  const filters: DesignBoardFilters = { ...QUEUE, ...(url.tab !== 'all' && { status: url.tab }), ...(find && { find }) }
  const summary = useQueueSummary(find)
  // The task to do next and the three numbers are of the whole queue; without a search this is the same read.
  const whole = useQueueSummary('')
  const rows = useDesignRows(filters, page, url.sort)
  const options = useDesignBoardOptions()
  const stores = options.data?.stores ?? NO_STORES
  const [toast, setToast] = useState<QueueToast | null>(null)
  const [creating, setCreating] = useState(false)
  /** The order task whose claim asks for a category. */
  const [picking, setPicking] = useState<DesignTaskRow | null>(null)
  const [claiming, setClaiming] = useState<string | null>(null)
  const claim = useClaimDesignTask().run
  const unclaim = useUnclaimDesignTask().run
  // No board is on this screen, so a move only runs.
  const move = useOptimisticMove(null)

  const reload = () => {
    summary.reload()
    if (find) whole.reload()
    rows.reload()
  }
  useDesignTaskChanged(reload, SCREEN_GAP_MS)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  // The last page empties as its tasks leave the queue: the one before it takes its place.
  const total = rows.data?.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / DESIGN_ROWS_PAGE))
  const past = rows.data !== null && !rows.loading && page > lastPage
  useEffect(() => {
    if (past) void setUrl({ page: lastPage })
  }, [past, lastPage, setUrl])

  // What a task opened from here takes along: the way back to this very list, and the tasks around it.
  const context: ListContext = {
    from: 'queue',
    back: addressOf('/design/queue', url),
    names: rows.data?.rows.map((row) => row.name) ?? [],
    params: filters,
    order: url.sort,
    start: (page - 1) * DESIGN_ROWS_PAGE,
    total,
  }
  const open = (name: string) => void navigate(designTaskPath(name), { state: context })
  const say = (text: string, more: Omit<QueueToast, 'id' | 'text'> = {}) => setToast((last) => ({ id: (last?.id ?? 0) + 1, text, ...more }))
  const claimed = (task: string, message: string, undo?: UndoMove) => {
    say(message, { task, undo })
    reload()
  }
  const take = async (task: DesignTaskRow) => {
    const entry = claimEntry(task, options.data)
    if (entry.way === 'wait') return
    if (entry.way === 'step') {
      setPicking(task)
      return
    }
    setClaiming(task.name)
    try {
      const said = await claimWithUndo({ task: task.name, sku: task.sku, seen: task.status, move, claim, unclaim, category: entry.category })
      claimed(task.name, said.message, said.undo)
    } catch (error) {
      say(errorText(error as UiError))
      reload()
    } finally {
      setClaiming(null)
    }
  }
  // The step says a refusal itself, e.g. that someone else took the task: the queue is read again once it closes.
  const stopPicking = () => {
    setPicking(null)
    reload()
  }
  const takeBack = async (undo: UndoMove) => {
    setToast(null)
    try {
      await undo(move)
      say('Đã hoàn tác')
    } catch (error) {
      say(errorText(error as UiError))
    }
    reload()
  }
  const claimButton = (task: DesignTaskRow) =>
    task.claimable ? (
      <Button size="touch" disabled={!options.data || claiming !== null} onClick={() => void take(task)}>
        {claiming === task.name ? 'Đang nhận…' : 'Nhận việc'}
      </Button>
    ) : null

  const empty = (
    <div className="grid justify-items-center gap-3 px-4 py-10 text-center">
      <p className="m-0 text-[14px] font-medium text-fg">Không có task nào trong nhóm này</p>
      {url.tab !== 'all' || find ? <Button onClick={() => void setUrl({ tab: null, q: null, page: null })}>Xem cả hàng việc</Button> : null}
    </div>
  )
  const pager = total > DESIGN_ROWS_PAGE
  const paging = { page, total, pageSize: DESIGN_ROWS_PAGE, loading: rows.loading, onPageChange: (next: number) => void setUrl({ page: next }) }
  const columns = queueColumns(stores, context, claimButton)

  return (
    <div className="min-w-0">
      {/* The title in the middle of the search and the button; on a phone these two fill a row, to end where the cards do. */}
      <div className="[&>div]:items-center mobile:[&>div>div:last-child]:w-full">
        <PageHeader
          title={LABEL}
          actions={
            <>
              <SearchBox value={url.q} onSearch={(q) => void setUrl({ q: q.trim() || null, page: null })} label="Tìm mã task, SKU" placeholder="Tìm mã task, SKU" />
              {mayCreate ? (
                <Button size="touch" disabled={!options.data} onClick={() => setCreating(true)}>
                  <Plus className="size-4" aria-hidden />
                  Tạo task
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      <NextTask summary={whole} stores={stores} context={context} />
      <SteadyTabs<Tab>
        label="Nhóm việc"
        value={url.tab}
        onChange={(tab) => void setUrl({ tab, page: null })}
        tabs={TABS.map((tab) => ({ ...tab, count: summary.data?.counts[tab.key] ?? null }))}
      />
      {/* As high for a short tab as for a long one, so choosing one moves nothing above or below. */}
      <div aria-busy={rows.loading || undefined} className={cn('min-h-[520px] pt-3 transition-opacity duration-150', rows.loading && rows.data && 'opacity-60')}>
        {!rows.data ? (
          rows.error || rows.offline ? (
            <QueryState query={rows}>{() => null}</QueryState>
          ) : (
            <ListSkeleton />
          )
        ) : phone ? (
          <>
            <TaskCards label={LABEL} rows={rows.data.rows} stores={stores} hrefOf={(task) => designTaskPath(task.name)} state={context} action={claimButton} empty={empty} />
            {pager ? (
              <div className="flex justify-end pt-3">
                <TablePager label={LABEL} compact {...paging} />
              </div>
            ) : null}
          </>
        ) : (
          <SortedTable columns={columns.map((column) => column.id ?? '')} sort={url.sort}>
            <DataTable<DesignTaskRow>
              label={LABEL}
              columns={columns}
              rows={rows.data.rows}
              {...paging}
              // The rows stay, dimmed, while others are read.
              loading={false}
              pager={pager}
              briefPager
              totalNoun="task"
              sort={url.sort}
              onSortChange={(sort) => void setUrl({ sort: (sort || DEFAULT_SORT) as (typeof SORTS)[number], page: null })}
              getRowId={(row) => row.name}
              density="compact"
              openOnRowClick
              onOpenRow={open}
              rowHref={(name) => designTaskPath(name)}
              empty={empty}
            />
          </SortedTable>
        )}
      </div>
      <Dialog open={picking !== null} onOpenChange={(next) => (next ? undefined : stopPicking())}>
        {picking ? (
          <DialogContent title="Nhận việc" description={taskTitle(picking)}>
            <DialogBody>
              <OrderClaimStep
                popup
                task={picking}
                options={options.data}
                move={move}
                onBack={stopPicking}
                onDone={(message, undo) => {
                  setPicking(null)
                  claimed(picking.name, message, undo)
                }}
              />
            </DialogBody>
          </DialogContent>
        ) : null}
      </Dialog>
      <CreateTaskDialog
        open={creating}
        options={options.data}
        prefill={null}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false)
          say(`Đã tạo task ${created.sku}`, { task: created.task })
          reload()
        }}
        onOpenTask={open}
      />
      <QueueToastBar toast={toast} onOpen={open} onUndo={(undo) => void takeBack(undo)} onClose={() => setToast(null)} />
    </div>
  )
}

/**
 * The columns; each but the task has a width of its own, so they stay put from tab to tab. No points: an open task has
 * none yet, and its category does not tell them (`design_task.approve` also counts the quantity and what Lark paid).
 */
function queueColumns(stores: readonly DesignStoreOption[], context: ListContext, claimButton: (task: DesignTaskRow) => ReactNode): ColumnDef<DesignTaskRow>[] {
  return [
    {
      id: 'task',
      header: 'Task',
      enableSorting: false,
      meta: { grow: true, selfOpens: true },
      cell: ({ row }) => <TaskCell task={row.original} stores={stores} href={designTaskPath(row.original.name)} state={context} />,
    },
    { id: 'work', header: 'Trạng thái', cell: ({ row }) => <span className="block w-[112px]"><StatusTag task={row.original} /></span> },
    { id: 'kind', header: 'Loại', enableSorting: false, cell: ({ row }) => <span className="block w-[82px]"><KindTag task={row.original} stores={stores} /></span> },
    {
      id: 'from',
      header: 'Từ',
      enableSorting: false,
      cell: ({ row }) => {
        const from = row.original.work_type === 'order' ? 'Fulfillment' : row.original.requested_by_name || row.original.requested_by || '—'
        return (
          <span title={from} className="block w-[112px] truncate">
            {from}
          </span>
        )
      },
    },
    { id: 'due', header: 'Hạn', cell: ({ row }) => <span className="block w-[118px]"><Due task={row.original} /></span> },
    {
      id: 'action',
      header: () => <span className="sr-only">Thao tác</span>,
      enableSorting: false,
      cell: ({ row }) => (
        <span className="block w-[98px] text-right">
          {claimButton(row.original) ?? (
            <Button variant="ghost" size="touch" asChild>
              <Link to={designTaskPath(row.original.name)} state={context} aria-label={`Mở ${taskTitle(row.original)}`}>
                Mở
              </Link>
            </Button>
          )}
        </span>
      ),
    },
  ]
}

const PANEL = 'mb-3 min-w-0 rounded-card border border-line bg-surface'

/** The task to do next, and three numbers of the whole queue: neither follows the tab nor the search. */
function NextTask({ summary, stores, context }: { summary: ReturnType<typeof useQueueSummary>; stores: readonly DesignStoreOption[]; context: ListContext }) {
  if (!summary.data)
    return summary.error || summary.offline ? (
      <div className="mb-3">
        <QueryState query={summary}>{() => null}</QueryState>
      </div>
    ) : (
      <div role="status" aria-label="Đang tải việc tiếp theo" className={PANEL}>
        <Skeleton className="m-4 h-[88px] mobile:h-[178px]" />
      </div>
    )
  const { next, counts, overdue, due_today: today } = summary.data
  return (
    <section aria-label="Việc tiếp theo" className={cn(PANEL, 'grid min-h-[122px] grid-cols-[minmax(0,1fr)_auto] mobile:grid-cols-1')}>
      {next ? (
        <NextTaskCard task={next} stores={stores} context={context} />
      ) : (
        <p className="m-0 self-center p-4 text-[13.5px] text-fg-2">{counts.todo === 0 && !busyElsewhere(counts) ? 'Hết việc cần làm. Việc mới sẽ hiện ở đây.' : 'Không có việc cần làm ngay.'}</p>
      )}
      <div className="flex items-center gap-7 border-l border-divider px-6 mobile:grid mobile:grid-cols-3 mobile:gap-3 mobile:border-l-0 mobile:border-t mobile:px-3.5 mobile:py-2.5">
        <Stat label="Quá hạn" value={formatNumber(overdue)} bad={overdue > 0} />
        <Stat label="Hạn hôm nay" value={formatNumber(today)} />
        <MonthPoints />
      </div>
    </section>
  )
}

/** Tasks that wait for someone else: none to do now, and yet the queue is not empty. */
const busyElsewhere = (counts: DesignQueueSummary['counts']): boolean => counts.submitted + counts.paused > 0

function NextTaskCard({ task, stores, context }: { task: NonNullable<DesignQueueSummary['next']>; stores: readonly DesignStoreOption[]; context: ListContext }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 p-4 mobile:grid-cols-[auto_minmax(0,1fr)] mobile:gap-3 mobile:p-3.5">
      <TaskPicture task={task} className="size-22 rounded-control mobile:size-16 mobile:self-start" />
      <div className="grid gap-1">
        <span className="flex flex-wrap gap-1.5">
          <StatusTag task={task} />
          <KindTag task={task} stores={stores} />
        </span>
        <h2 className="m-0 text-[16.5px] font-semibold leading-snug [overflow-wrap:anywhere]">Làm tiếp: {taskTitle(task)}</h2>
        <p className="m-0 text-[13.5px] text-fg-2">
          <span className="font-mono text-[12.5px]">{task.name}</span>, {stores.find((store) => store.name === task.design_store)?.label || task.design_store}
        </p>
      </div>
      <div className="flex items-center gap-5 mobile:col-span-2 mobile:justify-between">
        <Due task={task} />
        <Button variant="primary" size="lg" asChild>
          <Link to={designTaskPath(task.name)} state={context}>Mở việc này</Link>
        </Button>
      </div>
    </div>
  )
}

function Stat({ label, value, bad = false }: { label: string; value: string; bad?: boolean }) {
  return (
    <div role="group" aria-label={label}>
      <div className="whitespace-nowrap text-[12.5px] text-muted">{label}</div>
      <div className={cn('text-[20px] font-semibold leading-7', bad && 'text-danger-strong')}>{value}</div>
    </div>
  )
}

/** The person's points of this month: the server gives them by day. A dash while they are read, or when they cannot be. */
function MonthPoints() {
  const month = todayInVietnam().slice(0, 7)
  const { data } = useDesignerMonth(month, useSession().user)
  const points = useMemo(() => data?.days.reduce((sum, day) => sum + day.points, 0), [data])
  return <Stat label={`Điểm tháng ${Number(month.slice(5))}`} value={points === undefined ? '—' : formatNumber(points)} />
}

/** The table before its first rows: a heading and lines as high as the rows, so nothing moves when they come. */
function ListSkeleton() {
  return (
    <div role="status" aria-label="Đang tải" className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="h-[35px] border-b border-line bg-selected mobile:hidden" />
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex h-[53px] items-center gap-3 border-b border-divider px-3.5 last:border-b-0 mobile:h-[127px]">
          <Skeleton className="size-10 shrink-0 mobile:size-13" />
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="ml-auto h-4 w-1/4" />
        </div>
      ))}
    </div>
  )
}

interface QueueToast {
  id: number
  text: string
  /** The task "Mở task" opens. */
  task?: string
  undo?: UndoMove
}

/** The look of `ActionToast` of @vet/ui, which holds one button: a claim offers two, to open the task and to take it back. */
function QueueToastBar({ toast, onOpen, onUndo, onClose }: { toast: QueueToast | null; onOpen: (task: string) => void; onUndo: (undo: UndoMove) => void; onClose: () => void }) {
  const { task, undo } = toast ?? {}
  return (
    <div
      role="status"
      aria-label="Kết quả thao tác"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-end px-4 mobile:bottom-[calc(var(--vet-tabbar-h)+env(safe-area-inset-bottom)+12px)] mobile:justify-center"
    >
      {toast ? (
        <div key={toast.id} className="animate-fade-in pointer-events-auto flex min-w-0 max-w-[min(520px,100%)] flex-wrap items-center gap-3 rounded-control bg-ink px-3.5 py-2.5 text-[13px] text-on-ink shadow-pop">
          <p className="m-0 min-w-0 flex-auto break-words">{toast.text}</p>
          <span className="flex shrink-0 items-center gap-2">
            {undo ? (
              <Button size="sm" className="mobile:h-11 mobile:px-4" onClick={() => onUndo(undo)}>
                Hoàn tác
              </Button>
            ) : null}
            {task ? (
              <Button size="sm" className="mobile:h-11 mobile:px-4" onClick={() => onOpen(task)}>
                Mở task
              </Button>
            ) : null}
            <button type="button" title="Đóng" aria-label="Đóng thông báo" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-control opacity-80 hover:opacity-100 mobile:size-11">
              <X className="size-4" aria-hidden />
            </button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
