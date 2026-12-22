import { useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react'
import { Check, CloudUpload, FileText, TriangleAlert, X } from 'lucide-react'
import { Badge, Button, CHECKER, cn, formatNumber } from '@vet/ui'
import type { FileCheck } from '../../lib/file-facts'
import { addImages, pastedName, skippedText, usePastedFiles } from '../design-task-dialogs'
import type { FreshFile } from './fresh-files'

const withFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
const megabytes = (bytes: number): string => (bytes < 100_000 ? `${formatNumber(Math.max(1, Math.round(bytes / 1000)))} KB` : `${formatNumber(Math.round(bytes / 100_000) / 10)} MB`)

/**
 * Where a result's files are picked: a wide zone to drop them on, or press; they may be pasted too. A zone of one file
 * takes another in the place of the one it has. Each file stands under it with its size, how much of it is sent, and what
 * was read from it (`checksOf`).
 */
export function UploadZone({
  name,
  files,
  onChange,
  progress,
  max,
  types,
  checksOf,
  busy,
  quiet,
  takeRef,
  children,
}: {
  /** What is picked: "Print file". */
  name: string
  files: readonly FreshFile[]
  onChange: (files: File[]) => void
  progress: number[] | null
  max: number
  types?: readonly string[]
  /** Null while the file is being read. */
  checksOf: (file: FreshFile) => FileCheck[] | null
  /** The files are on their way: they stay as they are. */
  busy: boolean
  /** Something else on the page takes what is pasted. */
  quiet: boolean
  /** Takes the files dropped elsewhere on the page. */
  takeRef?: RefObject<((files: File[]) => void) | null>
  children?: ReactNode
}) {
  const [over, setOver] = useState(false)
  const [left, setLeft] = useState<string | null>(null)
  const one = max === 1
  const full = !one && files.length >= max
  const picked = files.map((entry) => entry.file)
  const add = (incoming: File[]) => {
    if (busy || !incoming.length) return
    const { files: next, skipped } = addImages(one ? [] : picked, incoming, max, types)
    const taken = next.length > (one ? 0 : picked.length)
    const valid = addImages([], incoming, incoming.length, types).files.length
    setLeft(!skipped ? null : one && valid > 1 ? `Chỉ nhận một file: đã lấy ${next[0]?.name ?? ''}, bỏ ${formatNumber(skipped)} file còn lại.` : skippedText(skipped, max, types))
    if (taken) onChange(next)
  }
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
  return (
    <div className="grid grid-cols-1 gap-2">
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
          add(Array.from(event.dataTransfer.files))
        }}
        className={cn(
          'flex min-h-[76px] items-center justify-center gap-3 rounded-control border border-dashed px-3 py-2 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
          over ? 'border-ink bg-selected' : 'border-line-strong bg-app',
          busy || full ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-ink',
        )}
      >
        <CloudUpload className="size-6 shrink-0 text-icon" aria-hidden />
        <span>
          <span className="block text-[14px] font-medium">{full ? `Đã đủ ${formatNumber(max)} ảnh` : `Kéo thả hoặc bấm để ${one && files.length ? 'đổi' : files.length ? 'thêm' : 'chọn'} ${name}`}</span>
          <span className="block text-[12.5px] text-muted">{one ? 'Tối đa 50 MB' : `Tối đa ${formatNumber(max)} ảnh, mỗi ảnh 50 MB`}</span>
        </span>
        <input
          type="file"
          accept={types ? types.join(',') : 'image/*'}
          multiple={!one}
          aria-label={`Chọn ${name}`}
          disabled={busy || full}
          onChange={(event) => {
            add(Array.from(event.target.files ?? []))
            // Emptied, so the same file may be picked again after it was taken out.
            event.target.value = ''
          }}
          className="sr-only"
        />
      </label>
      {left ? (
        <p role="status" className="m-0 text-[12.5px] text-warn">
          {left}
        </p>
      ) : null}
      {files.length ? (
        <ul aria-label={`${name} đã chọn`} className="m-0 grid list-none grid-cols-1 gap-2 p-0">
          {files.map((entry, index) => {
            const { file, url } = entry
            const checks = checksOf(entry)
            const sent = progress?.[index]
            const said = [`${sent === undefined ? megabytes(file.size) : `${Math.round(sent * 100)}%`}`, ...(checks ?? []).filter((check) => check.level === 'info').map((check) => check.text)]
            const badges = (checks ?? []).filter((check) => check.level !== 'info')
            return (
              <li key={url || index} className="grid grid-cols-1 gap-2">
                <div className="relative flex items-center gap-2.5 overflow-hidden rounded-control border border-line py-1.5 pl-1.5 pr-1.5">
                  <span className={cn('grid size-10 shrink-0 place-items-center overflow-hidden rounded-[6px]', file.type.startsWith('image/') ? CHECKER : 'bg-app')}>
                    {file.type.startsWith('image/') ? <img src={url} alt="" decoding="async" className="size-full object-cover" /> : <FileText className="size-5 text-icon" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium" title={file.name}>
                      {file.name}
                    </span>
                    <span className="block text-[12.5px] text-muted">{said.join(' · ')}</span>
                  </span>
                  {busy ? null : (
                    <Button variant="ghost" size="icon" className="size-8 mobile:size-11" aria-label={`Bỏ ${file.name}`} title="Bỏ file" onClick={() => onChange(picked.filter((other) => other !== file))}>
                      <X className="size-4" aria-hidden />
                    </Button>
                  )}
                  {sent === undefined ? null : <progress max={100} value={Math.round(sent * 100)} aria-label={`Đang tải ${file.name}`} className="absolute inset-x-0 bottom-0 h-1 w-full accent-ink" />}
                </div>
                {checks === null || badges.length ? (
                  <ul aria-label={`Kiểm tra ${file.name}`} className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                    {checks === null ? (
                      <li>
                        <Badge tone="neutral">Đang kiểm tra file</Badge>
                      </li>
                    ) : null}
                    {badges.map((check) => (
                      <li key={check.text}>
                        <Badge tone={check.level === 'ok' ? 'success' : 'warn'}>
                          {check.level === 'ok' ? <Check className="size-3.5" aria-hidden /> : <TriangleAlert className="size-3.5" aria-hidden />}
                          {check.text}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      {children}
    </div>
  )
}
