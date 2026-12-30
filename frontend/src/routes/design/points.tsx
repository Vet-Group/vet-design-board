import type { ColumnDef } from '@tanstack/react-table'
import { parseAsString, useQueryStates } from 'nuqs'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ActionToast,
  type Toast,
  DataTable,
  DetailPanel,
  ErrorNotice,
  PageHeader,
  LoadingRows,
  OfflineNotice,
  QueryState,
  ReasonDialog,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Field,
  Input,
  useSession,
  useDensity,
  type UiError,
  formatDate,
  formatNumber,
  formatPercent,
  formatServerDatetime,
  todayInVietnam,
  useBoot,
  MOBILE_QUERY,
  useMediaQuery,
  orderLink,
  NotFound,
} from '@vet/ui'
import { MonthPicker } from '../../components/date-picker'
import { DESIGN_FEATURE, useDesignBoardOptions } from '../../lib/design-board-api'
import {
  TIER_LABEL,
  YEAR_MONTH,
  exportMonthUrl,
  mayReadPoints,
  monthLabel,
  shiftMonth,
  useCloseMonth,
  useDesignPointsMonth,
  useDesignerMonth,
  useReopenMonth,
  useSetMonthInputs,
} from '../../lib/design-points-api'
import { MiniPace } from './pace-bar'
import { DesignerPage } from './points-designer'
import { paceOf } from './points-month'
import { Fact, Fold, WorkTables } from './points-parts'
import type { DesignPointsMonth, DesignPointsRow, DesignerMonth, UnscoredRequest } from '../../types/design-points'

const TOAST_MS = 6000
const EMPTY = 'Chưa có điểm trong tháng này.'

type Track = (row: DesignPointsRow) => Parameters<typeof MiniPace>[0]
type NameOf = (user: string | null | undefined) => string

/** A number of the table, right-aligned in even figures so the columns compare. */
const Num = ({ children }: { children: ReactNode }) => <span className="block text-right tabular-nums">{children}</span>

/** A value typed by hand by the Creative Lead, which the formulas do not give. */
const Manual = () => (
  <Badge tone="line" className="ml-1.5">
    nhập tay
  </Badge>
)

function columns(nameOf: NameOf, track: Track, onEdit: ((row: DesignPointsRow) => void) | null): ColumnDef<DesignPointsRow>[] {
  const out: ColumnDef<DesignPointsRow>[] = [
    { id: 'designer', header: 'Designer', cell: ({ row }) => <span className="block min-w-[120px] font-sans text-[14px] font-semibold [overflow-wrap:anywhere]">{nameOf(row.original.designer)}</span> },
    { id: 'points', header: 'Điểm đạt', cell: ({ row }) => <span className="block text-[15px] font-semibold tabular-nums">{formatNumber(row.original.points)}</span> },
    {
      id: 'required_points',
      header: 'So với điểm yêu cầu',
      cell: ({ row }) => (
        <span className="grid w-[190px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5">
          {row.original.required_points > 0 ? <MiniPace {...track(row.original)} /> : <span />}
          <span className="whitespace-nowrap tabular-nums">
            {formatNumber(row.original.required_points)}
            {row.original.override_required ? <Manual /> : null}
          </span>
        </span>
      ),
    },
    {
      id: 'workdays',
      header: 'Ngày công',
      cell: ({ row }) => (
        <Num>
          {formatNumber(row.original.workdays)}
          {row.original.override_workdays ? <Manual /> : null}
        </Num>
      ),
    },
    { id: 'leave_days', header: 'Ngày nghỉ', cell: ({ row }) => <Num>{formatNumber(row.original.leave_days)}</Num> },
    { id: 'excess', header: 'Điểm dư', cell: ({ row }) => <Num>{formatNumber(row.original.excess)}</Num> },
    { id: 'ratio', header: '% vượt', cell: ({ row }) => <Num>{formatPercent(row.original.ratio * 100)}</Num> },
    { id: 'tier', header: 'Bậc thưởng', cell: ({ row }) => <span className="whitespace-nowrap">{TIER_LABEL[row.original.tier]}</span> },
    { id: 'bonus_amount', header: 'Thưởng (đ)', cell: ({ row }) => <Num>{formatNumber(row.original.bonus_amount)}</Num> },
  ]
  if (onEdit) {
    out.push({
      id: 'edit',
      header: () => <span className="sr-only">Thao tác</span>,
      meta: { tight: true },
      cell: ({ row }) => (
        <Button size="sm" data-edit={row.original.designer} onClick={() => onEdit(row.original)}>
          Sửa
        </Button>
      ),
    })
  }
  return out
}

