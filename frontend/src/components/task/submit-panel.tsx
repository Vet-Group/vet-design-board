import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, Notice, type UiError } from '@vet/ui'
import { checkAgainst, LEAST_SIZE, printSize } from '../../lib/file-facts'
import type { MoveRunner } from '../../lib/design-board-api'
import { FOOT_BUTTON } from './action-bar'
import { ConfirmSend } from './confirm-send'
import type { DesignBoardOptions, DesignTaskRound, DesignTaskSheet as SheetData } from '../../types/design-board'
import { MAX_IMAGES, PREVIEW_TYPES, resultTakes, SendCategory, SendLinks, SendNote, type SendLack, useSendResult, type StepDone } from '../design-task-dialogs'
import type { FreshFile, useFreshFiles } from './fresh-files'
import { takesNasLink } from './order-block'
import { MockupField } from './mockup-field'
import { DropFrame, FileRows, useFilePicker, useFocusKept } from './upload-zone'

/** Where the page takes what belongs to the open form: the empty half of the stage, and at the foot what is still missing and the button. */
export interface FormSlots {
  zone: HTMLElement | null
  note: HTMLElement | null
  button: HTMLElement | null
}

const SENT_LINE = 'Chưa gửi được. File vẫn giữ trên màn.'
const joined = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} và ${parts.at(-1)}` : (parts[0] ?? ''))

const FILE_INPUT = 'input[type="file"]'

/**
 * The hand-in on the task page itself: the place to drop a file is the empty half of the stage, and under the stage stand
 * the files, checked as they are picked, and the fields. Nothing is uploaded before the person sends. What was read from a
 * file only informs: the server decides, and its refusal stands here in its own words with everything still filled in.
 */
export function SubmitPanel({
  data,
  options,
  pinned,
  ticks,
  images,
  mockups,
  refusal,
  slots,
  next,
  quiet,
  focused,
  unsentRef,
  takeRef,
  sendingRef,
  action,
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
  /** The notes of it marked as fixed, in the list under the stage. */
  ticks: readonly string[]
  images: ReturnType<typeof useFreshFiles>
  mockups: ReturnType<typeof useFreshFiles>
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
  /** The words of the button that sends (`wordsOf`). */
  action: string
  /** Who reads the note, and decides where somebody does. */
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
  const round = data.rounds.length + 1
  const number = data.order?.order
  const form = useSendResult({
    task,
    options,
    pinned,
    ticks,
    images,
    mockups,
    move,
    gone: () => !open.current,
    sendingRef,
    sayOf: (state) => (state === null ? `Đã gửi V${round} cho ${noteTo} duyệt.` : state === 'taken_in' && number ? `Đã gửi vào đơn ${number}.` : null),
    onDone,
    onFail,
  })
  const { order, byLink, changed } = form
  const video = task.work_type === 'video'
  const [linking, setLinking] = useState(video)
  const nas = takesNasLink(data)
  /** Pressed too early: what is missing says so where it stands. */
  const [early, setEarly] = useState(false)
  /** The files the question before an order's hand-in was asked about: other files are another question. */
  const [asking, setAsking] = useState<{ files: readonly File[]; mockups: readonly File[] } | null>(null)
  const asked = asking !== null && asking.files === images.files && asking.mockups === mockups.files && !form.busy && !form.lacks.length
  const linksField = useRef<HTMLDivElement>(null)
  const categoryField = useRef<HTMLDivElement>(null)
  const picker = useFilePicker({ files: images.files, onChange: images.setFiles, ...(byLink ? { max: 1, types: PREVIEW_TYPES } : order ? resultTakes(task) : { max: MAX_IMAGES - mockups.files.length, one: false }), busy: form.busy, quiet: quiet || asked, takeRef })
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
    if (focused) slots.zone?.querySelector<HTMLElement>(FILE_INPUT)?.focus()
  }, [focused, slots.zone])
  const rows = useRef<HTMLDivElement>(null)
  useFocusKept(images.files.length, () => rows.current?.querySelector<HTMLElement>(FILE_INPUT) ?? slots.zone?.querySelector<HTMLElement>(FILE_INPUT))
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
  const size = order ? printSize(specs) : null
  const lines = video
    ? ['Video gửi bằng link kết quả. Ảnh xem trước thả vào đây.', 'PNG hoặc JPG, tối đa 50 MB.']
    : [
        `hoặc bấm để chọn. ${byLink ? 'PNG, JPG hoặc WebP' : order ? 'PNG, JPG hoặc PDF' : 'PNG hoặc JPG'}, tối đa 50 MB.`,
        ...(byLink ? [] : order ? (size ? [`Cỡ in ${size}`] : []) : [`Tối thiểu ${LEAST_SIZE}`]),
      ]
  const title = byLink || video ? 'Thả ảnh xem trước vào đây' : data.rounds.length ? `Thả bản sửa V${round} vào đây` : `Thả ${name} vào đây`
  const noteId = `send-${task.name}`
  // A video is sent by its link: that is the field to fill, though a picture alone goes too.
  const lackIn = (lack: SendLack) => early && form.lacks.includes(lack)
  const lackName: Record<SendLack, string> = { link: 'link NAS', file: video ? 'link kết quả' : name, category: 'loại thiết kế' }
  const left = form.pins.length - form.fixed.length
  const note = form.busy ? 'Đang tải file lên.' : form.lacks.length ? `Còn thiếu ${joined(form.lacks.map((lack) => lackName[lack]))}.` : left > 0 ? `Còn ${left} chỗ chưa đánh dấu đã sửa.` : next
  const press = () => {
    const [first] = form.lacks
    if (!first) return order ? setAsking({ files: images.files, mockups: mockups.files }) : form.send()
    setEarly(true)
    const place = first === 'category' ? categoryField.current : first === 'link' || video ? linksField.current : slots.zone
    place?.querySelector<HTMLElement>('input, textarea, button')?.focus()
  }
  const checksOf = ({ facts }: FreshFile) => facts && checkAgainst(facts, specs, !order && !video)
  const words = byLink ? 'Gửi link Print file' : action
  const [entry] = images.fresh
  const [mockup] = mockups.fresh
  const category = form.kept || !form.scored ? task.category : form.category
  return (
    <section aria-label="Gửi kết quả" className="grid min-w-0 scroll-mb-24 grid-cols-1 gap-3">
      {slots.zone ? createPortal(<DropFrame picker={picker} name={name} title={title} lines={lines} wanted={lackIn('file') && !video ? `Thả ${name} vào nửa “Sau” trước khi gửi.` : null} />, slots.zone) : null}
      <div className="grid grid-cols-2 items-start gap-x-3.5 gap-y-3 mobile:grid-cols-1">
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <div ref={rows} className="min-w-0">
            <h3 className="m-0 mb-2 text-[14px] font-semibold">{byLink || video ? 'Ảnh xem trước' : order ? 'Print file' : 'File thiết kế'}</h3>
            <FileRows
              picker={picker}
              name={name}
              files={images.fresh}
              progress={images.progress}
              checksOf={checksOf}
              failed={refusal !== null}
            >
              {refusal ? (
                <div ref={refused} className="scroll-mb-24">
                  <Notice
                    tone="danger"
                    title={refusal}
                    action={
                      form.lacks.length ? undefined : (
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
          {byLink || linking ? (
            <div ref={linksField}>
              <SendLinks form={form} error={lackIn('link') ? 'Dán link NAS trước khi gửi.' : video && lackIn('file') ? 'Dán link kết quả trước khi gửi.' : undefined} />
            </div>
          ) : null}
          {form.scored ? (
            <div ref={categoryField} className="min-w-0">
              <SendCategory task={task} options={options} form={form} error={lackIn('category') ? 'Chọn loại thiết kế trước khi gửi.' : undefined} />
            </div>
          ) : null}
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <MockupField order={order} mockups={mockups} files={images.files.length} busy={form.busy} failed={refusal !== null && mockups.files.length > 0} />
          <SendNote form={form} to={noteTo} />
        </div>
      </div>
      {slots.note ? createPortal(<span id={noteId}>{note}</span>, slots.note) : null}
      {slots.button
        ? createPortal(
            <Button size="lg" variant="primary" data-action="submit" className={FOOT_BUTTON} aria-describedby={noteId} disabled={form.busy} onClick={press}>
              {form.busy ? 'Đang gửi…' : words}
            </Button>,
            slots.button,
          )
        : null}
      {asked && entry ? (
        <ConfirmSend
          order={data.order}
          entry={entry}
          soft={checksOf(entry)?.some((check) => check.soft) ?? false}
          link={byLink ? form.links.trim() : undefined}
          mockup={mockup}
          category={options.order_categories?.find((choice) => choice.name === category)?.category_name ?? null}
          note={form.note.trim()}
          action={words}
          onBack={() => setAsking(null)}
          onSend={() => {
            setAsking(null)
            form.send()
          }}
        />
      ) : null}
    </section>
  )
}
