import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Button, fromDatetimeLocal, personColours, Popover, PopoverContent, PopoverTrigger } from '@vet/ui'
import { Combobox, type ComboOption } from '../../components/combobox'
import { DeadlinePanel, deadlineContent } from '../../components/deadline-picker'
import { isPast, localOf, PAST_DEADLINE } from '../../components/design-task-dialogs'
import { DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, skuLabel } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignGridEditKey, DesignPriority, DesignTaskRow } from '../../types/design-board'
import { nameInitials } from './board-card'

/*
 * Editing in the grid, as in a Lark Base grid: a cell of a field the person may change edits in place, with the moves
 * of the task's sheet (the board passes them as `save`). A field picked from a list (priority, designer, category,
 * deadline) opens its list on one click; a typed one (theme, quantity) is chosen by a click and typed into on Enter, F2,
 * a double click or a key. Whether a row may be edited is the server's word (`editable` of the row, from
 * `design_board.grid`), and so is why not (`locked`); the move is still checked again when it is made. The grid shows the
 * new value at once and puts the old one back when the server refuses (`board-grid`).
 */

export type EditField = 'priority' | 'designer' | 'deadline' | 'category' | 'theme' | 'quantity'
export type GridChange = { priority: DesignPriority } | { designer: string } | { deadline: string | null } | { category: string } | { theme: string } | { quantity: number }
/** Where the focus goes once an editor closes: its cell, the cell under it, the next or the previous cell of the row, or nowhere (the person clicked elsewhere). */
export type Then = 'here' | 'down' | 'next' | 'previous' | 'away'

export interface GridEdit {
  /** Makes the move; rejects with the server's refusal, which the caller has said. The caller reads the rows again once it went through. */
  save: (row: DesignTaskRow, change: GridChange) => Promise<void>
  /** Reads the rows again: the grid calls it after a refusal, which may mean the row changed under it. */
  reload: () => void
}

/** The longest theme the server keeps (`design_task.THEME_LENGTH`) and the most a brief may ask for (`MAX_QUANTITY`). */
const THEME_LENGTH = 140
const MAX_QUANTITY = 1000

/** The flag of the row's `editable` (and `locked`) each field goes by. */
const KEY: Record<EditField, DesignGridEditKey> = { priority: 'priority', designer: 'assign', deadline: 'deadline', category: 'category', theme: 'theme', quantity: 'quantity' }
export const EDIT_FIELDS: ReadonlySet<string> = new Set(Object.keys(KEY))
/** The fields picked from a list: one click on the cell opens it. */
const PICKED: ReadonlySet<EditField> = new Set(['priority', 'designer', 'deadline', 'category'])
export const isPicked = (field: EditField): boolean => PICKED.has(field)

const LABEL: Record<EditField, string> = { priority: 'ưu tiên', designer: 'designer', deadline: 'hạn', category: 'loại thiết kế', theme: 'chủ đề', quantity: 'số lượng' }
export const editLabel = (field: EditField, row: DesignTaskRow): string => `${LABEL[field]} của ${skuLabel(row.sku)}`

/** The categories a task may take: a design task keeps to its product, an order task to the order kind (the server refuses another), a video takes any. */
const categoriesFor = (row: DesignTaskRow, options: DesignBoardOptions | null) => {
  const order = new Set((options?.order_categories ?? []).map((category) => category.name))
  return (options?.categories ?? []).filter((category) => (row.work_type === 'design' ? category.product === row.product : row.work_type !== 'order' || order.has(category.name)))
}

/** Whether the server lets the person change the category of the row by `change_category` (the Creative Lead, in any status not done), not through the brief. */
export const rescores = (row: DesignTaskRow): boolean => row.editable?.rescore === true

export const mayEdit = (field: EditField, row: DesignTaskRow, options: DesignBoardOptions | null): boolean =>
  (row.editable?.[KEY[field]] === true || (field === 'category' && rescores(row))) && (field !== 'designer' || Boolean(options?.designers.length)) && (field !== 'category' || categoriesFor(row, options).length > 0)

/** Why the cell of `field` does not edit, in the person's words; null where it does, or where the server said nothing. */
export function lockReason(field: EditField, row: DesignTaskRow, options: DesignBoardOptions | null): string | null {
  if (mayEdit(field, row, options) || !row.editable) return null
  // A done task's category changes in its sheet, which asks the reason.
  if (field === 'category' && row.locked?.rescore === 'sheet') return 'Đổi trong task (cần lý do).'
  const status = DESIGN_STATUS_LABEL[row.status]
  switch (row.locked?.[KEY[field]]) {
    case 'legacy':
      return 'Task nhập từ Lark chỉ để xem.'
    case 'closed':
      return row.status === 'void' ? 'Task đã huỷ, không sửa được nữa.' : 'Task đã xong, không sửa được nữa.'
    case 'status':
      if (field === 'designer') return `Task ở trạng thái ${status}: không đổi designer được.`
      if (field === 'priority') return `Task ở trạng thái ${status}: không đổi mức ưu tiên được.`
      return `Task ở trạng thái ${status}: chỉ đổi được khi ${DESIGN_STATUS_LABEL.todo} hoặc ${DESIGN_STATUS_LABEL.paused}.`
    case 'store':
      return 'Bạn không quản lý store này: chỉ người tạo task hoặc người quản lý store đổi được.'
    case 'role':
      return field === 'priority' ? 'Chỉ người tạo task, Creative Lead hoặc Ops Lead đổi được mức ưu tiên.' : 'Bạn không có quyền đổi ô này.'
  }
  // The server lets the row change, but there is nothing to pick from.
  if (field === 'designer') return 'Chưa có designer nào để giao.'
  if (field === 'category') return 'Không có loại thiết kế nào dùng được cho sản phẩm này.'
  return null
}