/** A designer's row as a phone card. */
function RowCard({ row, nameOf, track }: { row: DesignPointsRow; nameOf: NameOf; track: Track }) {
  return (
    <span className="grid min-w-0 gap-1.5 text-left text-[13px]">
      <span className="flex items-baseline justify-between gap-3">
        <span className="font-semibold text-fg [overflow-wrap:anywhere]">{nameOf(row.designer)}</span>
        <span className="whitespace-nowrap tabular-nums text-muted">
          <span className="text-[16px] font-semibold text-fg">{formatNumber(row.points)}</span> / {formatNumber(row.required_points)}
        </span>
      </span>
      {row.required_points > 0 ? (
        <span className="block py-1">
          <MiniPace {...track(row)} />
        </span>
      ) : null}
      <span className="flex flex-wrap gap-x-3 text-muted tabular-nums">
        <span>Ngày công {formatNumber(row.workdays)}</span>
        <span className="text-fg">{TIER_LABEL[row.tier]}</span>
        <span>Thưởng {formatNumber(row.bonus_amount)} đ</span>
      </span>
    </span>
  )
}

/** The first line under the title: how many keep up, and whether the month is closed. */
function monthWords(page: DesignPointsMonth, month: string, everyone: boolean, nameOf: NameOf): string {
  const name = `Tháng ${Number(month.slice(5))}`
  if (page.status === 'closed') return page.closed_at ? `Đã chốt ${formatServerDatetime(page.closed_at)}, ${nameOf(page.closed_by)}.` : `${name} đã chốt.`
  const rows = page.rows.filter((row) => row.required_points > 0)
  if (!everyone || !rows.length) return `${name} chưa chốt.`
  const running = rows.some((row) => paceOf(month, row).due !== null)
  const kept = rows.filter((row) => row.points >= (paceOf(month, row).due ?? row.required_points)).length
  return `${formatNumber(kept)} trong ${formatNumber(rows.length)} người ${running ? 'theo kịp nhịp cần' : 'đủ điểm'}. ${name} chưa chốt.`
}

export function DesignPoints() {
  const boot = useBoot()
  if (!boot.data) return boot.error ? <ErrorNotice error={boot.error} /> : boot.offline ? <OfflineNotice onRetry={boot.reload} /> : <LoadingRows rows={6} />
  const features = boot.data.user.features
  if (!mayReadPoints(features)) return <NotFound />
  return <PointsScreen everyone={features.includes(DESIGN_FEATURE.pointsRead)} readsBoard={features.includes(DESIGN_FEATURE.read)} />
}

