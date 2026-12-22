import { lazy, Suspense, useState } from 'react'
import { FileText } from 'lucide-react'
import { CHECKER, cn, fileLabel } from '@vet/ui'
import { fileName, videoType, type Picture } from '../design-round-images'
import { PICTURE } from '../design-task-lark-files'

const DesignLightbox = lazy(() => import('../design-lightbox'))

/** The box of the frame. Its height is the same whatever it holds: another version never moves what is under it. */
export const FRAME_BOX = 'h-[348px] min-w-0 rounded-control border border-divider bg-app p-3 mobile:h-[264px]'

/** One of the things the frame may show: the references, a version, or the files picked but not sent. */
export interface Source {
  key: string
  label: string
  /** When it was sent, or that it was not. */
  said?: string
  pictures: Picture[]
}

/** A file the browser draws, by its name; the pictures of a brief and of an item may have none. */
export const isDrawn = (picture: Picture): boolean => !videoType(picture.url) && (picture.name === undefined || PICTURE.test(picture.name))

/** The small pictures under the frame, to go from one to another. */
export function PictureStrip({ pictures, at, onAt, label }: { pictures: Picture[]; at: number; onAt: (at: number) => void; label: string }) {
  if (pictures.length < 2) return null
  return (
    <div role="group" aria-label={label} className="flex min-h-12 gap-2 overflow-x-auto">
      {pictures.map((entry, index) => (
        <button
          key={entry.url}
          type="button"
          aria-label={entry.label}
          aria-pressed={index === at}
          onClick={() => onAt(index)}
          className={cn('grid size-12 shrink-0 place-items-center overflow-hidden rounded-[6px] border-2 bg-app p-0 text-[11px] text-muted', index === at ? 'border-ink' : 'border-line hover:border-line-strong')}
        >
          {!isDrawn(entry) ? index + 1 : <img src={entry.preview ?? entry.url} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />}
        </button>
      ))}
    </div>
  )
}

/** "So sánh": two of them side by side in the frame, the older on the left, each at its own shape in the same room. */
export function CompareStage({ before, after }: { before: Source; after: Source }) {
  const [at, setAt] = useState(0)
  const [large, setLarge] = useState<number | null>(null)
  const longer = after.pictures.length >= before.pictures.length ? after : before
  const shown = Math.max(0, Math.min(at, longer.pictures.length - 1))
  const sides = [before, after].map((source) => ({ source, picture: source.pictures[shown] }))
  const drawn = sides.flatMap(({ picture }) => (picture && isDrawn(picture) ? [picture] : []))
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div role="group" aria-label={`So sánh ${before.label} và ${after.label}`} className={cn(FRAME_BOX, 'grid grid-cols-2 items-center gap-3')}>
        {sides.map(({ source, picture }) => (
          <figure key={source.key} className="m-0 flex min-w-0 flex-col items-center gap-1.5">
            {!picture ? (
              <span className="text-center text-[13px] text-muted">{source.pictures.length ? 'Không có ảnh này.' : 'Bản này không có ảnh.'}</span>
            ) : drawn.includes(picture) ? (
              <button type="button" aria-label={`Xem lớn: ${picture.label}`} title="Bấm để xem lớn" onClick={() => setLarge(drawn.indexOf(picture))} className="relative block max-w-full cursor-zoom-in border-0 bg-transparent p-0">
                <img src={picture.url} alt={picture.label} referrerPolicy="no-referrer" className={cn('block max-h-[234px] max-w-full rounded-[8px] border border-line mobile:max-h-[168px]', CHECKER)} />
                {(picture.pins ?? []).map((pin) => (
                  <span
                    key={pin.n}
                    style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
                    className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-surface bg-accent text-[12px] font-semibold text-on-accent"
                  >
                    <span aria-hidden>{pin.n}</span>
                    <span className="sr-only">{`Ghim ${pin.n}: ${pin.note}`}</span>
                  </span>
                ))}
              </button>
            ) : (
              <span className="flex max-w-full flex-col items-center gap-2 text-center text-[13px]">
                <FileText className="size-8 text-muted" aria-hidden />
                <span className="max-w-full truncate">{fileLabel(picture.name ?? fileName(picture.url)).short}</span>
              </span>
            )}
            <figcaption className="max-w-full text-center text-[12.5px] leading-[18px]">
              <span className="block truncate">
                <b className="font-semibold">{source.label}</b>
                {source.said ? <span className="text-muted">, {source.said}</span> : null}
              </span>
              {/* Always a line, so the two captions end level. */}
              <span className="block min-h-[18px] text-muted">{picture?.size ?? ''}</span>
            </figcaption>
          </figure>
        ))}
      </div>
      <PictureStrip pictures={longer.pictures} at={shown} onAt={setAt} label="Ảnh đang so sánh" />
      {large === null ? null : (
        <Suspense fallback={null}>
          <DesignLightbox pictures={drawn} index={large} onClose={() => setLarge(null)} />
        </Suspense>
      )}
    </div>
  )
}
