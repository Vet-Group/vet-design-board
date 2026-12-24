import { useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Lock, Pencil } from 'lucide-react'
import { Button, cn, FieldRow, formatNumber, formatServerDatetime, parseServerDatetime, Select } from '@vet/ui'
import { DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, isOrderTask } from '../../lib/design-board-api'
import { NAS_PATH } from '../../lib/nas-path'
import type { DesignBoardOptions, DesignPriority, DesignTaskSheet as SheetData } from '../../types/design-board'
import { downloadLink, Pictures, type Picture } from '../design-round-images'
import type { NameOf } from '../design-task-decide-dialogs'
import { briefLock, NO_RIGHT, NOT_NOW, type EditKey, type EditOpen } from './actions'
import { lateDays } from './banners'

export function Block({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    // A wider label column than the kit's 88px, so "Designer đầu tiên" and "Yêu cầu thiết kế" stay on one line.
    <section aria-label={title} className="flex flex-col gap-1 border-t border-divider pt-3.5 [&>[data-tone]]:grid-cols-[120px_minmax(0,1fr)]">
      {/* The head of a block reads above its field labels: the main text colour, not the muted one of a label. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className="m-0 text-[13.5px] font-semibold text-fg">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Why a block's fields cannot be changed now, once for all of them, beside its title. */
export function LockLine({ reason }: { reason: string }) {
  return (
    <p className="m-0 inline-flex min-w-0 items-start gap-1 text-[12.5px] text-muted">
      <Lock aria-hidden className="mt-[3px] size-3 shrink-0" />
      <span className="min-w-0">{reason}</span>
    </p>
  )
}

/** The edge a field has while a person may change it: the surface of a field with a pencil, which a locked value never has. */
const EDITABLE_FIELD = 'rounded-control border border-line-strong bg-surface transition-[border-color,background-color] duration-150 ease-out'

/**
 * A value of the sheet as the person may treat it now. `onEdit`: the value on the surface of a field, with a pencil button
 * at its end that opens the step of its move (a hover and a focus show the field is live); the value stays text a person
 * can select and copy. `lock`: the value plain, for the block's line says why it is locked, once; only a reason of the
 * field's own (`speak`) that is no plain "not now" keeps a small lock with its title, and `speak` gives a screen reader the
 * reason too. A refusal for want of a right leaves the value plain. Neither: the value alone.
 */
export function Editable({ verb, onEdit, lock, speak = false, children }: { verb: string; onEdit?: EditOpen; lock?: string | null; speak?: boolean; children: ReactNode }) {
  if (onEdit) {
    return (
      <span className={cn(EDITABLE_FIELD, 'group/edit -mb-0.5 -mt-1 flex w-full min-w-0 max-w-[28rem] items-start gap-1 py-0.5 pl-2 hover:border-muted hover:bg-selected focus-within:border-fg mobile:items-center')}>
        <span className="min-w-0 flex-1 py-px [overflow-wrap:anywhere]">{children}</span>
        <button
          type="button"
          aria-label={verb}
          data-edit={verb}
          onClick={() => onEdit(verb)}
          className="-my-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-control text-muted transition-colors duration-150 hover:text-fg group-hover/edit:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-fg mobile:size-11"
        >
          <Pencil aria-hidden className="size-3.5" />
        </button>
      </span>
    )
  }
  // A refusal for want of a right is no news to the person (the bar leaves such moves out too): the value reads plain.
  if (!lock || lock === NO_RIGHT) return <>{children}</>
  return (
    <span className="inline-flex max-w-full items-start gap-1.5">
      <span className="min-w-0">{children}</span>
      {speak && lock !== NOT_NOW ? (
        <span title={lock} className="inline-flex shrink-0 pt-[3px] text-muted">
          <Lock aria-hidden className="size-3" />
        </span>
      ) : null}
      {speak ? <span className="sr-only">Không sửa được: {lock}</span> : null}
    </span>
  )
}

const isLink = (value: string): boolean => /^https?:\/\/\S+$/i.test(value)

/** Links typed one a line (or separated by spaces): each a link that opens in a new tab, anything else as it was typed. */
export function Links({ text }: { text: string | null }) {
  const parts = (text ?? '').split(/\s+/).filter(Boolean)
  if (!parts.length) return <>—</>
  return (
    <span className="flex flex-col gap-0.5">
      {parts.map((part, index) =>
        isLink(part) ? (
          <a key={`${index}-${part}`} href={part} target="_blank" rel="noreferrer noopener" className="underline [overflow-wrap:anywhere]">
            {part}
          </a>
        ) : NAS_PATH.test(part) ? (
          <NasPath key={`${index}-${part}`} path={part} />
        ) : (
          <span key={`${index}-${part}`} className="[overflow-wrap:anywhere]">
            {part}
          </span>
        ),
      )}
    </span>
  )
}

/** A NAS path as text with a button to copy it, never a link. */
export function NasPath({ path }: { path: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{path}</span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Chép đường dẫn ${path}`}
        onClick={() =>
          void navigator.clipboard.writeText(path).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? 'Đã chép' : 'Chép'}
      </Button>
    </span>
  )
}

/** A value of the brief that is a link to a picture, the same pattern as `core.design_order.PHOTO`; the browser shows all but HEIC. */
const PHOTO = /^https?:\/\/\S+\.(?:jpe?g|png|webp|avif|gif|heic)(?:[?#]\S*)?$/i
const SHOWN_PHOTO = /\.(?:jpe?g|png|webp|avif|gif)(?:[?#]|$)/i

/** The customer's pictures the browser can show, of those the server lets this person see. */
export const customerPhotos = (order: SheetData['order']): Picture[] =>
  (order?.brief ?? []).filter(({ hidden, value }) => !hidden && PHOTO.test(value.trim()) && SHOWN_PHOTO.test(value.trim())).map(({ name, value }) => ({ url: value.trim(), label: `Ảnh khách gửi: ${name}` }))

/** One line of the customer's brief: its value to copy, or the customer's picture to look at and download. */
export function BriefLine({ name, value }: { name: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const url = value.trim()
  const photo = PHOTO.test(url)
  return (
    <li className="flex items-start justify-between gap-2.5 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[13px] leading-5 text-muted">{name}</div>
        {photo ? (
          <span className="mt-0.5 flex flex-wrap items-center gap-2.5">
            {SHOWN_PHOTO.test(url) ? <img src={url} alt={`Ảnh khách: ${name}`} loading="lazy" referrerPolicy="no-referrer" className="max-h-24 w-fit max-w-full rounded-control border border-line object-contain" /> : null}
            <a {...downloadLink(url)} referrerPolicy="no-referrer" className="inline-flex items-center text-[13px] font-medium underline mobile:min-h-11">
              Tải ảnh
            </a>
          </span>
        ) : (
          <b className="block whitespace-pre-wrap text-[15px] font-semibold leading-[22px] [overflow-wrap:anywhere]">{value}</b>
        )}
      </div>
      <Button
        size="sm"
        className="shrink-0 mobile:h-11"
        aria-label={`Chép ${name}`}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copied ? 'Đã chép' : 'Chép'}
      </Button>
    </li>
  )
}

/** The names the server gives beside each person field of the sheet, by the value of that field. */
export function peopleNames({ task, rounds, events }: SheetData): Map<string, string> {
  const pairs: [string | null | undefined, string | null | undefined][] = [
    [task.designer, task.designer_name],
    [task.first_designer, task.first_designer_name],
    [task.requested_by, task.requested_by_name],
    ...rounds.flatMap((round): [string | null, string | null | undefined][] => [
      [round.designer, round.designer_name],
      [round.decided_by, round.decided_by_name],
    ]),
    ...events.map((event): [string | null, string | null | undefined] => [event.by_user, event.by_user_name]),
  ]
  return new Map(pairs.filter((pair): pair is [string, string] => Boolean(pair[0] && pair[1])))
}

/** The other Lark columns of a legacy task by key; nothing when the server sent none or they do not read as JSON. */
export function larkData(text: string | null | undefined): { level?: string; result_link?: string } {
  try {
    const data: unknown = JSON.parse(text || '{}')
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

export const dash = (value: string | number | null | undefined): ReactNode => (value === null || value === undefined || value === '' ? '—' : value)

/**
 * The priority of a task as a select that saves when the person leaves it or presses Enter, not at each step: arrow keys on
 * a closed select fire a change for every level they pass. It stays enabled while saving (a disabled control drops focus)
 * and a second save is ignored while one is in flight. The picked level is local; it goes back to the server's when the
 * server's changes or refuses.
 */
export function PriorityControl({ value, onSave }: { value: DesignPriority; onSave: (priority: DesignPriority) => Promise<boolean> }) {
  const [picked, setPicked] = useState(value)
  const saving = useRef(false)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setPicked(value)
  }
  const save = async () => {
    if (picked === value || saving.current) return
    saving.current = true
    try {
      if (!(await onSave(picked))) setPicked(value)
    } finally {
      saving.current = false
    }
  }
  return (
    <Select
      aria-label="Mức ưu tiên"
      className="-mb-0.5 -mt-1 h-7 w-full max-w-[28rem] border-line-strong py-0 mobile:h-11"
      value={String(picked)}
      onChange={(event) => setPicked(Number(event.target.value) as DesignPriority)}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        void save()
      }}
    >
      {DESIGN_PRIORITIES.map((level) => (
        <option key={level} value={level}>
          {DESIGN_PRIORITY_LABEL[level]}
        </option>
      ))}
    </Select>
  )
}

export function BriefBlock({
  data,
  options,
  nameOf,
  onPriority,
  onEdit,
}: {
  data: SheetData
  options: DesignBoardOptions | null
  nameOf: NameOf
  onPriority: (priority: DesignPriority) => Promise<boolean>
  /** The way to change a field now, by its move; nothing while it is not open to the person. */
  onEdit: (key: EditKey) => EditOpen | undefined
}) {
  const { task } = data
  const category = options?.categories.find((entry) => entry.name === task.category)?.category_name ?? task.category
  const late = task.deadline && (['todo', 'in_progress', 'submitted', 'returned'].includes(task.status) || Boolean(task.fix_requested)) && parseServerDatetime(task.deadline) < new Date()
  const lark = larkData(task.legacy_data)
  const lastDesigner = data.rounds.at(-1)?.designer
  const edit = onEdit('update')
  const lock = briefLock(data)
  // Fields that only show to be filled in: by whether the brief may change at all, not by whether a step is open, so the
  // rows stay put while one is.
  const fillable = data.actions.update.allowed
  // The Creative Lead changes the design type through its own move ("Đổi loại thiết kế", in any status but void), not the brief.
  const recategorise = data.actions.change_category.allowed
  // One field of the brief: open to "Sửa yêu cầu" now, or locked for the reason the block's head says once.
  const brief = (verb: string, value: ReactNode) => (
    <Editable verb={verb} onEdit={edit} lock={lock}>
      {value}
    </Editable>
  )
  return (
    // A Lark task says it only reads in the notice at the top of the sheet: no second line here.
    <Block title="Yêu cầu" aside={lock && lock !== NO_RIGHT && !task.is_legacy ? <LockLine reason={lock} /> : null}>
      {task.theme || fillable ? <FieldRow label="Chủ đề">{brief('Sửa chủ đề', dash(task.theme))}</FieldRow> : null}
      {task.request_text || fillable ? (
        <FieldRow label="Yêu cầu thiết kế">{brief('Sửa yêu cầu thiết kế', <span className="whitespace-pre-wrap">{dash(task.request_text)}</span>)}</FieldRow>
      ) : null}
      {task.reference_links ? (
        <FieldRow label="Link tham khảo">
          <Links text={task.reference_links} />
        </FieldRow>
      ) : null}
      {data.reference_files.length ? (
        <FieldRow label="Ảnh tham khảo">
          <Pictures pictures={data.reference_files.map((url, index) => ({ url, label: `Ảnh tham khảo ${index + 1}` }))} />
        </FieldRow>
      ) : null}
      {task.note ? (
        <FieldRow label="Ghi chú">
          <span className="whitespace-pre-wrap">{task.note}</span>
        </FieldRow>
      ) : null}
      {lark.result_link ? (
        <FieldRow label="Link kết quả">
          <Links text={lark.result_link} />
        </FieldRow>
      ) : null}
      <FieldRow label="Loại thiết kế">
        {recategorise ? (
          <Editable verb="Đổi loại thiết kế" onEdit={onEdit('category')}>
            {dash(category)}
          </Editable>
        ) : task.status === 'done' ? (
          // A done task's type changes only by its own move: its refusal, not the brief's, says why.
          <Editable verb="Đổi loại thiết kế" lock={data.actions.change_category.reason} speak>
            {dash(category)}
          </Editable>
        ) : (
          brief('Sửa loại thiết kế', dash(category))
        )}
      </FieldRow>
      {/* An order task shows its product under "Mặt hàng": an empty one here would say it twice. */}
      {task.product || !isOrderTask(task) ? <FieldRow label="Sản phẩm">{dash(task.product)}</FieldRow> : null}
      {task.personalized ? <FieldRow label="Cá nhân hoá">Có</FieldRow> : null}
      {task.quantity !== null && (task.quantity !== 1 || fillable) ? <FieldRow label="Số lượng">{brief('Sửa số lượng', formatNumber(task.quantity))}</FieldRow> : null}
      {task.deadline || fillable ? (
        <FieldRow label="Hạn">
          {brief(
            'Sửa hạn',
            task.deadline ? (
              <>
                {formatServerDatetime(task.deadline)}
                {late ? <span className="font-medium text-danger-strong"> · Quá hạn {lateDays(task.deadline)} ngày</span> : null}
              </>
            ) : (
              'Chưa có hạn'
            ),
          )}
        </FieldRow>
      ) : null}
      <FieldRow label="Mức ưu tiên">
        {data.actions.priority.allowed ? (
          <PriorityControl value={task.priority} onSave={onPriority} />
        ) : (
          <Editable verb="Đổi mức ưu tiên" lock={data.actions.priority.reason} speak>
            {DESIGN_PRIORITY_LABEL[task.priority]}
          </Editable>
        )}
      </FieldRow>
      <FieldRow label="Designer">
        <Editable verb="Đổi designer" onEdit={onEdit('assign')} lock={data.actions.assign.reason} speak>
          {task.designer ? nameOf(task.designer) : 'Chưa giao'}
        </Editable>
      </FieldRow>
      {task.first_designer && task.first_designer !== task.designer ? <FieldRow label="Designer đầu tiên">{nameOf(task.first_designer)}</FieldRow> : null}
      {lastDesigner && lastDesigner !== task.designer ? <FieldRow label="Designer gần nhất">{nameOf(lastDesigner)}</FieldRow> : null}
      <FieldRow label="Người yêu cầu">{[task.requested_by ? nameOf(task.requested_by) : null, task.requested_at ? formatServerDatetime(task.requested_at) : null].filter(Boolean).join(' · ') || '—'}</FieldRow>
      {task.status === 'done' && task.points !== null ? <FieldRow label="Điểm">{formatNumber(task.points)}</FieldRow> : null}
      {lark.level ? <FieldRow label="Cấp độ">{lark.level}</FieldRow> : null}
    </Block>
  )
}