function PointsScreen({ everyone, readsBoard }: { everyone: boolean; readsBoard: boolean }) {
  const session = useSession()
  const [density] = useDensity(session.user, session.roles)
  const phone = useMediaQuery(MOBILE_QUERY)
  const [url, setUrl] = useQueryStates({ month: parseAsString, designer: parseAsString }, { history: 'push' })
  // A designer follows the month they work in; the people who pay read the month that just ended.
  const fallback = shiftMonth(todayInVietnam().slice(0, 7), everyone ? -1 : 0)
  const month = url.month && YEAR_MONTH.test(url.month) ? url.month : fallback
  const query = useDesignPointsMonth(month)
  const options = useDesignBoardOptions(readsBoard)
  const [editing, setEditing] = useState<DesignPointsRow | null>(null)
  const [asking, setAsking] = useState<'close' | 'reopen' | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const page = query.data
  const reopen = useReopenMonth()

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])
  const done = (text: string) => {
    setToast({ id: Date.now(), text })
    query.reload()
  }
  // The month names its people; the board's list of designers is a fallback for an answer without them.
  const nameOf: NameOf = (user) => (user ? page?.names?.[user] || options.data?.designers.find((one) => one.name === user)?.full_name || user : '—')
  const label = monthLabel(month)
  const can = page?.can
  const open = page?.rows.find((row) => row.designer === url.designer) ?? null
  const own = everyone ? null : (page?.rows[0] ?? null)
  const rows = page ? [...page.rows].sort((a, b) => b.points - a.points) : []
  const most = Math.max(1, ...rows.map((row) => Math.max(row.required_points * 1.15, row.points)))
  const track: Track = (row) => ({ label: `Điểm của ${nameOf(row.designer)}`, points: row.points, need: row.required_points, due: paceOf(month, row).due, most })
  const running = rows.some((row) => paceOf(month, row).due !== null)

  return (
    <div className="flex min-w-0 flex-col gap-4 [&>:first-child]:mb-0">
      <PageHeader
        title="Điểm thiết kế"
        subtitle={page && !query.error ? monthWords(page, month, everyone, nameOf) : '\u00a0'}
        actions={
          <>
            <MonthPicker aria-label="Tháng" className="w-[170px]" value={month} onChange={(next) => void setUrl({ month: next, designer: null })} />
            {can?.export ? (
              <Button asChild>
                <a href={exportMonthUrl(month)} download>
                  Xuất CSV
                </a>
              </Button>
            ) : null}
            {can?.close ? (
              <Button variant="primary" onClick={() => setAsking('close')}>
                Chốt tháng
              </Button>
            ) : null}
            {can?.reopen ? <Button onClick={() => setAsking('reopen')}>Mở lại tháng</Button> : null}
          </>
        }
      />
      {page?.unscored_requests && !query.error ? <UnscoredRequests count={page.unscored_requests} rows={page.unscored_rows ?? []} /> : null}
      {query.error ? (
        <div className="flex flex-col items-start gap-2">
          <ErrorNotice error={query.error} />
          <Button onClick={query.reload}>Thử lại</Button>
        </div>
      ) : !page ? (
        <LoadingRows rows={6} />
      ) : page.rows.length === 0 ? (
        <p className="m-0 rounded-card border border-line bg-surface px-6 py-12 text-center text-[14px] text-muted">{EMPTY}</p>
      ) : own ? (
        <DesignerPage month={month} row={own} linksBoard={readsBoard} />
      ) : (
        <>
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <DataTable<DesignPointsRow>
                label={`Điểm thiết kế ${label}`}
                columns={columns(nameOf, track, can?.set_inputs && !phone ? setEditing : null)}
                rows={rows}
                total={page.rows.length}
                page={1}
                pager={false}
                pageSize={page.rows.length}
                onPageChange={() => undefined}
                getRowId={(row) => row.designer}
                density={density}
                openRow={url.designer}
                onOpenRow={(designer) => void setUrl({ designer })}
                openOnRowClick
                renderCard={(row) => <RowCard row={row} nameOf={nameOf} track={track} />}
                empty={EMPTY}
              />
              <p className="m-0 mt-2 text-[13px] text-muted">Vạch đậm: đủ điểm tháng.{running ? ' Vạch đỏ: nhịp cần tới hết hôm qua.' : ''}</p>
            </div>
            <DetailPanel open={open !== null} title={open ? nameOf(open.designer) : 'Designer'} onClose={() => void setUrl({ designer: null })}>
              {open ? (
                <DesignerPanel
                  month={month}
                  row={open}
                  linksBoard={readsBoard}
                  onEdit={can?.set_inputs && phone ? () => setEditing(open) : null}
                />
              ) : null}
            </DetailPanel>
          </div>
          {page.leader ? <LeaderBlock leader={page.leader} nameOf={nameOf} /> : null}
        </>
      )}
      {editing ? (
        <InputsDialog
          month={month}
          row={editing}
          name={nameOf(editing.designer)}
          onClose={() => setEditing(null)}
          onDone={(text) => {
            setEditing(null)
            done(text)
          }}
        />
      ) : null}
      {asking === 'close' ? (
        <CloseDialog
          month={month}
          onClose={() => setAsking(null)}
          onDone={(text) => {
            setAsking(null)
            done(text)
          }}
        />
      ) : null}
      <ReasonDialog
        open={asking === 'reopen'}
        title={`Mở lại tháng ${label}`}
        description="Điểm của tháng được tính lại cho tới khi chốt lần nữa."
        reasonLabel="Lý do"
        confirmLabel="Mở lại tháng"
        run={async (reason) => {
          await reopen.run({ year_month: month, reason })
          return `Đã mở lại tháng ${label}`
        }}
        onClose={() => setAsking(null)}
        onDone={(text) => {
          setAsking(null)
          done(text)
        }}
      />
      <ActionToast toast={toast} onNext={() => setToast(null)} onClose={() => setToast(null)} />
    </div>
  )
}

