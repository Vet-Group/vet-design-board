import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { useState } from 'react'
import { Button, formatNumber } from '@vet/ui'
import type { DesignerStatsRow } from '../../types/design-board'

type SortKey = 'name' | 'done' | 'on_time_rate' | 'avg_revisions' | 'avg_lead_days'

const oneDecimal = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 0 })
const cellClass = 'whitespace-nowrap border-b border-divider px-3 py-2 text-right'
const firstClass = 'sticky left-0 z-[1] min-w-[120px] border-b border-divider bg-surface px-3 py-2 text-left font-normal [overflow-wrap:anywhere]'
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'done', label: 'Task xong' },
  { key: 'on_time_rate', label: 'Đúng hạn' },
  { key: 'avg_revisions', label: 'Vòng sửa TB' },
  { key: 'avg_lead_days', label: 'Ngày làm TB' },
]

const nameOf = (row: DesignerStatsRow): string => row.designer_name || row.designer

/** A metric the tasks could not give: a dash for the eye and words for a screen reader. */
export function Missing() {
  return (
    <>
      <span aria-hidden>—</span>
      <span className="sr-only">Chưa có dữ liệu</span>
    </>
  )
}

function SortHead({ label, active, direction, onSort, first }: { label: string; active: boolean; direction: 'asc' | 'desc'; onSort: () => void; first?: boolean }) {
  const Icon = !active ? ArrowUpDown : direction === 'asc' ? ArrowUp : ArrowDown
  return (
    <th scope="col" aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : undefined} className={`${first ? firstClass : cellClass} min-w-[72px] font-medium text-secondary`}>
      <button type="button" onClick={onSort} className={`inline-flex min-h-9 items-center gap-1 font-medium hover:text-heading mobile:min-h-11 ${first ? '' : 'justify-end text-right'}`}>
        {label}
        <Icon className={`size-3.5 shrink-0 ${active ? '' : 'opacity-60'}`} aria-hidden />
      </button>
    </th>
  )
}

/**
 * The performance of each designer in the month: tasks done, how many of those with a deadline were on time, the
 * returns before the approval and the days from claim to approval, on average. Sorted in the browser: a person's
 * month has a few dozen rows. A designer with no value for a metric sorts last, whichever way. The returns are a detail,
 * shown on request: how often a designer's work comes back is judged by the return rate of the Creative Lead's figures.
 */
export function DesignerPerformance({ rows, caption }: { rows: DesignerStatsRow[]; caption: string }) {
  const [sort, setSort] = useState<{ key: SortKey; direction: 'asc' | 'desc' }>({ key: 'done', direction: 'desc' })
  const [detail, setDetail] = useState(false)
  const columns = COLUMNS.filter((column) => detail || column.key !== 'avg_revisions')
  const value = (row: DesignerStatsRow): number | string | null => (sort.key === 'name' ? nameOf(row) : row[sort.key])
  const sorted = [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x === null || y === null) return Number(x === null) - Number(y === null)
    const order = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'vi') : Number(x) - Number(y)
    return (sort.direction === 'asc' ? order : -order) || nameOf(a).localeCompare(nameOf(b), 'vi')
  })
  const toggle = (key: SortKey) => setSort((now) => ({ key, direction: now.key === key ? (now.direction === 'asc' ? 'desc' : 'asc') : key === 'name' ? 'asc' : 'desc' }))
  const toggleDetail = () => {
    setDetail(!detail)
    // A table is never sorted by a column out of sight.
    if (detail && sort.key === 'avg_revisions') setSort({ key: 'done', direction: 'desc' })
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button size="sm" className="self-end mobile:h-11" aria-pressed={detail} onClick={toggleDetail}>
        Chi tiết vòng sửa
      </Button>
      <div className="overflow-x-auto rounded-card border border-divider">
        <table className="w-full border-collapse text-sm tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <SortHead first label="Designer" active={sort.key === 'name'} direction={sort.direction} onSort={() => toggle('name')} />
              {columns.map((column) => (
                <SortHead key={column.key} label={column.label} active={sort.key === column.key} direction={sort.direction} onSort={() => toggle(column.key)} />
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr key={row.designer}>
                <th scope="row" className={firstClass}>
                  {nameOf(row)}
                </th>
                <td className={cellClass}>{formatNumber(row.done)}</td>
                <td className={cellClass}>
                  {row.on_time_rate === null ? (
                    <Missing />
                  ) : (
                    <>
                      {percent.format(row.on_time_rate)} <span className="text-muted">({row.on_time}/{row.with_deadline})</span>
                    </>
                  )}
                </td>
                {detail ? <td className={cellClass}>{row.avg_revisions === null ? <Missing /> : formatNumber(row.avg_revisions)}</td> : null}
                <td className={cellClass}>{row.avg_lead_days === null ? <Missing /> : oneDecimal.format(row.avg_lead_days)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
