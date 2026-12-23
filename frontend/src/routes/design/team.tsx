import type { ColumnDef } from '@tanstack/react-table'
import { createSerializer, parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ActionToast,
  Button,
  cn,
  DataTable,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  ErrorNotice,
  Field,
  formatNumber,
  hasFeature,
  initials,
  LoadingRows,
  MOBILE_QUERY,
  Notice,
  NotFound,
  OfflineNotice,
  PageHeader,
  personColours,
  QueryState,
  SCREEN_GAP_MS,
  Select,
  TablePager,
  Textarea,
  todayInVietnam,
  useBoot,
  useMediaQuery,
  type Toast,
  type UiError,
} from '@vet/ui'
import { MAX_COMMENT } from '../../components/design-task-comments'
import { FactList } from '../../components/fact-list'
import { ListSkeleton } from '../../components/list-skeleton'
import { LoadBar } from '../../components/load-bar'
import { SortedTable } from '../../components/sorted-table'
import { TaskCards, TaskCell } from '../../components/task-cell'
import { Due, KindTag, StatusTag } from '../../components/task-tags'
import {
  DESIGN_BOARD_PATH,
  DESIGN_FEATURE,
  DESIGN_PRIORITIES,
  DESIGN_PRIORITY_LABEL,
  DESIGN_ROWS_PAGE,
  designTaskPath,
  useAddDesignComment,
  useAssignDesignTask,
  useDesignBoardOptions,
  useDesignOverview,
  useDesignRows,
  useSetDesignPriority,
} from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { useDesignPointsMonth } from '../../lib/design-points-api'
import type { ListContext } from '../../lib/list-context'
import { taskTitle } from '../../lib/task-look'
import type { DesignBoardFilters, DesignPriority, DesignStoreOption, DesignTaskRow } from '../../types/design-board'
import { byLoad, loadText, teamLoad, type DesignerLoad } from './team-load'

const LABEL = 'Tải việc của nhóm'
const FREE_LABEL = 'Chưa có người nhận'
const TEAM_PATH = '/design/team'
const TOAST_MS = 6000

const LOADS = ['load desc', 'load asc'] as const
const SORTS = ['due asc', 'due desc'] as const
const URL_STATE = {
  load: parseAsStringLiteral(LOADS).withDefault('load desc'),
  /** The order and the page of the tasks nobody holds. */
  sort: parseAsStringLiteral(SORTS).withDefault('due asc'),
  page: parseAsInteger.withDefault(1),
  /** The designer whose tasks are open in the popup, so the way back from one of them leads to it. */
  person: parseAsString,
}
const addressOf = createSerializer(URL_STATE)

/** The board's own open tasks with no designer. */
const FREE = { unassigned: 1, open: 1, legacy: 0 } as const satisfies DesignBoardFilters
const heldBy = (designer: string): DesignBoardFilters => ({ designer, open: 1, legacy: 0 })

const NO_STORES: DesignStoreOption[] = []
const reasonOf = (error: unknown): string => (error as UiError).detail || (error as UiError).title

/** Tải việc của nhóm (`/design/team`), for the Creative Lead: what each designer holds, and the tasks nobody holds, to give out. */
export function DesignTeam() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  // `design.task.manage` is wider: sellers, Staff and design partners hold it too.
  if (!hasFeature(boot.data, DESIGN_FEATURE.pointsManage)) return <NotFound />
  return <TeamScreen mayPoints={hasFeature(boot.data, DESIGN_FEATURE.pointsRead)} />
}

