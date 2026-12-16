import { useId, useState } from 'react'
import { Button } from '@vet/ui'
import { fileName, Pictures, roundPictures, type Picture } from './design-round-images'
import { lastEditDiff } from '../lib/design-round-edit'
import type { DesignTaskRound } from '../types/design-board'

/** The images of the round, each one its latest edit added marked "Mới". */
export function editedPictures(round: DesignTaskRound): Picture[] {
  const added = new Set(lastEditDiff(round)?.added ?? [])
  return roundPictures(round).map((picture) => (added.has(picture.url) ? { ...picture, mark: 'added' } : picture))
}

/**
 * "Xem bản trước khi sửa" on a round its designer edited: the images (and the links, when they changed) the round held
 * just before its latest edit, each one that edit took out greyed as "Đã gỡ". Nothing for a round never edited, or
 * edited before the server kept the lists.
 */
export function RoundBefore({ round }: { round: DesignTaskRound }) {
  const [open, setOpen] = useState(false)
  const panel = useId()
  const diff = lastEditDiff(round)
  if (!diff) return null
  const removed = new Set(diff.removed)
  const pictures: Picture[] = diff.previous.map((url, index) => ({
    url,
    label: `Lần ${round.round_no} trước khi sửa · ảnh ${index + 1}`,
    name: fileName(url),
    ...(round.thumbs?.[url] ? { preview: round.thumbs[url] } : {}),
    ...(removed.has(url) ? { mark: 'removed' as const } : {}),
  }))
  return (
    <>
      <Button size="sm" className="self-start mobile:h-11" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        Xem bản trước khi sửa
      </Button>
      {open ? (
        <section id={panel} aria-label="Bản trước khi sửa" className="flex flex-col gap-2 rounded-card border border-dashed border-line p-2.5 motion-safe:animate-fade-in">
          {diff.linksChanged ? <p className="m-0 whitespace-pre-wrap break-all text-[12.5px] text-muted">{diff.previousLinks || 'Không có link'}</p> : null}
          {pictures.length ? <Pictures size="medium" pictures={pictures} /> : <p className="m-0 text-[12.5px] text-muted">Không có ảnh.</p>}
        </section>
      ) : null}
    </>
  )
}
