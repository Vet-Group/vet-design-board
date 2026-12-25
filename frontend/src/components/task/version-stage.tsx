import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Columns2, Download, Play, SquareSplitHorizontal } from 'lucide-react'
import { Badge, Button, cn, FieldRow, fileLabel, useMediaQuery } from '@vet/ui'
import { isOrderTask } from '../../lib/design-board-api'
import { shortDue } from '../../lib/due'
import type { DesignTaskSheet as SheetData } from '../../types/design-board'
import { referencePictures } from '../design-reference-compare'
import { editedPictures, RoundBefore } from '../design-round-edit'
import { downloadLink, fileName, mockupPictures, RoundFileCheck, roundPictures, type Picture, type Review } from '../design-round-images'
import { pinItemId, pinnedRound, type Pinning } from '../design-round-pins'
import type { NameOf } from '../design-task-decide-dialogs'
import { Segmented } from '../segmented'
import { customerPhotos, Links } from './brief'
import type { Marks } from './decide-panel'
import { FRAME, isDrawn, OverlayStage, pinMarks, PictureStrip, SIDE_HEIGHT, SideFrame, type PinMark, type Source } from './compare-stage'
import { FixList, SentBack, type Ticks } from './fix-list'
import { freshPictures, type FreshFile } from './fresh-files'
import type { Round } from './rounds'

const DesignLightbox = lazy(() => import('../design-lightbox'))

const FRESH = 'new'

/** The words of a round beside its number: whose decision it had and when, else when it was sent. An order has no one deciding. */
function roundNote(round: Round, order: boolean, nameOf: NameOf): string {
  const day = (at: string | null) => (at ? ` ${shortDue(at)}` : '')
  if (round.decision && !order) {
    const who = nameOf(round.decided_by)
    const said = { approved: `${who} duyệt`, returned: `${who} trả lại`, withdrawn: `${who} rút duyệt`, recalled: 'Đã rút về' }[round.decision]
    return `${said}${day(round.decided_at)}`
  }
  return `Gửi${day(round.submitted_at)}${round.edits > 0 && round.edited_at ? `, sửa${day(round.edited_at)}` : ''}`
}

/** What a side of the stage says when it has no picture to show. */
function Quiet({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={cn(FRAME, SIDE_HEIGHT)}>
      <div className="grid justify-items-center gap-1 px-6 text-center text-[14px] text-muted">
        <b className="text-[17px] font-semibold text-fg">{title}</b>
        {children}
      </div>
    </div>
  )
}

/**
 * The stage of the task: "Trước", what the work starts from or was, beside "Sau", what it is now; or the one laid over the
 * other. On the left the person chooses among the pictures of the item, of the customer and of the request, and the versions;
 * the last stands there first, so a designer sent back to work has the version returned, with its pins, before them. On the
 * right is the file just picked for the person who has work to hand in, else the newest version.
 */
