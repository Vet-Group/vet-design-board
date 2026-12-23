import { useState, type ReactNode } from 'react'
import { ChevronRight, Pencil, Undo2 } from 'lucide-react'
import { Badge, Button, cn, FieldRow, formatClock, formatServerDatetime, parseServerDatetime, type Tone } from '@vet/ui'
import { AMAZON_LISTING_LABEL, CREATIVE_RATIO_LABEL, DESIGN_STATUS_LABEL, isOrderTask, skuLabel, VIDEO_REVIEW_LABEL } from '../../lib/design-board-api'
import type { DesignTaskFields, DesignTaskLink, DesignTaskSheet as SheetData } from '../../types/design-board'
import { ReferenceCompare, referencePictures } from '../design-reference-compare'
import { editedPictures, RoundBefore } from '../design-round-edit'
import { Pictures, RoundCompare, RoundFileCheck, roundPictures, type Review } from '../design-round-images'
import { FixedChecklist, pinnedRound, RoundPins } from '../design-round-pins'
import type { NameOf } from '../design-task-decide-dialogs'
import { NO_RIGHT, type EditKey, type EditOpen } from './actions'
import { Block, Editable, Links, LockLine } from './brief'

/** The decision on a round in words, with a tone that only helps. */
export const DECISION: Record<NonNullable<SheetData['rounds'][number]['decision']>, { label: string; tone: Tone }> = {
  approved: { label: 'Đã duyệt', tone: 'success' },
  returned: { label: 'Trả sửa', tone: 'blocked' },
  withdrawn: { label: 'Đã rút duyệt', tone: 'warn' },
  recalled: { label: 'Đã rút về', tone: 'neutral' },
}

export type Round = SheetData['rounds'][number]

/**
 * "Lần 2", the decision chip, who sent it and when, and when it was last changed. The chip is for an older round, folded
 * under its head: the latest one has its decision line in sight, or the task's own state while it waits. An order task's
 * rounds are never decided, so they carry no chip.
 */
export function RoundHead({ round, task, latest, nameOf }: { round: Round; task: DesignTaskFields; latest: boolean; nameOf: NameOf }) {
  const decision = latest || isOrderTask(task) || !round.decision ? null : DECISION[round.decision]
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
      <span className="rounded-full border border-line-strong px-2 py-px text-[12px] font-semibold tabular-nums">Lần {round.round_no}</span>
      {decision ? <Badge tone={decision.tone}>{decision.label}</Badge> : null}
      <span className="text-muted">
        {nameOf(round.designer)} · {formatServerDatetime(round.submitted_at)}
        {round.edits > 0 && round.edited_at ? ` · đã sửa ${formatClock(parseServerDatetime(round.edited_at))}` : ''}
      </span>
    </span>
  )
}

export function DecisionLine({ round, nameOf }: { round: Round; nameOf: NameOf }) {
  if (!round.decision) return null
  return (
    <span className={cn('block text-[13px]', round.decision === 'approved' && 'text-success')}>
      {DECISION[round.decision].label} · {nameOf(round.decided_by)} · {round.decided_at ? formatServerDatetime(round.decided_at) : '—'}
    </span>
  )
}

/**
 * What a round holds: its links, its images with their names, the check of the images, the pins, the notes of the earlier
 * round it answers while it waits for a decision, and the reason it was sent back.
 */
export function RoundBody({ data, round, latest, review, onPinned }: { data: SheetData; round: Round; latest: boolean; review?: Review; onPinned: (message: string) => void }) {
  const answered = latest && !round.decision && !isOrderTask(data.task) ? pinnedRound(data.rounds, round.round_no) : undefined
  return (
    <>
      {round.result_links ? <Links text={round.result_links} /> : null}
      <Pictures size="medium" pictures={latest && !round.decision ? editedPictures(round) : roundPictures(round)} review={latest ? review : undefined} />
      <RoundFileCheck round={round} />
      <RoundPins task={data.task.name} round={round} canPin={latest && data.actions.return.allowed} onChanged={onPinned} />
      {answered ? <FixedChecklist round={answered} /> : null}
      {(round.decision === 'returned' || round.decision === 'withdrawn') && !(data.task.status === 'returned' && latest) ? (
        <FieldRow as="section" aria-label={`Lý do ${round.decision === 'withdrawn' ? 'rút duyệt' : 'trả sửa'} lần ${round.round_no}`} tone="info" label="Lý do">
          <span className="whitespace-pre-wrap">{round.return_reason ?? '—'}</span>
        </FieldRow>
      ) : null}
    </>
  )
}

/**
 * "Kết quả thiết kế": the latest round open, with "Sửa kết quả" and "Rút kết quả về làm" for its designer while it waits
 * for a decision and "Xem bản trước khi sửa" once edited; each older
 * round folded under it (a native disclosure), its head and its decision in sight.
 */
