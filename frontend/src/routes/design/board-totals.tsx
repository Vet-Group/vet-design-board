import { formatNumber } from '@vet/ui'
import type { DesignFilterTotals, DesignSourceTotal } from '../../types/design-board'

const part = (label: string, total: DesignSourceTotal) => `${label} ${formatNumber(total.tasks)} task · ${formatNumber(total.points)} điểm`

/**
 * What the filters in force match, said in the toolbar of every view: the tasks and the points of the done ones. The board's own
 * tasks and the rows taken over from Lark are said apart, never added up: their points are paid from different books.
 */
export function FilterTotals({ totals }: { totals: DesignFilterTotals | null }) {
  if (!totals) return null
  const parts = [totals.erp && part('ERP', totals.erp), totals.lark && part('Lark', totals.lark)].filter(Boolean)
  if (!parts.length) return null
  return (
    <p className="m-0 text-[12.5px] tabular-nums text-muted" title="Điểm là của các task đã xong">
      Tổng theo bộ lọc: {parts.join(' | ')}
    </p>
  )
}
