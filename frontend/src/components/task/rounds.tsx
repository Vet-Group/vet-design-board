import type { ReactNode } from 'react'
import { Button, FieldRow } from '@vet/ui'
import { AMAZON_LISTING_LABEL, CREATIVE_RATIO_LABEL, DESIGN_STATUS_LABEL, skuLabel, VIDEO_REVIEW_LABEL } from '../../lib/design-board-api'
import type { DesignTaskLink, DesignTaskSheet as SheetData } from '../../types/design-board'
import { NO_RIGHT, type EditKey, type EditOpen } from './actions'
import { Block, Editable, LockLine } from './brief'

export type Round = SheetData['rounds'][number]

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
              <Button key={link.name} size="sm" variant="ghost" className="font-mono mobile:h-auto mobile:min-h-11 mobile:whitespace-normal mobile:text-left [overflow-wrap:anywhere]" onClick={() => onOpenTask(link.name)}>
                {skuLabel(link.sku)} · {DESIGN_STATUS_LABEL[link.status]}
              </Button>
            ))}
          </span>
        </FieldRow>
      ))}
    </Block>
  )
}
