import { ChevronDown, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Combobox, PickerField, type ComboOption } from './combobox'
import { DeadlineField } from './deadline-picker'
import { DuplicateNotice } from './design-duplicate-notice'
import { PrioritySegments } from './priority-segments'
import {
  ErrorNotice,
  Notice,
  FieldRow,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Field,
  Input,
  Select,
  Textarea,
  Option,
  cn,
  type UiError,
  formatNumber,
  fromDatetimeLocal,
  initials,
  isFutureLocal,
  parseServerDatetime,
  personColours,
  storeTone,
  toDatetimeLocal,
  useDebounced,
} from '@vet/ui'
import { fileName } from './design-round-images'
import { pinPlace } from './design-round-pins'
import { AMAZON_LISTING_LABEL, type BriefChanges, claimWithUndo, type CreateArgs, CREATIVE_RATIO_LABEL, DESIGN_WORK_TYPE_LABEL, editWithUndo, isOrderTask, type MoveRunner, roundFiles, skuLabel, type Undoable, type UndoMove, uploadImages, useAnnotateDesignTask, useAssignDesignTask, newRequestKey, useClaimDesignTask, useCreateDesignTask, useEditSubmission, useSkuLookup, useSubmitDesignTask, useUnclaimDesignTask, useUpdateDesignTask, VIDEO_REVIEW_LABEL } from '../lib/design-board-api'
import type { DesignBoardOptions, DesignCategoryOption, DesignOrderTakeIn, DesignPriority, DesignSkuMatch, DesignTaskCreated, DesignTaskFields, DesignTaskRound } from '../types/design-board'

/** The longest theme the server keeps (`design_task.THEME_LENGTH`) and the most a brief may ask for. */
const THEME_LENGTH = 140
const MAX_QUANTITY = 1000
/** The most files of one round, its mockups among them (`design_task.MAX_FILES`). */
export const MAX_IMAGES = 10
/** What the print file of an order task may be (`take_in_board_file` reads a PNG, a JPG or a PDF). */
const PRINT_FILE_TYPES = ['image/png', 'image/jpeg', 'application/pdf'] as const
/** The preview that goes with a link to the print file on the NAS (`design_order.PREVIEW_TYPES`). */
export const PREVIEW_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
/** The longest note that goes with a submission: a comment of the task (`design_comment.MAX_BODY`). */
const MAX_NOTE = 2000
export const PAST_DEADLINE = 'Hạn đã qua. Chọn một thời điểm sau bây giờ, hoặc để trống.'
/** A `datetime-local` value, read as Vietnam time as the server reads it, that is not after now; the server refuses it too. */
export const isPast = (local: string): boolean => local !== '' && !isFutureLocal(local)

/** What a step of the sheet says when it is done: the words of the toast, and the way back when the move has one. */
export type StepDone = (message: string, undo?: UndoMove) => void

/**
 * Set by a dialog that holds one step and nothing else (the task page's): the step gives it its title to show, and draws
 * neither a title nor a frame of its own. Null where a step stands among other things, as in the task sheet.
 */
export const StepFrame = createContext<((title: string) => void) | null>(null)

/** The way back out of a step: "Quay lại" to the sheet around it, or `closes` where it closes the step's own dialog. */
export function BackWord({ closes = 'Huỷ' }: { closes?: string }) {
  return useContext(StepFrame) ? closes : 'Quay lại'
}

/**
 * One step of the task sheet, inside its dialog (a dialog is one layer): a titled frame with its fields, the error of
 * the server in its words, and its buttons. Its first field takes the focus when it opens. `bare`: without the frame and
 * the title, for a dialog that holds only this step and has the title itself.
 */
export function Step({
  title,
  bare = false,
  error,
  written = false,
  children,
  buttons,
  onSubmitKey,
}: {
  title: string
  bare?: boolean
  error: UiError | null
  written?: boolean
  children: ReactNode
  buttons: ReactNode
  /** Ctrl+Enter (Cmd+Enter on a Mac) in the step: its main button, when it may be pressed. */
  onSubmitKey?: (root: HTMLElement) => void
}) {
  const frame = useRef<HTMLElement>(null)
  const nameDialog = useContext(StepFrame)
  useLayoutEffect(() => nameDialog?.(title), [nameDialog, title])
  const plain = bare || nameDialog !== null
  useEffect(() => {
    frame.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
  }, [])
  return (
    <section ref={frame} aria-label={plain ? undefined : title} className={cn('flex flex-col gap-3', !plain && 'rounded-card border border-line p-3')} onKeyDown={onSubmitKey ? (event) => submitKey(event, onSubmitKey) : undefined}>
      {plain ? null : <h3 className="m-0 text-[14px] font-semibold">{title}</h3>}
      {error ? <ErrorNotice error={error} written={written} /> : null}
      {children}
      <div className="flex flex-wrap justify-end gap-2">{buttons}</div>
    </section>
  )
}

/**
 * Ctrl+Enter or Cmd+Enter: what a form does with its main button, from a text field of the form (a text area keeps
 * Enter). Not from a button, nor from inside a popover (a combobox's search, a date picker): the key there picks a value
 * that the form has not taken yet, and a key a field has already used is left alone, as is a key held down. `submit` gets
 * the element that listens, to find a field in.
 */
export function submitKey(event: KeyboardEvent, submit: (root: HTMLElement) => void) {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat || event.defaultPrevented || event.nativeEvent.isComposing) return
  const target = event.target as HTMLElement
  if (!target.matches('input, textarea') || target.closest('[data-radix-popper-content-wrapper], [role="dialog"] [role="dialog"], [role="listbox"]')) return
  event.preventDefault()
  submit(event.currentTarget as HTMLElement)
}

/** Moves the focus to the field of `root` whose label reads `label`: the first one still missing, when the form is sent too early. */
function focusField(root: HTMLElement, label: string) {
  const found = [...root.querySelectorAll('label')].find((node) => node.firstChild?.textContent === label)
  if (found?.htmlFor) document.getElementById(found.htmlFor)?.focus()
}

/** What a reason field says when its step is confirmed with none; the server answers the same (`design_task_flow.REASON_MISSING`). */
const REASON_MISSING = 'Cần ghi lý do.'

/**
 * The reason a step needs before its confirm: the field turns red only once the confirm is pressed with none (not while it
 * is still empty and untouched), and the focus goes back to it. `ready` says whether the step may go on.
 */
export function useRequiredReason(reason: string, label = 'Lý do') {
  const [tried, setTried] = useState(false)
  const missing = reason.trim() === ''
  return {
    error: tried && missing ? REASON_MISSING : undefined,
    ready: (event: { currentTarget: Element }) => {
      setTried(true)
      const root = event.currentTarget.closest('section')
      if (missing && root instanceof HTMLElement) focusField(root, label)
      return !missing
    },
  }
}

/**
 * The label of a field that must be filled, with a red mark a screen reader skips: the control says `aria-required`, and
 * the field keeps its name ("Còn thiếu" at the foot names what is missing in words).
 */
const required = (label: string) => (
  <>
    {label}
    <span aria-hidden className="ml-0.5 text-danger-strong">
      *
    </span>
  </>
)

