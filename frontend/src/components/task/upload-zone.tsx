import { useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react'
import { Check, CloudUpload, FileText, Info, Plus, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Button, CHECKER, cn, formatNumber } from '@vet/ui'
import { MAX_UPLOAD_BYTES, tooLarge } from '../../lib/design-board-api'
import type { FileCheck } from '../../lib/file-facts'
import { addImages, pastedName, skippedText, usePastedFiles } from '../design-task-dialogs'
import type { FreshFile } from './fresh-files'

const withFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
const megabytes = (bytes: number): string => (bytes < 100_000 ? `${formatNumber(Math.max(1, Math.round(bytes / 1000)))} KB` : `${formatNumber(Math.round(bytes / 100_000) / 10)} MB`)
const LINK = 'cursor-pointer rounded-[4px] font-medium text-fg underline decoration-line-strong underline-offset-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring'

export interface FilePicker {
  add: (files: File[]) => void
  replace: (file: File, by: File[]) => void
  remove: (file: File) => void
  /** What was left out of the last pick, and why. */
  left: string | null
  accept: string
  one: boolean
  full: boolean
  busy: boolean
}

/**
 * The picking of a result's files, whatever draws it. A pick of one file takes another in the place of the one it has. A
 * file of another kind, or too heavy to be sent, is refused as it is picked. Files may be pasted too.
 */
export function useFilePicker({
  files,
  onChange,
  max,
  one = max === 1,
  heaviest = MAX_UPLOAD_BYTES,
  types,
  busy,
  quiet,
  takeRef,
}: {
  files: readonly File[]
  onChange: (files: File[]) => void
  max: number
  /** It never holds more than one. Where `max` is only the room there is now, say so: one file more is then added, not put in the place of the others. */
  one?: boolean
  heaviest?: number
  types?: readonly string[]
  /** The files are on their way: they stay as they are. */
  busy: boolean
  /** Something else on the page takes what is pasted. */
  quiet: boolean
  /** Takes the files dropped elsewhere on the page. */
  takeRef?: RefObject<((files: File[]) => void) | null>
}): FilePicker {
  const [left, setLeft] = useState<string | null>(null)
  const put = (others: File[], incoming: File[], room: number, at = others.length) => {
    if (busy || !incoming.length) return
    const heavy = incoming.filter((file) => file.size > heaviest)
    const light = incoming.filter((file) => !heavy.includes(file))
    const { files: taken, skipped } = addImages([], light, room, types)
    const valid = addImages([], light, light.length, types).files.length
    setLeft(
      heavy.length
        ? (tooLarge(heavy[0]!, heaviest).detail ?? null)
        : !skipped
          ? null
          : one && valid > 1
            ? `Chỉ nhận một file: đã lấy ${taken[0]?.name ?? ''}, bỏ ${formatNumber(skipped)} file còn lại.`
            : skippedText(skipped, max, types),
    )
    if (taken.length) onChange([...others.slice(0, at), ...taken, ...others.slice(at)])
  }
  const add = (incoming: File[]) => (one ? put([], incoming, 1) : put([...files], incoming, max - files.length))
  const latest = useRef(add)
  useEffect(() => {
    latest.current = add
    if (takeRef) takeRef.current = add
  })
  useEffect(
    () => () => {
      if (takeRef) takeRef.current = null
    },
    [takeRef],
  )
  const [paste] = useState(() => (pasted: File[]) => latest.current(pasted.map((file, index) => pastedName(file, new Date(), index))))
  usePastedFiles(paste, busy || quiet)
  return {
    add,
    replace: (file, by) =>
      put(
        files.filter((other) => other !== file),
        by.slice(0, 1),
        1,
        files.indexOf(file),
      ),
    remove: (file) => {
      setLeft(null)
      onChange(files.filter((other) => other !== file))
    },
    left,
    accept: types ? types.join(',') : 'image/*',
    one,
    full: !one && files.length >= max,
    busy,
  }
}

/** The file input of a label, out of sight. Emptied after each pick, so the same file may be picked again once it was taken out. */
function Pick({ picker, label, multiple = false, off = picker.busy, onPick }: { picker: FilePicker; label: string; multiple?: boolean; off?: boolean; onPick: (files: File[]) => void }) {
  return (
    <input
      type="file"
      accept={picker.accept}
      multiple={multiple}
      aria-label={label}
      disabled={off}
      onChange={(event) => {
        onPick(Array.from(event.target.files ?? []))
        event.target.value = ''
      }}
      className="sr-only"
    />
  )
}

const Left = ({ text }: { text: string | null }) =>
  text ? (
    <p role="status" className="m-0 text-[13px] text-warn">
      {text}
    </p>
  ) : null

/** The empty half of the stage as the place to drop a file on, or press: `title` what goes there, `lines` how it should be. */
export function DropFrame({ picker, name, title, lines, wanted }: { picker: FilePicker; name: string; title: string; lines: readonly string[]; wanted?: string | null }) {
  const [over, setOver] = useState(false)
  return (
    <label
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
        picker.add(Array.from(event.dataTransfer.files))
      }}
      className={cn(
        'grid size-full place-items-center rounded-[10px] border-2 border-dashed bg-selected px-6 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
        over ? 'border-ink' : wanted ? 'border-danger' : 'border-line-control hover:border-ink',
        picker.busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
      )}
    >
      <span className="grid max-w-[340px] justify-items-center gap-2">
        <CloudUpload className="size-[34px] text-icon" strokeWidth={1.5} aria-hidden />
        <b className="text-[17px] font-semibold">{title}</b>
        {lines.map((line) => (
          <span key={line} className="text-balance text-[14px] text-muted">
            {line}
          </span>
        ))}
        {wanted ? (
          <span role="alert" className="text-[13px] font-medium text-danger-strong">
            {wanted}
          </span>
        ) : null}
        <Left text={picker.left} />
      </span>
      <Pick picker={picker} label={`Chọn ${name}`} multiple={!picker.one} onPick={picker.add} />
    </label>
  )
}

