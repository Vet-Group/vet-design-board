import { useEffect, useState } from 'react'
import { Skeleton, formatNumber, type UiError } from '@vet/ui'
import { useCountTo } from './board-motion'
import type { DesignFilterTotals, DesignSourceTotal } from '../../types/design-board'

/** How long a screen reader waits for the numbers to settle before it says them once. */
const SAY_MS = 600

/** Whether the filters match tasks of the board and rows taken over from Lark at once: their points are then never one sum. */
const bothSources = (totals: DesignFilterTotals): boolean => Boolean(totals.erp?.tasks && totals.lark?.tasks)

const said = (label: string, total: DesignSourceTotal) => `${label}${formatNumber(total.tasks)} task · Điểm task ${formatNumber(total.points)}`

function Source({ label, total, tasksBelow = false }: { label: string; total: DesignSourceTotal; tasksBelow?: boolean }) {
  const tasks = useCountTo(total.tasks)
  const points = useCountTo(total.points)
  return (
    <span aria-hidden>
      {tasksBelow ? null : (
        <>
          {label}
          <b className="font-semibold text-fg">{formatNumber(tasks ?? 0)}</b> task ·{' '}
        </>
      )}
      Điểm task <b className="font-semibold text-fg">{formatNumber(points ?? 0)}</b>
    </span>
  )
}

/**
 * What the filters in force match, said in the result line of every view: the tasks and the points of the done ones. The board's own
 * tasks and the rows taken over from Lark are said apart, never added up: their points are paid from different books. The line
 * keeps its place: two bars on the first read, the old numbers dimmed while new ones come, "—" on an error, and the real zero.
 * `footer`: the grid's bar already counts the tasks of a single source, so only its points are drawn: the bar's own column of
 * points may be scrolled away or hidden. A screen reader still hears the whole line.
 */
export function FilterTotals({ totals, loading = false, error = null, quiet = false, footer = false }: { totals: DesignFilterTotals | null; loading?: boolean; error?: UiError | null; quiet?: boolean; footer?: boolean }) {
  const sources = totals
    ? [
        totals.erp && { label: totals.lark ? 'ERP ' : '', total: totals.erp },
        totals.lark && { label: 'Lark ', total: totals.lark },
        totals.lark && totals.lark_unmapped && { label: 'Lark chưa gắn designer ', total: totals.lark_unmapped },
      ].filter((entry) => entry !== null && entry !== undefined)
    : []
  const single = footer && totals !== null && !bothSources(totals)
  const drawn = single ? sources.filter((entry) => entry.total.tasks > 0) : sources
  const text = sources.map((entry) => said(entry.label, entry.total)).join('; ')
  // One announcement after the numbers settle, never the frames of the count.
  const [spoken, setSpoken] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setSpoken(text), SAY_MS)
    return () => clearTimeout(timer)
  }, [text])
  if (!totals && loading) return footer ? null : <Skeleton className="h-4 w-56" />
  if (!totals && error) return <span title={error.detail || error.title}>—</span>
  if (!sources.length) return null
  return (
    // `quiet` is the copy of the line that shows while the panel is open: the line behind it is the one that speaks.
    <div role={quiet ? undefined : 'status'} aria-hidden={quiet || undefined} aria-atomic={quiet ? undefined : true} aria-busy={loading || undefined} className={`flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-[12.5px] tabular-nums text-muted transition-opacity duration-150 ${loading ? 'opacity-50' : ''}`}>
      {quiet ? null : <span className="sr-only">{spoken}</span>}
      {drawn.map((entry) => (
        <Source key={entry.label} label={entry.label} total={entry.total} tasksBelow={single && entry.total !== totals.lark_unmapped} />
      ))}
    </div>
  )
}
