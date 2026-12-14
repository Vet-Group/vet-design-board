import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Button,
  ChartLegend,
  ColumnChart,
  MOBILE_QUERY,
  QueryState,
  RankedBars,
  Skeleton,
  StackedBar,
  formatNumber,
  useMediaQuery,
  type Query,
} from '@vet/ui'
import { DESIGN_STATUS_LABEL } from '../../lib/design-board-api'
import type { DesignOverview, DesignOverviewCell, LeadStats } from '../../types/design-board'
import { SortHead, cellClass, firstClass } from './designer-performance'

/** Under this many decided rounds a return rate says little: it is shown dimmed and says so. */
const FEW = 5
const NOBODY = 'Chưa nhận'
const EMPTY_REVIEW = 'Chưa có vòng nào được duyệt hay trả lại trong tháng này theo bộ lọc.'
const EMPTY_DONE = 'Chưa có task nào xong trong tháng này theo bộ lọc.'
const NO_KIND = 'Chưa phân loại'
const CLOCK_HOURS = 'Giờ đồng hồ, tính cả đêm và Chủ nhật.'
/** The places of the two lists of returns at most: a month with more kinds or designers shows the highest rates. */
const PLACES = 8

const oneDecimal = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 0 })
const hours = (value: number): string => `${oneDecimal.format(value)} giờ`
const dayMonth = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`

/** What the load table counts per designer, in the order of the board's columns, then the late ones. */
const LOAD = ['todo', 'in_progress', 'returned', 'submitted', 'paused', 'overdue'] as const
type Load = (typeof LOAD)[number]
const loadLabel = (key: Load): string => (key === 'overdue' ? 'Quá hạn' : DESIGN_STATUS_LABEL[key])

interface LoadRow extends Record<Load, number> {
  designer: string | null
  name: string
}

/** The overview's cells added up over the stores, one row per designer by name; the tasks nobody holds come last. */
function loadRows(cells: DesignOverviewCell[]): LoadRow[] {
  const rows = new Map<string, LoadRow>()
  for (const cell of cells) {
    const key = cell.designer ?? ''
    const row = rows.get(key) ?? { designer: cell.designer, name: cell.designer ? cell.designer_name || cell.designer : NOBODY, todo: 0, in_progress: 0, returned: 0, submitted: 0, paused: 0, overdue: 0 }
    for (const load of LOAD) row[load] += cell[load]
    rows.set(key, row)
  }
  return [...rows.values()]
}

function Missing() {
  return (
    <>
      <span aria-hidden>—</span>
      <span className="sr-only">Chưa có dữ liệu</span>
    </>
  )
}

function Kpi({ label, period, title, to, sub, children }: { label: string; period: string; title?: string; to?: string | null; sub?: string | null; children: ReactNode }) {
  return (
    <div title={title} className="flex min-w-0 flex-col gap-1 rounded-card border border-line p-4 mobile:first:col-span-2">
      <span className="text-[12.5px] text-muted">
        {label} · {period}
      </span>
      <span className="text-[24px] font-semibold tabular-nums leading-tight">
        {to ? (
          <Link to={to} className="inline-flex min-h-9 items-center underline mobile:min-h-11">
            {children}
          </Link>
        ) : (
          children
        )}
      </span>
      {sub ? <span className="text-[12.5px] text-fg-2">{sub}</span> : null}
    </div>
  )
}

function Block({ title, period, className, children }: { title: string; period: string; className?: string; children: ReactNode }) {
  return (
    <section className={`flex min-w-0 flex-col gap-3 rounded-card border border-line p-4 ${className ?? ''}`}>
      <h2 className="text-[13.5px] font-semibold">
        {title} <span className="font-normal text-muted">· {period}</span>
      </h2>
      {children}
    </section>
  )
}

function Empty({ text, filtered, onClear }: { text: string; filtered: boolean; onClear: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 text-[13.5px] text-fg-2">
      {text}
      {filtered ? (
        <Button size="sm" className="mobile:h-11" onClick={onClear}>
          Xoá bộ lọc
        </Button>
      ) : null}
    </div>
  )
}

function Rates({ label, rows, link }: { label: string; rows: { key: string; label: string; decided: number; returned: number; rate: number | null; to?: string | null }[]; link?: boolean }) {
  const shown = rows.slice(0, PLACES)
  return (
    <RankedBars
      label={label}
      places={PLACES}
      unit="trả lại"
      format={(value) => percent.format(value / 100)}
      rows={shown.map((row) => ({ key: row.key, label: row.label, value: (row.rate ?? 0) * 100 }))}
      renderLabel={(row) => {
        const source = shown.find((entry) => entry.key === row.key)
        if (!source) return row.label
        const few = source.decided < FEW
        const name = link && source.to ? (
          <Link to={source.to} className="text-fg underline-offset-2 hover:underline">
            {row.label}
          </Link>
        ) : (
          row.label
        )
        return (
          <span className={few ? 'text-muted' : undefined}>
            {name} <span className="text-muted">· {source.returned}/{source.decided} vòng{few ? ' · ít dữ liệu' : ''}</span>
          </span>
        )
      }}
    />
  )
}

function Load({ rows, caption, link }: { rows: LoadRow[]; caption: string; link: (designer: string) => string }) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const [sort, setSort] = useState<{ key: 'name' | Load; direction: 'asc' | 'desc' }>({ key: 'name', direction: 'asc' })
  const nobody = rows.find((row) => row.designer === null)
  const sorted = rows
    .filter((row) => row.designer !== null)
    .sort((a, b) => {
      const order = sort.key === 'name' ? a.name.localeCompare(b.name, 'vi') : a[sort.key] - b[sort.key]
      return (sort.direction === 'asc' ? order : -order) || a.name.localeCompare(b.name, 'vi')
    })
  const ordered = nobody ? [...sorted, nobody] : sorted
  const toggle = (key: 'name' | Load) => setSort((now) => ({ key, direction: now.key === key && now.direction === 'desc' ? 'asc' : key === 'name' ? 'asc' : 'desc' }))
  const name = (row: LoadRow) => (row.designer ? <Link to={link(row.designer)} className="underline-offset-2 hover:underline">{row.name}</Link> : row.name)
  if (phone) {
    return (
      <ul aria-label={caption} className="m-0 flex list-none flex-col gap-2 p-0">
        {ordered.map((row) => (
          <li key={row.designer ?? ''} className="flex flex-col gap-1 rounded-card border border-divider p-3 text-[13px]">
            <span className="min-h-9 font-medium [overflow-wrap:anywhere] mobile:min-h-11 mobile:content-center">{name(row)}</span>
            <span className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums text-fg-2">
              {LOAD.filter((load) => row[load] > 0).map((load) => (
                <span key={load}>
                  {loadLabel(load)} {formatNumber(row[load])}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className="overflow-x-auto rounded-card border border-divider">
      <table className="w-full border-collapse text-[13px] tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <SortHead first label="Designer" active={sort.key === 'name'} direction={sort.direction} onSort={() => toggle('name')} />
            {LOAD.map((load) => (
              <SortHead key={load} label={loadLabel(load)} active={sort.key === load} direction={sort.direction} onSort={() => toggle(load)} />
            ))}
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => (
            <tr key={row.designer ?? ''}>
              <th scope="row" className={firstClass}>
                {name(row)}
              </th>
              {LOAD.map((load) => (
                <td key={load} className={cellClass}>
                  {row[load] === 0 ? <span className="text-muted">0</span> : formatNumber(row[load])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The Creative Lead's figures of a month (`?tab=lead` of the overview): the waiting time for approval, the returned
 * rounds by kind of design and by designer, the tasks done per day and week, and what each designer holds now. `stats`
 * is `design_overview.lead_stats` and `overview` the board's counts (null for a person who does not read the board);
 * each block shows as soon as its own read is in. `link` is a list of the board under the same filters.
 */
export function LeadStatsView({
  stats,
  overview,
  month,
  filtered,
  onClear,
  link,
}: {
  stats: Query<LeadStats>
  overview: Query<DesignOverview> | null
  month: string
  filtered: boolean
  onClear: () => void
  link: (extra: Record<string, string>) => string
}) {
  const [grain, setGrain] = useState<'day' | 'week'>('day')
  const period = `tháng ${month.slice(5, 7)}`
  const overdue = overview?.data ? overview.data.cells.reduce((total, cell) => total + cell.overdue, 0) : null
  const empty = (text: string) => <Empty text={text} filtered={filtered} onClear={onClear} />
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <QueryState query={stats} rows={6}>
        {(data) => {
          const { review, pending, returns, throughput } = data
          const decided = review.decided
          const within = decided ? (review.buckets.le4h + review.buckets.h4_24) / decided : null
          return (
            <>
              <div className="grid grid-cols-5 gap-3 mobile:grid-cols-2">
                <Kpi
                  label="Chờ duyệt"
                  period="bây giờ"
                  to={pending.count > 0 ? link({ status: 'submitted' }) : null}
                  sub={pending.oldest_hours === null ? null : `lâu nhất ${hours(pending.oldest_hours)}`}
                  title={CLOCK_HOURS}
                >
                  {formatNumber(pending.count)}
                </Kpi>
                <Kpi label="Chờ duyệt TB" period={period} sub={within === null ? null : `${percent.format(within)} trong 24 giờ`} title={CLOCK_HOURS}>
                  {review.avg_hours === null ? <Missing /> : hours(review.avg_hours)}
                </Kpi>
                <Kpi label="Tỉ lệ trả lại" period={period} sub={decided ? `${formatNumber(decided)} vòng` : null}>
                  {returns.total.rate === null ? <Missing /> : percent.format(returns.total.rate)}
                </Kpi>
                <Kpi label="Task xong" period={period} sub={throughput.per_day === null ? null : `TB ${oneDecimal.format(throughput.per_day)}/ngày`}>
                  {formatNumber(throughput.total)}
                </Kpi>
                {overview ? (
                  <Kpi label="Quá hạn" period="bây giờ" to={overdue ? link({ due: 'overdue' }) : null}>
                    {overdue === null ? overview.loading ? <Skeleton className="h-7 w-12" /> : <Missing /> : formatNumber(overdue)}
                  </Kpi>
                ) : null}
              </div>
              <div className="grid grid-cols-3 gap-4 mobile:grid-cols-1">
                <Block title="Task xong" period={period} className="col-span-2 mobile:col-span-1">
                  {throughput.total === 0 ? (
                    empty(EMPTY_DONE)
                  ) : (
                    <>
                      <div role="group" aria-label="Xem theo" className="flex gap-1">
                        <Button size="sm" className="mobile:h-11" variant={grain === 'day' ? 'ink' : 'secondary'} aria-pressed={grain === 'day'} onClick={() => setGrain('day')}>
                          Ngày
                        </Button>
                        <Button size="sm" className="mobile:h-11" variant={grain === 'week' ? 'ink' : 'secondary'} aria-pressed={grain === 'week'} onClick={() => setGrain('week')}>
                          Tuần
                        </Button>
                      </div>
                      {grain === 'day' ? (
                        <ColumnChart
                          dense
                          label={`Task xong mỗi ngày trong ${period}`}
                          valueHeader="Số task"
                          columns={throughput.days.map((entry) => ({ key: entry.day, label: dayMonth(entry.day), axis: String(Number(entry.day.slice(8, 10))), value: entry.n, text: formatNumber(entry.n) }))}
                        />
                      ) : (
                        <ColumnChart
                          label={`Task xong mỗi tuần trong ${period}`}
                          valueHeader="Số task"
                          columns={throughput.weeks.map((entry) => ({ key: entry.week_start, label: dayMonth(entry.week_start), sub: entry.partial ? '(chưa đủ tuần)' : undefined, value: entry.n, text: formatNumber(entry.n) }))}
                        />
                      )}
                    </>
                  )}
                </Block>
                <Block title="Phân bố chờ duyệt" period={period}>
                  {decided === 0 ? (
                    empty(EMPTY_REVIEW)
                  ) : (
                    <>
                      <StackedBar
                        label={`Chờ duyệt ${period}: ${review.buckets.le4h} vòng đến 4 giờ, ${review.buckets.h4_24} vòng từ 4 đến 24 giờ, ${review.buckets.over24h} vòng trên 24 giờ`}
                        unit="vòng"
                        segments={[
                          { key: 'le4h', label: 'Đến 4 giờ', value: review.buckets.le4h, series: 1 },
                          { key: 'h4_24', label: '4–24 giờ', value: review.buckets.h4_24, series: 2 },
                          { key: 'over24h', label: 'Trên 24 giờ', value: review.buckets.over24h, series: 3 },
                        ]}
                      />
                      <ChartLegend
                        items={[
                          { label: `Đến 4 giờ: ${formatNumber(review.buckets.le4h)}`, series: 1 },
                          { label: `4–24 giờ: ${formatNumber(review.buckets.h4_24)}`, series: 2 },
                          { label: `Trên 24 giờ: ${formatNumber(review.buckets.over24h)}`, series: 3 },
                        ]}
                      />
                    </>
                  )}
                </Block>
              </div>
              <div className="grid grid-cols-2 gap-4 mobile:grid-cols-1">
                <Block title="Trả lại theo loại thiết kế" period={period}>
                  {decided === 0 ? (
                    empty(EMPTY_REVIEW)
                  ) : (
                    <Rates label={`Tỉ lệ trả lại theo loại thiết kế ${period}`} rows={returns.by_kind.map((row) => ({ ...row, key: row.kind ?? '', label: row.kind ?? NO_KIND }))} />
                  )}
                </Block>
                <Block title="Trả lại theo designer" period={period}>
                  {decided === 0 ? (
                    empty(EMPTY_REVIEW)
                  ) : (
                    <Rates
                      link
                      label={`Tỉ lệ trả lại theo designer ${period}`}
                      rows={returns.by_designer.map((row) => ({ ...row, key: row.designer, label: row.designer_name || row.designer, to: link({ designer: row.designer }) }))}
                    />
                  )}
                </Block>
              </div>
            </>
          )
        }}
      </QueryState>
      {overview ? (
        <Block title="Tải theo designer" period="bây giờ">
          <QueryState query={overview} rows={4}>
            {(data) => (data.cells.length === 0 ? empty('Không có task nào khớp bộ lọc.') : <Load rows={loadRows(data.cells)} caption="Việc mỗi designer đang ôm" link={(designer) => link({ designer })} />)}
          </QueryState>
        </Block>
      ) : null}
    </div>
  )
}
