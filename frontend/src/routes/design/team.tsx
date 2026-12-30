import { Plus, UserPlus } from 'lucide-react'
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ActionToast,
  Badge,
  Button,
  cn,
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
  useBoot,
  useMediaQuery,
  type Toast,
} from '@vet/ui'
import { CreateTaskDialog } from '../../components/design-task-dialogs'
import { TaskPicture } from '../../components/task-cell'
import { Due, KindTag } from '../../components/task-tags'
import { TaskTile } from '../../components/task-tile'
import { wordsOf } from '../../components/time-axis'
import { DESIGN_BOARD_PATH, DESIGN_FEATURE, designTaskPath, useDesignBoardOptions } from '../../lib/design-board-api'
import { useDesignTaskChanged } from '../../lib/design-board-realtime'
import { useWholeList, type WholeList } from '../../lib/design-queue-api'
import { shortDue, useMinute } from '../../lib/due'
import { lateDoing, useLateAnswered, useLateStep } from '../../lib/late-send'
import type { ListContext } from '../../lib/list-context'
import { taskTitle, WORK_STATUS_LABEL, workStatusOf } from '../../lib/task-look'
import type { DesignBoardFilters, DesignStoreOption, DesignTaskRow } from '../../types/design-board'
import { GiveDialog, MoveDialog } from './team-dialogs'
import { hotOf, LOAD_COLUMNS, matrixOf, type LoadColumn, type PersonLoad } from './team-load'

const LABEL = 'Tải việc của nhóm'
const TEAM_PATH = '/design/team'
const ORDER = 'due asc'
/** The pictures a cell shows, and the tasks a list shows before the rest is asked for. */
const IN_CELL = 6
const FREE_SHOWN = 12
const WAITING_SHOWN = 6

/** One object each for good: `useWholeList` reads again when it gets another. */
const OPEN = { open: 1, legacy: 0 } as const satisfies DesignBoardFilters
const SUBMITTED = { status: 'submitted', legacy: 0 } as const satisfies DesignBoardFilters
const FREE = { unassigned: 1, open: 1, legacy: 0 } as const satisfies DesignBoardFilters

const NO_STORES: DesignStoreOption[] = []
const CARD = 'min-w-0 rounded-card border border-line bg-surface'
const NOTHING = 'm-0 px-4 py-6 text-center text-[14px] text-muted'

/** Tải việc của nhóm (`/design/team`), for the Creative Lead: who holds what by when, what waits for a decision, and what nobody does yet. */
export function DesignTeam() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  // `design.task.manage` is wider: sellers, Staff and design partners hold it too.
  if (!hasFeature(boot.data, DESIGN_FEATURE.pointsManage)) return <NotFound />
  return <TeamScreen mayCreate={hasFeature(boot.data, DESIGN_FEATURE.create)} />
}

const contextOf = (list: WholeList, params: DesignBoardFilters): ListContext => ({ from: 'team', back: TEAM_PATH, names: list.rows?.map((row) => row.name) ?? [], params, order: ORDER, start: 0, total: list.total })

