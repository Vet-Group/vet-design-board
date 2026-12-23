import { lazy, Suspense, useState, type ReactNode } from 'react'
import { Download, FileText } from 'lucide-react'
import { Badge, Button, cn, FieldRow, fileLabel, formatServerDayTime } from '@vet/ui'
import { isOrderTask } from '../../lib/design-board-api'
import type { DesignTaskSheet as SheetData } from '../../types/design-board'
import { ReferenceCompare, referencePictures } from '../design-reference-compare'
import { editedPictures, RoundBefore } from '../design-round-edit'
import { downloadLink, fileName, RoundCompare, RoundFileCheck, roundPictures, videoType, type Picture, type Review } from '../design-round-images'
import { FixedChecklist, pinnedRound, RoundPins } from '../design-round-pins'
import type { NameOf } from '../design-task-decide-dialogs'
import { Segmented } from '../segmented'
import { Links } from './brief'
import { CompareStage, FRAME_BOX, isDrawn, PictureStrip, type Source } from './compare-stage'
import { freshPictures, type FreshFile } from './fresh-files'
import { Panel } from './panel'
import { DECISION, type Round } from './rounds'

const DesignLightbox = lazy(() => import('../design-lightbox'))

const FRAME = cn(FRAME_BOX, 'flex flex-col items-center justify-center gap-1.5')
const IMAGE = 'max-h-[276px] mobile:max-h-[192px]'

const REFERENCE = 'ref'
const FRESH = 'new'
const COMPARE = 'compare'
const versionKey = (round: Round) => `v${round.round_no}`

/** What the designer works from: the pictures of the brief, then the one of the item an order task prints. */
const referencesOf = (data: SheetData): Picture[] => [...referencePictures(data), ...(data.order?.picture ? [{ url: data.order.picture, label: 'Ảnh sản phẩm' }] : [])]

/**
 * "Thiết kế": the references, one version of the work, the files picked but not sent, or the last two of these side by side,
 * in a frame of a fixed height; then the form that sends the next version, and what was sent with the one shown. The newest
 * version shows first, and again as soon as a newer one comes; a file just picked shows beside the version before it.
 */
export function WorkPanel({
  data,
  nameOf,
  review,
  comparable,
  onPinned,
  active,
  setActive,
  fresh,
  submit,
  children,
}: {
  data: SheetData
  nameOf: NameOf
  review?: Review
  /** The comparison with the references; not while a step (the decision has its own) is open. */
  comparable: boolean
  onPinned: (message: string) => void
  active: string | null
  setActive: (name: string | null) => void
  /** The files picked for the next version. */
  fresh: readonly FreshFile[]
  /** The form that sends the next version, for who may. */
  submit?: ReactNode
  children?: ReactNode
}) {
  const [choice, setChoice] = useState<{ key: string; files: string } | null>(null)
  const [comparing, setComparing] = useState(false)
  const references = referencesOf(data)
  const latest = data.rounds.at(-1)
  const sources: Source[] = [
    ...(references.length ? [{ key: REFERENCE, label: 'Tham khảo', pictures: references }] : []),
    ...data.rounds.map((round) => ({ key: versionKey(round), label: `V${round.round_no}`, said: round.submitted_at ? formatServerDayTime(round.submitted_at) : undefined, pictures: roundPictures(round) })),
    ...(fresh.length ? [{ key: FRESH, label: 'File mới', said: 'chưa gửi', pictures: freshPictures(fresh) }] : []),
  ]
  const [before, after] = sources.slice(-2)
  const pair = before && after ? { before, after } : null
  const versions = [...sources, ...(pair ? [{ key: COMPARE, label: 'So sánh' }] : [])]
  // Other files than those the choice was made on: they show at once.
  const files = fresh.map((entry) => entry.url).join()
  const shown = versions.find((version) => choice?.files === files && version.key === choice.key) ?? (fresh.length && pair ? versions.at(-1) : sources.at(-1))
  const round = data.rounds.find((entry) => versionKey(entry) === shown?.key)
  const isLatest = round !== undefined && round === latest
  return (
    <Panel
      title="Thiết kế"
      aside={
        shown && versions.length > 1 ? (
          <div className="max-w-full overflow-x-auto mobile:w-full">
            <Segmented label="Bản đang xem" value={shown.key} onChange={(key) => setChoice({ key, files })} options={versions} className="max-w-none mobile:min-w-full" />
          </div>
        ) : null
      }
    >
      <div className="grid grid-cols-1 gap-4 p-4">
        {shown?.key === COMPARE && pair ? (
          <CompareStage {...pair} />
        ) : shown ? (
          <Stage key={shown.key === FRESH ? files : shown.key} data={data} pictures={round ? (isLatest && !round.decision ? editedPictures(round) : roundPictures(round)) : (sources.find((source) => source.key === shown.key)?.pictures ?? [])} round={round} latest={isLatest} review={isLatest ? review : undefined} onPinned={onPinned} active={active} setActive={setActive} />
        ) : (
          <div className={cn(FRAME, 'text-[13.5px] text-muted')}>{data.task.is_legacy ? 'Task từ Lark, không có thiết kế gửi ở đây.' : 'Chưa có thiết kế nào được gửi.'}</div>
        )}
        {submit}
        {round ? <VersionFacts data={data} round={round} latest={isLatest} nameOf={nameOf} /> : null}
        {isLatest && comparable && references.length ? (
          <div className="flex min-w-0 flex-col gap-3 empty:hidden">
            <ReferenceCompare references={referencePictures(data)} round={round} />
          </div>
        ) : null}
        {data.rounds.length + (fresh.length ? 1 : 0) > 1 ? (
          <>
            <Button size="sm" className="justify-self-start mobile:h-11" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
              So sánh các lần gửi
            </Button>
            {comparing ? <RoundCompare rounds={data.rounds} fresh={freshPictures(fresh)} /> : null}
          </>
        ) : null}
        {children}
      </div>
    </Panel>
  )
}

