import { Badge, formatNumber, formatServerDatetime, Notice, parseServerDatetime } from '@vet/ui'
import { DESIGN_PRIORITY_LABEL } from '../../lib/design-board-api'
import type { DesignPriority, DesignTaskFields, DesignTaskSheet as SheetData } from '../../types/design-board'
import type { NameOf } from '../design-task-decide-dialogs'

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
 * joins them as "Có sales · 12", which beside a mark of "Không" reads as a contradiction.
 */
export function SheetSales({ task }: { task: { sales?: number; has_sales: 0 | 1 } }) {
  return (
    <>
      {task.sales ? (
        <Badge tone="neutral" title="Không tính dòng đã huỷ">
          {formatNumber(task.sales)} đơn có SKU này
        </Badge>
      ) : null}
      {task.has_sales ? <Badge tone="success">Có Sales</Badge> : null}
    </>
  )
}

/** "Ưu tiên khẩn" or "Ưu tiên cao" on a task; a normal task shows nothing. The words say it, the tone only helps. */
export function PriorityChip({ priority }: { priority: DesignPriority }) {
  if (priority < 1) return null
  return <Badge tone={priority === 2 ? 'critical' : 'attention'}>Ưu tiên {DESIGN_PRIORITY_LABEL[priority].toLowerCase()}</Badge>
}

/**
 * "Mặt hàng": the item an order task draws the print file of, as the order shows it (read live, never copied onto the
 * task): the picture, what it is, the placement and the Print Specs. The customer's brief shows only to the person the
 * server gives it to (the designer who claimed the task, or whoever reads the customer's words on the line).
 */
/** "Gấp": an order task due within hours (`flow.is_due_soon`), on the card, the grid and the sheet. */
export function DueSoonBadge({ task }: { task: { due_soon?: boolean } }) {
  return task.due_soon ? <Badge tone="critical">Gấp</Badge> : null
}

/**
 * "Cần sửa", at the top of a returned task: who sent the last round back, when, and the reason the designer has to act on.
 * A warning notice, which a screen reader announces when the sheet opens.
 */
export function ReturnBanner({ data, nameOf }: { data: SheetData; nameOf: NameOf }) {
  const round = data.rounds.at(-1)
  if (data.task.status !== 'returned' || (round?.decision !== 'returned' && round?.decision !== 'withdrawn')) return null
  return (
    <Notice tone="warn" title="Cần sửa">
      <p className="m-0">
        {round.decision === 'withdrawn' ? 'Rút duyệt' : 'Trả sửa'} lần {round.round_no} · {nameOf(round.decided_by)}
        {round.decided_at ? ` · ${formatServerDatetime(round.decided_at)}` : ''}
      </p>
      <p className="m-0 mt-1 whitespace-pre-wrap font-medium">{round.return_reason ?? '—'}</p>
    </Notice>
  )
}

/** "Cần sửa file", at the top of an order task Fulfillment sent back: what to fix, which the designer's next submit replaces. */
export function FixBanner({ task }: { task: DesignTaskFields }) {
  if (!task.fix_requested) return null
  return (
    <Notice tone="warn" title="Cần sửa file">
      <p className="m-0 whitespace-pre-wrap font-medium">{task.fix_note ?? '—'}</p>
    </Notice>
  )
}