function TeamScreen({ mayPoints }: { mayPoints: boolean }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const navigate = useNavigate()
  const [url, setUrl] = useQueryStates(URL_STATE)
  const page = Math.max(1, url.page)
  const month = todayInVietnam().slice(0, 7)
  const overview = useDesignOverview({ month })
  const points = useDesignPointsMonth(month, mayPoints)
  const options = useDesignBoardOptions()
  const free = useDesignRows(FREE, page, url.sort)
  const stores = options.data?.stores ?? NO_STORES
  const [giving, setGiving] = useState<DesignTaskRow | null>(null)
  const [toast, setToast] = useState<(Toast & { task: string }) | null>(null)

  const reload = () => {
    overview.reload()
    free.reload()
    if (mayPoints) points.reload()
  }
  useDesignTaskChanged(reload, SCREEN_GAP_MS)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  // The last page empties as its tasks are given out: the one before it takes its place.
  const total = free.data?.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / DESIGN_ROWS_PAGE))
  const past = free.data !== null && !free.loading && page > lastPage
  useEffect(() => {
    if (past) void setUrl({ page: lastPage })
  }, [past, lastPage, setUrl])

  const cells = overview.data?.cells
  const designers = options.data?.designers
  const team = useMemo(() => (cells && designers ? byLoad(teamLoad(cells, designers), url.load === 'load asc') : null), [cells, designers, url.load])
  const most = Math.max(0, ...(team ?? []).map((row) => row.doing))
  const pointsOf = useMemo(() => new Map(points.data?.rows.map((row) => [row.designer, row.points])), [points.data])
  // A dash while the points are read, or when they cannot be; a designer with none this month has 0.
  const pointsText = (designer: string) => (points.data ? formatNumber(pointsOf.get(designer) ?? 0) : '—')
  const pointsLabel = `Điểm tháng ${Number(month.slice(5))}`

  const context: ListContext = {
    from: 'team',
    back: addressOf(TEAM_PATH, { ...url, person: null }),
    names: free.data?.rows.map((row) => row.name) ?? [],
    params: FREE,
    order: url.sort,
    start: (page - 1) * DESIGN_ROWS_PAGE,
    total,
  }
  const see = (row: DesignerLoad) => (
    <Button size="touch" aria-label={`Xem việc của ${row.name}`} onClick={() => void setUrl({ person: row.designer })}>
      Xem việc
    </Button>
  )
  const give = (task: DesignTaskRow) => (
    <Button size="touch" aria-label={`Giao việc ${taskTitle(task)}`} disabled={!team} onClick={() => setGiving(task)}>
      Giao việc
    </Button>
  )
  const person = url.person === null ? null : (team?.find((row) => row.designer === url.person) ?? null)

  const empty = <p className="m-0 px-4 py-10 text-center text-[14px] font-medium text-fg">Mọi việc đã có người nhận</p>
  const paging = { page, total, pageSize: DESIGN_ROWS_PAGE, loading: free.loading, onPageChange: (next: number) => void setUrl({ page: next }) }
  const pager = total > DESIGN_ROWS_PAGE
  const teamColumns = loadColumns({ most, see, points: mayPoints ? { label: pointsLabel, of: pointsText } : null })
  const taskColumns = freeColumns(stores, context, give)

  return (
    <div className="min-w-0">
      <PageHeader title={LABEL} />
      {/* The height of a small team, so the tasks under it do not jump once it is read. */}
      <div className="min-h-[240px]">
        {!team ? (
          options.error || options.offline ? (
            <QueryState query={options}>{() => null}</QueryState>
          ) : overview.error || overview.offline ? (
            <QueryState query={overview}>{() => null}</QueryState>
          ) : (
            <LoadingRows rows={5} />
          )
        ) : phone ? (
          <TeamCards team={team} most={most} see={see} points={mayPoints ? { label: pointsLabel, of: pointsText } : null} />
        ) : (
          <SortedTable columns={teamColumns.map((column) => column.id ?? '')} sort={url.load}>
            <DataTable<DesignerLoad>
              label={LABEL}
              columns={teamColumns}
              rows={team}
              total={team.length}
              page={1}
              pageSize={Math.max(1, team.length)}
              onPageChange={() => undefined}
              pager={false}
              sort={url.load}
              // The table takes the order away after the second way; here that is the turn of the first one.
              onSortChange={(sort) => void setUrl({ load: (sort || 'load asc') as (typeof LOADS)[number] })}
              getRowId={(row) => row.designer}
              density="compact"
              empty={<p className="m-0 px-4 py-10 text-center text-[14px] font-medium text-fg">Chưa có designer nào</p>}
            />
          </SortedTable>
        )}
      </div>
      <h2 className="mb-3 mt-7 text-[15px] font-semibold">
        {FREE_LABEL} {free.data ? <span className="font-normal text-muted">{formatNumber(total)}</span> : null}
      </h2>
      <div aria-busy={free.loading || undefined} className={cn('min-h-[320px] transition-opacity duration-150', free.loading && free.data && 'opacity-60')}>
        {!free.data ? (
          free.error || free.offline ? (
            <QueryState query={free}>{() => null}</QueryState>
          ) : (
            <ListSkeleton />
          )
        ) : phone ? (
          <>
            <TaskCards label={FREE_LABEL} rows={free.data.rows} stores={stores} hrefOf={(task) => designTaskPath(task.name)} state={context} action={give} empty={empty} />
            {pager ? (
              <div className="flex justify-end pt-3">
                <TablePager label={FREE_LABEL} compact {...paging} />
              </div>
            ) : null}
          </>
        ) : (
          <SortedTable columns={taskColumns.map((column) => column.id ?? '')} sort={url.sort}>
            <DataTable<DesignTaskRow>
              label={FREE_LABEL}
              columns={taskColumns}
              rows={free.data.rows}
              {...paging}
              // The rows stay, dimmed, while others are read.
              loading={false}
              pager={pager}
              briefPager
              totalNoun="task"
              sort={url.sort}
              onSortChange={(sort) => void setUrl({ sort: (sort || 'due asc') as (typeof SORTS)[number], page: null })}
              getRowId={(row) => row.name}
              density="compact"
              openOnRowClick
              onOpenRow={(name) => void navigate(designTaskPath(name), { state: context })}
              rowHref={(name) => designTaskPath(name)}
              empty={empty}
            />
          </SortedTable>
        )}
      </div>
      <PersonDialog person={person} back={addressOf(TEAM_PATH, url)} onClose={() => void setUrl({ person: null })} />
      {giving && team ? (
        <GiveDialog
          key={giving.name}
          task={giving}
          // Someone who holds work but is no designer any more is on the list above, and cannot be given a task.
          team={team.filter((row) => designers?.some((designer) => designer.name === row.designer))}
          onClose={() => setGiving(null)}
          onChanged={reload}
          onDone={(text) => {
            setToast({ id: Date.now(), text, next: 'Mở task', task: giving.name })
            setGiving(null)
          }}
        />
      ) : null}
      <ActionToast toast={toast} onNext={() => (toast ? void navigate(designTaskPath(toast.task), { state: context }) : undefined)} onClose={() => setToast(null)} />
    </div>
  )
}

