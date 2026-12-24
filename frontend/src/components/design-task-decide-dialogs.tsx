import { useState } from 'react'
import {
  ChangeBlock,
  FieldRow,
  ReasonField,
  Button,
  Field,
  Textarea,
  formatNumber,
  formatServerDatetime,
  fromDatetimeLocal,
  parseServerDatetime,
} from '@vet/ui'
import { DeadlineField } from './deadline-picker'
import { Pictures, RoundFileCheck, roundPictures, type Picture } from './design-round-images'
import { ReferenceCompare } from './design-reference-compare'
import { FixedChecklist } from './design-round-pins'
import { editSummary } from '../lib/design-round-edit'
import { BackWord, CategoryPicker, DesignerSelect, isPast, PAST_DEADLINE, Step, useRequiredReason, useStepRun, type StepDone, type TaskPrefill } from './design-task-dialogs'
import { DESIGN_STATUS_LABEL, type MoveRunner, newRequestKey, skuLabel, useApproveDesignTask, useChangeDesignCategory, usePauseDesignTask, useReturnDesignTask, useReviseDesignTask, useVoidDesignSku, useVoidDesignTask, useWithdrawDesignApproval } from '../lib/design-board-api'
import type { DesignBoardOptions, DesignTaskFields, DesignTaskRound } from '../types/design-board'

/** A person's name from the designers the board knows, else their user id. */
export type NameOf = (user: string | null | undefined) => string

/**
 * "Duyệt kết quả", in the order of a decision box (workspace rule 1): the change, then who handed in what and when,
 * then the note and the buttons. The note is needed only to send the work back ("Trả sửa"); the decision names the
 * round the person saw, so a newer round is never decided unseen.
 */
export function DecisionStep({
  task,
  round,
  references = [],
  answered,
  nameOf,
  move,
  onBack,
  onDone,
}: {
  task: DesignTaskFields
  round: DesignTaskRound
  /** The images of the brief the round may be compared with ("So sánh với ảnh tham khảo"). */
  references?: Picture[]
  /** The earlier round whose notes this one answers: which are fixed is part of the decision. */
  answered?: DesignTaskRound
  nameOf: NameOf
  move: MoveRunner
  onBack: () => void
  onDone: StepDone
}) {
  const [note, setNote] = useState('')
  const approve = useApproveDesignTask()
  const giveBack = useReturnDesignTask()
  const step = useStepRun(onDone)
  const pictures = roundPictures(round)
  // A pin stays when its image leaves the round ("Sửa kết quả"): only the pins of the images the round holds count.
  const pinned = round.pins?.filter((pin) => pictures.some((picture) => picture.url === pin.file_url)).length ?? 0
  const edited = editSummary(round)
  return (
    <Step
      title="Duyệt kết quả"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button
            disabled={note.trim() === '' || step.busy}
            onClick={() =>
              void step.run(async () => {
                await move(task.name, 'returned', () => giveBack.run({ task: task.name, seen_round: round.round_no, seen_edits: round.edits, reason: note.trim() }))
                return `Đã trả sửa ${skuLabel(task.sku)}`
              })
            }
          >
            Trả sửa
          </Button>
          <Button
            variant="primary"
            disabled={step.busy}
            onClick={() =>
              void step.run(async () => {
                await move(task.name, 'done', () => approve.run({ task: task.name, seen_round: round.round_no, seen_edits: round.edits }))
                return `Đã duyệt ${skuLabel(task.sku)}`
              })
            }
          >
            Duyệt
          </Button>
        </>
      }
    >
      {pictures.length ? (
        <div className="mx-auto flex w-full max-w-[560px] flex-col gap-1">
          <Pictures size="large" pictures={pictures.slice(0, 1)} />
          {pictures.length > 1 ? <p className="m-0 text-[12.5px] text-muted">Còn {formatNumber(pictures.length - 1)} ảnh khác trong mục Thiết kế.</p> : null}
        </div>
      ) : null}
      <ReferenceCompare references={references} round={round} />
      {answered ? <FixedChecklist round={answered} /> : null}
      <ChangeBlock
        title="Thay đổi"
        fields={[{ field: 'status', label: 'Trạng thái', state: 'changed', before: DESIGN_STATUS_LABEL.submitted, value: DESIGN_STATUS_LABEL.done }]}
      />
      <div className="flex flex-col gap-1">
        <FieldRow label="Kết quả">
          Lần {formatNumber(round.round_no)} · {nameOf(round.designer)} · {formatServerDatetime(round.submitted_at)}
        </FieldRow>
        {edited ? <p className="m-0 text-[12.5px] text-muted">{edited}</p> : null}
        {pinned ? <FieldRow label="Ghim trên ảnh">{formatNumber(pinned)}</FieldRow> : null}
      </div>
      <RoundFileCheck round={round} />
      <Field label="Lý do trả sửa" hint={note.trim() === '' ? 'Gõ lý do để trả sửa.' : undefined}>
        <Textarea rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
    </Step>
  )
}

export type ReasonAction = 'pause' | 'void' | 'void_sku' | 'withdraw_approval'