export function WorkStage({
  data,
  nameOf,
  mine,
  review,
  pinning,
  decision,
  toAfter = false,
  ticks,
  fresh,
  zoneRef,
  start,
  children,
}: {
  data: SheetData
  nameOf: NameOf
  /** The reader holds the task. */
  mine: boolean
  review?: Review
  /** The spots to fix, while the reader may still mark them. */
  pinning?: Pinning
  /** What the reader decides with, under the pictures; `marks` says how a spot is marked now. */
  decision?: (marks: Marks) => ReactNode
  /** Came for the newest version, which on a phone stands under the one before. */
  toAfter?: boolean
  /** What the reader marked as fixed, while they have work to hand in. */
  ticks?: Ticks
  /** The files picked for the next version. */
  fresh: readonly FreshFile[]
  /** Takes the empty half for the place where a file is dropped (`SubmitPanel`), while the person has work to hand in. */
  zoneRef?: (element: HTMLElement | null) => void
  /** The way to begin a task the reader holds and did not begin. */
  start?: { busy: boolean; onStart: () => void }
  children?: ReactNode
}) {
  const { task, order } = data
  const isOrder = isOrderTask(task)
  const working = data.actions.submit.allowed
  const latest = data.rounds.at(-1)
  const phone = useMediaQuery('(max-width: 820px)')
  const narrow = useMediaQuery('(max-width: 767px)')
  const [leftKey, setLeftKey] = useState<string | null>(null)
  const [chosenMode, setMode] = useState<'side' | 'over' | null>(null)
  /** Whether "Sau" shows what was made, or how it looks on the product. */
  const [look, setLook] = useState<'print' | 'mockup'>('print')
  /** Which of its pictures each source shows. */
  const [shownAt, setShownAt] = useState<Record<string, number>>({})
  /** The pin a picture is drawn up close at. */
  const [zoomed, setZoomed] = useState<string | null>(null)
  const [large, setLarge] = useState<{ pictures: Picture[]; index: number; review?: Review } | null>(null)

  const version = (round: Round): Source => ({
    key: `v${round.round_no}`,
    label: `V${round.round_no}`,
    note: roundNote(round, isOrder, nameOf),
    pictures: round === latest && !round.decision ? editedPictures(round) : roundPictures(round),
    round,
  })
  const files = fresh.map((entry) => entry.url).join()
  const after: Source | null = working
    ? fresh.length
      ? { key: FRESH + files, label: 'File mới', note: fresh.length === 1 ? fresh[0]!.file.name : `${fresh.length} file, chưa gửi`, pictures: freshPictures(fresh) }
      : null
    : latest
      ? version(latest)
      : null
  const photos = customerPhotos(order)
  const references = referencePictures(data)
  const befores: Source[] = [
    ...(order?.picture ? [{ key: 'item', label: 'Sản phẩm', note: 'Mẫu đang bán', pictures: [{ url: order.picture.url, label: 'Ảnh sản phẩm' }] }] : []),
    ...(photos.length ? [{ key: 'photo', label: 'Ảnh khách', note: photos.length > 1 ? `${photos.length} ảnh` : 'Khách gửi', pictures: photos }] : []),
    ...(references.length ? [{ key: 'ref', label: 'Tham khảo', note: references.length > 1 ? `${references.length} ảnh` : 'Hình tham khảo', pictures: references }] : []),
    ...data.rounds.filter((round) => round !== after?.round && (round.result_files || round.result_links)).map(version),
  ]
  const before = befores.find((source) => source.key === leftKey) ?? befores.at(-1) ?? null

  const indexOf = (source: Source | null) => Math.max(0, Math.min(shownAt[source?.key ?? ''] ?? 0, (source?.pictures.length ?? 0) - 1))
  const pictureOf = (source: Source | null) => source?.pictures[indexOf(source)]
  // A mockup stands in the place of the result to be looked at: nothing is marked on it, and nothing laid over it.
  const mocked = after?.round ? mockupPictures(after.round) : []
  const seen: Source | null = after && look === 'mockup' && mocked.length ? { key: `${after.key}-mockup`, label: after.label, note: after.note, pictures: mocked } : after
  const onMockup = seen !== after
  const result = pictureOf(after)
  const [left, right] = [pictureOf(before), pictureOf(seen)]
  const drawnResult = Boolean(decision && after?.round && result && isDrawn(result))
  const markable = drawnResult && !onMockup
  const overlaps = Boolean(!onMockup && left && right && isDrawn(left) && isDrawn(right))
  const mode = overlaps ? (chosenMode ?? (narrow && !decision ? 'over' : 'side')) : 'side'

  // The notes the next version answers, and beside them those of the version shown on the left: that one is what the person looks at.
  const answered = isOrder ? undefined : pinnedRound(data.rounds, (latest?.round_no ?? 0) + (working || task.status === 'returned' ? 1 : 0))
  const open = working || task.status === 'returned' || task.status === 'submitted'
  const told = before?.round?.pins?.length ? before.round : open ? answered : undefined
  const ticking = told && told === answered && working ? ticks : undefined
  /** Draws the picture of the pin up close, on the side it stands; the same pin again puts it back. */
  const zoomTo = (round: Round, { pin }: PinMark) => {
    const source = round === after?.round ? after : befores.find((entry) => entry.round === round)
    const index = source?.pictures.findIndex((picture) => picture.url === pin.file_url) ?? -1
    if (!source || index < 0) return
    if (source !== after) setLeftKey(source.key)
    else setLook('print')
    setShownAt((now) => ({ ...now, [source.key]: index }))
    setMode('side')
    setZoomed(zoomed === pin.name ? null : pin.name)
  }
  const whoTold = (round: Round) => (round.decided_by ? nameOf(round.decided_by) : round.pins?.[0]?.author_name) || 'Người duyệt'
  const toldTitle = (round: Round) => (round === latest && task.status === 'returned' ? `${whoTold(round)} dặn sửa ${round.pins!.length} chỗ` : `${whoTold(round)} đã dặn ở V${round.round_no}`)
  const back = !isOrder && latest && task.status === 'returned' && (latest.decision === 'returned' || latest.decision === 'withdrawn') ? latest : undefined
  const enlarge = (source: Source) => setLarge({ pictures: source.pictures, index: indexOf(source), review: source.round === latest ? review : undefined })
  const strip = (source: Source | null, side: string) =>
    source ? <PictureStrip pictures={source.pictures} at={indexOf(source)} onAt={(index) => setShownAt((now) => ({ ...now, [source.key]: index }))} label={`Ảnh của ${side}`} /> : null
  const toLine = (round: Round, { pin }: PinMark) => {
    const line = document.getElementById(pinItemId(round, pin))
    ;(line?.querySelector('input') ?? line)?.focus()
  }
  const afterSide = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (toAfter) afterSide.current?.scrollIntoView?.({ block: 'nearest' })
  }, [toAfter])
  const frame = (source: Source, picture: Picture | undefined) => (
    <SideFrame source={source} picture={picture} marks={pinMarks(source.round, picture, source.round === told ? ticking?.fixed : undefined)} active={zoomed} onPin={(mark) => (!source.round ? undefined : markable && source === after ? toLine(source.round, mark) : zoomTo(source.round, mark))} onLarge={() => enlarge(source)} placing={markable && source === after ? pinning : undefined} />
  )
  const facts = (source: Source | null, picture: Picture | undefined) =>
    source && source === seen && onMockup ? (
      <SaveLink picture={picture} />
    ) : source?.round ? <VersionFacts round={source.round} latest={source.round === latest} told={source.round === told || source.round === back} picture={picture} /> : null

  const beforeNote = before?.note ?? 'chưa có ảnh'
  const afterNote = after ? (after.round ? `${after.label}, ${after.note.replace(/^(Gửi|Đã)/, (word) => word.toLowerCase())}` : after.note) : working ? 'chưa có file' : ''
  const chooser =
    before && befores.length > 1 ? (
      <div className="min-w-0 overflow-x-auto">
        <Segmented strong label="Trước" value={before.key} onChange={setLeftKey} options={befores} className="max-w-none" />
      </div>
    ) : null
  const compared = (
    <Segmented
      strong
      label="Cách so"
      value={mode}
      onChange={setMode}
      // With the choice of a mockup beside it, the head of "Sau" has room for the words only on a wide stage.
      textClassName={phone ? undefined : mocked.length ? '@max-[1100px]:sr-only' : '@max-[760px]:sr-only'}
      options={[
        { key: 'side', label: 'Cạnh nhau', icon: Columns2 },
        { key: 'over', label: 'Chồng lên nhau', icon: SquareSplitHorizontal, off: overlaps ? undefined : onMockup ? 'Chuyển về Hình in mới chồng được' : 'Cần ảnh ở cả hai bên mới chồng được' },
      ]}
    />
  )
  const looks = mocked.length ? (
    <Segmented
      strong
      label="Xem trên Sau"
      value={onMockup ? 'mockup' : 'print'}
      onChange={setLook}
      className="shrink-0"
      options={[
        { key: 'print', label: 'Hình in' },
        { key: 'mockup', label: 'Mockup' },
      ]}
    />
  ) : null
  const title = (name: string, note: string, choice: ReactNode = null) => (
    <>
      <h2 className="m-0 shrink-0 text-[15px] font-semibold">{name}</h2>
      {choice}
      <span className="min-w-0 flex-1 basis-0 truncate text-[13px] text-muted" title={note || undefined}>
        {note}
      </span>
    </>
  )
  const heading = (name: string, note: string) => (phone ? <div className="flex min-w-0 items-baseline gap-2">{title(name, note)}</div> : null)

  return (
    <section aria-label="Thiết kế" className="@container min-w-0 rounded-card border border-line bg-surface px-3.5 pb-3.5 pt-3">
      {phone ? (
        <div className="mb-2.5 grid justify-items-start gap-2">
          {chooser}
          {compared}
        </div>
      ) : (
        <div className="mb-2 grid grid-cols-2 gap-3.5">
          <div className="flex min-h-9 min-w-0 items-center gap-2">
            <h2 className="m-0 shrink-0 text-[15px] font-semibold">Trước</h2>
            {chooser}
            <span className="min-w-0 flex-1 basis-0 truncate text-[13px] text-muted" title={beforeNote}>
              {beforeNote}
            </span>
          </div>
          <div className="flex min-h-9 min-w-0 items-center gap-2">
            {title('Sau', afterNote, looks)}
            {compared}
          </div>
        </div>
      )}
      {mode === 'over' && left && right ? (
        <>
          <OverlayStage before={left} after={right} beforeNote={beforeNote} />
          <div className="mt-2 grid grid-cols-2 gap-3.5 mobile:grid-cols-1">
            <Side>
              {strip(before, 'Trước')}
              {facts(before, left)}
            </Side>
            <Side>
              {strip(after, 'Sau')}
              {facts(after, right)}
            </Side>
          </div>
        </>
      ) : (
        <div className={cn('grid grid-cols-2 items-start gap-3.5 mobile:grid-cols-1', SIDE_HEIGHT)}>
          <Side>
            {heading('Trước', beforeNote)}
            {before ? frame(before, left) : <Quiet title="Chưa có ảnh để so" />}
            {strip(before, 'Trước')}
            {facts(before, left)}
          </Side>
          <Side innerRef={afterSide}>
            {heading('Sau', afterNote)}
            {phone && looks ? <div>{looks}</div> : null}
            {start ? (
              <Quiet title="Chưa bắt đầu">
                <span>Bấm bắt đầu để {isOrder ? 'Fulfillment' : nameOf(task.requested_by)} biết bạn đang làm và mở chỗ thả file.</span>
                <Button variant="primary" size="lg" className="mt-2" disabled={start.busy} onClick={start.onStart}>
                  <Play className="size-4" aria-hidden />
                  Bắt đầu làm
                </Button>
              </Quiet>
            ) : !after && zoneRef ? (
              <div ref={zoneRef} className="h-(--frame-h) min-w-0" />
            ) : !after ? (
              <Quiet title="Chưa có file">
                <span>
                  {task.is_legacy
                    ? 'Task từ Lark, không có thiết kế gửi ở đây.'
                    : working
                      ? null
                      : task.designer
                        ? `${mine ? 'Bạn' : nameOf(task.designer)} chưa gửi file nào.`
                        : 'Chưa có người làm.'}
                </span>
              </Quiet>
            ) : (
              frame(seen!, right)
            )}
            {strip(seen, 'Sau')}
            {facts(seen, right)}
          </Side>
        </div>
      )}
      <div className="mt-3.5 grid grid-cols-1 gap-4 empty:hidden">
        {task.fix_requested ? <SentBack title="Fulfillment dặn sửa">{task.fix_note || 'Không ghi lý do.'}</SentBack> : null}
        {back && told !== back ? (
          <SentBack title={`${nameOf(back.decided_by)} ${back.decision === 'withdrawn' ? 'rút duyệt' : 'dặn sửa'}`}>{back.return_reason || 'Không ghi lý do.'}</SentBack>
        ) : null}
        {told ? (
          <FixList
            title={toldTitle(told)}
            reason={told.return_reason}
            round={told}
            zoomed={zoomed}
            onZoom={(mark) => zoomTo(told, mark)}
            onUnzoom={() => setZoomed(null)}
            ticks={ticking}
            answered={told === answered && task.status === 'submitted'}
          />
        ) : null}
        {decision ? (
          decision(!drawnResult ? 'none' : onMockup ? 'print' : mode === 'over' ? 'side' : 'here')
        ) : after?.round?.pins?.length ? (
          <FixList
            title={`${whoTold(after.round)} đã dặn ở V${after.round.round_no}`}
            round={after.round}
            zoomed={zoomed}
            onZoom={(mark) => zoomTo(after.round!, mark)}
            onUnzoom={() => setZoomed(null)}
          />
        ) : null}
        {children}
      </div>
      {large ? (
        <Suspense fallback={null}>
          <DesignLightbox pictures={large.pictures} index={large.index} onClose={() => setLarge(null)} review={large.review} />
        </Suspense>
      ) : null}
    </section>
  )
}