const designerName = (options: DesignBoardOptions | null, designer: string) => options?.designers.find((entry) => entry.name === designer)?.full_name || designer
const categoryName = (options: DesignBoardOptions | null, category: string) => options?.categories.find((entry) => entry.name === category)?.category_name ?? category

/** What the row shows once `change` is made, before the server answers. */
export function patchOf(change: GridChange, options: DesignBoardOptions | null): Partial<DesignTaskRow> {
  if ('priority' in change) return change
  if ('designer' in change) return { designer: change.designer, designer_name: designerName(options, change.designer) }
  // A deadline is never set in the past, so the new one is not late.
  if ('deadline' in change) return { deadline: change.deadline, overdue: false }
  if ('category' in change) return { category: change.category, category_name: categoryName(options, change.category) }
  if ('theme' in change) return { theme: change.theme || null }
  return change
}

/** What the board says once `change` of `row` is made, and the change that takes it back, where the server takes the old value. */
export function describeChange(row: DesignTaskRow, change: GridChange, options: DesignBoardOptions | null): { text: string; back: GridChange | null } {
  const sku = skuLabel(row.sku)
  if ('priority' in change) return { text: `Đã đổi mức ưu tiên ${sku}: ${DESIGN_PRIORITY_LABEL[change.priority]}`, back: { priority: row.priority } }
  // `assign` never gives a task back to nobody: a task that had no designer has no undo.
  if ('designer' in change) return { text: `Đã giao ${sku} cho ${designerName(options, change.designer)}`, back: row.designer ? { designer: row.designer } : null }
  if ('deadline' in change) {
    const old = localOf(row.deadline)
    // The server refuses a deadline already past: such an old one is not offered back.
    return { text: change.deadline ? `Đã đổi hạn ${sku}` : `Đã bỏ hạn ${sku}`, back: isPast(old) ? null : { deadline: row.deadline } }
  }
  if ('category' in change) {
    // A category no longer in use is refused, as is one of another product.
    const back = row.category && categoriesFor(row, options).some((entry) => entry.name === row.category) ? { category: row.category } : null
    return { text: `Đã đổi loại thiết kế ${sku}: ${categoryName(options, change.category)}`, back }
  }
  if ('theme' in change) return { text: `Đã đổi chủ đề ${sku}`, back: { theme: row.theme ?? '' } }
  return { text: `Đã đổi số lượng ${sku}: ${change.quantity}`, back: row.quantity ? { quantity: row.quantity } : null }
}

export interface EditorProps {
  field: EditField
  row: DesignTaskRow
  options: DesignBoardOptions | null
  /** The key typed on the cell that opened a typed field's editor: it replaces the value. */
  seed: string | null
  /** What the cell shows while a pop-up (the deadline) is open beside it. */
  children: ReactNode
  onCommit: (change: GridChange, then: Then) => void
  onCancel: (then: Then) => void
}

/** The editor of one cell, drawn in place of (or, for the deadline, beside) its value. */
export function CellEditor(props: EditorProps) {
  const { field, row, options, onCommit, onCancel } = props
  const label = `Sửa ${editLabel(field, row)}`
  if (field === 'theme' || field === 'quantity') return <TypedEditor {...props} label={label} />
  if (field === 'deadline') return <DeadlineEditor {...props} label={label} />
  const choices: ComboOption[] =
    field === 'priority'
      ? DESIGN_PRIORITIES.map((level) => ({ value: String(level), label: DESIGN_PRIORITY_LABEL[level] }))
      : field === 'designer'
        ? [
            // The task's own designer is offered even when the list of designers has not got them.
            ...(row.designer && !options?.designers.some((designer) => designer.name === row.designer) ? [{ name: row.designer, full_name: row.designer_name }] : []),
            ...(options?.designers ?? []),
          ].map((designer) => ({ value: designer.name, label: designer.full_name || designer.name, leading: <Avatar user={designer.name} name={designer.full_name || designer.name} /> }))
        : categoriesFor(row, options).map((category) => ({ value: category.name, label: category.category_name, detail: category.product ?? undefined, group: category.group_name ?? undefined }))
  const value = field === 'priority' ? String(row.priority) : field === 'designer' ? (row.designer ?? '') : (row.category ?? '')
  return (
    <Combobox
      defaultOpen
      aria-label={label}
      options={choices}
      value={value}
      placeholder={field === 'designer' ? 'Chưa giao' : 'Chọn'}
      className="h-7 text-sm mobile:h-7"
      onChange={(next) => onCommit(field === 'priority' ? { priority: Number(next) as DesignPriority } : field === 'designer' ? { designer: next } : { category: next }, 'here')}
      onOpenChange={(open) => !open && onCancel('here')}
    />
  )
}