/** The most the server takes for the reason of a pause. */
const PAUSE_LENGTH = 1000
const REASON_TITLE: Record<ReasonAction, string> = { pause: 'Tạm ngưng việc này', void: 'Huỷ task', void_sku: 'Huỷ SKU', withdraw_approval: 'Rút duyệt' }

/**
 * "Tạm ngưng", "Huỷ task" (before approval: the task and its number), "Huỷ SKU" (a done task keeps its points),
 * "Rút duyệt" (a done task goes back to "Cần sửa", its points gone until it is approved again): a reason, required. "Huỷ task" may go on to "Tạo task" with a new number for the same
 * brief ("Tạo task mới với số mới"), which takes over the voided task.
 */
export function ReasonStep({
  action,
  task,
  move,
  onBack,
  onDone,
  onReplace,
}: {
  action: ReasonAction
  task: DesignTaskFields
  move: MoveRunner
  onBack: () => void
  onDone: StepDone
  onReplace: (prefill: TaskPrefill) => void
}) {
  const [reason, setReason] = useState('')
  const [replace, setReplace] = useState(false)
  const required = useRequiredReason(reason)
  const pause = usePauseDesignTask()
  const voidTask = useVoidDesignTask()
  const voidSku = useVoidDesignSku()
  const withdrawApproval = useWithdrawDesignApproval()
  const step = useStepRun(onDone)
  const title = REASON_TITLE[action]
  const confirm = (event: { currentTarget: Element }) => {
    if (!required.ready(event)) return
    void step.run(async () => {
      const text = reason.trim()
      if (action === 'pause') {
        await move(task.name, 'paused', () => pause.run({ task: task.name, seen_status: task.status, reason: text }))
        return `Đã tạm ngưng ${skuLabel(task.sku)}`
      }
      if (action === 'withdraw_approval') {
        await move(task.name, 'returned', () => withdrawApproval.run({ task: task.name, seen_round: task.rounds_count, reason: text }))
        return `Đã rút duyệt ${skuLabel(task.sku)}`
      }
      if (action === 'void_sku') {
        await voidSku.run({ task: task.name, reason: text })
        return `Đã huỷ SKU ${skuLabel(task.sku)}`
      }
      await move(task.name, 'void', () => voidTask.run({ task: task.name, seen_status: task.status, reason: text }))
      if (replace) onReplace(replacementOf(task))
      return `Đã huỷ task ${skuLabel(task.sku)}`
    })
  }
  return (
    <Step
      title={title}
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord closes={action === 'void' || action === 'void_sku' ? 'Đóng' : undefined} />
          </Button>
          <Button variant={action === 'pause' ? 'primary' : 'danger'} disabled={step.busy} onClick={confirm}>
            {step.busy ? 'Đang ghi…' : action === 'pause' ? 'Tạm ngưng' : title}
          </Button>
        </>
      }
    >
      {action === 'withdraw_approval' ? (
        <>
          <ChangeBlock
            title="Thay đổi"
            fields={[{ field: 'status', label: 'Trạng thái', state: 'changed', before: DESIGN_STATUS_LABEL.done, value: DESIGN_STATUS_LABEL.returned }]}
          />
          <p className="m-0 text-[13px]">Task về Cần sửa, điểm lần duyệt này bị gỡ cho tới khi duyệt lại.</p>
        </>
      ) : null}
      {action === 'pause' ? (
        <>
          <p className="m-0 text-[14px] text-fg-2">Việc rời khỏi hàng đang làm, hạn giữ nguyên.</p>
          <Field label="Lý do" required error={required.error} hint={`${formatNumber(reason.length)}/${formatNumber(PAUSE_LENGTH)} ký tự`}>
            <Textarea rows={3} maxLength={PAUSE_LENGTH} placeholder="Ví dụ: chờ khách gửi lại ảnh" value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        </>
      ) : (
        <ReasonField value={reason} onChange={setReason} label="Lý do" error={required.error} />
      )}
      {action === 'void' ? (
        <label className="flex items-center gap-2 text-[13px] font-medium">
          <input type="checkbox" className="size-4 accent-accent" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
          Tạo task mới với số mới
        </label>
      ) : null}
    </Step>
  )
}

/** "Tạo task" for the brief of a voided task, which the new task replaces. */
export function replacementOf(task: DesignTaskFields): TaskPrefill {
  return {
    work_type: task.work_type === 'video' ? 'video' : 'design',
    design_store: task.design_store,
    category: task.category ?? undefined,
    product: task.work_type === 'video' ? (task.product ?? undefined) : undefined,
    personalized: task.personalized,
    quantity: task.quantity,
    theme: task.theme,
    // A deadline already past would open the form refused; the new task then starts without one.
    deadline: task.deadline && parseServerDatetime(task.deadline).getTime() > Date.now() ? task.deadline : null,
    designer: task.designer,
    request_text: task.request_text,
    reference_links: task.reference_links,
    replaces: task.name,
  }
}