const Side = ({ innerRef, children }: { innerRef?: RefObject<HTMLDivElement | null>; children: ReactNode }) => (
  <div ref={innerRef} className="flex min-w-0 scroll-mb-20 scroll-mt-20 flex-col gap-2 mobile:scroll-mb-48">
    {children}
  </div>
)

const SaveLink = ({ picture }: { picture: Picture | undefined }) =>
  picture ? (
    <a {...downloadLink(picture.url)} className="inline-flex min-w-0 max-w-full items-center gap-1.5 self-start text-[13px] font-medium text-fg underline decoration-line-strong underline-offset-2 mobile:min-h-11">
      <Download className="size-4 shrink-0" aria-hidden />
      <span className="truncate">Tải {fileLabel(picture.name ?? fileName(picture.url)).short}</span>
      {picture.mark === 'added' ? <Badge tone="info">Mới</Badge> : null}
    </a>
  ) : null

/** What came with a version besides its picture: the file to download, its links, what was read from it, and why it was sent back. */
function VersionFacts({ round, latest, told, picture }: { round: Round; latest: boolean; /** What was said of it stands under the stage. */ told: boolean; picture: Picture | undefined }) {
  const sentBack = round.decision === 'returned' || round.decision === 'withdrawn'
  return (
    <div className="flex min-w-0 flex-col gap-2 text-[13px] empty:hidden">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
      <SaveLink picture={picture} />
      {picture && round.file_check?.length === 1 ? <RoundFileCheck unnamed round={round} /> : null}
      </div>
      {round.result_links ? <Links text={round.result_links} /> : null}
      {picture && round.file_check?.length === 1 ? null : <RoundFileCheck round={round} />}
      {latest && !round.decision ? <RoundBefore round={round} /> : null}
      {sentBack && !told ? (
        <FieldRow as="section" aria-label={`Lý do trả lại V${round.round_no}`} tone="info" label="Lý do">
          <span className="whitespace-pre-wrap">{round.return_reason ?? 'Không ghi lý do.'}</span>
        </FieldRow>
      ) : null}
    </div>
  )
}
