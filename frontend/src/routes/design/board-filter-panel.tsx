import { Plus } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Button } from '@vet/ui'
import { Combobox, type ComboOption } from '../../components/combobox'
import { DESIGN_COLUMNS, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignBoardScope, DesignTaskStatus, DesignWorkType } from '../../types/design-board'
import { revealEnter } from './board-motion'
import { DUE, PRIORITY_FILTER, SOURCES, type FilterPatch, type FilterUrl } from './board-filter-defs'
import { ConditionBuilder, condToUrl, type FreeCond } from './board-free-filter'

const WORK_TYPES: DesignWorkType[] = ['design', 'video', 'order']
const STATUSES: DesignTaskStatus[] = [...DESIGN_COLUMNS, 'void']

/** One section of the panel: its heading names the group of controls under it. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="m-0 text-[12.5px] font-medium text-muted">
        {title}
      </h3>
      <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 mobile:grid-cols-1">{children}</div>
    </section>
  )
}

/** A control with the words that name it above. */
function Field({ label, wide, children }: { label: string; wide?: boolean; children: (labelled: { 'aria-labelledby': string }) => ReactNode }) {
  const id = useId()
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${wide ? 'col-span-2 mobile:col-span-1' : ''}`}>
      <span id={id} className="text-[13px]">
        {label}
      </span>
      {children({ 'aria-labelledby': id })}
    </div>
  )
}

/**
 * A few choices side by side, named by the field above: the one chosen is dark, and choosing it again takes it off. With
 * `all`, the first button says no choice and is dark while none is made.
 */
function Choice<T extends string>({ label, choices, value, all, onChange }: { label: string; choices: readonly { key: T; label: string }[]; value: T | null; all?: string; onChange: (next: T | null) => void }) {
  return (
    <Field label={label}>
      {(aria) => (
        <div role="group" {...aria} className="flex min-w-0 flex-wrap gap-1">
          {all ? (
            <Button size="sm" className="mobile:h-11" variant={value === null ? 'ink' : 'secondary'} aria-pressed={value === null} onClick={() => onChange(null)}>
              {all}
            </Button>
          ) : null}
          {choices.map((choice) => (
            <Button key={choice.key} size="sm" className="mobile:h-11" variant={value === choice.key ? 'ink' : 'secondary'} aria-pressed={value === choice.key} onClick={() => onChange(value === choice.key && !all ? null : choice.key)}>
              {choice.label}
            </Button>
          ))}
        </div>
      )}
    </Field>
  )
}

/** One of a long list, found by typing; a value set shows in the button, dark on its border. */
function Pick({ label, all, choices, value, onChange }: { label: string; all: string; choices: ComboOption[]; value: string | null; onChange: (next: string | null) => void }) {
  return (
    <Field label={label}>
      {(aria) => <Combobox {...aria} options={[{ value: '', label: all }, ...choices]} value={value ?? ''} onChange={(next) => onChange(next || null)} className={value ? 'w-full border-fg font-medium' : 'w-full'} />}
    </Field>
  )
}

export interface PanelProps {
  url: FilterUrl
  scope?: DesignBoardScope
  options: DesignBoardOptions | null
  free: FreeCond | null
  partner: boolean
  list: boolean
  /** The board's "Xong 30 ngày" applies: not the list, not the queue, not with a range of approval days. */
  mayLimitDone: boolean
  /** The search of themes, with its suggestions: the board reads them. */
  themeSearch: ReactNode
  /** What a phone's sheet holds that a computer shows in the first row. */
  head?: ReactNode
  /** The view options a phone's sheet closes with. */
  display?: ReactNode
  setFilter: (patch: FilterPatch) => void
  /** The conditions were applied: the panel has nothing more to ask. */
  onApplied: () => void
}

/**
 * The sections of the panel "Lọc": the filters few people reach for in the first row, grouped by what they say, each applied at
 * once, and the builder of conditions last. A computer holds them in a popover, a phone in its sheet (one column, with the
 * first row's own controls on top and the view options at the end).
 */
export function FilterSections({ url, scope, options, free, partner, list, mayLimitDone, themeSearch, head, display, setFilter, onApplied }: PanelProps) {
  const [building, setBuilding] = useState(Boolean(free))
  const categories = (options?.categories ?? []).map((entry) => ({ value: entry.name, label: entry.category_name }))
  const products = (options?.products ?? []).map((entry) => ({ value: entry.name, label: entry.label ? `${entry.name} · ${entry.label}` : entry.name }))
  const requesters = (options?.requesters ?? []).map((entry) => ({ value: entry.name, label: entry.full_name || entry.name }))
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {head ? <Section title="Chung">{head}</Section> : null}
      <Section title="Việc">
        <Field label="Chủ đề" wide>
          {() => themeSearch}
        </Field>
        {scope ? null : <Choice label="Loại việc" choices={WORK_TYPES.map((type) => ({ key: type, label: DESIGN_WORK_TYPE_LABEL[type] }))} value={url.type} onChange={(next) => setFilter({ type: next })} />}
        <Pick label="Loại thiết kế" all="Mọi loại thiết kế" choices={categories} value={url.category} onChange={(next) => setFilter({ category: next })} />
        {products.length ? <Pick label="Sản phẩm" all="Mọi sản phẩm" choices={products} value={url.product} onChange={(next) => setFilter({ product: next })} /> : null}
        {list ? <Pick label="Trạng thái" all="Mọi trạng thái" choices={STATUSES.map((status) => ({ value: status, label: DESIGN_STATUS_LABEL[status] }))} value={url.status} onChange={(next) => setFilter({ status: next as DesignTaskStatus | null })} /> : null}
      </Section>
      {requesters.length && !partner ? (
        <Section title="Người">
          <Pick label="Người yêu cầu" all="Mọi người yêu cầu" choices={requesters} value={url.by} onChange={(next) => setFilter({ by: next })} />
        </Section>
      ) : null}
      <Section title="Mức độ">
        <Choice label="Hạn" choices={DUE} value={url.due ?? null} onChange={(next) => setFilter({ due: next })} />
        <Choice label="Mức ưu tiên" choices={PRIORITY_FILTER} value={url.priority} onChange={(next) => setFilter({ priority: next })} />
      </Section>
      <Section title="Kết quả">
        <Choice label="Nguồn" all="Mọi nguồn" choices={SOURCES} value={url.legacy == null ? null : url.legacy ? '1' : '0'} onChange={(next) => setFilter({ legacy: next === null ? null : Number(next) })} />
        {mayLimitDone ? (
          <Field label="Xong">
            {() => (
              <div>
                <Button size="sm" className="mobile:h-11" variant={url.done !== 'all' ? 'ink' : 'secondary'} aria-pressed={url.done !== 'all'} onClick={() => setFilter({ done: url.done === 'all' ? null : 'all' })}>
                  Xong 30 ngày
                </Button>
              </div>
            )}
          </Field>
        ) : null}
      </Section>
      <Section title="Điều kiện">
        <div className="col-span-2 flex min-w-0 flex-col gap-2 mobile:col-span-1">
          {building ? (
            <div ref={revealEnter}>
              <ConditionBuilder
                cond={free}
                options={options}
                partner={partner}
                onApply={(next) => {
                  setFilter({ cond: condToUrl(next) })
                  onApplied()
                }}
              />
            </div>
          ) : (
            <div>
              <Button size="sm" className="mobile:h-11" onClick={() => setBuilding(true)}>
                <Plus className="size-4" aria-hidden />
                Thêm điều kiện
              </Button>
            </div>
          )}
        </div>
      </Section>
      {display}
    </div>
  )
}