export function RoundsBlock({
  data,
  nameOf,
  review,
  onPinned,
  onEdit,
  onRecall,
  compare,
  busy,
}: {
  data: SheetData
  nameOf: NameOf
  review?: Review
  onPinned: (message: string) => void
  onEdit?: () => void
  onRecall?: () => void
  /** "So sánh với ảnh tham khảo" on the latest round; not while a step (the decision has its own) is open. */
  compare: boolean
  busy: boolean
}) {
  const [comparing, setComparing] = useState(false)
  const latest = data.rounds.at(-1)
  if (!latest) return null
  const older = data.rounds.slice(0, -1).reverse()
  return (
    <Block title="Kết quả thiết kế">
      {data.rounds.length > 1 ? (
        <Button size="sm" className="self-start mobile:h-11" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
          So sánh các lần gửi
        </Button>
      ) : null}
      {comparing ? <RoundCompare rounds={data.rounds} /> : null}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        <li className="flex flex-col gap-2 rounded-card border border-line-strong bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RoundHead round={latest} task={data.task} latest nameOf={nameOf} />
            {onEdit || onRecall ? (
              <span className="flex flex-wrap gap-2">
                {onEdit ? (
                  <Button size="sm" className="mobile:h-11" data-action="edit" aria-label={`Sửa kết quả lần ${latest.round_no}`} disabled={busy} onClick={onEdit}>
                    <Pencil className="size-3.5" aria-hidden />
                    Sửa kết quả
                  </Button>
                ) : null}
                {onRecall ? (
                  <Button size="sm" className="mobile:h-11" data-action="recall" aria-label={`Rút kết quả lần ${latest.round_no} về làm`} disabled={busy} onClick={onRecall}>
                    <Undo2 className="size-3.5" aria-hidden />
                    Rút kết quả về làm
                  </Button>
                ) : null}
              </span>
            ) : null}
          </div>
          <DecisionLine round={latest} nameOf={nameOf} />
          {latest.decision ? null : <RoundBefore round={latest} />}
          <RoundBody data={data} round={latest} latest review={review} onPinned={onPinned} />
          {compare ? <ReferenceCompare references={referencePictures(data)} round={latest} /> : null}
        </li>
        {older.map((round) => (
          <li key={round.round_no}>
            <details className="group rounded-card border border-line">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-card px-2.5 py-2 hover:bg-selected focus-visible:outline focus-visible:outline-2 focus-visible:outline-fg [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 shrink-0 text-muted group-open:rotate-90 transition-transform duration-150" aria-hidden />
                <RoundHead round={round} task={data.task} latest={false} nameOf={nameOf} />
              </summary>
              <div className="flex flex-col gap-1.5 px-2.5 pb-2.5 animate-fade-in">
                <DecisionLine round={round} nameOf={nameOf} />
                <RoundBody data={data} round={round} latest={false} onPinned={onPinned} />
              </div>
            </details>
          </li>
        ))}
      </ol>
    </Block>
  )
}

export function ResultBlock({ data, onEdit }: { data: SheetData; onEdit: (key: EditKey) => EditOpen | undefined }) {
  const { task } = data
  const edit = onEdit('annotate')
  const { allowed, reason } = data.actions.annotate
  // Refused for the state on a done task only when its review is someone else's to write: the reason is the server's.
  const lock = allowed ? null : reason
  const field = (verb: string, value: ReactNode) => (
    <Editable verb={verb} onEdit={edit} lock={lock}>
      {value}
    </Editable>
  )
  return (
    <Block title="Đánh giá" aside={lock && lock !== NO_RIGHT ? <LockLine reason={lock} /> : null}>
      <FieldRow label="Có Sales">{field('Sửa Có Sales', task.has_sales ? 'Có' : 'Không')}</FieldRow>
      <FieldRow label="Đăng Amazon">{field('Sửa Đăng Amazon', task.amazon_listing ? AMAZON_LISTING_LABEL[task.amazon_listing] : '—')}</FieldRow>
      <FieldRow label="Mức sáng tạo">{field('Sửa mức sáng tạo', task.creative_ratio ? CREATIVE_RATIO_LABEL[task.creative_ratio] : '—')}</FieldRow>
      {task.work_type === 'video' ? (
        <FieldRow label="Đánh giá video">{field('Sửa đánh giá video', task.video_review ? VIDEO_REVIEW_LABEL[task.video_review] : '—')}</FieldRow>
      ) : null}
    </Block>
  )
}

export function RelatedBlock({ data, onOpenTask }: { data: SheetData; onOpenTask: (name: string) => void }) {
  const groups: [string, DesignTaskLink[]][] = [
    ['Task gốc', data.related.parent],
    [`Task sửa thêm (${data.related.revisions.length})`, data.related.revisions],
    [`SKU cùng mã thiết kế (${data.related.siblings.length})`, data.related.siblings],
    ['Thay cho', data.related.replaces],
  ]
  const filled = groups.filter(([, links]) => links.length)
  if (!filled.length) return null
  return (
    <Block title="Liên quan">
      {filled.map(([label, links]) => (
        <FieldRow key={label} label={label}>
          <span className="flex flex-wrap gap-1.5">
            {links.map((link) => (
              <Button key={link.name} size="sm" variant="ghost" className="font-mono mobile:h-11" onClick={() => onOpenTask(link.name)}>
                {skuLabel(link.sku)} · {DESIGN_STATUS_LABEL[link.status]}
              </Button>
            ))}
          </span>
        </FieldRow>
      ))}
    </Block>
  )
}