function Person({ row }: { row: DesignerLoad }) {
  const { color, background } = personColours(row.designer)
  return (
    <span className="flex min-w-0 items-center gap-2.5 font-semibold">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full text-[12px]" style={{ color, background }}>
        {initials(row.name)}
      </span>
      <span title={row.name} className="truncate">
        {row.name}
      </span>
    </span>
  )
}

const Num = ({ value, bad = false }: { value: number; bad?: boolean }) => (
  <span className={cn('tabular-nums', !value ? 'text-muted' : bad ? 'font-semibold text-danger-strong' : null)}>{formatNumber(value)}</span>
)

/** The tasks in progress, and beside them the ones given but not claimed yet: these are on the way. */
function Load({ row, most }: { row: DesignerLoad; most: number }) {
  return (
    <span className="flex items-center gap-2.5">
      <LoadBar value={row.doing} most={most} label={`${row.name}, đang làm`} />
      {row.waiting ? <span className="whitespace-nowrap text-[12.5px] text-muted">chờ nhận {formatNumber(row.waiting)}</span> : null}
    </span>
  )
}

interface Points {
  label: string
  of: (designer: string) => string
}

function loadColumns({ most, see, points }: { most: number; see: (row: DesignerLoad) => ReactNode; points: Points | null }): ColumnDef<DesignerLoad>[] {
  const number = (id: string, label: string, width: string, cell: (row: DesignerLoad) => ReactNode): ColumnDef<DesignerLoad> => ({
    id,
    header: () => <span className="block text-right">{label}</span>,
    enableSorting: false,
    cell: ({ row }) => <span className={cn('block text-right', width)}>{cell(row.original)}</span>,
  })
  return [
    { id: 'name', header: 'Designer', enableSorting: false, meta: { grow: true }, cell: ({ row }) => <Person row={row.original} /> },
    { id: 'load', header: 'Đang làm', cell: ({ row }) => <span className="block w-[230px]"><Load row={row.original} most={most} /></span> },
    number('fix', 'Cần sửa', 'w-[64px]', (row) => <Num value={row.fix} />),
    number('late', 'Quá hạn', 'w-[64px]', (row) => <Num value={row.late} bad />),
    number('review', 'Chờ duyệt', 'w-[70px]', (row) => <Num value={row.review} />),
    ...(points ? [number('points', points.label, 'w-[92px]', (row) => <span className="tabular-nums">{points.of(row.designer)}</span>)] : []),
    { id: 'action', header: () => <span className="sr-only">Thao tác</span>, enableSorting: false, cell: ({ row }) => <span className="block w-[98px] text-right">{see(row.original)}</span> },
  ]
}