function TeamScreen({ mayCreate }: { mayCreate: boolean }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const navigate = useNavigate()
  const now = useMinute()
  const options = useDesignBoardOptions()
  const open = useWholeList(OPEN)
  const submitted = useWholeList(SUBMITTED)
  const free = useWholeList(FREE)
  const lists = [open, submitted, free]
  const [giving, setGiving] = useState<DesignTaskRow | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [toast, setToast] = useState<(Toast & { task: string }) | null>(null)

  const reload = () => lists.forEach((list) => list.reload())
  useDesignTaskChanged(reload, SCREEN_GAP_MS)
  useLateAnswered(reload)

  const designers = options.data?.designers
  const stores = options.data?.stores ?? NO_STORES
  const rows = open.rows
  const matrix = useMemo(() => (rows && designers ? matrixOf(rows, designers, now) : null), [rows, designers, now])
  // Until every task is read, nobody is said to have the most or the least.
  const complete = lists.every((list) => list.complete && !list.failed)
  const hot = matrix && complete ? hotOf(matrix) : null
  const counted = submitted.rows && free.rows
  const rest = counted ? `${formatNumber(submitted.total)} task chờ duyệt, ${formatNumber(free.total)} việc chưa có người làm.` : ''
  const moved = moving === null ? null : (matrix?.find((load) => load.designer === moving) ?? null)
  const failed = lists.filter((list) => list.failed)

  return (
    <div className="min-w-0">
      <div className="[&>div]:mb-1 [&>div]:items-center">
        <PageHeader
          title={LABEL}
          actions={
            mayCreate ? (
              <Button size="touch" onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                Tạo task
              </Button>
            ) : null
          }
        />
      </div>
      <p className="m-0 mb-4 min-h-[21px] text-[14px] text-muted [text-wrap:pretty]">
        {hot && rest ? (
          <>
            <b className="font-semibold text-danger-strong">{hot.name} đang quá tải so với nhóm</b>
            {`: ${formatNumber(hot.late)} việc trễ, ${formatNumber(hot.today)} việc phải xong hôm nay. `}
          </>
        ) : null}
        {rest}
      </p>
      {failed.length ? (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-warn-line bg-warn-bg px-4 py-2.5 text-[14px]">
          Chưa đọc hết việc của nhóm, nên chưa so được ai nặng ai nhẹ.
          <Button size="touch" onClick={() => failed.forEach((list) => (list.complete ? list.reload() : list.resume()))}>
            Thử lại
          </Button>
        </div>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)_336px] items-start gap-4 mid:grid-cols-1">
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <section aria-labelledby="team-held" className={CARD}>
            <Head id="team-held" title="Ai đang giữ gì, theo hạn">
              Bấm một ảnh để giao cho người khác.
            </Head>
            {matrix ? (
              matrix.length === 0 ? (
                <p className={NOTHING}>Chưa có Designer nào.</p>
              ) : (
                <Matrix matrix={matrix} hot={hot} now={now} phone={phone} context={contextOf(submitted, SUBMITTED)} onGive={setGiving} onMove={setMoving} />
              )
            ) : (
              <div className="p-4">{options.data ? <Waiting list={open} /> : options.error || options.offline ? <QueryState query={options}>{() => null}</QueryState> : <LoadingRows rows={5} />}</div>
            )}
          </section>
          <FreeTasks list={free} stores={stores} ready={matrix !== null} onGive={setGiving} />
        </div>
        <Submitted list={submitted} />
      </div>
      {giving && matrix ? <GiveDialog key={giving.name} task={giving} state={contextOf(giving.designer ? open : free, giving.designer ? OPEN : FREE)} matrix={matrix} complete={complete} onClose={() => setGiving(null)} /> : null}
      {moved && matrix ? <MoveDialog key={moved.designer} load={moved} matrix={matrix} complete={complete} now={now} onClose={() => setMoving(null)} /> : null}
      {mayCreate ? (
        <CreateTaskDialog
          open={creating}
          options={options.data}
          prefill={null}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false)
            setToast({ id: Date.now(), text: `Đã tạo task ${created.sku}`, next: 'Mở task', task: created.task })
            reload()
          }}
          onOpenTask={(name) => void navigate(designTaskPath(name))}
        />
      ) : null}
      <ActionToast toast={toast} onNext={() => (toast ? void navigate(designTaskPath(toast.task)) : undefined)} onClose={() => setToast(null)} />
    </div>
  )
}

/** A list before its first tasks: being read, or why it cannot be. */
const Waiting = ({ list }: { list: WholeList }) => (list.first.error || list.first.offline ? <QueryState query={list.first}>{() => null}</QueryState> : <LoadingRows rows={4} />)

function Head({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 px-4 pb-2.5 pt-3.5">
      <h2 id={id} className="m-0 text-[16px] font-semibold">
        {title}
      </h2>
      {children ? <span className="text-[13px] text-muted">{children}</span> : null}
    </div>
  )
}