const TONE = { ok: 'text-success', warn: 'text-warn', info: 'text-muted' } as const
const SIGN = { ok: Check, warn: TriangleAlert, info: Info } as const

/**
 * The files picked for the result, a row each: the picture, the name, how heavy it is or how much of it is sent, what was
 * read from it (`checksOf`), and another in its place or out. It only informs: no row keeps the result from going.
 */
export function FileRows({
  picker,
  name,
  files,
  progress,
  checksOf,
  failed,
  empty = 'Chưa có, thả vào nửa “Sau” ở trên.',
  more = 'Thêm file',
  children,
}: {
  picker: FilePicker
  /** What is picked: "Print file". */
  name: string
  files: readonly FreshFile[]
  progress: number[] | null
  /** Null while the file is being read. */
  checksOf?: (file: FreshFile) => FileCheck[] | null
  /** The last send did not go through. */
  failed: boolean
  /** What stands there with no file picked. */
  empty?: ReactNode
  /** The words of the button that takes another. */
  more?: string
  children?: ReactNode
}) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      {files.length ? (
        <ul aria-label={`${name} đã chọn`} className="m-0 grid list-none grid-cols-1 gap-2 p-0">
          {files.map((entry, index) => {
            const { file, url } = entry
            const checks = checksOf?.(entry)
            const sent = progress?.[index]
            return (
              <li key={url || index} className="grid min-w-0 grid-cols-1 gap-1.5">
                <div className="relative flex min-w-0 items-center gap-2.5 overflow-hidden rounded-[10px] border border-line p-[7px]">
                  <span className={cn('grid size-[46px] shrink-0 place-items-center overflow-hidden rounded-[6px]', file.type.startsWith('image/') ? CHECKER : 'bg-app')}>
                    {file.type.startsWith('image/') ? <img src={url} alt="" decoding="async" className="size-full object-cover" /> : <FileText className="size-5 text-icon" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium" title={file.name}>
                      {file.name}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                      <span className="tabular-nums">{sent === undefined ? megabytes(file.size) : `Đang gửi ${Math.round(sent * 100)}%`}</span>
                      {picker.busy ? null : (
                        <>
                          <label className={cn(LINK, 'mobile:py-2')}>
                            Đổi file
                            <Pick picker={picker} label={`Đổi ${file.name}`} onPick={(by) => picker.replace(file, by)} />
                          </label>
                          <button type="button" aria-label={`Bỏ ${file.name}`} className={cn(LINK, 'border-0 bg-transparent p-0 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring mobile:py-2')} onClick={() => picker.remove(file)}>
                            Bỏ
                          </button>
                        </>
                      )}
                    </span>
                  </span>
                  {sent !== undefined ? (
                    <progress
                      max={100}
                      value={Math.round(sent * 100)}
                      aria-label={`Đang tải ${file.name}`}
                      className="absolute inset-x-0 bottom-0 h-1 w-full appearance-none border-0 bg-divider [&::-moz-progress-bar]:bg-success-dot [&::-webkit-progress-bar]:bg-divider [&::-webkit-progress-value]:bg-success-dot"
                    />
                  ) : failed ? (
                    <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-danger" />
                  ) : null}
                </div>
                {!checksOf ? null : (
                <ul aria-label={`Kiểm tra ${file.name}`} className="m-0 flex list-none flex-wrap gap-x-3.5 gap-y-1 p-0 text-[13px]">
                  {(checks ?? [{ level: 'info' as const, text: 'Đang đọc file' }]).map(({ level, text }) => {
                    const Sign = SIGN[level]
                    return (
                      <li key={text} className={cn('inline-flex items-center gap-1.5', TONE[level])}>
                        <Sign className="size-3.5 shrink-0" aria-hidden />
                        {text}
                      </li>
                    )
                  })}
                </ul>
                )}
                {checks?.some((check) => check.soft) ? <p className="m-0 rounded-control bg-warn-bg px-3 py-2 text-[13px] text-warn">File này in ra có thể bị mờ. Vẫn gửi được, nhưng nên xuất lại đúng cỡ.</p> : null}
              </li>
            )
          })}
        </ul>
      ) : typeof empty !== 'string' ? (
        empty
      ) : (
        <div className="flex min-w-0 items-center gap-2.5 rounded-[10px] border border-dashed border-line p-[7px] text-[14px] text-muted">
          <span className="grid size-[46px] shrink-0 place-items-center rounded-[6px] bg-app">
            <FileText className="size-[18px] text-icon" aria-hidden />
          </span>
          {empty}
        </div>
      )}
      {files.length ? <Left text={picker.left} /> : null}
      {files.length && !picker.one && !picker.busy && !picker.full ? (
        <Button variant="secondary" size="sm" className="justify-self-start has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring mobile:h-11" asChild>
          <label className="cursor-pointer">
            <Plus className="size-4" aria-hidden />
            {more}
            <Pick picker={picker} label={`Thêm ${name}`} multiple onPick={picker.add} />
          </label>
        </Button>
      ) : null}
      {children}
    </div>
  )
}

