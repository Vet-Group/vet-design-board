import { Plus, SlidersHorizontal, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button, Dialog, DialogBody, DialogContent, DialogTrigger, Input, MOBILE_QUERY, Popover, PopoverContent, PopoverTrigger, Select, cn, useMediaQuery } from '@vet/ui'
import { DESIGN_COLUMNS, DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignFreeFilter, DesignTaskStatus, DesignWorkType } from '../../types/design-board'

const NAME = 'Lọc nâng cao'
/** The most conditions the server takes (`board_free_filter.MAX_ROWS`). */
export const MAX_ROWS = 8
const MAX_TEXT = 100
/** The longest `cond` a saved view stores: 500 characters a value and 1000 the whole address once encoded
 * (`saved_view_query.clean_query`); 700 encoded leaves the rest of the address room. */
const MAX_SAVED_VALUE = 500
const MAX_SAVED_ENCODED = 700

/** Whether the conditions fit in a saved view, so a filter that applies can always be saved and shared. */
export function condFits(cond: FreeCond): boolean {
  const text = condToUrl(cond) ?? ''
  return text.length <= MAX_SAVED_VALUE && encodeURIComponent(text).length <= MAX_SAVED_ENCODED
}

type Kind = 'text' | 'pick' | 'date' | 'number' | 'bool'

interface FieldMeta {
  label: string
  kind: Kind
  ops: readonly string[]
}

export interface FreeRow {
  field: string
  op: string
  /** Empty for an operator that takes none. */
  value: string
}

export interface FreeCond {
  match: 'all' | 'any'
  rows: FreeRow[]
}

/**
 * The fields of the free filter, in the order the person picks them, with the operators of each. They are the allow-list
 * of the server (`board_free_filter`), which refuses any other; the words are the board's own.
 */
const FIELDS = {
  theme: { label: 'Chủ đề', kind: 'text', ops: ['contains', 'not_contains', 'is_empty', 'is_not_empty'] },
  sku: { label: 'SKU', kind: 'text', ops: ['starts_with', 'contains'] },
  design_store: { label: 'Store', kind: 'pick', ops: ['is', 'is_not'] },
  designer: { label: 'Designer', kind: 'pick', ops: ['is', 'is_not', 'is_empty', 'is_not_empty'] },
  requested_by: { label: 'Người yêu cầu', kind: 'pick', ops: ['is', 'is_not'] },
  category: { label: 'Loại thiết kế', kind: 'pick', ops: ['is', 'is_not'] },
  product: { label: 'Sản phẩm', kind: 'pick', ops: ['is', 'is_not', 'is_empty', 'is_not_empty'] },
  work_type: { label: 'Loại việc', kind: 'pick', ops: ['is', 'is_not'] },
  status: { label: 'Trạng thái', kind: 'pick', ops: ['is', 'is_not'] },
  priority: { label: 'Mức ưu tiên', kind: 'pick', ops: ['is', 'is_not'] },
  deadline: { label: 'Hạn', kind: 'date', ops: ['before', 'after', 'on', 'is_empty', 'is_not_empty'] },
  requested_at: { label: 'Ngày tạo', kind: 'date', ops: ['before', 'after', 'on'] },
  quantity: { label: 'Số lượng', kind: 'number', ops: ['eq', 'gt', 'lt'] },
  rounds_count: { label: 'Số lần nộp', kind: 'number', ops: ['eq', 'gt', 'lt'] },
  has_sales: { label: 'Có Sales', kind: 'bool', ops: ['yes', 'no'] },
  is_legacy: { label: 'Lịch sử Lark', kind: 'bool', ops: ['yes', 'no'] },
} satisfies Record<string, FieldMeta>
const FIELD_KEYS = Object.keys(FIELDS)
const OP_LABEL: Record<string, string> = {
  contains: 'chứa',
  not_contains: 'không chứa',
  starts_with: 'bắt đầu bằng',
  is: 'là',
  is_not: 'không phải',
  is_empty: 'để trống',
  is_not_empty: 'không để trống',
  before: 'trước ngày',
  after: 'sau ngày',
  on: 'vào ngày',
  eq: 'bằng',
  gt: 'lớn hơn',
  lt: 'nhỏ hơn',
  yes: 'Có',
  no: 'Không',
}
/** An operator that asks for no value. */
const NO_VALUE = new Set(['is_empty', 'is_not_empty', 'yes', 'no'])
const WORK_TYPES: DesignWorkType[] = ['design', 'video', 'order']
const STATUSES: DesignTaskStatus[] = [...DESIGN_COLUMNS, 'void']