function LeaderBlock({ leader, nameOf }: { leader: NonNullable<DesignPointsMonth['leader']>; nameOf: NameOf }) {
  return (
    <section aria-label="Trưởng nhóm" className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4">
      <h2 className="m-0 text-[14px] font-semibold">
        Trưởng nhóm <span className="font-normal text-muted">{nameOf(leader.leader)}</span>
      </h2>
      <dl className="m-0 flex flex-col gap-1.5">
        <Fact label="Tổng điểm dư team">{formatNumber(leader.team_excess)}</Fact>
        <Fact label="Đơn giá">{formatNumber(leader.rate)}</Fact>
        <Fact label="Thưởng (đ)">{formatNumber(leader.bonus)}</Fact>
      </dl>
    </section>
  )
}

/** The accepted requests of the month that score nothing for want of a design type, whoever drew them: for who manages the points. */
function UnscoredRequests({ count, rows }: { count: number; rows: UnscoredRequest[] }) {
  return (
    <div className="rounded-card border border-warn-line bg-warn-bg px-4 py-3 mobile:py-1">
      <Fold title={`Yêu cầu theo đơn chưa có loại thiết kế (${formatNumber(count)})`}>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
          {rows.map((request) => (
            <li key={request.name} className="flex flex-wrap gap-x-2">
              <Link to={orderLink(request.order, { design_request: request.name })} className="font-mono underline [word-break:break-all]">
                {request.design}
              </Link>
              <span className="tabular-nums text-muted">{formatDate(request.day)}</span>
              <span className="text-muted [overflow-wrap:anywhere]">{request.designer_name ?? '—'}</span>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  )
}

/** A designer's month in the side panel: the points per day, the work they come from and how often it passed. */
function DesignerPanel({
  month,
  row,
  linksBoard,
  onEdit,
}: {
  month: string
  row: DesignPointsRow
  linksBoard: boolean
  onEdit: (() => void) | null
}) {
  const detail = useDesignerMonth(month, row.designer)
  return (
    <div className="flex flex-col gap-4">
      {onEdit ? (
        <Button className="self-start" onClick={onEdit}>
          Sửa
        </Button>
      ) : null}
      <QueryState query={detail} rows={4}>
        {(data) => <DesignerDetail data={data} linksBoard={linksBoard} />}
      </QueryState>
    </div>
  )
}

function DesignerDetail({ data, linksBoard }: { data: DesignerMonth; linksBoard: boolean }) {
  return (
    <>
      <Fold title="Điểm theo ngày">
        {data.days.length === 0 ? (
          <p className="m-0 text-[13px] text-muted">—</p>
        ) : (
          <dl className="m-0 flex flex-col gap-1">
            {data.days.map((day) => (
              <Fact key={day.day} label={formatDate(day.day)}>
                {formatNumber(day.points)}
              </Fact>
            ))}
          </dl>
        )}
      </Fold>
      <WorkTables data={data} linksBoard={linksBoard} />
      <Fold title="Chất lượng duyệt">
        <dl className="m-0 flex flex-col gap-1">
          <Fact label="Duyệt lần đầu">{formatNumber(data.quality.first)}</Fact>
          <Fact label="Duyệt 2-3 lần">{formatNumber(data.quality.few)}</Fact>
          <Fact label="Trên 3 lần">{formatNumber(data.quality.many)}</Fact>
        </dl>
      </Fold>
    </>
  )
}

/** A number box of the inputs dialog: empty, or a number not below zero. */
const numberOrNull = (text: string): number | null => (text.trim() === '' ? null : Number(text))
const valid = (text: string): boolean => text.trim() === '' || (Number.isFinite(Number(text)) && Number(text) >= 0)

function InputsDialog({ month, row, name, onClose, onDone }: { month: string; row: DesignPointsRow; name: string; onClose: () => void; onDone: (text: string) => void }) {
  const save = useSetMonthInputs()
  const [workdays, setWorkdays] = useState(String(row.workdays))
  const [leave, setLeave] = useState(String(row.leave_days))
  const [required, setRequired] = useState(String(row.required_points))
  const [byHandDays, setByHandDays] = useState(row.override_workdays === 1)
  const [byHandRequired, setByHandRequired] = useState(row.override_required === 1)
  const [error, setError] = useState<UiError | null>(null)
  const ready =
    [workdays, leave, required].every(valid) && (!byHandDays || workdays.trim() !== '') && (!byHandRequired || required.trim() !== '')
  const submit = async () => {
    setError(null)
    try {
      await save.run({
        year_month: month,
        designer: row.designer,
        override_workdays: byHandDays ? 1 : 0,
        workdays: numberOrNull(workdays),
        leave_days: numberOrNull(leave) ?? 0,
        override_required: byHandRequired ? 1 : 0,
        required_points: numberOrNull(required),
      })
      onDone(`Đã lưu ${name}`)
    } catch (failure) {
      setError(failure as UiError)
    }
  }
  const box = (label: string, checked: boolean, onChange: (value: boolean) => void) => (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" className="size-4 accent-accent" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
  return (
    <Dialog open onOpenChange={(next) => (!next && !save.busy ? onClose() : undefined)}>
      <DialogContent title={`Nhập tay ${monthLabel(month)}, ${name}`}>
        <DialogBody>
          {error ? <ErrorNotice error={error} /> : null}
          <div className="grid grid-cols-3 gap-2 mobile:grid-cols-1">
            <Field label="Ngày công">
              <Input type="number" inputMode="decimal" min={0} step="0.5" value={workdays} onChange={(event) => setWorkdays(event.target.value)} />
            </Field>
            <Field label="Ngày nghỉ">
              <Input type="number" inputMode="decimal" min={0} step="0.5" value={leave} onChange={(event) => setLeave(event.target.value)} />
            </Field>
            <Field label="Điểm yêu cầu">
              <Input type="number" inputMode="decimal" min={0} step="0.1" value={required} onChange={(event) => setRequired(event.target.value)} />
            </Field>
          </div>
          {box('Dùng ngày công nhập tay', byHandDays, setByHandDays)}
          {box('Dùng điểm yêu cầu nhập tay', byHandRequired, setByHandRequired)}
        </DialogBody>
        <DialogFooter>
          <Button disabled={save.busy} onClick={onClose}>
            Huỷ
          </Button>
          <Button variant="primary" disabled={!ready || save.busy} onClick={() => void submit()}>
            {save.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CloseDialog({ month, onClose, onDone }: { month: string; onClose: () => void; onDone: (text: string) => void }) {
  const close = useCloseMonth()
  const [error, setError] = useState<UiError | null>(null)
  const label = monthLabel(month)
  const submit = async () => {
    setError(null)
    try {
      await close.run({ year_month: month })
      onDone(`Đã chốt tháng ${label}`)
    } catch (failure) {
      setError(failure as UiError)
    }
  }
  return (
    <Dialog open onOpenChange={(next) => (!next && !close.busy ? onClose() : undefined)}>
      <DialogContent title={`Chốt tháng ${label}?`} description="Điểm và thưởng của tháng giữ nguyên sau khi chốt.">
        {error ? (
          <DialogBody>
            <ErrorNotice error={error} />
          </DialogBody>
        ) : null}
        <DialogFooter>
          <Button disabled={close.busy} onClick={onClose}>
            Huỷ
          </Button>
          <Button variant="primary" disabled={close.busy} onClick={() => void submit()}>
            {close.busy ? 'Đang chốt…' : 'Chốt tháng'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
