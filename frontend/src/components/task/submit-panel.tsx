import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, Notice, type UiError } from '@vet/ui'
import { checkAgainst, LEAST_SIZE, printSize } from '../../lib/file-facts'
import type { MoveRunner } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignTaskRound, DesignTaskSheet as SheetData } from '../../types/design-board'
import { PREVIEW_TYPES, resultTakes, SendCategory, SendLinks, SendNote, SendWord, useSendResult, type StepDone } from '../design-task-dialogs'
import type { useFreshFiles } from './fresh-files'
import { takesNasLink } from './order-block'
import { DropFrame, FileRows, useFilePicker } from './upload-zone'

/** Where the page takes what belongs to the open form: the empty half of the stage, and at the foot what is still missing and the button. */
export interface FormSlots {
  zone: HTMLElement | null
  note: HTMLElement | null
  button: HTMLElement | null
}

const SENT_LINE = 'Chưa gửi được. File vẫn giữ trên màn.'

/**
 * The hand-in on the task page itself: the place to drop a file is the empty half of the stage, and under the stage stand
 * the files, checked as they are picked, and the fields. Nothing is uploaded before the person sends. What was read from a
 * file only informs: the server decides, and its refusal stands here in its own words with everything still filled in.
 */
export function SubmitPanel({
  data,
  options,
  pinned,
  images,
  refusal,
  slots,
  next,
  quiet,
  focused,
  unsentRef,
  takeRef,
  sendingRef,
  noteTo,
  move,
  onDone,
  onFail,
  onSay,
}: {
  data: SheetData
  options: DesignBoardOptions
  /** The earlier round whose notes the new one answers. */
  pinned?: DesignTaskRound
  images: ReturnType<typeof useFreshFiles>
  refusal: string | null
  slots: FormSlots
  /** What happens once the result is sent, for the foot when nothing is missing. */
  next: string
  quiet: boolean
  /** A link asked for the hand-in: the zone takes the focus. */
  focused: boolean
  unsentRef: RefObject<boolean>
  takeRef: RefObject<((files: File[]) => void) | null>
  /** The files are up and the result is being handed in: what the page reads now may be this very hand-in. */
  sendingRef: RefObject<boolean>
  /** Who reads the note. */
  noteTo: string
  move: MoveRunner
  onDone: StepDone
  onFail: (error: UiError) => void
  onSay: (text: string) => void
}) {
  const { task } = data
  const refused = useRef<HTMLDivElement>(null)
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const form = useSendResult({ task, options, pinned, images, move, gone: () => !open.current, sendingRef, onDone, onFail })
  const { order, byLink, changed } = form
  const video = task.work_type === 'video'
  const [linking, setLinking] = useState(video)
  const nas = takesNasLink(data)
  const picker = useFilePicker({ files: images.files, onChange: images.setFiles, ...(byLink ? { max: 1, types: PREVIEW_TYPES } : resultTakes(task)), busy: form.busy, quiet, takeRef })
  useEffect(() => {
    unsentRef.current = changed
    return () => {
      unsentRef.current = false
    }
  }, [changed, unsentRef])
  useEffect(() => {
    if (refusal) refused.current?.scrollIntoView?.({ block: 'center' })
  }, [refusal])
  useEffect(() => {
    if (focused) slots.zone?.querySelector<HTMLElement>('input[type="file"]')?.focus()
  }, [focused, slots.zone])
  const deliver = (way: 'file' | 'link') => {
    if (images.files.length) onSay('Đã bỏ file vừa chọn vì đổi cách gửi.')
    form.deliver(way)
  }
  // The order took a file meanwhile: a link would leave that one in its place.
  const latest = useRef(deliver)
  useEffect(() => {
    latest.current = deliver
  })
  const lost = byLink && !nas
  useEffect(() => {
    if (lost) latest.current('file')
  }, [lost])

  // A preview of a file on the NAS is no print file, and only an order asks for a print size.
  const specs = order && !byLink ? (data.order?.print_specs ?? []) : []
  const name = byLink ? 'ảnh xem trước' : order ? 'Print file' : 'file thiết kế'
  const round = data.rounds.length + 1
  const size = order ? printSize(specs) : null
  const lines = video
    ? ['Video gửi bằng link kết quả. Ảnh xem trước thả vào đây.', 'PNG hoặc JPG, tối đa 50 MB.']
    : [
        `hoặc bấm để chọn. ${byLink ? 'PNG, JPG hoặc WebP' : order ? 'PNG, JPG hoặc PDF' : 'PNG hoặc JPG'}, tối đa 50 MB.`,
        ...(byLink ? [] : order ? (size ? [`Cỡ in ${size}`] : []) : [`Tối thiểu ${LEAST_SIZE}`]),
      ]
  const title = byLink || video ? 'Thả ảnh xem trước vào đây' : data.rounds.length && !order ? `Thả bản sửa V${round} vào đây` : `Thả ${name} vào đây`
  const noteId = `send-${task.name}`
  return (
    <section aria-label="Gửi kết quả" className="grid min-w-0 scroll-mb-24 grid-cols-1 gap-3">
      {slots.zone ? createPortal(<DropFrame picker={picker} name={name} title={title} lines={lines} />, slots.zone) : null}
      <SendWord pinned={pinned} form={form} />
      <div className="min-w-0">
        <h3 className="m-0 mb-2 text-[14px] font-semibold">{byLink || video ? 'Ảnh xem trước' : order ? 'Print file' : 'File thiết kế'}</h3>
        <FileRows
          picker={picker}
          name={name}
          files={images.fresh}
          progress={images.progress}
          checksOf={({ facts }) => facts && checkAgainst(facts, specs, !order && !video)}
          failed={refusal !== null}
        >
          {refusal ? (
            <div ref={refused} className="scroll-mb-24">
              <Notice
                tone="danger"
                title={refusal}
                action={
                  form.missing ? undefined : (
                    <Button size="sm" className="mobile:h-11" onClick={form.send}>
                      Gửi lại
                    </Button>
                  )
                }
              >
                {images.files.length ? SENT_LINE : 'Chưa gửi được.'}
              </Notice>
            </div>
          ) : null}
        </FileRows>
        {order && nas ? (
          <Button variant="ghost" size="sm" className="-ml-2.5 mt-1.5 mobile:h-11" disabled={form.busy} onClick={() => deliver(byLink ? 'file' : 'link')}>
            {byLink ? 'Gửi Print file ở đây' : 'File quá lớn? Gửi ảnh xem trước và link NAS'}
          </Button>
        ) : !order && !linking ? (
          <Button variant="ghost" size="sm" className="-ml-2.5 mt-1.5 mobile:h-11" disabled={form.busy} onClick={() => setLinking(true)}>
            Thêm link kết quả
          </Button>
        ) : null}
      </div>
      {byLink || linking ? <SendLinks form={form} /> : null}
      <div className="grid grid-cols-2 items-start gap-3.5 mobile:grid-cols-1">
        {form.scored ? <SendCategory task={task} options={options} form={form} /> : null}
        <SendNote form={form} to={noteTo} className={form.scored ? undefined : 'col-span-2 mobile:col-span-1'} />
      </div>
      {slots.note ? createPortal(<span id={noteId}>{form.missing ?? next}</span>, slots.note) : null}
      {slots.button
        ? createPortal(
            <Button size="lg" variant="primary" data-action="submit" className="mobile:min-h-11 mobile:flex-auto mobile:px-3" aria-describedby={noteId} disabled={form.missing !== null || form.busy} onClick={form.send}>
              {form.busy ? 'Đang gửi…' : 'Gửi kết quả'}
            </Button>,
            slots.button,
          )
        : null}
    </section>
  )
}
