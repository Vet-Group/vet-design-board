import { Pencil } from 'lucide-react'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button, fromDatetimeLocal, Input, Notice, Popover, PopoverContent, PopoverTrigger, Select, type UiError } from '@vet/ui'
import { isPast, localOf, PAST_DEADLINE } from '../../components/design-task-dialogs'
import { DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, skuLabel } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignPriority, DesignTaskRow } from '../../types/design-board'
import { errorText } from './board-keys'

/*
 * Editing in the grid, as in a Lark Base grid: the priority, the designer and the deadline of a row change from a small
 * pop-up under a pencil in the cell, with the moves of the task's sheet (the board passes them as `save`). Whether a row
 * may be edited is the server's word (`editable` of the row, from `design_board.grid`); the move is still checked again
 * when it is made. One editor is open at a time: the grid keeps which, and only that cell draws the pop-up. A refusal
 * stays in the pop-up, with the old value shown in the cell.
 */

export type EditField = 'priority' | 'designer' | 'deadline'
export type GridChange = { priority: DesignPriority } | { designer: string } | { deadline: string | null }

export interface GridEdit {
  /** Makes the move; rejects with the server's refusal. The caller reads the rows again once it went through. */
  save: (row: DesignTaskRow, change: GridChange) => Promise<void>
  /** Reads the rows again: the editor calls it when it closes after a refusal, which may mean the row changed under it. */
  reload: () => void
}

/** The move of the row's `editable` that each field runs. */
const MOVE = { priority: 'priority', designer: 'assign', deadline: 'update' } as const
const LABEL: Record<EditField, string> = { priority: 'ưu tiên', designer: 'designer', deadline: 'hạn' }

export const mayEdit = (field: EditField, row: DesignTaskRow, options: DesignBoardOptions | null): boolean =>
  row.editable?.[MOVE[field]] === true && (field !== 'designer' || Boolean(options?.designers.length))

/** The cell's own value with a pencil beside it; a double click on the cell is the pencil's click. */
export function EditableCell({
  field,
  row,
  options,
  editing,
  edit,
  onEdit,
  onClose,
  children,
}: {
  field: EditField
  row: DesignTaskRow
  options: DesignBoardOptions | null
  /** Whether this cell holds the open editor. */
  editing: boolean
  edit: GridEdit
  onEdit: (task: string, field: EditField) => void
  onClose: () => void
  children: ReactNode
}) {
  const label = `${LABEL[field]} của ${skuLabel(row.sku)}`
  const pencil = (
    <button
      type="button"
      data-edit={`${row.name}:${field}`}
      aria-label={`Sửa ${label}`}
      onClick={() => onEdit(row.name, field)}
      className="flex-none rounded-control p-0.5 text-muted opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 mobile:opacity-100"
    >
      <Pencil aria-hidden className="size-3.5" />
    </button>
  )
  return (
    // A click here is for the cell: it does not open the task.
    <div data-editable className="flex min-w-0 items-start justify-between gap-1" onDoubleClick={() => onEdit(row.name, field)}>
      <div className="min-w-0">{children}</div>
      {editing ? <Editor field={field} row={row} options={options} edit={edit} onClose={onClose} label={label} trigger={pencil} /> : pencil}
    </div>
  )
}

function Editor({ field, row, options, edit, onClose, label, trigger }: { field: EditField; row: DesignTaskRow; options: DesignBoardOptions | null; edit: GridEdit; onClose: () => void; label: string; trigger: ReactNode }) {
  const was = field === 'priority' ? String(row.priority) : field === 'designer' ? (row.designer ?? '') : localOf(row.deadline)
  const [draft, setDraft] = useState(was)
  // An empty deadline clears it only when "Bỏ hạn" was pressed: a field emptied by a stray key saves nothing.
  const [cleared, setCleared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refused = useRef(false)
  const bad = field === 'deadline' && draft !== '' && draft !== was && (fromDatetimeLocal(draft) === null || isPast(draft))
  const ready = field === 'deadline' ? (cleared ? was !== '' : draft !== '' && draft !== was && !bad) : draft !== was && (field !== 'designer' || draft !== '')

  const close = () => {
    if (busy) return
    // A refusal may mean the row changed since it was read: it is read again.
    if (refused.current) edit.reload()
    onClose()
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const change: GridChange = field === 'priority' ? { priority: Number(draft) as DesignPriority } : field === 'designer' ? { designer: draft } : { deadline: cleared ? null : fromDatetimeLocal(draft) }
    setBusy(true)
    setError(null)
    try {
      await edit.save(row, change)
      refused.current = false
      onClose()
    } catch (failure) {
      // The pop-up stays, with the reason; the cell still shows what the task holds.
      refused.current = true
      setError(errorText(failure as UiError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open onOpenChange={(next) => !next && close()}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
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
              {/* The task's own designer is shown even when the list of designers has not got them. */}
              {row.designer && !options?.designers.some((designer) => designer.name === row.designer) ? <option value={row.designer}>{row.designer_name || row.designer}</option> : null}
              {(options?.designers ?? []).map((designer) => (
                <option key={designer.name} value={designer.name}>
                  {designer.full_name || designer.name}
                </option>
              ))}
            </Select>
          ) : (
            <>
              <Input
                type="datetime-local"
                aria-label="Hạn"
                aria-invalid={bad}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setCleared(false)
                }}
                disabled={busy}
              />
              <span className="text-[12.5px] text-muted">Giờ VN</span>
              {bad ? <p className="m-0 text-[12.5px] text-danger-strong">{PAST_DEADLINE}</p> : null}
              {was !== '' && !cleared ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="justify-self-start"
                  onClick={() => {
                    setDraft('')
                    setCleared(true)
                  }}
                  disabled={busy}
                >
                  Bỏ hạn
                </Button>
              ) : null}
            </>
          )}
          {error ? <Notice tone="danger" title={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={close} disabled={busy}>
              Hủy
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={!ready || busy}>
              {busy ? 'Đang lưu…' : 'Lưu'}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
