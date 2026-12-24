import { Badge, formatNumber, parseServerDatetime } from '@vet/ui'
import { DESIGN_PRIORITY_LABEL } from '../../lib/design-board-api'
import type { DesignPriority } from '../../types/design-board'

/** Whole days a task is late, at least one: a deadline passed this morning reads "Quá hạn 1 ngày". */
export function lateDays(deadline: string, now: Date = new Date()): number {
  return Math.max(1, Math.ceil((now.getTime() - parseServerDatetime(deadline).getTime()) / 86_400_000))
}

/**
 * "Có sales · 12": how many orders hold the SKU of the task. Without any, the plain "Có Sales" a person marked on the
 * task, if they did. The server leaves `sales` out for a design partner, who is shown no count.
 */
export function SalesChip({ task }: { task: { sales?: number; has_sales: 0 | 1 } }) {
  if (task.sales) {
    return (
      <Badge tone="success" title={`${formatNumber(task.sales)} đơn có SKU này (không tính dòng đã huỷ)`}>
        Có sales · {formatNumber(task.sales)}
      </Badge>
    )
  }
  return task.has_sales ? <Badge tone="success">Có Sales</Badge> : null
}

/**
 * The sales of a task in its sheet, as two facts with their own words: how many orders hold its SKU (read live, the order
 * an order task was made from among them), and the "Có Sales" a person marked on the task (`Đánh giá`). The card's chip
 * joins them as "Có sales · 12", which beside a mark of "Không" reads as a contradiction. `reviewed`: "Đánh giá" is on the
 * page and shows the mark, so it is not said here too.
 */
export function SheetSales({ task, reviewed = false }: { task: { sales?: number; has_sales: 0 | 1 }; reviewed?: boolean }) {
  return (
    <>
      {task.sales ? (
        <Badge tone="neutral" title="Không tính dòng đã huỷ">
          {formatNumber(task.sales)} đơn có SKU này
        </Badge>
      ) : null}
      {task.has_sales && !reviewed ? <Badge tone="success">Có Sales</Badge> : null}
    </>
  )
}

/** "Ưu tiên khẩn" or "Ưu tiên cao" on a task; a normal task shows nothing. The words say it, the tone only helps. */
export function PriorityChip({ priority }: { priority: DesignPriority }) {
  if (priority < 1) return null
  return <Badge tone={priority === 2 ? 'critical' : 'attention'}>Ưu tiên {DESIGN_PRIORITY_LABEL[priority].toLowerCase()}</Badge>
}

/** "Gấp": an order task due within hours (`flow.is_due_soon`), on the card, the grid and the sheet. */
export function DueSoonBadge({ task }: { task: { due_soon?: boolean } }) {
  return task.due_soon ? <Badge tone="critical">Gấp</Badge> : null
}