const fieldOf = (field: string): FieldMeta | undefined => (Object.hasOwn(FIELDS, field) ? (FIELDS as Record<string, FieldMeta>)[field] : undefined)
/** A field the panel itself offers, so one the list has. */
const metaOf = (field: string): FieldMeta => fieldOf(field) ?? FIELDS.theme
const firstOp = (field: string): string => metaOf(field).ops[0] ?? ''

/** Whether a row says all it needs: an operator that takes a value has one of the shape its field takes. */
export function rowComplete(row: FreeRow): boolean {
  const meta = fieldOf(row.field)
  if (!meta || !meta.ops.includes(row.op)) return false
  if (NO_VALUE.has(row.op)) return true
  if (meta.kind === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(row.value)
  if (meta.kind === 'number') return /^\d{1,9}$/.test(row.value)
  return row.value.trim() !== '' && row.value.length <= (meta.kind === 'text' ? MAX_TEXT : 140)
}

/**
 * The free filter of the address (`cond=`), as one short text a saved view can keep: `["all"|"any", [field, op, value], …]`.
 * An address that says anything else is no filter.
 */
export function parseCond(text: string | null | undefined): FreeCond | null {
  if (!text) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(raw) || (raw[0] !== 'all' && raw[0] !== 'any') || raw.length < 2 || raw.length > MAX_ROWS + 1) return null
  const rows: FreeRow[] = []
  for (const item of raw.slice(1) as unknown[]) {
    if (!Array.isArray(item) || typeof item[0] !== 'string' || typeof item[1] !== 'string' || (item[2] !== undefined && typeof item[2] !== 'string')) return null
    const row = { field: item[0], op: item[1], value: NO_VALUE.has(item[1]) ? '' : (item[2] ?? '') }
    if (!rowComplete(row)) return null
    rows.push(row)
  }
  return { match: raw[0], rows }
}

export function condToUrl(cond: FreeCond | null): string | null {
  if (!cond || cond.rows.length === 0) return null
  return JSON.stringify([cond.match, ...cond.rows.map((row) => (NO_VALUE.has(row.op) ? [row.field, row.op] : [row.field, row.op, row.value]))])
}

/** What the server is asked (`cond` of `design_board`). */
export function condFilter(cond: FreeCond): DesignFreeFilter {
  return { match: cond.match, rows: cond.rows.map((row) => (NO_VALUE.has(row.op) ? { field: row.field, op: row.op } : { field: row.field, op: row.op, value: row.value })) }
}

/** The values a person picks for a field of the kind "pick": the option lists the board already loaded. */
export function valueChoices(field: string, options: DesignBoardOptions | null): { value: string; label: string }[] {
  switch (field) {
    case 'design_store':
      return (options?.stores ?? []).map((store) => ({ value: store.name, label: store.label || store.name }))
    case 'designer':
      return (options?.designers ?? []).map((person) => ({ value: person.name, label: person.full_name || person.name }))
    case 'requested_by':
      return (options?.requesters ?? []).map((person) => ({ value: person.name, label: person.full_name || person.name }))
    case 'category':
      return (options?.categories ?? []).map((category) => ({ value: category.name, label: category.category_name }))
    case 'product':
      return (options?.products ?? []).map((product) => ({ value: product.name, label: product.label ? `${product.name} · ${product.label}` : product.name }))
    case 'work_type':
      return WORK_TYPES.map((type) => ({ value: type, label: DESIGN_WORK_TYPE_LABEL[type] }))
    case 'status':
      return STATUSES.map((status) => ({ value: status, label: DESIGN_STATUS_LABEL[status] }))
    case 'priority':
      return DESIGN_PRIORITIES.map((level) => ({ value: String(level), label: DESIGN_PRIORITY_LABEL[level] }))
    default:
      return []
  }
}

/** One condition in words, as its chip says it: "Hạn trước ngày 12/12/2026", "Có Sales: Có". */
export function describeRow(row: FreeRow, options: DesignBoardOptions | null): string {
  const meta = fieldOf(row.field)
  if (!meta) return row.field
  const op = OP_LABEL[row.op] ?? row.op
  if (meta.kind === 'bool') return `${meta.label}: ${op}`
  if (NO_VALUE.has(row.op)) return `${meta.label} ${op}`
  const value = meta.kind === 'date' ? row.value.split('-').reverse().join('/') : meta.kind === 'pick' ? (valueChoices(row.field, options).find((choice) => choice.value === row.value)?.label ?? row.value) : row.value
  return `${meta.label} ${op} ${value}`
}

