import { useEffect, useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, Notice, type UiError } from '@vet/ui'
import { checkAgainst } from '../../lib/file-facts'
import type { MoveRunner } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignTaskRound, DesignTaskSheet as SheetData } from '../../types/design-board'
import { PREVIEW_TYPES, resultTakes, SendCategory, SendLinks, SendNote, SendWord, useSendResult, type StepDone } from '../design-task-dialogs'
import type { useFreshFiles } from './fresh-files'
import { specText, takesNasLink } from './order-block'
import { UploadZone } from './upload-zone'

/** Where the foot of the page takes what belongs to the open form: what is still missing, and its button. */
export interface FootSlots {
  note: HTMLElement | null
  button: HTMLElement | null
}

/**
 * "Gửi kết quả" on the task page itself, under the picture of the work: the fields and the rules of the step, its files
 * checked as they are picked, and its button at the foot of the page. What was read from a file only informs: the server
 * decides, and its refusal stands here in its own words with everything still filled in.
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
  move,
  onDone,
  onFail,
}: {
  data: SheetData
  options: DesignBoardOptions
  /** The earlier round whose notes the new one answers. */
  pinned?: DesignTaskRound
  images: ReturnType<typeof useFreshFiles>
  refusal: string | null
  slots: FootSlots
  /** What happens once the result is sent, for the foot when nothing is missing. */
  next: string
  quiet: boolean
  /** A link asked for the hand-in: the zone takes the focus. */
  focused: boolean
  unsentRef: RefObject<boolean>
  takeRef: RefObject<((files: File[]) => void) | null>
  move: MoveRunner
  onDone: StepDone
  onFail: (error: UiError) => void
}) {
  const { task } = data
  const root = useRef<HTMLElement>(null)
  const refused = useRef<HTMLDivElement>(null)
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const form = useSendResult({ task, options, pinned, images, move, gone: () => !open.current, onDone, onFail })
  const { order, byLink, changed } = form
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
    if (focused) root.current?.querySelector<HTMLElement>('input[type="file"]')?.focus()
  }, [focused])
  // A preview of a file on the NAS is no print file, and only an order asks for a print size.
  const specs = order && !byLink ? (data.order?.print_specs ?? []) : []
  const name = byLink ? 'ảnh xem trước' : order ? 'Print file' : 'ảnh kết quả'
  const title = byLink ? 'Link NAS và ảnh xem trước' : order ? ['Print file', task.placement].filter(Boolean).join(', ') : 'Kết quả'
  const asked = [...new Set(specs.map(specText))]
  const noteId = `send-${task.name}`
  return (
    <section ref={root} aria-label="Gửi kết quả" className="grid min-w-0 scroll-mb-24 grid-cols-1 gap-3">
      <div>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="m-0 text-[13.5px] font-semibold">{title}</h3>
          {asked.map((text) => (
            <span key={text} className="text-[12.5px] text-muted">
              {text}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3">
          {byLink ? <SendLinks form={form} /> : null}
          <UploadZone
            name={name}
            files={images.fresh}
            onChange={images.setFiles}
            progress={images.progress}
            {...(byLink ? { max: 1, types: PREVIEW_TYPES } : resultTakes(task))}
            checksOf={({ facts }) => facts && checkAgainst(facts, specs)}
            busy={form.busy}
            quiet={quiet}
            takeRef={takeRef}
          >
            {refusal ? (
              <div ref={refused} className="scroll-mb-24">
                <Notice tone="danger" title={refusal} />
              </div>
            ) : null}
          </UploadZone>
          {!order ? (
            <SendLinks form={form} />
          ) : takesNasLink(data) ? (
            <Button variant="ghost" size="sm" className="-ml-2.5 justify-self-start mobile:h-11" disabled={form.busy} onClick={() => form.deliver(byLink ? 'file' : 'link')}>
              {byLink ? 'Gửi Print file ở đây' : 'Gửi link NAS và ảnh xem trước'}
            </Button>
          ) : null}
        </div>
      </div>
      <SendCategory task={task} options={options} form={form} />
      <SendWord pinned={pinned} form={form} />
      <SendNote form={form} />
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
