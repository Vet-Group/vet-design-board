import { Command } from 'cmdk'
import { useEffect, useState } from 'react'
import { STATUS_TONE } from '@/components/design-task-sheet'
import { ErrorNotice } from '@/components/error-notice'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogBody, DialogContent } from '@/components/ui/dialog'
import { controlClass } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, useDesignRows } from '@/lib/design-board-api'
import { useDebounced } from '@/lib/use-debounced'
import type { DesignBoardOptions, DesignTaskRow } from '@/types/design-board'

/** A task id is the record's hash: letters and digits only, so a SKU with a dash never reads as one. */
const TASK_ID = /^[0-9a-z]{10}$/i
const ITEM = 'flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 rounded-control px-2.5 py-2 text-[13px] data-[selected=true]:bg-selected'
const HEADING = '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted'

/**
 * Ctrl+K (Cmd+K on a Mac) on the board, while no sheet or form is open over it: find a task by the start of its SKU
 * among the board's tasks and the Lark history (the list's own search, so a person only finds the tasks of their
 * stores), or by its whole id; choosing one opens its sheet.
 */
export function TaskPalette({ enabled, options, onOpen }: { enabled: boolean; options: DesignBoardOptions | null; onOpen: (task: string) => void }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!enabled) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (event.repeat || event.defaultPrevented) return
      event.preventDefault()
      setOpen((current) => !current)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="Tìm task">
        <DialogBody>
          <Search
            options={options}
            onChoose={(task) => {
              setOpen(false)
              onOpen(task)
            }}
          />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function Search({ options, onChoose }: { options: DesignBoardOptions | null; onChoose: (task: string) => void }) {
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 250)
  const tasks = useDesignRows({ q }, 1, '', q !== '')
  const lark = useDesignRows({ q, legacy: 1 }, 1, '', q !== '')
  const loading = q !== '' && (tasks.loading || lark.loading)
  const error = tasks.error ?? lark.error
  const storeOf = (store: string) => options?.stores.find((entry) => entry.name === store)?.label || store
  const group = (heading: string, rows: DesignTaskRow[] | undefined) =>
    rows?.length ? (
      <Command.Group heading={heading} className={HEADING}>
        {rows.map((row) => (
          <Command.Item key={row.name} value={row.name} onSelect={onChoose} className={ITEM}>
            <span className="font-mono font-semibold [word-break:break-all]">{row.sku}</span>
            <Badge tone={STATUS_TONE[row.status]}>{DESIGN_STATUS_LABEL[row.status]}</Badge>
            <span className="basis-full text-[12.5px] text-muted">
              {storeOf(row.design_store)} · {DESIGN_WORK_TYPE_LABEL[row.work_type]}
              {row.category_name ? ` · ${row.category_name}` : ''}
            </span>
          </Command.Item>
        ))}
      </Command.Group>
    ) : null
  return (
    <Command label="Tìm task" shouldFilter={false} loop vimBindings={false} className="flex flex-col gap-2">
      <Command.Input autoFocus value={text} onValueChange={setText} placeholder="SKU hoặc mã task" maxLength={80} className={cn(controlClass, 'h-9 mobile:h-11')} />
      {error ? <ErrorNotice error={error} /> : null}
      <Command.List label="Task tìm thấy" className="max-h-[55vh] overflow-y-auto">
        {loading ? <Command.Loading label="Đang tìm">Đang tìm…</Command.Loading> : null}
        {q && !loading ? <Command.Empty className="px-2.5 py-2 text-muted">Không có task khớp.</Command.Empty> : null}
        {group('Task', tasks.data?.rows)}
        {group('Lịch sử Lark', lark.data?.rows)}
        {TASK_ID.test(q) ? (
          <Command.Group heading="Mã task" className={HEADING}>
            <Command.Item value={`id:${q}`} onSelect={() => onChoose(q)} className={ITEM}>
              Mở task mã <span className="font-mono font-semibold">{q}</span>
            </Command.Item>
          </Command.Group>
        ) : null}
      </Command.List>
    </Command>
  )
}
