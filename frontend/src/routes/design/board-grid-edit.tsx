import { Pencil } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button, fromDatetimeLocal, Input, Notice, parseServerDatetime, Popover, PopoverContent, PopoverTrigger, Select, toDatetimeLocal, type UiError } from '@vet/ui'
import { isPast, PAST_DEADLINE } from '../../components/design-task-dialogs'
import { DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, skuLabel } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignPriority, DesignTaskRow, DesignTaskStatus } from '../../types/design-board'
import { errorText } from './board-keys'

/*
 * Editing in the grid, as in a Lark Base grid: the priority, the designer and the deadline of a row change from a small
 * pop-up on the cell, with the moves of the task's sheet (the board passes them as `save`). The server decides; the grid
 * only leaves out what the sheet would not offer: a row taken over from Lark, a task whose status the move refuses, a
 * person the move is not for. A refusal stays in the pop-up with the old value shown in the cell.
 */

export type EditField = 'priority' | 'designer' | 'deadline'
export type GridChange = { priority: DesignPriority } | { designer: string } | { deadline: string | null }

export interface GridEdit {
  /** Whether the person manages tasks: they assign and change the brief; the priority is also for who asked for the task. */
  manage: boolean
  /** Makes the move; rejects with the server's refusal. The caller reads the rows again once it went through. */
  save: (row: DesignTaskRow, change: GridChange) => Promise<void>
}

/** The statuses each move runs from (`design_task_flow`): the sheet's "Giao cho", "Sửa yêu cầu" and the priority. */
const FROM: Record<EditField, readonly DesignTaskStatus[]> = {
  priority: ['todo', 'in_progress', 'submitted', 'returned', 'paused'],
  designer: ['todo', 'in_progress', 'returned', 'paused'],
  deadline: ['todo', 'paused'],
}
const LABEL: Record<EditField, string> = { priority: 'ưu tiên', designer: 'designer', deadline: 'hạn' }

export function mayEdit(field: EditField, row: DesignTaskRow, user: string, manage: boolean, options: DesignBoardOptions | null): boolean {
  if (row.is_legacy || !FROM[field].includes(row.status)) return false
  if (field === 'priority') return manage || row.requested_by === user
  return manage && (field !== 'designer' || Boolean(options?.designers.length))
}

const localOf = (value: string | null): string => (value ? toDatetimeLocal(parseServerDatetime(value)) : '')

/** The cell's own value with a pencil beside it, and the pop-up a double click or the pencil opens. */
export function EditableCell({ field, row, options, edit, children }: { field: EditField; row: DesignTaskRow; options: DesignBoardOptions | null; edit: GridEdit; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const was = field === 'priority' ? String(row.priority) : field === 'designer' ? (row.designer ?? '') : localOf(row.deadline)
  const changed = draft !== was
  const bad = field === 'deadline' && draft !== '' && changed && (fromDatetimeLocal(draft) === null || isPast(draft))
  const label = `${LABEL[field]} của ${skuLabel(row.sku)}`

  const show = (next: boolean) => {
    if (busy) return
    setDraft(was)
    setError(null)
    setOpen(next)
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const change: GridChange = field === 'priority' ? { priority: Number(draft) as DesignPriority } : field === 'designer' ? { designer: draft } : { deadline: fromDatetimeLocal(draft) }
    setBusy(true)
    setError(null)
    try {
      await edit.save(row, change)
      setOpen(false)
    } catch (failure) {
      // The pop-up stays, with the reason; the cell still shows what the task holds.
      setError(errorText(failure as UiError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={show}>
      {/* A click here is for the cell: it does not open the task. */}
      <div data-editable className="flex min-w-0 items-start justify-between gap-1" onDoubleClick={() => show(true)}>
        <div className="min-w-0">{children}</div>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Sửa ${label}`}
            className="flex-none rounded-control p-0.5 text-muted opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 mobile:opacity-100"
          >
            <Pencil aria-hidden className="size-3.5" />
          </button>
        </PopoverTrigger>
      </div>
      {/* The pop-up is drawn apart from the row but belongs to it for React: its clicks must not reach the row's. */}
      <PopoverContent aria-label={`Sửa ${label}`} className="w-[260px] p-3" onClick={(event) => event.stopPropagation()}>
        <form onSubmit={(event) => void save(event)} className="grid gap-2.5">
          {field === 'priority' ? (
            <Select aria-label="Ưu tiên" value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy}>
              {DESIGN_PRIORITIES.map((level) => (
                <option key={level} value={level}>
                  {DESIGN_PRIORITY_LABEL[level]}
                </option>
              ))}
            </Select>
          ) : field === 'designer' ? (
            <Select aria-label="Designer" value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy}>
              {row.designer ? null : <option value="">Chưa giao</option>}
              {(options?.designers ?? []).map((designer) => (
                <option key={designer.name} value={designer.name}>
                  {designer.full_name || designer.name}
                </option>
              ))}
            </Select>
          ) : (
            <>
              <Input type="datetime-local" aria-label="Hạn" aria-invalid={bad} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy} />
              {bad ? <p className="m-0 text-[12.5px] text-danger-strong">{PAST_DEADLINE}</p> : null}
              {draft !== '' ? (
                <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setDraft('')} disabled={busy}>
                  Bỏ hạn
                </Button>
              ) : null}
            </>
          )}
          {error ? <Notice tone="danger" title={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => show(false)} disabled={busy}>
              Hủy
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={!changed || bad || (field === 'designer' && !draft) || busy}>
              {busy ? 'Đang lưu…' : 'Lưu'}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