function Avatar({ user, name }: { user: string; name: string }) {
  const { color, background } = personColours(user)
  return (
    <span aria-hidden className="grid size-5 flex-none place-items-center rounded-full text-xs font-semibold" style={{ color, background }}>
      {nameInitials(name)}
    </span>
  )
}

/** The theme or the quantity, typed in the cell: Enter saves and goes down, Tab saves and goes on, Escape leaves it as it was, a click elsewhere saves. */
function TypedEditor({ field, row, seed, onCommit, onCancel, label }: EditorProps & { label: string }) {
  const was = field === 'theme' ? (row.theme ?? '') : row.quantity === null ? '' : String(row.quantity)
  const [draft, setDraft] = useState(seed ?? was)
  const input = useRef<HTMLInputElement>(null)
  // One end per editor: the blur that follows the key that ended it ends nothing.
  const ended = useRef(false)
  const valid = field === 'theme' || (/^\d+$/.test(draft.trim()) && Number(draft) >= 1 && Number(draft) <= MAX_QUANTITY)
  useEffect(() => {
    const box = input.current
    box?.focus()
    // A key typed on the cell starts the value; Enter, F2 and a double click keep it, all of it chosen.
    if (seed === null) box?.select()
  }, [seed])
  const end = (then: Then) => {
    if (ended.current) return
    if (!valid && then !== 'away') return
    ended.current = true
    const value = field === 'theme' ? draft.trim() : Number(draft)
    if (!valid || value === (field === 'theme' ? was.trim() : row.quantity)) onCancel(then)
    else onCommit(field === 'theme' ? { theme: value as string } : { quantity: value as number }, then)
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // A key that picks a candidate of an input method (Vietnamese Telex) is not a command of the cell.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') end('down')
    else if (event.key === 'Tab') end(event.shiftKey ? 'previous' : 'next')
    else if (event.key === 'Escape') {
      ended.current = true
      onCancel('here')
    } else return
    event.preventDefault()
  }
  return (
    <span className="grid gap-0.5">
      {/* eslint-disable-next-line vet/no-raw-elements -- it stands in the cell it edits, 28px high, and must not move the row */}
      <input
        ref={input}
        aria-label={label}
        aria-invalid={!valid || undefined}
        value={draft}
        maxLength={field === 'theme' ? THEME_LENGTH : undefined}
        inputMode={field === 'quantity' ? 'numeric' : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKey}
        onBlur={() => end('away')}
        className="h-7 w-full min-w-0 rounded-control border border-heading bg-surface px-1.5 text-sm text-heading outline-none aria-[invalid=true]:border-danger"
      />
      {valid ? null : <span className="text-xs text-danger-strong">Từ 1 đến {MAX_QUANTITY.toLocaleString('vi-VN')}</span>}
    </span>
  )
}

/** The deadline, in a pop-up beside the cell: a past time is refused before it is sent, and the deadline is cleared only by "Bỏ hạn". */
function DeadlineEditor({ row, onCommit, onCancel, label, children }: EditorProps & { label: string }) {
  const was = localOf(row.deadline)
  const [draft, setDraft] = useState(was)
  // An empty deadline clears it only when "Bỏ hạn" was pressed: a field emptied by a stray key saves nothing.
  const [cleared, setCleared] = useState(false)
  const [timeValid, setTimeValid] = useState(true)
  const bad = draft !== '' && draft !== was && (fromDatetimeLocal(draft) === null || isPast(draft))
  const ready = cleared ? was !== '' : timeValid && draft !== '' && draft !== was && !bad
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (ready) onCommit({ deadline: cleared ? null : fromDatetimeLocal(draft) }, 'here')
  }
  return (
    <Popover open onOpenChange={(next) => !next && onCancel('here')}>
      <PopoverTrigger asChild>
        <span className="block min-w-0">{children}</span>
      </PopoverTrigger>
      <PopoverContent aria-label={label} {...deadlineContent} onCloseAutoFocus={(event) => event.preventDefault()}>
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <DeadlinePanel
            value={draft}
            onTimeValidityChange={setTimeValid}
            onChange={(next) => {
              setDraft(next)
              setCleared(false)
            }}
          />
          {bad ? <p className="m-0 px-3 pb-2 text-sm text-danger-strong">{PAST_DEADLINE}</p> : null}
          <div className="flex items-center gap-2 border-t border-divider px-3 py-2.5">
            {was !== '' && !cleared ? (
              <Button
                size="sm"
                variant="ghost"
                className="mobile:h-11"
                onClick={() => {
                  setDraft('')
                  setCleared(true)
                }}
              >
                Bỏ hạn
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" className="ml-auto mobile:h-11" onClick={() => onCancel('here')}>
              Hủy
            </Button>
            <Button type="submit" size="sm" variant="lead" className="mobile:h-11" disabled={!ready}>
              Lưu
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