function TeamCards({ team, most, see, points }: { team: DesignerLoad[]; most: number; see: (row: DesignerLoad) => ReactNode; points: Points | null }) {
  return (
    <ul aria-label={LABEL} className="m-0 list-none divide-y divide-divider rounded-card border border-line bg-surface p-0">
      {team.map((row) => (
        <li key={row.designer} className="grid gap-2.5 px-3.5 py-3">
          <Person row={row} />
          <span className="flex items-center gap-2.5 text-[12.5px]">
            <span className="text-muted">Đang làm</span>
            <Load row={row} most={most} />
          </span>
          <span className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[12.5px]">
            <span>Cần sửa <Num value={row.fix} /></span>
            <span>Quá hạn <Num value={row.late} bad /></span>
            <span>Chờ duyệt <Num value={row.review} /></span>
            {points ? <span>Điểm {points.of(row.designer)}</span> : null}
          </span>
          <span className="grid">{see(row)}</span>
        </li>
      ))}
    </ul>
  )
}

function freeColumns(stores: readonly DesignStoreOption[], context: ListContext, give: (task: DesignTaskRow) => ReactNode): ColumnDef<DesignTaskRow>[] {
  return [
    {
      id: 'task',
      header: 'Task',
      enableSorting: false,
      meta: { grow: true, selfOpens: true },
      cell: ({ row }) => <TaskCell task={row.original} stores={stores} href={designTaskPath(row.original.name)} state={context} />,
    },
    { id: 'work', header: 'Trạng thái', enableSorting: false, cell: ({ row }) => <span className="block w-[112px]"><StatusTag task={row.original} /></span> },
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
    { id: 'due', header: 'Hạn', cell: ({ row }) => <span className="block w-[128px]"><Due task={row.original} /></span> },
    { id: 'action', header: () => <span className="sr-only">Thao tác</span>, enableSorting: false, cell: ({ row }) => <span className="block w-[98px] text-right">{give(row.original)}</span> },
  ]
}