/** Runs `work` with the busy flag and the error of a step: the error stays in the step, in the server's words, and goes to `onFail`. */
export function useStepRun(onDone: StepDone, onFail?: (error: UiError) => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<UiError | null>(null)
  const [written, setWritten] = useState(false)
  // Told at once, before the button is drawn disabled: a second press in the same turn runs nothing.
  const running = useRef(false)
  const run = async (work: (wrote: () => void) => Promise<string | Undoable>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    setWritten(false)
    try {
      const said = await work(() => setWritten(true))
      if (typeof said === 'string') onDone(said)
      else onDone(said.message, said.undo)
    } catch (failure) {
      setError(failure as UiError)
      onFail?.(failure as UiError)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, error, written, run }
}

/** A titled group of fields: two columns on a wide screen when `wide`, one on a phone. */
function Section({ title, wide = false, children }: { title: string; wide?: boolean; children: ReactNode }) {
  const heading = useId()
  return (
    <div role="group" aria-labelledby={heading} className="flex flex-col gap-2.5">
      <h4 id={heading} className="m-0 border-b border-divider pb-1 text-[12.5px] font-semibold text-fg-2">{title}</h4>
      <div className={cn('grid gap-3', wide ? 'grid-cols-2 mobile:grid-cols-1' : 'grid-cols-1')}>{children}</div>
    </div>
  )
}
/** The class of a field that takes the whole row of a wide `Section`. */
const FULL = 'col-span-2 mobile:col-span-1'

/**
 * "Loại thiết kế": one searchable list of the names, each with its product code and points under it, grouped by the
 * product line of the catalog. `product` keeps the choices to the categories of one product (the SKU of a design task
 * starts with it); `needsProduct` drops categories without one.
 */
export function CategoryPicker({
  categories,
  value,
  onChange,
  product,
  needsProduct = false,
  required: mandatory = false,
}: {
  categories: DesignCategoryOption[]
  value: string
  onChange: (category: string) => void
  product?: string | null
  needsProduct?: boolean
  /** Marks the label as a field that must be filled. */
  required?: boolean
}) {
  const fit = categories.filter((category) => (!product || category.product === product) && (!needsProduct || category.product))
  const options: ComboOption[] = fit.map((category) => ({
    value: category.name,
    label: category.category_name,
    detail: [category.product, `${formatNumber(category.points)} điểm`].filter(Boolean).join(' · '),
    group: category.group_name ?? undefined,
  }))
  return (
    <PickerField label={mandatory ? required('Loại thiết kế') : 'Loại thiết kế'} hint={fit.length === 0 ? 'Không có loại thiết kế dùng được.' : undefined}>
      {(aria) => <Combobox {...aria} aria-required={mandatory || undefined} options={options} value={value} onChange={onChange} placeholder="Chọn loại thiết kế" emptyText="Không có loại thiết kế khớp." />}
    </PickerField>
  )
}

/** A person's initials on their own colour, the avatar of the cards of the board. */
function Avatar({ name, label }: { name: string; label: string }) {
  const tone = personColours(name)
  return (
    <span aria-hidden style={{ color: tone.color, background: tone.background }} className="grid size-5 flex-none place-items-center rounded-full text-[9.5px] font-semibold">
      {initials(label)}
    </span>
  )
}

export function DesignerSelect({
  designers,
  value,
  onChange,
  empty = 'Chưa giao',
  hint,
}: {
  designers: DesignBoardOptions['designers']
  value: string
  onChange: (designer: string) => void
  empty?: string | null
  /** Under the field: what an empty choice means. */
  hint?: ReactNode
}) {
  const options: ComboOption[] = [
    ...(empty === null ? [] : [{ value: '', label: empty, leading: <span aria-hidden className="size-5 flex-none rounded-full border border-dashed border-line-strong" /> }]),
    ...designers.map((designer) => {
      const label = designer.full_name || designer.name
      return { value: designer.name, label, leading: <Avatar name={designer.name} label={label} /> }
    }),
  ]
  return (
    <PickerField label="Designer" hint={hint}>
      {(aria) => <Combobox {...aria} options={options} value={value} onChange={onChange} placeholder="Chọn designer" emptyText="Không có designer khớp." />}
    </PickerField>
  )
}

/** Picked images and their upload: while `upload` runs, the share of each file sent so far (0 to 1). */
export function usePickedImages() {
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<number[] | null>(null)
  const upload = async () => {
    setProgress(files.map(() => 0))
    try {
      return await uploadImages(files, (at, share) => setProgress((now) => now && now.map((value, index) => (index === at ? share : value))))
    } finally {
      setProgress(null)
    }
  }
  return { files, setFiles, progress, upload }
}
export type PickedImages = Pick<ReturnType<typeof usePickedImages>, 'files' | 'progress' | 'upload'> & { setFiles: (files: File[]) => void }

/** One picked image: its preview, its name, how much of it is sent, and "Bỏ" until the upload starts. */
function PickedImage({ file, progress, onRemove }: { file: File; progress?: number; onRemove?: () => void }) {
  // The preview's address lives as long as the row shows this file, so it is set on the image rather than kept in state.
  const image = useRef<HTMLImageElement>(null)
  const picture = file.type.startsWith('image/')
  useEffect(() => {
    if (!picture) return
    const made = URL.createObjectURL(file)
    if (image.current) image.current.src = made
    return () => URL.revokeObjectURL(made)
  }, [file, picture])
  const percent = progress === undefined ? null : Math.round(progress * 100)
  return (
    <li className="flex items-center gap-2 text-[13px]">
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-[8px] border border-line bg-app">
        {picture ? <img ref={image} alt="" width={40} height={40} decoding="async" className="size-full object-cover" /> : <span className="text-[11px] font-medium text-muted">PDF</span>}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate" title={file.name}>
          {file.name}
        </span>
        {percent === null ? null : <progress max={100} value={percent} aria-label={`Đang tải ${file.name}`} className="h-1.5 w-full accent-accent" />}
      </span>
      {onRemove ? (
        <Button size="sm" variant="ghost" onClick={onRemove} aria-label={`Bỏ ${file.name}`}>
          Bỏ
        </Button>
      ) : null}
    </li>
  )
}

/**
 * `incoming` (dropped or pasted) after the picked `files`, checked as the picker checks them: images only (its
 * `accept="image/*"`), or only the `types` given, at most `max` (`MAX_IMAGES`). `skipped` counts what was left out.
 */
export function addImages(files: File[], incoming: Iterable<File>, max = MAX_IMAGES, types?: readonly string[]): { files: File[]; skipped: number } {
  const all = Array.from(incoming)
  const next = [...files, ...all.filter((file) => (types ? types.includes(file.type) : file.type.startsWith('image/')))].slice(0, max)
  return { files: next, skipped: all.length - (next.length - files.length) }
}

/** What `addImages` left out, in the words of the field: images, or the kinds of `types`; at most `max`. */
export const skippedText = (skipped: number, max: number, types?: readonly string[]): string =>
  `Đã bỏ qua ${skipped} tệp: ${types ? `chỉ nhận PNG, JPG hoặc ${types.includes('application/pdf') ? 'PDF' : 'WebP'}` : 'chỉ nhận ảnh'}, tối đa ${max} ${types ? 'file' : 'ảnh'}.`

/**
 * What the step that hands in or edits a result takes: at most `max` files (one print file for an order task, else what
 * the round leaves room for), of `types` (images when none).
 */
export function resultTakes(task: DesignTaskFields, round?: DesignTaskRound): { max: number; types?: readonly string[] } {
  if (round) return { max: Math.max(0, MAX_IMAGES - (round.mockups?.length ?? 0) - roundFiles(round).length) }
  return isOrderTask(task) ? { max: 1, types: PRINT_FILE_TYPES } : { max: MAX_IMAGES }
}

const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * A picture pasted from the clipboard (a screenshot) comes as "image.png", or without a name: it is named by the time it
 * was pasted, `dan-anh-20261216-143005.png` (`-2`, `-3`... for the next ones of the same paste). A copied file keeps its
 * name, unless it is itself called "image.png": the clipboard does not tell the two apart.
 */
export function pastedName(file: File, at: Date = new Date(), index = 0): File {
  const generic = /^(?:image\.([a-z0-9]+))?$/i.exec(file.name)
  if (!generic) return file
  const extension = (generic[1] ?? file.type.split('/')[1]?.split('+')[0] ?? 'png').toLowerCase().replace('jpeg', 'jpg')
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return new File([file], `dan-anh-${stamp}${index ? `-${index + 1}` : ''}.${extension}`, { type: file.type, lastModified: file.lastModified })
}

/** Files pasted (Ctrl+V) anywhere on the page while the field is there go to `add`; not while it is `off`. */
export function usePastedFiles(add: (files: File[]) => void, off = false) {
  useEffect(() => {
    if (off) return
    const onPaste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files ?? [])
      // Text pasted into a field stays text there, even when the copy also carries a picture of it (Excel, Word).
      const intoField = event.target instanceof HTMLElement && (event.target.isContentEditable || ['INPUT', 'TEXTAREA'].includes(event.target.tagName))
      if (event.defaultPrevented || !pasted.length || (intoField && event.clipboardData?.types.includes('text/plain'))) return
      event.preventDefault()
      const at = new Date()
      add(pasted.map((file, index) => pastedName(file, at, index)))
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [add, off])
}

/**
 * Picked images, uploaded when the step is saved, at most `max` (`MAX_IMAGES`, as the server takes; one for an order task's file): each with its preview and
 * "Bỏ" before then, and its progress while it is sent. Images dropped on the field, or pasted (Ctrl+V) while it is
 * open, join the picked ones, as do the `seed` files dropped on the sheet to open the step.
 */
export function ImagesField({
  label,
  files,
  onChange,
  progress = null,
  max = MAX_IMAGES,
  types,
  seed,
}: {
  label: string
  files: File[]
  onChange: (files: File[]) => void
  progress?: number[] | null
  max?: number
  types?: readonly string[]
  seed?: readonly File[]
}) {
  // The words of the field: pictures by default, "file" when other kinds are taken (the print file of an order task).
  const noun = types ? 'file' : 'ảnh'
  const sending = progress !== null
  const [over, setOver] = useState(false)
  const [skipped, setSkipped] = useState(0)
  const latest = useRef({ files, onChange })
  useEffect(() => {
    latest.current = { files, onChange }
  })
  const add = useCallback((incoming: Iterable<File>) => {
    const result = addImages(latest.current.files, incoming, max, types)
    setSkipped(result.skipped)
    latest.current.onChange(result.files)
  }, [max, types])
  const seeded = useRef(false)
  useEffect(() => {
    if (seeded.current || !seed?.length) return
    seeded.current = true
    add(seed)
  }, [seed, add])
  usePastedFiles(add)
  const withFiles = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes('Files')
  return (
    <div className="flex flex-col gap-1.5">
      <Field
        label={label}
        hint={max === 1 ? `Kéo thả, chọn hoặc dán một ${noun} (Ctrl+V).` : `Kéo thả, chọn hoặc dán ảnh (Ctrl+V), tối đa ${max}.`}
        error={skipped ? skippedText(skipped, max, types) : undefined}
      >
        <span
          data-dropzone
          onDragOver={(event) => {
            if (!withFiles(event)) return
            event.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            if (!withFiles(event)) return
            event.preventDefault()
            setOver(false)
            add(event.dataTransfer.files)
          }}
          className={cn(
            'block rounded-control border border-dashed p-2 transition-colors',
            over ? 'border-line-strong bg-selected' : 'border-line',
          )}
        >
          {/* A button of its own rather than the browser's, whose "no file chosen" stays after a pick: the input is
              emptied so the same file may be picked again after "Bỏ", and the picked images are listed below. */}
          <span className="flex flex-wrap items-center gap-2 text-[13px]">
            <label className="inline-flex cursor-pointer items-center rounded-control border border-line bg-surface px-2.5 py-1.5 text-fg hover:bg-selected has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:disabled]:hover:bg-surface has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-fg">
              Chọn {noun}
              <input
                type="file"
                accept={types ? types.join(',') : 'image/*'}
                multiple={max > 1}
                // The drop zone sits between the label and the input, so the field's label is not tied to it; the
                // name also holds the button's own words, for whoever names it by what it shows.
                aria-label={`${label}: Chọn ${noun}`}
                disabled={sending || files.length >= max}
                onChange={(event) => {
                  add(Array.from(event.target.files ?? []))
                  event.target.value = ''
                }}
                className="sr-only"
              />
            </label>
            <span className="text-muted">{files.length ? `Đã chọn ${files.length}/${max} ${noun}` : ''}</span>
          </span>
        </span>
      </Field>
      {files.length ? (
        <ul aria-label={`${label} đã chọn`} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {files.map((file, index) => (
            <PickedImage key={`${index}:${file.name}`} file={file} progress={progress?.[index]} onRemove={sending ? undefined : () => onChange(files.filter((_, at) => at !== index))} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** A `datetime-local` value from a server datetime, empty without one. */
export const localOf = (value: string | null | undefined): string => (value ? toDatetimeLocal(parseServerDatetime(value)) : '')

const quantityOk = (text: string): boolean => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= MAX_QUANTITY

/** What "Tạo task" starts from: a replacement of a voided task, another product of a SKU, or nothing. */
export interface TaskPrefill {
  work_type?: 'design' | 'video'
  design_store?: string
  category?: string
  product?: string
  personalized?: 0 | 1
  quantity?: number | null
  theme?: string | null
  deadline?: string | null
  designer?: string | null
  request_text?: string | null
  reference_links?: string | null
  /** The voided task the new one takes over ("Tạo task mới với số mới"). */
  replaces?: string
  /** A SKU of the same store whose design code the new task takes on another product ("Thêm SKU khác"). */
  reuse?: { name: string; sku: string }
}

/** "Dùng lại mã thiết kế": active SKUs of the chosen store and work type that start with what is typed. */
function SkuReuse({
  store,
  workType,
  value,
  onChange,
  typed,
  onTyped,
  focus = false,
}: {
  store: string
  workType: string
  value: DesignSkuMatch | null
  onChange: (sku: DesignSkuMatch | null) => void
  /** What is typed, kept by the form: typed but not picked from the list, the form is not ready. */
  typed: string
  onTyped: (typed: string) => void
  focus?: boolean
}) {
  // Asked for by its toggle: the focus goes to the field once, as it opens, and never again as the store or the work type changes.
  const input = useRef<HTMLInputElement>(null)
  const focusOnOpen = useRef(focus)
  useEffect(() => {
    if (focusOnOpen.current) input.current?.focus()
  }, [])
  const query = useDebounced(typed.trim())
  const found = useSkuLookup(value ? '' : query)
  const fit = (found.data ?? []).filter((sku) => sku.design_store === store && sku.work_type === workType)
  const group = useId()
  if (value) {
    return (
      <FieldRow label="Dùng lại mã thiết kế">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono [overflow-wrap:anywhere]">{value.sku}</span>
          <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
            Bỏ chọn
          </Button>
        </span>
      </FieldRow>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Dùng lại mã thiết kế" hint={store ? 'Gõ đầu SKU cùng store và cùng loại việc' : 'Chọn store trước'}>
        <Input value={typed} disabled={!store} onChange={(event) => onTyped(event.target.value)} className="font-mono" autoComplete="off" spellCheck={false} ref={input} />
      </Field>
      {found.error ? <p className="m-0 text-[12.5px] text-danger-strong">{found.error.detail ?? found.error.title}</p> : null}
      {query && found.data && fit.length === 0 ? <p className="m-0 text-[12.5px] text-muted">Không có SKU khớp.</p> : null}
      {fit.length ? (
        <div role="radiogroup" aria-label="SKU dùng lại mã thiết kế" className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
          {fit.map((sku) => (
            <Option key={sku.name} name={group} label={<span className="font-mono">{sku.sku}</span>} onChange={() => onChange(sku)} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * "Tạo task": a brief of a live store. A design task's SKU starts with its category's product, a video's with the
 * video product chosen; the number is the store's next one, given when the task is saved.
 */
export function CreateTaskDialog({
  open,
  options,
  prefill,
  onClose,
  onCreated,
  onOpenTask,
}: {
  open: boolean
  options: DesignBoardOptions | null
  prefill: TaskPrefill | null
  onClose: () => void
  onCreated: (created: DesignTaskCreated, prefill: TaskPrefill | null, args: CreateArgs) => void
  /** A task the duplicate notice links to: the screen closes this dialog and opens the task's sheet. */
  onOpenTask: (task: string) => void
}) {
  return (
    <Dialog open={open && options !== null} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      {open && options ? (
        <DialogContent title="Tạo task" size="wide">
          <CreateForm options={options} prefill={prefill} onClose={onClose} onCreated={(created, args) => onCreated(created, prefill, args)} onOpenTask={onOpenTask} />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}

function CreateForm({ options, prefill, onClose, onCreated, onOpenTask }: { options: DesignBoardOptions; prefill: TaskPrefill | null; onClose: () => void; onCreated: (created: DesignTaskCreated, args: CreateArgs) => void; onOpenTask: (task: string) => void }) {
  const live = options.stores.filter((store) => store.status === 'live' && store.may_ask)
  const [workType, setWorkType] = useState<'design' | 'video'>(prefill?.work_type ?? 'design')
  // A prefilled store (the board's filter, a copied task) counts only when the person may ask in it.
  const prefilledStore = live.some((entry) => entry.name === prefill?.design_store) ? (prefill?.design_store ?? '') : ''
  const [store, setStore] = useState(prefilledStore || (live.length === 1 ? (live[0]?.name ?? '') : ''))
  const [category, setCategory] = useState(prefill?.category ?? '')
  const [product, setProduct] = useState(prefill?.product ?? '')
  const [personalized, setPersonalized] = useState(prefill?.personalized === 1)
  const [reuse, setReuse] = useState<DesignSkuMatch | null>(null)
  // Reusing a design code is rare: its field stays folded until asked for, or until a SKU is chosen.
  const [reuseOpen, setReuseOpen] = useState(false)
  const [reuseTyped, setReuseTyped] = useState('')
  const [quantity, setQuantity] = useState(String(prefill?.quantity ?? 1))
  const [theme, setTheme] = useState(prefill?.theme ?? '')
  const [timeValid, setTimeValid] = useState(true)
  const [deadline, setDeadline] = useState(localOf(prefill?.deadline))
  // Empty by default (owner decision 2026-12-16): a design task then waits for the Creative Lead, a video task for any
  // designer. Only a copied task brings its designer.
  const [designer, setDesigner] = useState(prefill?.designer ?? '')
  const [priority, setPriority] = useState<DesignPriority>(0)
  const [requestText, setRequestText] = useState(prefill?.request_text ?? '')
  const [links, setLinks] = useState(prefill?.reference_links ?? '')
  const images = usePickedImages()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<UiError | null>(null)
  const create = useCreateDesignTask()
  const [requestKey] = useState(newRequestKey)
  const fixed = prefill?.reuse ?? null
  const chosen = options.categories.find((entry) => entry.name === category)
  // The choices still missing, named next to the closed button, with the label of their field; a wrong quantity or
  // deadline says so under its field. A design code typed but not picked from the list would make a new SKU instead.
  const missing = (
    [
      [!store, 'Store', 'Store'],
      [!category, 'Loại thiết kế', 'Loại thiết kế'],
      [workType === 'video' && !product, 'Sản phẩm', 'Sản phẩm'],
      [!fixed && !reuse && reuseTyped.trim() !== '', 'chọn SKU dùng lại', 'Dùng lại mã thiết kế'],
    ] as const
  ).filter(([gap]) => gap)
  const ready = timeValid && missing.length === 0 && quantityOk(quantity) && !isPast(deadline)
  // A refusal shows at the top of a body that may be scrolled down to the button: bring it into view.
  const errorAt = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) errorAt.current?.scrollIntoView?.({ block: 'nearest' })
  }, [error])
  // A video takes the categories that are no product's own (or a video product's); a catalog without any keeps them all.
  const videoProducts = new Set(options.video_products.map((entry) => entry.name))
  const categoriesFor = (type: 'design' | 'video') => {
    const forVideo = options.categories.filter((entry) => !entry.product || videoProducts.has(entry.product))
    return type === 'video' && forVideo.length ? forVideo : options.categories
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const args: CreateArgs = {
        work_type: workType,
        design_store: store,
        category,
        personalized: personalized ? 1 : 0,
        quantity: Number(quantity),
        deadline: fromDatetimeLocal(deadline) ?? undefined,
        theme: theme.trim() || undefined,
        request_text: requestText.trim() || undefined,
        reference_links: links.trim() || undefined,
        designer: designer || undefined,
        priority,
        product: workType === 'video' ? product : undefined,
        reuse_sku: fixed?.name ?? reuse?.name,
        replaces: prefill?.replaces,
        reference_files: await images.upload(),
        request_key: requestKey,
      }
      onCreated(await create.run(args), args)
    } catch (failure) {
      setError(failure as UiError)
    } finally {
      setBusy(false)
    }
  }

  const storeOptions: ComboOption[] = live.map((entry) => ({
    value: entry.name,
    label: entry.label || entry.name,
    detail: entry.label && entry.label !== entry.name ? entry.name : undefined,
    leading: <span aria-hidden style={{ background: `var(--vet-store-${storeTone(entry.name)})` }} className="size-2.5 flex-none rounded-full" />,
  }))

  const send = (root?: HTMLElement) => {
    if (ready && !busy) void submit()
    else if (root && missing[0]) focusField(root, missing[0][2])
  }
  return (
    // `contents`: the body and the foot stay the dialog's own children; Ctrl+Enter anywhere in them creates the task.
    <div className="contents" onKeyDown={(event) => submitKey(event, send)}>
      <DialogBody className="gap-5">
        {error ? (
          <div ref={errorAt}>
            <ErrorNotice error={error} />
          </div>
        ) : null}
        <Section title="Việc cần làm" wide>
          <fieldset className={cn('m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0', FULL)} disabled={Boolean(fixed)}>
            <legend className="mb-1.5 p-0 text-[13px] font-medium">Loại việc</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['design', 'video'] as const).map((type) => (
                <Option
                  key={type}
                  // A chosen kind of work in the neutral ink, not the accent red, which reads as an error here.
                  className="has-[:checked]:border-ink has-[:checked]:bg-selected [&_input]:accent-ink"
                  name="work_type"
                  label={DESIGN_WORK_TYPE_LABEL[type]}
                  checked={workType === type}
                  onChange={() => {
                    setWorkType(type)
                    setReuse(null)
                    if (!categoriesFor(type).some((entry) => entry.name === category)) setCategory('')
                  }}
                />
              ))}
            </div>
          </fieldset>
          {!options.stores.some((entry) => entry.status === 'live') && options.stores.length > 0 && !fixed ? (
            <div className={FULL}>
              <Notice tone="warn" title="Chưa có store nào mở trên ERP">
                Store vẫn nhận task trên Lark. Creative Lead cần chuyển store sang ERP trước.
              </Notice>
            </div>
          ) : null}
          <PickerField label={required('Store')}>
            {(aria) => (
              <Combobox
                {...aria}
                aria-required
                options={storeOptions}
                value={store}
                disabled={Boolean(fixed)}
                placeholder="Chọn store"
                emptyText="Không có store khớp."
                onChange={(next) => {
                  setStore(next)
                  setReuse(null)
                }}
              />
            )}
          </PickerField>
          <CategoryPicker categories={categoriesFor(workType)} value={category} onChange={setCategory} needsProduct={workType === 'design'} required />
          {workType === 'video' ? (
            <PickerField label={required('Sản phẩm')}>
              {(aria) => (
                <Combobox
                  {...aria}
                  aria-required
                  options={options.video_products.map((entry) => ({ value: entry.name, label: entry.name, detail: entry.label || undefined }))}
                  value={product}
                  onChange={setProduct}
                  placeholder="Chọn sản phẩm video"
                  emptyText="Không có sản phẩm khớp."
                />
              )}
            </PickerField>
          ) : chosen?.product ? (
            // Shown once a design type names it: the type's picker already says which product goes with it.
            <FieldRow label="Sản phẩm">{chosen.product}</FieldRow>
          ) : null}
          <label className="flex min-h-9 items-center gap-2 self-end text-[13px] font-medium mobile:min-h-11">
            <input type="checkbox" className="size-4 accent-accent" checked={personalized} onChange={(event) => setPersonalized(event.target.checked)} />
            Cá nhân hoá
          </label>
          <div className={FULL}>
            {fixed ? (
              <FieldRow label="Dùng lại mã thiết kế">
                <span className="font-mono [overflow-wrap:anywhere]">{fixed.sku}</span>
              </FieldRow>
            ) : reuseOpen || reuse ? (
              <SkuReuse store={store} workType={workType} value={reuse} onChange={setReuse} typed={reuseTyped} onTyped={setReuseTyped} focus={reuseOpen} />
            ) : (
              <span className="flex flex-wrap items-center gap-x-2">
                <Button size="sm" variant="ghost" aria-expanded={false} disabled={!store} onClick={() => setReuseOpen(true)} className="-ml-2.5">
                  Dùng lại mã thiết kế
                  <ChevronDown className="size-3.5" aria-hidden />
                </Button>
                {/* Said beside it, not only in a tooltip: a disabled button tells why it is (workspace rules, part 3). */}
                {store ? null : <span className="text-[12.5px] text-muted">Chọn store trước</span>}
              </span>
            )}
          </div>
        </Section>
        <BriefFields
          wide
          workType={workType}
          quantity={quantity}
          onQuantity={setQuantity}
          theme={theme}
          onTheme={setTheme}
          deadline={deadline}
          onDeadline={setDeadline}
          onTimeValidityChange={setTimeValid}
          deadlineError={isPast(deadline) ? PAST_DEADLINE : undefined}
          designer={designer}
          onDesigner={setDesigner}
          designers={options.designers}
          priority={<PickerField label="Mức ưu tiên" group>{(aria) => <PrioritySegments labelledBy={aria['aria-labelledby']} value={priority} onChange={setPriority} />}</PickerField>}
          requestText={requestText}
          onRequestText={setRequestText}
          links={links}
          onLinks={setLinks}
          images={images}
          themeNote={store && category ? <DuplicateNotice key={`${store}|${category}`} store={store} category={category} theme={theme} onOpenTask={onOpenTask} /> : null}
        />
      </DialogBody>
      <DialogFooter>
        {missing.length ? <p className="m-0 mr-auto self-center text-[13px] text-muted">Còn thiếu: {missing.map(([, words]) => words).join(', ')}</p> : null}
        <Button onClick={onClose} disabled={busy}>
          Huỷ
        </Button>
        {/* Grey until it can be pressed: a pale red reads as pressable. */}
        <Button variant={ready || busy ? 'primary' : 'secondary'} disabled={!ready || busy} aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl+Enter" onClick={() => send()}>
          {busy ? 'Đang tạo…' : 'Tạo task'}
        </Button>
      </DialogFooter>
    </div>
  )
}

/**
 * The fields of a brief that "Tạo task" and "Sửa yêu cầu" share, in two groups: who does it and by when (short, so in
 * sight without a scroll), then what is asked. `wide` sets them in two columns (the dialog); `priority` is the dialog's own field.
 */
/** What leaving the designer empty means, by work type: a general design task waits for the Creative Lead to give it out
 * (`flow.claim_problem`), a video task is any designer's. */
const NO_DESIGNER: Record<string, { empty: string; hint: string }> = {
  design: { empty: 'Creative Lead giao việc', hint: 'Để trống thì task chờ Creative Lead giao.' },
  video: { empty: 'Chưa giao', hint: 'Để trống: designer nào rảnh sẽ nhận.' },
}

function BriefFields(props: {
  wide?: boolean
  workType: string
  quantity: string
  onQuantity: (value: string) => void
  theme: string
  onTheme: (value: string) => void
  deadline: string
  onDeadline: (value: string) => void
  deadlineError?: string
  onTimeValidityChange: (valid: boolean) => void
  designer: string
  onDesigner: (value: string) => void
  designers: DesignBoardOptions['designers']
  /** False where a task given to a designer is edited: the server takes no designer back, so no empty choice. */
  unassignable?: boolean
  priority?: ReactNode
  requestText: string
  onRequestText: (value: string) => void
  links: string
  onLinks: (value: string) => void
  images: ReturnType<typeof usePickedImages>
  /** Under the theme: the warning of likely duplicates, while the theme is typed. */
  themeNote?: ReactNode
}) {
  const full = props.wide ? FULL : undefined
  return (
    <>
      <Section title="Ai làm, khi nào" wide={props.wide}>
        <DesignerSelect designers={props.designers} value={props.designer} onChange={props.onDesigner} {...(props.unassignable === false ? { empty: null } : NO_DESIGNER[props.workType])} />
        {props.priority}
        <DeadlineField value={props.deadline} onChange={props.onDeadline} onTimeValidityChange={props.onTimeValidityChange} error={props.deadlineError} />
        <Field label="Số lượng" error={quantityOk(props.quantity) ? undefined : `Từ 1 đến ${MAX_QUANTITY}`}>
          <Input type="number" inputMode="numeric" min={1} max={MAX_QUANTITY} value={props.quantity} onChange={(event) => props.onQuantity(event.target.value)} />
        </Field>
      </Section>
      <Section title="Nội dung yêu cầu" wide={props.wide}>
        <Field label="Chủ đề" className={full}>
          <Input value={props.theme} maxLength={THEME_LENGTH} onChange={(event) => props.onTheme(event.target.value)} />
        </Field>
        {props.themeNote ? <div className={full}>{props.themeNote}</div> : null}
        <Field label="Yêu cầu thiết kế" className={full}>
          <Textarea rows={4} value={props.requestText} onChange={(event) => props.onRequestText(event.target.value)} />
        </Field>
        <Field label="Link tham khảo" className={full}>
          <Textarea rows={2} value={props.links} onChange={(event) => props.onLinks(event.target.value)} spellCheck={false} />
        </Field>
        <div className={full}>
          <ImagesField label="Ảnh tham khảo" files={props.images.files} onChange={props.images.setFiles} progress={props.images.progress} />
        </div>
      </Section>
    </>
  )
}

/**
 * "Sửa yêu cầu": the brief of a task nobody works on, without what its SKU is made of (work type, store, product,
 * personalized). Only changed fields are sent, with the status the person saw; a new designer is a hand-over after it.
 */
export function EditBriefStep({ task, options, onBack, onDone }: { task: DesignTaskFields; options: DesignBoardOptions; onBack: () => void; onDone: StepDone }) {
  const [category, setCategory] = useState(task.category ?? '')
  const [quantity, setQuantity] = useState(String(task.quantity ?? 1))
  const [theme, setTheme] = useState(task.theme ?? '')
  const [timeValid, setTimeValid] = useState(true)
  const [deadline, setDeadline] = useState(localOf(task.deadline))
  const [designer, setDesigner] = useState(task.designer ?? '')
  const [requestText, setRequestText] = useState(task.request_text ?? '')
  const [links, setLinks] = useState(task.reference_links ?? '')
  const images = usePickedImages()
  const update = useUpdateDesignTask()
  const assign = useAssignDesignTask()
  const step = useStepRun(onDone)
  // A deadline already past stays as it is; only a new one must lie ahead.
  const newPastDeadline = deadline !== localOf(task.deadline) && isPast(deadline)
  const ready = timeValid && Boolean(category) && quantityOk(quantity) && !newPastDeadline && !step.busy

  const save = () =>
    void step.run(async (wrote) => {
      const changes: BriefChanges = {}
      if (category && category !== task.category) changes.category = category
      if (Number(quantity) !== task.quantity) changes.quantity = Number(quantity)
      if (theme.trim() !== (task.theme ?? '')) changes.theme = theme.trim()
      if (deadline !== localOf(task.deadline)) changes.deadline = fromDatetimeLocal(deadline)
      if (requestText.trim() !== (task.request_text ?? '')) changes.request_text = requestText.trim()
      if (links.trim() !== (task.reference_links ?? '')) changes.reference_links = links.trim()
      const uploaded = await images.upload()
      if (uploaded) changes.reference_files = JSON.parse(uploaded) as string[]
      let status: string = task.status
      if (Object.keys(changes).length) {
        status = await update.run({ task: task.name, seen_status: task.status, changes: JSON.stringify(changes) })
        wrote()
      }
      if (designer && designer !== task.designer) await assign.run({ task: task.name, designer, seen_status: status })
      return 'Đã lưu yêu cầu'
    })

  return (
    <Step
      title="Sửa yêu cầu"
      error={step.error}
      written={step.written}
      onSubmitKey={(root) => (ready ? save() : category ? undefined : focusField(root, 'Loại thiết kế'))}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button variant="primary" disabled={!ready} aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl+Enter" onClick={save}>
            {step.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </>
      }
    >
      <CategoryPicker categories={task.work_type === 'order' ? options.categories.filter((entry) => options.order_categories?.some((kind) => kind.name === entry.name)) : options.categories} value={category} onChange={setCategory} product={task.work_type === 'design' ? task.product : null} required />
      <BriefFields
        workType={task.work_type}
        quantity={quantity}
        onQuantity={setQuantity}
        theme={theme}
        onTheme={setTheme}
        deadline={deadline}
        onDeadline={setDeadline}
        onTimeValidityChange={setTimeValid}
        deadlineError={newPastDeadline ? PAST_DEADLINE : undefined}
        designer={designer}
        onDesigner={setDesigner}
        designers={options.designers}
        unassignable={!task.designer}
        requestText={requestText}
        onRequestText={setRequestText}
        links={links}
        onLinks={setLinks}
        images={images}
      />
    </Step>
  )
}

/** What the toast of an order task's submit says for what vet_erp did with the file. */
const TAKE_IN_SAID: Record<DesignOrderTakeIn, (sku: string) => string> = {
  taken_in: (sku) => `Đã gửi Print file ${sku}, file đã vào đơn`,
  duplicate: (sku) => `Đã gửi Print file ${sku}: file này giống file đang dùng trong đơn, đơn không đổi`,
  kept_existing: (sku) => `Đã gửi Print file ${sku}: đơn đang dùng một file khác nên file này chưa được thay vào`,
  link: (sku) => `Đã gửi link Print file ${sku}`,
}

const LINK_LABEL = 'Link NAS Print file'
const LINK_HINT = 'Một link http(s), smb:// hoặc đường dẫn \\\\nas\\… tới Print file.'
const LINK_PLACEHOLDER = 'https://… hoặc \\\\nas\\…'

/** How the designer hands in an order task's print file (`design_order.submit_order`). */
type OrderDelivery = 'file' | 'link'
const ORDER_DELIVERY_LABEL: Record<OrderDelivery, string> = { file: 'Print file', link: LINK_LABEL }

/**
 * The categories an order task is scored by (`design_order.categories`), each with its points: what the designer picks
 * as they claim the task, or changes before its first hand-in. `locked` says why it no longer changes: the Creative Lead chose it,
 * and the hand-in keeps it.
 */
export function OrderCategoryPicker({ options, value, onChange, locked, error }: { options: DesignBoardOptions | null | undefined; value: string; onChange: (category: string) => void; locked?: string; error?: string }) {
  const choices: ComboOption[] = (options?.order_categories ?? []).map((category) => ({
    value: category.name,
    label: category.category_name,
    detail: [category.difficulty, `${formatNumber(category.points)} điểm`].filter(Boolean).join(' · '),
  }))
  return (
    <PickerField label={required('Loại thiết kế')} error={error} hint={locked ?? (choices.length === 0 ? 'Chưa có loại thiết kế nào cho task trả đơn.' : undefined)}>
      {(aria) => <Combobox {...aria} aria-required disabled={Boolean(locked)} options={choices} value={value} onChange={onChange} placeholder="Chọn loại thiết kế" emptyText="Không có loại thiết kế khớp." />}
    </PickerField>
  )
}

/**
 * "Gửi kết quả": the round's links, images, or both; one of them is needed, as the server asks. The note is optional. An order
 * task takes exactly one image, the print file: the server puts it in the order and the task is done, so there are no links
 * and no seller to wait for. With `round`, the same step changes that round while it waits for a decision ("Sửa kết quả").
 */
/**
 * `dropped`: image files dropped on the sheet to open the step, added as if picked. `pinned`: the earlier round whose pins
 * the new round answers; the designer ticks the ones they fixed. `fileOnly`: an order that takes no link this time.
 */
export function SubmitStep({
  round,
  options,
  pinned,
  fileOnly,
  ...props
}: {
  task: DesignTaskFields
  round?: DesignTaskRound
  pinned?: DesignTaskRound
  fileOnly?: boolean
  options?: DesignBoardOptions | null
  dropped?: readonly File[]
  move: MoveRunner
  onBack: () => void
  onDone: StepDone
}) {
  return round ? <EditResultStep {...props} round={round} /> : <SendResultStep {...props} options={options} pinned={pinned} fileOnly={fileOnly} />
}

/**
 * What handing in a result asks for and does, whatever draws it: the links, the files, the note, and for an order task the
 * way it goes and its category. `gone`: asked once the files are up; a form that is not there any more hands nothing in.
 * `sayOf`: what to say once it is in, where the plain words do not do. `ticks`: the notes marked as fixed, where the
 * screen around the form holds them.
 */
export function useSendResult({
  task,
  options,
  pinned,
  images,
  mockups,
  move,
  gone,
  sendingRef,
  sayOf,
  ticks,
  onDone,
  onFail,
}: {
  task: DesignTaskFields
  options?: DesignBoardOptions | null
  pinned?: DesignTaskRound
  images: PickedImages
  /** The pictures of the work on the product, where the form has a field for them. */
  mockups?: PickedImages
  move: MoveRunner
  gone?: () => boolean
  /** True from the call that hands the result in to its answer. */
  sendingRef?: RefObject<boolean>
  /** `state`: what the order did with the file; null for a task of no order. */
  sayOf?: (state: DesignOrderTakeIn | null) => string | null
  ticks?: readonly string[]
  onDone: StepDone
  onFail?: (error: UiError) => void
}) {
  const order = isOrderTask(task)
  const [links, setLinks] = useState('')
  const [note, setNote] = useState('')
  const [delivery, setDelivery] = useState<OrderDelivery>('file')
  const [first] = useState(task.category ?? '')
  const [category, setCategory] = useState(first)
  const pins = order ? [] : (pinned?.pins ?? [])
  const [ticked] = useState(() => pins.filter((pin) => pin.resolved_at).map((pin) => pin.name))
  const [own, setFixed] = useState(ticked)
  const fixed = ticks ?? own
  const submit = useSubmitDesignTask()
  const step = useStepRun(onDone, onFail)
  // The points are set at the first hand-in only: a fix of a done task keeps its category. With no order category to
  // pick, the task is handed in without one (`design_order.category_needed`).
  const scored = order && task.status !== 'done' && Boolean(options?.order_categories?.length)
  // The Creative Lead chose the category: the hand-in keeps it and the designer's pick is not sent.
  const kept = scored && task.category_locked === true
  const byLink = order && delivery === 'link'
  const linked = links.trim() !== ''
  const picked = images.files.length > 0
  /** What is still missing, in the order the fields stand; nothing when the result can go. */
  const lacks: SendLack[] = [
    ...(byLink && !linked ? ['link' as const] : []),
    ...(!picked && (order || !linked) ? ['file' as const] : []),
    ...(scored && !kept && category === '' ? ['category' as const] : []),
  ]
  /** Something was entered that leaving would lose. */
  const changed = linked || picked || Boolean(mockups?.files.length) || note.trim() !== '' || category !== first || fixed.join() !== ticked.join()
  const deliver = (next: OrderDelivery) => {
    setDelivery(next)
    images.setFiles([])
  }
  const send = () =>
    void step.run(async () => {
      const resultFiles = await images.upload()
      const mockupFiles = mockups?.files.length ? await mockups.upload() : undefined
      if (gone?.()) throw { kind: 'server', status: 0, title: 'Máy chủ báo lỗi', detail: 'Task đã đổi trạng thái, tải lại để xem.' } satisfies UiError
      const sent = order && !byLink ? undefined : links.trim() || undefined
      if (sendingRef) sendingRef.current = true
      try {
        const answer = await move(task.name, order ? 'done' : 'submitted', () =>
          submit.run({
            task: task.name,
            seen_status: task.status,
            result_links: sent,
            result_files: resultFiles,
            mockups: mockupFiles,
            note: note.trim() || undefined,
            category: scored && !kept ? category || undefined : undefined,
            fixed_pins: pins.length ? JSON.stringify(fixed) : undefined,
          }),
        )
        const state = !order ? null : typeof answer === 'string' ? 'taken_in' : answer.state
        return sayOf?.(state) ?? (state ? TAKE_IN_SAID[state](skuLabel(task.sku)) : `Đã gửi kết quả ${skuLabel(task.sku)}`)
      } finally {
        if (sendingRef) sendingRef.current = false
      }
    })
  return {
    order, byLink, scored, kept, links, setLinks, note, setNote, delivery, deliver, category, setCategory, pins, fixed, setFixed, lacks, changed, send,
    busy: step.busy,
    error: step.error,
  }
}
export type SendResult = ReturnType<typeof useSendResult>
export type SendLack = 'link' | 'file' | 'category'

/** The category an order task is handed in with, where it is scored by one. */
export function SendCategory({ task, options, form, error }: { task: DesignTaskFields; options?: DesignBoardOptions | null; form: SendResult; error?: string }) {
  if (!form.scored) return null
  return <OrderCategoryPicker error={error} options={options} value={form.kept ? (task.category ?? '') : form.category} onChange={form.setCategory} locked={form.kept ? 'Creative Lead đã đổi loại thiết kế, lần gửi này giữ loại đó.' : undefined} />
}

/** Which notes of the last round the work answers. */
export function SendWord({ pinned, form }: { pinned?: DesignTaskRound; form: SendResult }) {
  const { pins, fixed, setFixed } = form
  const placeOf = pinned ? pinPlace(pinned) : () => null
  if (!pins.length) return null
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
      <legend className="mb-1 p-0 text-[13px] font-medium">Ý góp ý lần {pinned?.round_no} đã sửa</legend>
      {pins.map((pin, index) => (
        <label key={pin.name} className="flex items-start gap-2 py-1 text-[13px] mobile:min-h-11">
          <input
            type="checkbox"
            className="mt-0.5 size-4 flex-none accent-accent"
            checked={fixed.includes(pin.name)}
            onChange={(event) => setFixed(event.target.checked ? [...fixed, pin.name] : fixed.filter((name) => name !== pin.name))}
          />
          <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {`${index + 1}. `}
            {placeOf(pin) ? <><span className="text-muted">{`${placeOf(pin)} ·`}</span>{' '}</> : null}
            {pin.note}
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** `to`: who reads it, where the page has room for no more than a line. */
export function SendNote({ form, to, className }: { form: SendResult; to?: string; className?: string }) {
  return (
    <Field label={to ? `Ghi chú cho ${to}` : 'Ghi chú (không bắt buộc)'} hint={to ? undefined : 'Hiện thành bình luận.'} className={className}>
      <Textarea rows={to ? 1 : 3} className={to ? 'min-h-9 mobile:min-h-11' : undefined} maxLength={MAX_NOTE} value={form.note} onChange={(event) => form.setNote(event.target.value)} />
    </Field>
  )
}

function SendResultStep({
  task,
  options,
  pinned,
  fileOnly,
  dropped,
  move,
  onBack,
  onDone,
}: {
  task: DesignTaskFields
  options?: DesignBoardOptions | null
  pinned?: DesignTaskRound
  fileOnly?: boolean
  dropped?: readonly File[]
  move: MoveRunner
  onBack: () => void
  onDone: StepDone
}) {
  const images = usePickedImages()
  const form = useSendResult({ task, options, pinned, images, move, onDone })
  const { order, byLink } = form
  const matchedId = useId()
  const [matched, setMatched] = useState(false)
  return (
    <Step
      title={order ? 'Gửi Print file' : 'Gửi kết quả'}
      error={form.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={form.busy}>
            <BackWord />
          </Button>
          <Button variant="primary" disabled={form.lacks.length > 0 || (order && !matched) || form.busy} onClick={form.send}>
            {form.busy ? 'Đang gửi…' : 'Gửi kết quả'}
          </Button>
        </>
      }
    >
      <SendCategory task={task} options={options} form={form} />
      {order && !fileOnly ? (
        <PickerField label="Cách giao">
          {(aria) => (
            <Combobox
              {...aria}
              options={(Object.keys(ORDER_DELIVERY_LABEL) as OrderDelivery[]).map((key) => ({ value: key, label: ORDER_DELIVERY_LABEL[key] }))}
              value={form.delivery}
              onChange={(next) => form.deliver(next as OrderDelivery)}
            />
          )}
        </PickerField>
      ) : null}
      <SendLinks form={form} />
      <ImagesField
        label={byLink ? 'Ảnh xem trước' : order ? 'Print file' : 'Ảnh kết quả'}
        files={images.files}
        onChange={images.setFiles}
        progress={images.progress}
        {...(byLink ? { max: 1, types: PREVIEW_TYPES } : resultTakes(task))}
        seed={dropped}
      />
      {order ? (
        <div className="flex items-center gap-2">
          <Checkbox id={matchedId} checked={matched} onCheckedChange={(on) => setMatched(on === true)} />
          <label htmlFor={matchedId} className="text-[13px]">
            Đã khớp tên/số/màu với yêu cầu
          </label>
        </div>
      ) : null}
      <SendWord pinned={pinned} form={form} />
      <SendNote form={form} />
    </Step>
  )
}

/** The link to a print file on the NAS, or the links of a result; nothing where the print file itself is sent. */
export function SendLinks({ form, error }: { form: SendResult; error?: string }) {
  const { order, byLink, links, setLinks } = form
  if (order && !byLink) return null
  return (
    <Field label={byLink ? required(LINK_LABEL) : 'Link kết quả'} error={error} hint={byLink ? LINK_HINT : form.lacks.includes('file') ? 'Cần link hoặc ảnh.' : undefined}>
      {byLink ? (
        <Input value={links} onChange={(event) => setLinks(event.target.value)} spellCheck={false} placeholder={LINK_PLACEHOLDER} />
      ) : (
        <Textarea rows={3} value={links} onChange={(event) => setLinks(event.target.value)} spellCheck={false} />
      )}
    </Field>
  )
}

/** One image of the round being edited: the URL it keeps, or the picked file that takes its place. */
type Slot = { key: string; url: string; file?: File; leaving?: boolean }

/** An image takes this long to leave the list; the board's motion always plays (owner decision 2026-12-14). */
const LEAVE_MS = 160

/** The preview of a slot: the round's image, or the file picked in its place. */
function SlotThumb({ slot }: { slot: Slot }) {
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!slot.file) return
    const made = URL.createObjectURL(slot.file)
    if (image.current) image.current.src = made
    return () => URL.revokeObjectURL(made)
  }, [slot.file])
  return (
    <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[8px] border border-line bg-app">
      <img ref={image} src={slot.file ? undefined : slot.url} alt="" width={48} height={48} decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
    </span>
  )
}

/**
 * "Gửi file khác thay": the round waiting for a decision, changed by its designer. Each image stays, goes ("Gỡ ảnh") or takes
 * a picked file in its place ("Thay"); more come through the drop zone, up to the most a round takes. Saved through
 * `edit_submission` for the round and the edit the designer saw; the toast offers the way back.
 */
function EditResultStep({ task, round: opened, dropped, move, onBack, onDone }: { task: DesignTaskFields; round: DesignTaskRound; dropped?: readonly File[]; move: MoveRunner; onBack: () => void; onDone: StepDone }) {
  // The round as the step opened on it: a reload of the sheet meanwhile (an edit in another tab) never pairs its newer
  // edit count with the images shown here; the server refuses the stale edit instead.
  const [round] = useState(opened)
  const before = roundFiles(round)
  /** Its mockups stay as they are, and count among the files of the round. */
  const shown = round.mockups?.length ?? 0
  const [links, setLinks] = useState(round.result_links ?? '')
  const [slots, setSlots] = useState<Slot[]>(() => before.map((url) => ({ key: url, url })))
  const [added, setAdded] = useState<File[]>([])
  const [progress, setProgress] = useState<number[] | null>(null)
  const [note, setNote] = useState('')
  const edit = useEditSubmission()
  const step = useStepRun(onDone)
  const kept = slots.filter((slot) => !slot.leaving)
  const swapped = kept.filter((slot) => slot.file)
  const changed =
    links.trim() !== (round.result_links ?? '').trim() || added.length > 0 || swapped.length > 0 || kept.map((slot) => slot.url).join('\n') !== before.join('\n')
  const ready = changed && (links.trim() !== '' || kept.length + added.length > 0)
  const list = useRef<HTMLUListElement>(null)
  const addZone = useRef<HTMLDivElement>(null)
  const remove = (key: string) => {
    // The focus goes to the next image's "Gỡ ảnh", else the previous one's, else to adding images: never to the page.
    const shown = kept.map((slot) => slot.key)
    const at = shown.indexOf(key)
    const target = shown[at + 1] ?? shown[at - 1]
    const button = [...(list.current?.querySelectorAll<HTMLButtonElement>('button[data-remove]') ?? [])].find((element) => element.dataset.remove === target)
    if (button) button.focus()
    else addZone.current?.querySelector<HTMLInputElement>('input[type="file"]')?.focus()
    setSlots((now) => now.map((slot) => (slot.key === key ? { ...slot, leaving: true } : slot)))
    setTimeout(() => setSlots((now) => now.filter((slot) => slot.key !== key)), LEAVE_MS)
  }
  const replace = (key: string, file: File) => setSlots((now) => now.map((slot) => (slot.key === key ? { ...slot, key: `${slot.url}#${file.name}#${file.size}`, file } : slot)))
  const send = () =>
    void step.run(async () => {
      const fresh = [...swapped.map((slot) => slot.file as File), ...added]
      setProgress(fresh.map(() => 0))
      let names: string[]
      try {
        const sent = await uploadImages(fresh, (at, share) => setProgress((now) => now && now.map((value, index) => (index === at ? share : value))))
        names = sent ? (JSON.parse(sent) as string[]) : []
      } finally {
        setProgress(null)
      }
      let at = 0
      const files = [...kept.map((slot) => (slot.file ? (names[at++] as string) : slot.url)), ...added.map(() => names[at++] as string)]
      return editWithUndo({
        sku: task.sku,
        before: round,
        args: { task: task.name, seen_round: round.round_no, seen_edits: round.edits, result_links: links.trim(), result_files: JSON.stringify(files), note: note.trim() || undefined },
        edit: edit.run,
        move,
      })
    })
  const sending = progress !== null
  return (
    <Step
      title="Gửi file khác thay"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button variant="primary" disabled={!ready || step.busy} onClick={send}>
            {step.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </>
      }
    >
      <Field label="Link kết quả" hint={links.trim() !== '' || kept.length + added.length > 0 ? undefined : 'Cần link hoặc ảnh.'}>
        <Textarea rows={3} value={links} onChange={(event) => setLinks(event.target.value)} spellCheck={false} />
      </Field>
      {slots.length ? (
        <ul ref={list} aria-label={`Ảnh kết quả lần ${round.round_no}`} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {slots.map((slot) => {
            const name = slot.file ? slot.file.name : fileName(slot.url)
            return (
              <li
                key={slot.key}
                className={cn('flex items-center gap-2 text-[13px] animate-fade-in transition-[opacity,transform] duration-150', slot.leaving && 'pointer-events-none scale-95 opacity-0')}
              >
                <SlotThumb slot={slot} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate" title={name}>
                    {name}
                  </span>
                  {slot.file ? <span className="text-[12px] text-muted">Thay cho {fileName(slot.url)}</span> : null}
                  {slot.file && progress ? (
                    <progress max={100} value={Math.round((progress[swapped.indexOf(slot)] ?? 0) * 100)} aria-label={`Đang tải ${name}`} className="h-1.5 w-full accent-accent" />
                  ) : null}
                </span>
                <label className="inline-flex h-8 cursor-pointer items-center rounded-control border border-line bg-surface px-2.5 text-fg hover:bg-selected has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-fg mobile:h-11">
                  Thay
                  <input
                    type="file"
                    accept="image/*"
                    aria-label={`Thay ảnh ${name}`}
                    disabled={sending || slot.leaving}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file?.type.startsWith('image/')) replace(slot.key, file)
                    }}
                    className="sr-only"
                  />
                </label>
                <Button
                  data-remove={slot.key}
                  size="sm"
                  variant="ghost"
                  className="mobile:size-11"
                  aria-label={`Gỡ ảnh ${name}`} title={`Gỡ ảnh ${name}`} disabled={sending || slot.leaving} onClick={() => remove(slot.key)}>
                  <X className="size-4" aria-hidden />
                </Button>
              </li>
            )
          })}
        </ul>
      ) : null}
      <div ref={addZone}>
        <ImagesField label="Thêm ảnh" files={added} onChange={setAdded} progress={progress && progress.slice(swapped.length)} max={Math.max(0, MAX_IMAGES - shown - kept.length)} seed={dropped} />
        {shown ? <p className="m-0 mt-1.5 text-[13px] text-muted">{`Lần gửi này có ${shown} mockup, giữ nguyên, nên nhận tối đa ${MAX_IMAGES - shown} file.`}</p> : null}
      </div>
      <Field label="Ghi chú (không bắt buộc)" hint="Hiện thành bình luận.">
        <Textarea rows={3} maxLength={MAX_NOTE} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
    </Step>
  )
}

/** "Giao cho": another designer, who works design tasks and sees the store (the server checks both). */
/** What is said once the holder of a task begins it. No way back is offered: giving it back would leave it with nobody. */
export const BEGUN = 'Đã bắt đầu. Thả file vào nửa “Sau” khi xong.'

/**
 * "Nhận việc" of an order task: the designer picks the category that scores it (`design_order.order_category`). `popup`:
 * alone in a dialog titled "Nhận việc", where the way back closes it. `begins`: the person holds the task already and only
 * begins it.
 */
export function OrderClaimStep({ popup = false, begins = false, task, options, move, onBack, onDone }: { popup?: boolean; begins?: boolean; task: Pick<DesignTaskFields, 'name' | 'sku' | 'status' | 'category'>; options: DesignBoardOptions | null; move: MoveRunner; onBack: () => void; onDone: StepDone }) {
  // With no order category to pick, the task is claimed without one (`design_order.category_needed`).
  const some = Boolean(options?.order_categories?.length)
  // A category no longer offered is not proposed again: the server refuses it.
  const [category, setCategory] = useState(options?.order_categories?.some((choice) => choice.name === task.category) ? (task.category ?? '') : '')
  const claim = useClaimDesignTask()
  const unclaim = useUnclaimDesignTask()
  const step = useStepRun(onDone)
  return (
    <Step
      title={begins ? 'Bắt đầu làm' : 'Nhận việc'}
      bare={popup}
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            {popup ? 'Huỷ' : <BackWord />}
          </Button>
          <Button
            variant="primary"
            disabled={(some && !category) || step.busy}
            onClick={() =>
              void step.run(async () => {
                const taken = await claimWithUndo({ task: task.name, sku: task.sku, seen: task.status, move, claim: claim.run, unclaim: unclaim.run, category: category || undefined })
                return begins ? BEGUN : taken
              })
            }
          >
            {step.busy ? 'Đang ghi…' : begins ? 'Bắt đầu làm' : 'Nhận việc'}
          </Button>
        </>
      }
    >
      {some ? <OrderCategoryPicker options={options} value={category} onChange={setCategory} /> : <Notice tone="info" title="Chưa có loại thiết kế nào cho task trả đơn: task nhận không cần chọn loại." />}
    </Step>
  )
}

export function AssignStep({ task, options, onBack, onDone }: { task: DesignTaskFields; options: DesignBoardOptions; onBack: () => void; onDone: StepDone }) {
  const [designer, setDesigner] = useState(task.designer ?? '')
  const assign = useAssignDesignTask()
  const step = useStepRun(onDone)
  const name = options.designers.find((entry) => entry.name === designer)?.full_name || designer
  // Nobody else to pick: the button is off already, and the step says why instead of the server after the click.
  const nobody = !options.designers.some((entry) => entry.name !== task.designer)
  const why = useId()
  return (
    <Step
      title="Giao cho"
      error={step.error}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button
            variant="primary"
            disabled={!designer || designer === task.designer || step.busy}
            aria-describedby={nobody ? why : undefined}
            onClick={() =>
              void step.run(async () => {
                await assign.run({ task: task.name, designer, seen_status: task.status })
                return `Đã giao ${skuLabel(task.sku)} cho ${name}`
              })
            }
          >
            {step.busy ? 'Đang giao…' : 'Giao'}
          </Button>
        </>
      }
    >
      {nobody ? (
        <div id={why}>
          <Notice tone="info" title="Chưa có designer nào khác để giao task này." />
        </div>
      ) : null}
      {task.status === 'done' ? <Notice tone="info" title="Điểm và hạn sửa giữ nguyên; điểm vẫn tính cho designer đã nộp file lần đầu." /> : null}
      <DesignerSelect designers={options.designers} value={designer} onChange={setDesigner} empty={null} />
    </Step>
  )
}

type Notes = { has_sales: 0 | 1; amazon_listing: string; creative_ratio: string; video_review: string }

/**
 * "Cập nhật đánh giá": what became of a done task (legacy ones too). Each changed field is one call, as the server
 * records each note as an event of its own; "Đánh giá video" is only for a video.
 */
export function AnnotateStep({ task, onBack, onDone }: { task: DesignTaskFields; onBack: () => void; onDone: StepDone }) {
  const before: Notes = {
    has_sales: task.has_sales ? 1 : 0,
    amazon_listing: task.amazon_listing ?? '',
    creative_ratio: task.creative_ratio ?? '',
    video_review: task.video_review ?? '',
  }
  const [notes, setNotes] = useState<Notes>(before)
  const annotate = useAnnotateDesignTask()
  const step = useStepRun(onDone)
  const video = task.work_type === 'video'
  const fields = (['has_sales', 'amazon_listing', 'creative_ratio', ...(video ? (['video_review'] as const) : [])] as const).filter(
    (field) => notes[field] !== before[field],
  )
  const save = () =>
    void step.run(async (wrote) => {
      for (const field of fields) {
        await annotate.run({ task: task.name, field, value: notes[field] })
        wrote()
      }
      return 'Đã cập nhật đánh giá'
    })
  const choice = <K extends 'amazon_listing' | 'creative_ratio' | 'video_review'>(field: K, label: string, words: Record<string, string>) => (
    <Field label={label}>
      <Select value={notes[field]} onChange={(event) => setNotes({ ...notes, [field]: event.target.value })}>
        <option value="">Chưa ghi</option>
        {Object.entries(words).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </Select>
    </Field>
  )
  return (
    <Step
      title="Cập nhật đánh giá"
      error={step.error}
      written={step.written}
      buttons={
        <>
          <Button onClick={onBack} disabled={step.busy}>
            <BackWord />
          </Button>
          <Button variant="primary" disabled={fields.length === 0 || step.busy} onClick={save}>
            {step.busy ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </>
      }
    >
      <label className="flex items-center gap-2 text-[13px] font-medium">
        <input
          type="checkbox"
          className="size-4 accent-accent"
          checked={notes.has_sales === 1}
          onChange={(event) => setNotes({ ...notes, has_sales: event.target.checked ? 1 : 0 })}
        />
        Có Sales
      </label>
      {choice('amazon_listing', 'Đăng Amazon', AMAZON_LISTING_LABEL)}
      {choice('creative_ratio', 'Mức sáng tạo', CREATIVE_RATIO_LABEL)}
      {video ? choice('video_review', 'Đánh giá video', VIDEO_REVIEW_LABEL) : null}
    </Step>
  )
}