function Stage({
  data,
  pictures,
  round,
  latest,
  review,
  onPinned,
  active,
  setActive,
}: {
  data: SheetData
  pictures: Picture[]
  round: Round | undefined
  latest: boolean
  review?: Review
  onPinned: (message: string) => void
  active: string | null
  setActive: (name: string | null) => void
}) {
  const [at, setAt] = useState(0)
  const [large, setLarge] = useState(false)
  const picture = pictures[Math.min(at, pictures.length - 1)]
  const caption = (
    <span className="max-w-full truncate text-center text-[12.5px] leading-[18px]">
      <b className="font-semibold">{round ? `V${round.round_no}` : (picture?.label ?? 'Tham khảo')}</b>
      {round?.submitted_at ? <span className="text-muted">, {formatServerDayTime(round.submitted_at)}</span> : null}
      {!round && picture?.size ? <span className="text-muted">, {picture.size}</span> : null}
    </span>
  )
  const drawn = picture && isDrawn(picture)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {round && drawn ? (
        <RoundPins
          key={picture.url}
          task={data.task.name}
          round={round}
          canPin={latest && data.actions.return.allowed}
          onChanged={onPinned}
          stage={{ url: picture.url, frame: FRAME, image: IMAGE, caption, listed: latest, onOpen: () => setLarge(true), active, setActive }}
        />
      ) : (
        <div className={FRAME}>
          {!picture ? (
            <span className="text-[13.5px] text-muted">{round?.result_links ? 'Bản này gửi bằng link, xem bên dưới.' : 'Bản này không có ảnh.'}</span>
          ) : drawn ? (
            <button type="button" aria-label={`Xem lớn: ${picture.label}`} title="Bấm để xem lớn" onClick={() => setLarge(true)} className="block cursor-zoom-in border-0 bg-transparent p-0">
              <img src={picture.url} alt={picture.label} referrerPolicy="no-referrer" className={cn('block max-w-full rounded-[8px] border border-line', IMAGE)} />
            </button>
          ) : videoType(picture.url) ? (
            <video src={picture.url} controls playsInline preload="metadata" aria-label={picture.label} className={cn('max-w-full rounded-[8px]', IMAGE)} />
          ) : (
            <span className="flex flex-col items-center gap-2 text-[13.5px]">
              <FileText className="size-8 text-muted" aria-hidden />
              {fileLabel(picture.name ?? fileName(picture.url)).short}
            </span>
          )}
          {caption}
        </div>
      )}
      <PictureStrip pictures={pictures} at={Math.min(at, pictures.length - 1)} onAt={setAt} label="Ảnh của bản này" />
      {round && picture ? (
        <a {...downloadLink(picture.url)} className="inline-flex min-w-0 items-center gap-1.5 self-start text-[13px] font-medium text-fg underline decoration-line-strong underline-offset-2 mobile:min-h-11">
          <Download className="size-4 shrink-0" aria-hidden />
          <span className="truncate">Tải {fileLabel(picture.name ?? fileName(picture.url)).short}</span>
          {picture.mark === 'added' ? <Badge tone="info">Mới</Badge> : null}
        </a>
      ) : null}
      {large ? (
        <Suspense fallback={null}>
          <DesignLightbox pictures={pictures} index={Math.min(at, pictures.length - 1)} onClose={() => setLarge(false)} review={review} />
        </Suspense>
      ) : null}
    </div>
  )
}

/** Who sent a version, what was decided on it and why, and what came with it besides its pictures. */
function VersionFacts({ data, round, latest, nameOf }: { data: SheetData; round: Round; latest: boolean; nameOf: NameOf }) {
  const { task } = data
  const order = isOrderTask(task)
  const decision = order || !round.decision ? null : DECISION[round.decision]
  // The notes of the earlier version this one answers, while it waits for a decision.
  const answered = latest && !round.decision && !order ? pinnedRound(data.rounds, round.round_no) : undefined
  const sentBack = round.decision === 'returned' || round.decision === 'withdrawn'
  return (
    <div className="flex min-w-0 flex-col gap-2 text-[13px]">
      <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted">
        <span>
          {nameOf(round.designer)} gửi {round.submitted_at ? formatServerDayTime(round.submitted_at) : ''}
          {round.edits > 0 && round.edited_at ? `, sửa ${formatServerDayTime(round.edited_at)}` : ''}
        </span>
        {decision ? (
          <>
            <Badge tone={decision.tone}>{decision.label}</Badge>
            <span>
              {nameOf(round.decided_by)}
              {round.decided_at ? `, ${formatServerDayTime(round.decided_at)}` : ''}
            </span>
          </>
        ) : null}
      </p>
      {round.result_links ? <Links text={round.result_links} /> : null}
      <RoundFileCheck round={round} />
      {latest && !round.decision ? <RoundBefore round={round} /> : null}
      {answered ? <FixedChecklist round={answered} /> : null}
      {/* The reason of the version just sent back stands at the top of the page. */}
      {sentBack && !(latest && task.status === 'returned') ? (
        <FieldRow as="section" aria-label={`Lý do trả lại V${round.round_no}`} tone="info" label="Lý do">
          <span className="whitespace-pre-wrap">{round.return_reason ?? '—'}</span>
        </FieldRow>
      ) : null}
    </div>
  )
}