/** "Xem việc": the open tasks a designer holds, by deadline, each leading to its page. */
function PersonDialog({ person, back, onClose }: { person: DesignerLoad | null; back: string; onClose: () => void }) {
  return (
    <Dialog open={person !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {person ? <PersonTasks person={person} back={back} onClose={onClose} /> : null}
    </Dialog>
  )
}

const HELD_ORDER = 'due asc'

function PersonTasks({ person, back, onClose }: { person: DesignerLoad; back: string; onClose: () => void }) {
  const params = heldBy(person.designer)
  const tasks = useDesignRows(params, 1, HELD_ORDER)
  useDesignTaskChanged(() => tasks.reload(), SCREEN_GAP_MS)
  const rows = tasks.data?.rows ?? []
  const total = tasks.data?.total ?? 0
  const context: ListContext = { from: 'team', back, names: rows.map((row) => row.name), params, order: HELD_ORDER, start: 0, total }
  return (
    <DialogContent title={person.name} description={`Việc đang mở, ${loadText(person)}`}>
      <DialogBody>
        <QueryState query={tasks} rows={4}>
          {() =>
            rows.length ? (
              <ul aria-label={`Việc của ${person.name}`} className="m-0 list-none divide-y divide-divider p-0">
                {rows.map((task) => (
                  <li key={task.name} className="grid grid-cols-[132px_minmax(0,1fr)_auto] items-center gap-3 py-2 mobile:grid-cols-[minmax(0,1fr)_auto]">
                    <Due task={task} className="mobile:order-3 mobile:col-span-2" />
                    <Link to={designTaskPath(task.name)} state={context} className="min-w-0 font-medium [overflow-wrap:anywhere]">
                      {taskTitle(task)}
                    </Link>
                    <StatusTag task={task} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 py-6 text-center text-muted">Không có việc đang mở</p>
            )
          }
        </QueryState>
      </DialogBody>
      <DialogFooter>
        {total > rows.length ? (
          <Button size="touch" variant="ghost" asChild>
            <Link to={`${DESIGN_BOARD_PATH}?${new URLSearchParams({ open: '1', designer: person.designer, legacy: '0' }).toString()}`}>Xem cả {formatNumber(total)} task</Link>
          </Button>
        ) : null}
        <Button size="touch" onClick={onClose}>
          Đóng
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

/**
 * "Giao việc": the designer, then the priority and the note, each a call of its own. Once the task is given it stays given: a later
 * part that fails is named, and only that part is tried again. It stays open while a call runs, to say how that ended.
 */
function GiveDialog({ task, team, onClose, onChanged, onDone }: { task: DesignTaskRow; team: readonly DesignerLoad[]; onClose: () => void; onChanged: () => void; onDone: (text: string) => void }) {
  const [designer, setDesigner] = useState('')
  const [priority, setPriority] = useState<DesignPriority>(task.priority)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<UiError | null>(null)
  const [given, setGiven] = useState(false)
  /** The priority the server holds. */
  const [saved, setSaved] = useState<DesignPriority>(task.priority)
  const [left, setLeft] = useState<string[]>([])
  const assign = useAssignDesignTask().run
  const prioritise = useSetDesignPriority().run
  const comment = useAddDesignComment().run
  const choices = useMemo(() => byLoad(team, true), [team])
  const chosen = choices.find((row) => row.designer === designer)

  const send = async () => {
    if (!chosen) return
    setBusy(true)
    setRefused(null)
    setLeft([])
    try {
      if (!given) {
        try {
          await assign({ task: task.name, designer, seen_status: task.status })
          setGiven(true)
        } catch (error) {
          setRefused(error as UiError)
          return
        }
      }
      const failed: string[] = []
      if (priority !== saved) {
        try {
          await prioritise({ task: task.name, priority })
          setSaved(priority)
        } catch (error) {
          failed.push(`Chưa đặt được ưu tiên: ${reasonOf(error)}`)
        }
      }
      if (note.trim()) {
        try {
          await comment({ name: task.name, body: note.trim() })
          setNote('')
        } catch (error) {
          failed.push(`Chưa gửi được ghi chú: ${reasonOf(error)}`)
        }
      }
      if (failed.length) setLeft(failed)
      else onDone(`Đã giao ${task.name} cho ${chosen.name}`)
    } finally {
      setBusy(false)
      // Also after a refusal: someone else may hold the task by now.
      onChanged()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent title="Giao việc" description={taskTitle(task)}>
        <DialogBody className="grid gap-3">
          <FactList
            rows={[
              ['Task', <span key="task" className="font-mono text-[12.5px]">{task.name}</span>],
              ['Hạn', <Due key="due" task={task} className="flex flex-wrap items-baseline gap-x-2" />],
            ]}
          />
          {refused ? <ErrorNotice error={refused} /> : null}
          {left.length ? (
            <Notice tone="warn" title={`Đã giao cho ${chosen?.name ?? designer}`}>
              {left.map((line) => (
                <p key={line} className="m-0">
                  {line}
                </p>
              ))}
            </Notice>
          ) : null}
          <Field label="Giao cho" hint={chosen ? `${chosen.name} ${loadText(chosen)}.` : 'Người ít việc đứng trước.'}>
            <Select value={designer} disabled={given || busy} onChange={(event) => setDesigner(event.target.value)}>
              <option value="" disabled>
                Chọn designer
              </option>
              {choices.map((row) => (
                <option key={row.designer} value={row.designer}>
                  {row.name}, {loadText(row)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Ưu tiên">
            <Select value={String(priority)} disabled={busy} onChange={(event) => setPriority(Number(event.target.value) as DesignPriority)}>
              {DESIGN_PRIORITIES.map((level) => (
                <option key={level} value={level}>
                  {DESIGN_PRIORITY_LABEL[level]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Ghi chú" hint="Hiện thành bình luận của task.">
            <Textarea rows={2} maxLength={MAX_COMMENT} disabled={busy} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button size="touch" disabled={busy} onClick={onClose}>
            {given ? 'Đóng' : 'Huỷ'}
          </Button>
          <Button size="touch" variant="primary" disabled={!chosen || busy} onClick={() => void send()}>
            {busy ? 'Đang giao…' : given ? 'Thử lại' : 'Giao việc'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
