import { useState } from 'react'
import { Button, cn, CHECKER } from '@vet/ui'
import { COMPARE_MODES, CompareModes, Pictures, roundPictures, StackedView, type CompareMode, type Picture } from './design-round-images'
import { PICTURE } from './design-task-lark-files'
import type { DesignTaskRound, DesignTaskSheet } from '../types/design-board'

/** The Lark columns that hold what the designer works from; never "Ảnh khách" (`lark_customer_photo`). */
const LARK_REFERENCES = ['lark_reference', 'lark_original']
const CUSTOMER_PHOTO = 'lark_customer_photo'
// A Lark copy is named by the digest of its bytes plus its Lark extension, so the same photo may be ".jpg" in one column
// and ".jpeg" in another: files are matched without the extension, as the server does for covers (`task_cover.py`).
const stem = (url: string): string => url.replace(/\.[^./]+$/, '')

/** Reference images and results are not two versions of one picture, so their difference says nothing. */
const MODES = COMPARE_MODES.filter((entry) => entry.key !== 'diff')

/**
 * The images a result is compared with: those of the brief, then the Lark reference and original images of a legacy
 * task, named as the sheet names them. A file that is also the customer's photo is never one of them.
 */
export function referencePictures({ reference_files, lark_files }: Pick<DesignTaskSheet, 'reference_files' | 'lark_files'>): Picture[] {
  const customer = new Set(lark_files.filter((group) => group.field === CUSTOMER_PHOTO).flatMap((group) => group.files.map((file) => stem(file.url))))
  // Numbered by name, so the Lark "Ảnh tham khảo" go on after those of the brief.
  const counts = new Map<string, number>()
  const named = (url: string, name: string): Picture => {
    const n = (counts.get(name) ?? 0) + 1
    counts.set(name, n)
    return { url, label: `${name} ${n}` }
  }
  const lark = lark_files.filter((group) => LARK_REFERENCES.includes(group.field)).flatMap((group) => group.files.filter((file) => PICTURE.test(file.name)).map((file) => ({ url: file.url, name: group.label })))
  return [...reference_files.map((url) => ({ url, name: 'Ảnh tham khảo' })), ...lark].filter((entry) => !customer.has(stem(entry.url))).map((entry) => named(entry.url, entry.name))
}

/**
 * "So sánh với ảnh tham khảo": a reference image on the left, a result image of the round on the right, each picked
 * from its thumbnails, side by side or in one frame as rounds are compared. Nothing without an image on both sides.
 */
export function ReferenceCompare({ references, round }: { references: Picture[]; round: DesignTaskRound }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<CompareMode>('side')
  const [at, setAt] = useState(50)
  const [chosen, setChosen] = useState([0, 0])
  // Pictures only: a video, or the PDF print file of an order task, is no image to lay over another.
  const results = roundPictures(round).filter((picture) => PICTURE.test(picture.name ?? picture.url))
  if (!references.length || !results.length) return null
  // The round may lose images while the view is open ("Sửa kết quả").
  const pair = [references[Math.min(chosen[0]!, references.length - 1)]!, results[Math.min(chosen[1]!, results.length - 1)]!]
  return (
    <>
      <Button size="sm" className="self-start mobile:h-11" aria-pressed={open} onClick={() => setOpen(!open)}>
        So sánh với ảnh tham khảo
      </Button>
      {open ? (
        <section aria-label="So sánh với ảnh tham khảo" className="flex flex-col gap-3">
          <CompareModes modes={MODES} mode={mode} onMode={setMode} />
          <div className="grid grid-cols-2 gap-3">
            {[references, results].map((pictures, side) => (
              <div key={side} className="flex min-w-0 flex-col gap-2">
                <ThumbPicker
                  label={side === 0 ? 'Ảnh tham khảo' : 'Ảnh kết quả'}
                  pictures={pictures}
                  chosen={pair[side]!}
                  onChoose={(index) => setChosen((now) => now.map((entry, at) => (at === side ? index : entry)))}
                />
                {mode === 'side' ? <Pictures key={pair[side]!.url} pictures={[pair[side]!]} size="large" /> : null}
              </div>
            ))}
          </div>
          {mode === 'side' ? null : <StackedView before={pair[0]} after={pair[1]} mode={mode} at={at} onAt={setAt} rightName="ảnh kết quả" />}
        </section>
      ) : null}
    </>
  )
}

/** The images of one side as thumbnails, the one compared pressed; its name alone when there is only one. */
function ThumbPicker({ label, pictures, chosen, onChoose }: { label: string; pictures: Picture[]; chosen: Picture; onChoose: (index: number) => void }) {
  if (pictures.length < 2) return <span className="truncate text-[12.5px] text-muted">{chosen.label}</span>
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {pictures.map((picture, index) => (
        <button
          key={picture.url + index}
          type="button"
          aria-label={picture.label}
          title={picture.label}
          aria-pressed={picture === chosen}
          onClick={() => onChoose(index)}
          className={cn(
            'size-12 overflow-hidden rounded-[8px] border p-0 mobile:size-11',
            CHECKER,
            picture === chosen ? 'border-2 border-fg' : 'border-line hover:border-line-strong',
          )}
        >
          <img src={picture.preview ?? picture.url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
        </button>
      ))}
    </div>
  )
}