const blank = (): FreeRow => ({ field: 'theme', op: firstOp('theme'), value: '' })
const CONTROL = 'w-[170px] mobile:w-full'

function ValueControl({ row, options, onChange }: { row: FreeRow; options: DesignBoardOptions | null; onChange: (value: string) => void }) {
  const kind = metaOf(row.field).kind
  if (NO_VALUE.has(row.op)) return null
  const className = 'min-w-[160px] flex-1 mobile:w-full mobile:flex-none'
  if (kind === 'pick') {
    return (
      <Select aria-label="Giá trị" className={className} value={row.value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Chọn…</option>
        {valueChoices(row.field, options).map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </Select>
    )
  }
  if (kind === 'date') return <Input aria-label="Ngày" type="date" className={className} value={row.value} onChange={(event) => onChange(event.target.value)} />
  if (kind === 'number') return <Input aria-label="Giá trị" type="number" inputMode="numeric" min={0} max={999999999} className={className} value={row.value} onChange={(event) => onChange(event.target.value)} />
  return <Input aria-label="Giá trị" className={className} maxLength={MAX_TEXT} autoComplete="off" value={row.value} onChange={(event) => onChange(event.target.value)} />
}

/** The conditions being edited; "Áp dụng" hands them over, "Xoá" drops them all. */
function Panel({ cond, options, partner, onApply }: { cond: FreeCond | null; options: DesignBoardOptions | null; partner: boolean; onApply: (cond: FreeCond | null) => void }) {
  const [match, setMatch] = useState<FreeCond['match']>(cond?.match ?? 'all')
  const [rows, setRows] = useState<FreeRow[]>(() => (cond?.rows.length ? cond.rows : [blank()]))
  const update = (index: number, patch: Partial<FreeRow>) => setRows(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)))
  // A design partner reads no requester, so is not offered the field (an address that names it still shows).
  const offered = (row: FreeRow) => FIELD_KEYS.filter((field) => field !== 'requested_by' || !partner || row.field === field)
  const complete = rows.every(rowComplete)
  const next: FreeCond = { match: rows.length > 1 ? match : 'all', rows: rows.map((row) => ({ ...row, value: row.value.trim() })) }
  const fits = condFits(next)
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row, index) => (
          <li key={index} className="flex min-w-0 flex-wrap items-center gap-2">
            <Select aria-label="Trường" className={CONTROL} value={row.field} onChange={(event) => update(index, { field: event.target.value, op: firstOp(event.target.value), value: '' })}>
              {offered(row).map((field) => (
                <option key={field} value={field}>
                  {metaOf(field).label}
                </option>
              ))}
            </Select>
            <Select aria-label="Điều kiện" className={CONTROL} value={row.op} onChange={(event) => update(index, { op: event.target.value, ...(NO_VALUE.has(event.target.value) ? { value: '' } : {}) })}>
              {metaOf(row.field).ops.map((op) => (
                <option key={op} value={op}>
                  {OP_LABEL[op]}
                </option>
              ))}
            </Select>
            <ValueControl row={row} options={options} onChange={(value) => update(index, { value })} />
            <Button size="icon" variant="ghost" aria-label={`Bỏ điều kiện ${index + 1}`} title={`Bỏ điều kiện ${index + 1}`} onClick={() => setRows(rows.filter((_, at) => at !== index))}>
              <X className="size-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="mobile:h-11" disabled={rows.length >= MAX_ROWS} onClick={() => setRows([...rows, blank()])}>
            <Plus className="size-4" aria-hidden />
            Thêm điều kiện
          </Button>
          {rows.length > 1 ? (
            <div role="group" aria-label="Cách ghép điều kiện" className="flex gap-1">
              {(
                [
                  { match: 'all', label: 'Tất cả điều kiện' },
                  { match: 'any', label: 'Bất kỳ điều kiện' },
                ] as const
              ).map((entry) => (
                <Button key={entry.match} size="sm" className="mobile:h-11" variant={match === entry.match ? 'ink' : 'secondary'} aria-pressed={match === entry.match} onClick={() => setMatch(entry.match)}>
                  {entry.label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {complete && !fits ? (
            <span role="status" className="text-[12.5px] text-danger-strong">
              Bộ lọc quá dài, bớt điều kiện hoặc rút gọn giá trị
            </span>
          ) : null}
          <Button size="sm" variant="ghost" className="mobile:h-11" onClick={() => onApply(null)}>
            Xoá
          </Button>
          <Button size="sm" variant="primary" className="mobile:h-11" disabled={!complete || !fits} onClick={() => onApply(rows.length ? next : null)}>
            Áp dụng
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * "Lọc nâng cao": the button of the filter row that opens the builder of conditions "field, operator, value", in a
 * popover on a computer and a sheet on a phone. What is applied waits in the address; the builder starts from it each time.
 * `quick` are the fixed filters few people reach for, above the builder: they apply at once, and `quickCount` of them
 * are on.
 */
export function FreeFilter({
  cond,
  options,
  partner,
  onChange,
  quick,
  quickCount = 0,
}: {
  cond: FreeCond | null
  options: DesignBoardOptions | null
  partner: boolean
  onChange: (cond: FreeCond | null) => void
  quick?: ReactNode
  quickCount?: number
}) {
  const phone = useMediaQuery(MOBILE_QUERY)
  const [open, setOpen] = useState(false)
  const count = (cond?.rows.length ?? 0) + quickCount
  const apply = (next: FreeCond | null) => {
    onChange(next)
    setOpen(false)
  }
  const builder = <Panel cond={cond} options={options} partner={partner} onApply={apply} />
  const panel = quick ? (
    <div className="flex min-w-0 flex-col gap-2">
      <p id="free-filter-quick" className="m-0 text-[12.5px] font-medium text-muted">
        Lọc thêm
      </p>
      <div role="group" aria-labelledby="free-filter-quick" className="flex min-w-0 flex-wrap items-center gap-2 border-b border-divider pb-3">
        {quick}
      </div>
      <p id="free-filter-conditions" className="m-0 pt-1 text-[12.5px] font-medium text-muted">
        Điều kiện
      </p>
      <div role="group" aria-labelledby="free-filter-conditions" className="min-w-0">
        {builder}
      </div>
    </div>
  ) : (
    builder
  )
  const trigger = (
    <Button size="sm" className={cn('mobile:h-11 mobile:w-full mobile:justify-start', count > 0 && 'border-fg')}>
      <SlidersHorizontal className="size-4" aria-hidden />
      {count ? `${NAME} (${count})` : NAME}
    </Button>
  )
  return phone ? (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={NAME} placement="bottom">
        <DialogBody>{panel}</DialogBody>
      </DialogContent>
    </Dialog>
  ) : (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent aria-label={NAME} className="w-[720px] max-w-[calc(100vw-2rem)] p-3">
        {panel}
      </PopoverContent>
    </Popover>
  )
}

/** A filter that is on, in words, with the button that drops it. */
export function FilterChip({ text, drop, onDrop }: { text: string; drop: string; onDrop: () => void }) {
  return (
    <span className="inline-flex min-h-8 min-w-0 items-center gap-1 rounded-pill border border-line bg-surface pl-3 pr-1 text-[13px] mobile:min-h-11">
      <span className="truncate">{text}</span>
      <button
        type="button"
        aria-label={`${drop}: ${text}`}
        title={drop}
        onClick={onDrop}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-pill text-muted hover:bg-selected hover:text-fg mobile:-my-2.5 mobile:size-11"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  )
}

/** The conditions applied, each a chip that drops it, under the filter bar. */
export function FreeFilterChips({ cond, options, onChange }: { cond: FreeCond | null; options: DesignBoardOptions | null; onChange: (cond: FreeCond | null) => void }) {
  if (!cond) return null
  return (
    <div role="group" aria-label="Điều kiện lọc nâng cao" className="flex min-w-0 flex-wrap items-center gap-2">
      {cond.rows.length > 1 ? <span className="text-[12.5px] text-muted">{cond.match === 'all' ? 'Tất cả điều kiện:' : 'Bất kỳ điều kiện:'}</span> : null}
      {cond.rows.map((row, index) => (
        <FilterChip
          key={index}
          text={describeRow(row, options)}
          drop="Bỏ điều kiện"
          onDrop={() => {
            const rows = cond.rows.filter((_, at) => at !== index)
            onChange(rows.length ? { ...cond, rows } : null)
          }}
        />
      ))}
    </div>
  )
}