/** "Yêu cầu sửa thêm": a new task with the same SKU and its own points, from a done task. */
export function ReviseStep({
  task,
  options,
  onBack,
  onDone,
}: {
  task: DesignTaskFields
  options: DesignBoardOptions
  onBack: () => void
  onDone: StepDone
}) {
  const [text, setText] = useState('')
  const [category, setCategory] = useState(task.category ?? '')
  const [deadline, setDeadline] = useState('')
  const [timeValid, setTimeValid] = useState(true)
  const [designer, setDesigner] = useState(task.designer ?? '')
  const revise = useReviseDesignTask()
  const [requestKey] = useState(newRequestKey)
  const step = useStepRun(onDone)
  return (
    <Step
      title="Yêu cầu sửa thêm"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button
            variant="primary"
            disabled={!timeValid || text.trim() === '' || isPast(deadline) || step.busy}
            onClick={() =>
              void step.run(async () => {
                const answer = await revise.run({
                  task: task.name,
                  request_text: text.trim(),
                  category: category || undefined,
                  deadline: fromDatetimeLocal(deadline) ?? undefined,
                  designer: designer || undefined,
                  request_key: requestKey,
                })
                return `Đã tạo task sửa ${answer.sku}`
              })
            }
          >
            {step.busy ? 'Đang tạo…' : 'Tạo task sửa'}
          </Button>
        </>
      }
    >
      <Field label="Yêu cầu sửa">
        <Textarea rows={4} value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      <CategoryPicker categories={options.categories} value={category} onChange={setCategory} product={task.work_type === 'design' ? task.product : null} />
      <DeadlineField value={deadline} onChange={setDeadline} onTimeValidityChange={setTimeValid} error={isPast(deadline) ? PAST_DEADLINE : undefined} />
      <DesignerSelect designers={options.designers} value={designer} onChange={setDesigner} />
    </Step>
  )
}

/** The words after a change of points: "tăng 2", "giảm 1,5", nothing when equal. */
function pointsNote(before: number, after: number): string | undefined {
  const delta = Math.round((after - before) * 100) / 100
  if (delta === 0) return undefined
  return `${delta > 0 ? 'tăng' : 'giảm'} ${formatNumber(Math.abs(delta))}`
}

/**
 * "Đổi loại thiết kế": another category in any status but void (an order task takes one of the order kind, any other of
 * its product). A done task has its points scored again, as the server computes them (the new category's times the
 * quantity), with a reason, while its month is open and its points not locked; before the approval only the category
 * changes, so the points follow it then.
 */
export function CategoryStep({ task, options, onBack, onDone }: { task: DesignTaskFields; options: DesignBoardOptions; onBack: () => void; onDone: StepDone }) {
  const [category, setCategory] = useState('')
  const [reason, setReason] = useState('')
  const change = useChangeDesignCategory()
  const step = useStepRun(onDone)
  const done = task.status === 'done'
  const order = new Set((options.order_categories ?? []).map((entry) => entry.name))
  const choices = task.work_type === 'order' ? options.categories.filter((entry) => order.has(entry.name)) : options.categories
  const before = options.categories.find((entry) => entry.name === task.category)
  const after = options.categories.find((entry) => entry.name === category)
  const oldPoints = task.points ?? 0
  const newPoints = after ? Math.round(after.points * (task.quantity ?? 1) * 100) / 100 : oldPoints
  const oldName = before?.category_name ?? task.category ?? '—'
  return (
    <Step
      title="Đổi loại thiết kế"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button
            variant="primary"
            disabled={!after || category === task.category || (done && reason.trim() === '') || step.busy}
            onClick={() =>
              void step.run(async () => {
                const changed = await change.run({ task: task.name, category, reason: reason.trim() })
                const note = changed.points !== null && changed.was_points !== null ? pointsNote(changed.was_points, changed.points) : undefined
                return `Đã đổi loại thiết kế ${skuLabel(task.sku)}${note ? `, điểm ${note}` : ''}`
              })
            }
          >
            {step.busy ? 'Đang ghi…' : 'Đổi loại thiết kế'}
          </Button>
        </>
      }
    >
      <CategoryPicker categories={choices} value={category} onChange={setCategory} product={task.work_type === 'design' ? task.product : null} />
      <ChangeBlock
        title="Thay đổi"
        fields={[
          after && category !== task.category
            ? { field: 'category', label: 'Loại thiết kế', state: 'changed', before: oldName, value: after.category_name }
            : { field: 'category', label: 'Loại thiết kế', state: 'kept', value: oldName },
          // Nothing scores a task before its approval: its points come with it, by the category then.
          ...(done
            ? [
                newPoints !== oldPoints
                  ? { field: 'points', label: 'Điểm', state: 'changed' as const, before: formatNumber(oldPoints), value: formatNumber(newPoints), note: pointsNote(oldPoints, newPoints) }
                  : { field: 'points', label: 'Điểm', state: 'kept' as const, value: formatNumber(oldPoints) },
              ]
            : []),
        ]}
      />
      {done ? <ReasonField value={reason} onChange={setReason} label="Lý do" /> : null}
    </Step>
  )
}