/** A row to press in place of the files a field does not have yet. A file dropped on the page is for the result, wherever it lands. */
export function PickRow({ picker, name, icon: Icon, children }: { picker: FilePicker; name: string; icon: LucideIcon; children: ReactNode }) {
  const off = picker.busy || picker.full
  return (
    <>
      <label
        className={cn(
          'flex min-w-0 items-center gap-2.5 rounded-[10px] border border-dashed border-line-control p-[7px] text-[14px] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
          off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-ink',
        )}
      >
        <span className="grid size-[46px] shrink-0 place-items-center rounded-[6px] bg-app">
          <Icon className="size-[18px] text-icon" aria-hidden />
        </span>
        {children}
        <Pick picker={picker} label={`Chọn ${name}`} multiple={!picker.one} off={off} onPick={picker.add} />
      </label>
      <Left text={picker.left} />
    </>
  )
}

/**
 * The place pressed goes with the file it took, and a file's own buttons with the file: the focus moves to what stands
 * there now, the place to pick one once it is back.
 */
export function useFocusKept(count: number, find: () => HTMLElement | null | undefined): void {
  const held = useRef(count)
  const homeless = useRef(false)
  const latest = useRef(find)
  useEffect(() => {
    latest.current = find
  })
  useEffect(() => {
    if (count !== held.current) homeless.current = true
    held.current = count
    if (!homeless.current) return
    const lost = document.activeElement === document.body
    const place = lost ? latest.current() : null
    if (lost && !place) return
    homeless.current = false
    place?.focus({ preventScroll: true })
  })
}
