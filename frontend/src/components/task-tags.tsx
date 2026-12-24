import { RotateCcw } from 'lucide-react'
import { Badge, cn, formatNumber, formatServerDayTime } from '@vet/ui'
import { dueNote } from '../lib/due'
import { kindOf, WORK_KIND_LABEL, WORK_STATUS, WORK_STATUS_LABEL, workStatusOf, type WorkKind } from '../lib/task-look'
import type { DesignStoreOption, DesignTaskCard, DesignTaskStatus } from '../types/design-board'

/** What the tone of a status cannot say: a new task stands out, a fix has an edge, a void one is struck out. */
const STATUS_LOOK: Partial<Record<DesignTaskStatus, string>> = {
  todo: 'bg-info text-on-ink',
  returned: 'border-critical-line font-semibold',
  void: 'border-dashed border-line-strong text-muted line-through',
}

/**
 * The status of one task. It works out the status itself (`workStatusOf`), so an order task done with a fix asked of it reads
 * "Cần sửa" wherever it shows. `labels`: the words of the older screens (`DESIGN_STATUS_LABEL`), in the same look.
 */
export function StatusTag({ task, labels = WORK_STATUS_LABEL }: { task: { status: DesignTaskStatus; fix_requested?: 0 | 1 }; labels?: Record<DesignTaskStatus, string> }) {
  const status = workStatusOf(task)
  return (
    <Badge tone={WORK_STATUS[status].tone} className={STATUS_LOOK[status]}>
      {status === 'returned' ? <RotateCcw className="size-3" aria-hidden /> : null}
      {labels[status]}
    </Badge>
  )
}

/** Kinds are an outline in a store colour of the tokens, so a kind never reads as a status. */
const KIND_LOOK: Record<WorkKind, string> = {
  order: 'text-(color:--vet-store-11)',
  templates: 'text-(color:--vet-store-9)',
  video: 'text-(color:--vet-store-2)',
  internal: 'text-(color:--vet-store-4)',
}

export function KindTag({ task, stores }: { task: Pick<DesignTaskCard, 'work_type' | 'design_store'>; stores: readonly Pick<DesignStoreOption, 'name' | 'internal'>[] }) {
  const kind = kindOf(task, stores)
  return (
    <Badge tone="line" className={cn('border-[color-mix(in_srgb,currentColor_45%,transparent)]', KIND_LOOK[kind])}>
      {WORK_KIND_LABEL[kind]}
    </Badge>
  )
}

/** A row taken over from Lark, which only reads. */
export const LarkTag = () => (
  <Badge tone="line" className="shrink-0 px-1.5 text-[11px] text-muted">
    Lark
  </Badge>
)

type DueTask = Pick<DesignTaskCard, 'deadline' | 'overdue' | 'due_soon' | 'rounds_count' | 'status' | 'fix_requested'>

/** The line under a deadline: how far it is, or for a task nobody is late with, what it waits for. */
function noteOf(task: DueTask, now?: Date): string {
  if (task.overdue) return dueNote(task.deadline, now)
  switch (workStatusOf(task)) {
    case 'submitted':
      return `đã gửi V${formatNumber(task.rounds_count)}`
    case 'paused':
      return 'tạm ngưng'
    case 'done':
      return 'đã xong'
    case 'void':
      return 'đã huỷ'
    default:
      return dueNote(task.deadline, now)
  }
}

/** The deadline of a task over how far it is: red once late, orange when near, as the server says (`overdue`, `due_soon`). */
export function Due({ task, now, big = false, className }: { task: DueTask; now?: Date; big?: boolean; className?: string }) {
  if (!task.deadline) return <span className={cn('text-muted', className)}>—</span>
  const colour = task.overdue ? 'text-danger-strong' : task.due_soon ? 'text-warn' : null
  return (
    <span className={cn('inline-grid whitespace-nowrap', big && 'justify-items-end', className)}>
      <span className={cn(colour, colour && 'font-semibold', big && 'text-[20px] font-semibold leading-[26px]')}>{formatServerDayTime(task.deadline)}</span>
      <span className={cn(big ? 'text-[13px]' : 'text-[12.5px]', colour ?? 'text-muted')}>{noteOf(task, now)}</span>
    </span>
  )
}
