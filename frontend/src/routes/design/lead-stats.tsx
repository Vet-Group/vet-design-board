import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Button,
  ChartLegend,
  ColumnChart,
  QueryState,
  RankedBars,
  StackedBar,
  cn,
  formatNumber,
  percentOf,
  type Query,
} from '@vet/ui'
import type { LeadStats } from '../../types/design-board'
import { Missing } from './designer-performance'

/** Under this many decided rounds a return rate says little: it is shown dimmed and says so. */
const FEW = 5
const EMPTY_REVIEW = 'Chưa có vòng nào được duyệt hay trả lại trong tháng này theo bộ lọc.'
const EMPTY_DONE = 'Chưa có task nào xong trong tháng này theo bộ lọc.'
const NO_KIND = 'Chưa phân loại'
const CLOCK_HOURS = 'Giờ đồng hồ, tính cả đêm và Chủ nhật.'
/** The places of the two lists of returns at most: a month with more kinds or designers shows the highest rates. */
const PLACES = 8

const oneDecimal = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
/** `part` of `whole` as a whole percentage; "<1%" above zero, and never "100%" while something is left out. */
const shareText = (part: number, whole: number): string => {
  const text = percentOf(part, whole)
  return text === '100%' && part < whole ? '99%' : text
}
const hours = (value: number): string => `${oneDecimal.format(value)} giờ`
const dayMonth = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`

function Kpi({ label, period, title, to, sub, value, children }: { label: string; period: string; title?: string; to?: string | null; sub?: string | null; value?: string; children: ReactNode }) {
  return (
    <div title={title} className="flex min-w-0 flex-col gap-1 rounded-card border border-line p-4">
      <span className="text-[12.5px] text-muted">
        {label} · {period}
      </span>
      <span className="text-[24px] font-semibold tabular-nums leading-tight">
        {to ? (
          <Link to={to} aria-label={`${label}: ${value ?? ''}`} className="inline-flex min-h-9 items-center underline mobile:min-h-11">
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

function Empty({ text, filtered = false, onClear }: { text: string; filtered?: boolean; onClear?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 text-[13.5px] text-fg-2">
      {text}
      {filtered && onClear ? (
        <Button size="sm" className="mobile:h-11" onClick={onClear}>
          Xoá lọc
        </Button>
      ) : null}
    </div>
  )
}

function Rates({
  label,
  noun,
  rows,
  link,
}: {
  label: string
  /** What the rows are, for "and 3 more …" under a list cut at its places. */
  noun: string
  rows: { key: string; label: string; decided: number; returned: number; rate: number | null; to?: string | null }[]
  link?: boolean
}) {
  const shown = rows.slice(0, PLACES)
  return (
    <>
      {/* On a phone the link of a row covers the whole row, so the row has to hold it. */}
      <div className="[&_li]:relative">
        <RankedBars
          label={label}
          places={PLACES}
          unit="trả lại"
          format={(value) => shareText(value, 100)}
          rows={shown.map((row) => ({ key: row.key, label: row.label, value: (row.rate ?? 0) * 100 }))}
          renderLabel={(row) => {
            const source = shown.find((entry) => entry.key === row.key)
            if (!source) return row.label
            const few = source.decided < FEW
            const name =
              link && source.to ? (
                <Link to={source.to} className="text-fg underline-offset-2 hover:underline mobile:after:absolute mobile:after:inset-0">
                  {row.label}
                </Link>
              ) : (
                row.label
              )
            return (
              // Only the name is cut when the row is short of room, never the counts or the "little data" note.
              <span className={cn('flex gap-1 mobile:font-sans', few && 'text-muted')}>
                <span className="min-w-0 truncate">{name}</span>
                <span className="shrink-0 text-muted">· {source.returned}/{source.decided} vòng{few ? ' · ít dữ liệu' : ''}</span>
              </span>
            )
          }}
        />
      </div>
      {rows.length > PLACES ? <span className="text-[12.5px] text-muted">và {formatNumber(rows.length - PLACES)} {noun} khác</span> : null}
    </>
  )
}

/**
 * The Creative Lead's figures of a month (`?tab=lead` of the overview): the waiting time for approval, the returned
 * rounds by kind of design and by designer, and the tasks done per day and week. `stats` is `design_overview.lead_stats`.
 * What each designer holds now, the late, waiting and done tasks are the counts of the page's first view, which `onLoad` opens. `link`
 * makes a list of the board under the same filters. Both are null for a person who cannot open the board: the figures
 * are then plain text.
 */
export function LeadStatsView({
  stats,
  month,
  filtered,
  onClear,
  link,
  onLoad,
}: {
  stats: Query<LeadStats>
  month: string
  filtered: boolean
  onClear: () => void
  link: ((extra: Record<string, string>) => string) | null
  onLoad: (() => void) | null
}) {
  const [grain, setGrain] = useState<'day' | 'week'>('day')
  const period = `tháng ${month.slice(5, 7)}`
  const to = (extra: Record<string, string>, show: boolean): string | null => (link && show ? link(extra) : null)
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <QueryState query={stats} rows={6}>
        {(data) => {
          const { review, pending, returns, throughput } = data
          const decided = review.decided
          const { le4h, h4_24, over24h } = review.buckets
          const noReview = decided === 0
          const noDone = throughput.total === 0
          // The first week of a month that starts midway names the first day of the month, not the Monday before it.
          const weekLabel = (start: string): string => dayMonth(start < `${month}-01` ? `${month}-01` : start)
          return (
            <>
              <div className="grid grid-cols-4 gap-3 mobile:grid-cols-2">
                {/* How many wait and how many are done are counts of the page's first view: said here only to a person who has not got it. */}
                <Kpi
                  label="Chờ duyệt lâu nhất"
                  period="bây giờ"
                  to={to({ status: 'submitted' }, pending.count > 0)}
                  value={pending.oldest_hours === null ? '' : hours(pending.oldest_hours)}
                  sub={pending.count === 0 ? 'Không có task chờ duyệt' : link ? null : `${formatNumber(pending.count)} task chờ duyệt`}
                  title={CLOCK_HOURS}
                >
                  {pending.oldest_hours === null ? <Missing /> : hours(pending.oldest_hours)}
                </Kpi>
                <Kpi label="Chờ duyệt TB" period={period} sub={noReview ? null : `${shareText(le4h + h4_24, decided)} trong 24 giờ`} title={CLOCK_HOURS}>
                  {review.avg_hours === null ? <Missing /> : hours(review.avg_hours)}
                </Kpi>
                <Kpi label="Tỉ lệ trả lại" period={period} sub={noReview ? null : `${formatNumber(decided)} vòng`}>
                  {noReview ? <Missing /> : shareText(returns.total.returned, decided)}
                </Kpi>
                <Kpi label="Task xong mỗi ngày TB" period={period} sub={link ? null : `${formatNumber(throughput.total)} task xong`}>
                  {throughput.per_day === null ? <Missing /> : oneDecimal.format(throughput.per_day)}
                </Kpi>
              </div>
              <div className="grid grid-cols-3 gap-4 mobile:grid-cols-1">
                <Block title="Task xong" period={period} className={noReview ? 'col-span-3 mobile:col-span-1' : 'col-span-2 mobile:col-span-1'}>
                  {noDone ? (
                    <Empty text={EMPTY_DONE} filtered={filtered && !noReview} onClear={onClear} />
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
                          columns={throughput.weeks.map((entry) => ({ key: entry.week_start, label: weekLabel(entry.week_start), sub: entry.partial ? '(chưa đủ tuần)' : undefined, value: entry.n, text: formatNumber(entry.n) }))}
                        />
                      )}
                    </>
                  )}
                </Block>
                {noReview ? null : (
                  <Block title="Phân bố chờ duyệt" period={period}>
                    <StackedBar
                      label={`Chờ duyệt ${period}: ${formatNumber(le4h)} vòng đến 4 giờ, ${formatNumber(h4_24)} vòng từ 4 đến 24 giờ, ${formatNumber(over24h)} vòng trên 24 giờ`}
                      unit="vòng"
                      segments={[
                        { key: 'le4h', label: 'Đến 4 giờ', value: le4h, series: 1 },
                        { key: 'h4_24', label: '4–24 giờ', value: h4_24, series: 3 },
                        { key: 'over24h', label: 'Trên 24 giờ', value: over24h, series: 2 },
                      ]}
                    />
                    <ChartLegend
                      items={[
                        { label: `Đến 4 giờ: ${formatNumber(le4h)}`, series: 1 },
                        { label: `4–24 giờ: ${formatNumber(h4_24)}`, series: 3 },
                        { label: `Trên 24 giờ: ${formatNumber(over24h)}`, series: 2 },
                      ]}
                    />
                  </Block>
                )}
              </div>
              {noReview ? (
                <Block title="Chờ duyệt và trả lại" period={period}>
                  <Empty text={EMPTY_REVIEW} filtered={filtered} onClear={onClear} />
                </Block>
              ) : (
                <div className="grid grid-cols-2 gap-4 mobile:grid-cols-1">
                  <Block title="Trả lại theo loại thiết kế" period={period}>
                    <Rates noun="loại" label={`Tỉ lệ trả lại theo loại thiết kế ${period}`} rows={returns.by_kind.map((row) => ({ ...row, key: row.kind ?? '', label: row.kind ?? NO_KIND }))} />
                  </Block>
                  <Block title="Trả lại theo designer" period={period}>
                    <Rates
                      link={link !== null}
                      noun="designer"
                      label={`Tỉ lệ trả lại theo designer ${period}`}
                      rows={returns.by_designer.map((row) => ({ ...row, key: row.designer, label: row.designer_name || row.designer, to: to({ designer: row.designer }, true) }))}
                    />
                  </Block>
                </div>
              )}
            </>
          )
        }}
      </QueryState>
      {onLoad ? (
        <Button size="sm" className="justify-self-start mobile:h-11" onClick={onLoad}>
          Xem tải và task quá hạn theo designer
        </Button>
      ) : null}
    </div>
  )
}