const boardOf = (designer: string) => `${DESIGN_BOARD_PATH}?${new URLSearchParams({ designer, open: '1', legacy: '0' }).toString()}`

interface MatrixProps {
  matrix: readonly PersonLoad[]
  hot: PersonLoad | null
  now: Date
  /** The list a task handed in is opened from. */
  context: ListContext
  onGive: (task: DesignTaskRow) => void
  onMove: (designer: string) => void
}

function columnWords(column: LoadColumn, now: Date): { title: string; day?: string } {
  return column === 'waiting' ? { title: 'Chờ người khác' } : wordsOf(column, now)
}

function Matrix({ phone, ...props }: MatrixProps & { phone: boolean }) {
  const { matrix, hot, now, context, onGive, onMove } = props
  // A column for tasks with no deadline only while there are some.
  const columns = LOAD_COLUMNS.filter((column) => column !== 'none' || matrix.some((load) => load.held.none.length))
  const gone = matrix.findIndex((load) => load.gone)
  const cell = (load: PersonLoad, column: LoadColumn) => <Cell load={load} column={column} now={now} context={context} onGive={onGive} />
  const person = (load: PersonLoad) => <Person load={load} hot={load === hot} onMove={() => onMove(load.designer)} />
  if (phone)
    return (
      <ul role="list" aria-label={LABEL} className="m-0 list-none divide-y divide-divider border-t border-divider p-0">
        {matrix.map((load, index) => (
          <li key={load.designer} className="grid gap-2.5 px-4 py-3">
            {index === gone ? <p className="m-0 text-[13px] font-semibold text-muted">Người đã nghỉ</p> : null}
            {person(load)}
            {columns
              .filter((column) => load.held[column].length)
              .map((column) => (
                <div key={column} className="grid grid-cols-[92px_minmax(0,1fr)] items-start gap-2">
                  <span className={cn('pt-2.5 text-[13px]', column === 'late' ? 'font-semibold text-danger-strong' : 'text-muted')}>{columnWords(column, now).title}</span>
                  {cell(load, column)}
                </div>
              ))}
          </li>
        ))}
      </ul>
    )
  return (
    <table aria-label={LABEL} className="w-full table-fixed border-collapse text-left text-[14px]">
      <thead>
        <tr className="align-top text-[13px]">
          <th scope="col" className="w-[156px] border-y border-divider px-4 py-2 font-normal text-muted">
            Designer
          </th>
          {columns.map((column) => {
            const { title, day } = columnWords(column, now)
            return (
              <th key={column} scope="col" className={cn('border-y border-l border-divider px-2 py-2 font-semibold', column === 'today' && 'border-l-2 border-l-accent')}>
                {title}
                {day ? <span className="block font-normal text-muted">{day}</span> : null}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {matrix.map((load, index) => (
          <Fragment key={load.designer}>
            {index === gone ? (
              <tr>
                <th scope="rowgroup" colSpan={columns.length + 1} className="border-b border-divider bg-app px-4 py-1.5 text-[13px] font-semibold text-muted">
                  Người đã nghỉ
                </th>
              </tr>
            ) : null}
            <tr className="align-top [&:last-child>*]:border-b-0">
              <th scope="row" className="border-b border-divider px-4 py-2.5 font-normal">
                {person(load)}
              </th>
              {columns.map((column) => (
                <td key={column} className={cn('border-b border-l border-divider p-2', column === 'today' && 'border-l-2 border-l-accent', column === 'late' && load.held.late.length && 'bg-danger-bg')}>
                  {cell(load, column)}
                </td>
              ))}
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

function Person({ load, hot, onMove }: { load: PersonLoad; hot: boolean; onMove: () => void }) {
  return (
    <div className="grid min-w-0 justify-items-start gap-0.5">
      <Link to={boardOf(load.designer)} title="Xem việc trên Bảng thiết kế" className="max-w-full font-semibold text-fg [overflow-wrap:anywhere] hover:text-fg hover:underline">
        {load.name}
      </Link>
      <span className="text-[13px] text-muted">{load.todo ? `${formatNumber(load.todo)} việc phải làm` : load.held.waiting.length ? 'Không có việc phải làm' : 'Chưa có việc nào'}</span>
      {hot ? <Badge tone="critical">Quá tải</Badge> : null}
      {hot || load.gone ? (
        <Button size="sm" className="mt-1.5 whitespace-nowrap mobile:h-11" aria-label={`${load.gone ? 'Giao lại' : 'Chuyển bớt'} việc của ${load.name}`} onClick={onMove}>
          <UserPlus className="size-4" aria-hidden />
          {load.gone ? 'Giao lại' : 'Chuyển bớt'}
        </Button>
      ) : null}
    </div>
  )
}

function Cell({ load, column, now, context, onGive }: { load: PersonLoad; column: LoadColumn } & Pick<MatrixProps, 'now' | 'context' | 'onGive'>) {
  const held = load.held[column]
  if (!held.length) return null
  const more = held.length - IN_CELL
  return (
    <ul role="list" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {held.slice(0, IN_CELL).map((task) => (
        <li key={task.name}>
          <HeldTask task={task} now={now} context={context} onGive={onGive} />
        </li>
      ))}
      {more > 0 ? (
        <li>
          <Link
            to={boardOf(load.designer)}
            aria-label={`Xem thêm ${formatNumber(more)} việc của ${load.name}`}
            className="grid h-11 min-w-11 place-items-center rounded-[6px] border border-line bg-surface px-1 text-[13px] font-semibold tabular-nums text-fg hover:border-line-control"
          >
            +{formatNumber(more)}
          </Link>
        </li>
      ) : null}
    </ul>
  )
}

const PRESS = 'relative block rounded-[6px] border-0 bg-transparent p-0 transition-opacity hover:opacity-80'

/** One task a designer holds: a press gives it to another, or opens it when it was handed in and waits for a decision. */
function HeldTask({ task, now, context, onGive }: { task: DesignTaskRow } & Pick<MatrixProps, 'now' | 'context' | 'onGive'>) {
  const late = useLateStep(task.name)
  const status = workStatusOf(task)
  const words = [taskTitle(task), task.deadline ? `hạn ${shortDue(task.deadline, now)}` : 'chưa có hạn', status === 'paused' ? 'Đã tạm ngưng' : WORK_STATUS_LABEL[status]].join(', ')
  const picture = <TaskPicture task={task} className="size-11 border border-line" />
  // On its way to another: neither where it was nor to be given again.
  if (late)
    return (
      <span role="img" aria-label={`${taskTitle(task)}, ${lateDoing(late)}`} title={lateDoing(late)} className="block opacity-35">
        {picture}
      </span>
    )
  if (status === 'submitted')
    return (
      <Link to={designTaskPath(task.name)} state={context} aria-label={`Mở ${words}`} title={words} className={PRESS}>
        {picture}
      </Link>
    )
  return (
    <button type="button" aria-label={`Đổi người làm ${words}`} title={words} onClick={() => onGive(task)} className={PRESS}>
      {picture}
    </button>
  )
}

/** How many of a list are read when that is not all of it. */
const soFar = (list: WholeList) => (list.complete || !list.rows ? '' : ` (đã tải ${formatNumber(list.rows.length)})`)

function FreeTasks({ list, stores, ready, onGive }: { list: WholeList; stores: readonly DesignStoreOption[]; ready: boolean; onGive: (task: DesignTaskRow) => void }) {
  const [all, setAll] = useState(false)
  const rows = list.rows ?? []
  const context = contextOf(list, FREE)
  return (
    <section aria-labelledby="team-free" className={CARD}>
      <Head id="team-free" title="Chưa có người làm">
        {list.rows ? `${formatNumber(list.total)}, gấp nhất trước${soFar(list)}` : null}
      </Head>
      {!list.rows ? (
        <div className="p-4">
          <Waiting list={list} />
        </div>
      ) : rows.length === 0 ? (
        <p className={NOTHING}>Mọi việc đã có người làm.</p>
      ) : (
        <>
          <ul role="list" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-x-3.5 gap-y-4 px-4 pb-4 pt-1 mobile:grid-cols-2">
            {rows.slice(0, all ? undefined : FREE_SHOWN).map((task) => (
              <FreeTile key={task.name} task={task} stores={stores} context={context} ready={ready} onGive={onGive} />
            ))}
          </ul>
          {rows.length > FREE_SHOWN && !all ? (
            <Button size="sm" className="mx-4 mb-4 mobile:h-11" onClick={() => setAll(true)}>
              Xem cả {formatNumber(list.total)} việc
            </Button>
          ) : null}
        </>
      )}
    </section>
  )
}

function FreeTile({ task, stores, context, ready, onGive }: { task: DesignTaskRow; stores: readonly DesignStoreOption[]; context: ListContext; ready: boolean; onGive: (task: DesignTaskRow) => void }) {
  const late = useLateStep(task.name)
  const title = taskTitle(task)
  return (
    <TaskTile
      task={task}
      title={
        <Link to={designTaskPath(task.name)} state={context} className="text-fg after:absolute after:inset-0 hover:text-fg">
          {title}
        </Link>
      }
      sub={stores.find((store) => store.name === task.design_store)?.label || task.design_store}
      foot={
        <>
          <Due task={task} />
          <KindTag task={task} stores={stores} />
          <Button size="sm" className="relative z-[1] mt-1 basis-full mobile:h-11" aria-label={`Giao ${title}`} title={late ? lateDoing(late) : undefined} disabled={!ready || late !== null} onClick={() => onGive(task)}>
            Giao
          </Button>
        </>
      }
    />
  )
}

/** The tasks that wait for a decision. Who may take it is said by the page of each. */
function Submitted({ list }: { list: WholeList }) {
  const [all, setAll] = useState(false)
  const rows = list.rows ?? []
  const context = contextOf(list, SUBMITTED)
  return (
    <section aria-labelledby="team-submitted" className={CARD}>
      <Head id="team-submitted" title="Chờ duyệt">
        {list.rows ? `${formatNumber(list.total)}${soFar(list)}` : null}
      </Head>
      {!list.rows ? (
        <div className="p-4">
          <Waiting list={list} />
        </div>
      ) : rows.length === 0 ? (
        <p className={NOTHING}>Không có task nào chờ duyệt.</p>
      ) : (
        <>
          <ul role="list" className="m-0 list-none divide-y divide-divider border-t border-divider p-0">
            {rows.slice(0, all ? undefined : WAITING_SHOWN).map((task) => (
              <SubmittedRow key={task.name} task={task} context={context} />
            ))}
          </ul>
          {rows.length > WAITING_SHOWN && !all ? (
            <Button size="sm" className="mx-4 my-3 mobile:h-11" onClick={() => setAll(true)}>
              Xem cả {formatNumber(list.total)} task
            </Button>
          ) : null}
        </>
      )}
    </section>
  )
}

function SubmittedRow({ task, context }: { task: DesignTaskRow; context: ListContext }) {
  const late = useLateStep(task.name)
  const title = taskTitle(task)
  const to = task.requested_by_name || task.requested_by
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
      <TaskPicture task={task} className="size-14 border border-line" />
      <span className="min-w-0">
        <span title={title} className="block truncate font-semibold">
          {title}
        </span>
        <span className="block text-[13px] text-muted [overflow-wrap:anywhere]">
          {task.designer_name || task.designer || 'Designer'} gửi V{formatNumber(task.rounds_count)}
          {to ? ` cho ${to}` : ''}
        </span>
        <span className="block text-[13px] tabular-nums text-muted">{late ? lateDoing(late) : task.deadline ? `Hạn ${shortDue(task.deadline)}` : 'Chưa có hạn'}</span>
      </span>
      <Button size="sm" className="mobile:h-11" asChild>
        <Link to={designTaskPath(task.name, true)} state={context} aria-label={`Mở ${title} để duyệt`}>
          Mở
        </Link>
      </Button>
    </li>
  )
}
