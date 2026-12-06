import { Command } from 'cmdk'
import type { ReactNode } from 'react'
import { STATUS_TONE } from '@/components/design-task-sheet'
import { ErrorNotice } from '@/components/error-notice'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/cn'
import { DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, skuLabel, useDesignBoardOptions, useDesignRows } from '@/lib/design-board-api'
import { useDebounced } from '@/lib/use-debounced'
import type { DesignTaskRow } from '@/types/design-board'

/** A task id is the record's hash: letters and digits only, so a SKU with a dash never reads as one. */
const TASK_ID = /^[0-9a-z]{10}$/i

/**
 * The design tasks of the Ctrl+K palette (`layout/command-palette.tsx`), for a person who has the design board: the
 * tasks whose SKU starts with `text`, among the board's tasks and the Lark history (the list's own search, so a person
 * only finds the tasks of their stores), and the task whose whole id it is. `item` and `heading` are the palette's
 * classes, `empty` its empty state, shown only once the search has answered; choosing a task gives its name.
 */
export function DesignTaskResults({
  text,
  item,
  heading,
  empty,
  onChoose,
}: {
  text: string
  item: string
  heading: string
  empty: ReactNode
  onChoose: (task: string) => void
}) {
  const typed = text.trim()
  const q = useDebounced(typed, 250)
  const tasks = useDesignRows({ q }, 1, '', q !== '')
  const lark = useDesignRows({ q, legacy: 1 }, 1, '', q !== '')
  const options = useDesignBoardOptions(q !== '')
  // Until the text has settled and both lists have answered, "no result" would be a lie.
  const pending = typed !== '' && (q !== typed || tasks.loading || lark.loading)
  const error = tasks.error ?? lark.error
  const storeOf = (store: string) => options.data?.stores.find((entry) => entry.name === store)?.label || store
  const group = (title: string, rows: DesignTaskRow[] | undefined) =>
    rows?.length ? (
      <Command.Group heading={title} className={heading}>
        {rows.map((row) => (
          <Command.Item key={row.name} value={row.name} onSelect={onChoose} className={item}>
            <span className={cn('font-semibold', row.sku ? 'font-mono [word-break:break-all]' : 'text-muted')}>{skuLabel(row.sku)}</span>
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
    <>
      {error ? <ErrorNotice error={error} /> : null}
      {pending ? <Command.Loading label="Đang tìm task">Đang tìm task…</Command.Loading> : empty}
      {group('Task thiết kế', tasks.data?.rows)}
      {group('Lịch sử Lark', lark.data?.rows)}
      {TASK_ID.test(q) ? (
        <Command.Group heading="Mã task" className={heading}>
          <Command.Item value={`id:${q}`} onSelect={() => onChoose(q)} className={item}>
            Mở task mã <span className="font-mono font-semibold">{q}</span>
          </Command.Item>
        </Command.Group>
      ) : null}
    </>
  )
}
