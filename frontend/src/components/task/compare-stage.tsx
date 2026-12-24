import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { FileText, ZoomIn } from 'lucide-react'
import { CHECKER, cn, fileLabel } from '@vet/ui'
import type { DesignPin } from '../../types/design-board'
import { fileName, videoType, type Picture } from '../design-round-images'
import { PICTURE } from '../design-task-lark-files'
import type { Round } from './rounds'

/** The frame of a picture. Its height is the same whatever it holds, so another version never moves what is under it. */
export const FRAME = 'relative grid h-(--frame-h) min-w-0 place-items-center overflow-hidden rounded-[10px] border border-line bg-app'
/** The height of the two frames side by side, and of the one where they overlap, which has its slider under it. */
export const SIDE_HEIGHT = '[--frame-h:clamp(320px,calc(100dvh-510px),620px)] mobile:[--frame-h:330px]'
const OVER_HEIGHT = '[--frame-h:clamp(320px,calc(100dvh-550px),620px)] mobile:[--frame-h:360px]'
/** Room for a picture in the frame: its height less the two edges. */
const ROOM = 'max-h-[calc(var(--frame-h)-2px)] max-w-full'

/** One of the things a side may show: a picture of the item, of the customer, of the request, a version, or the files picked but not sent. */
export interface Source {
  key: string
  label: string
  /** When it was sent, or whose decision it had. */
  note: string
  pictures: Picture[]
  round?: Round
}

/** A file the browser draws, by its name; the pictures of a brief and of an item may have none. */
export const isDrawn = (picture: Picture): boolean => !videoType(picture.url) && (picture.name === undefined || PICTURE.test(picture.name))

/** A pin of a round as it stands on its picture, numbered by its place among the pins of the round. */
export interface PinMark {
  pin: DesignPin
  n: number
  /** Marked as fixed on this page and not sent yet; without it the pin says so itself. */
  fixed?: boolean
}
const isFixed = ({ pin, fixed }: PinMark) => fixed ?? Boolean(pin.resolved_at)
export const pinMarks = (round: Round | undefined, picture: Picture | undefined, fixed?: readonly string[]): PinMark[] =>
  (round?.pins ?? []).map((pin, index) => ({ pin, n: index + 1, ...(fixed ? { fixed: fixed.includes(pin.name) } : {}) })).filter(({ pin }) => pin.file_url === picture?.url)

/** The look of a pin's number: a drop whose corner points at the spot. */
export const PIN_NUMBER = 'grid size-[26px] shrink-0 place-items-center rounded-[50%_50%_50%_3px] border-2 text-[13px] font-semibold shadow-raised'
export const pinTone = (fixed: boolean) => (fixed ? 'border-surface bg-success text-surface' : 'border-on-accent bg-accent text-on-accent')

/** The numbers on a picture. Pressing one draws the picture up close at it, as pressing its line does. */
function Pins({ marks, active, onPin }: { marks: readonly PinMark[]; active: string | null; onPin: (mark: PinMark) => void }) {
  return marks.map((mark) => {
    const { pin, n } = mark
    return (
    <button
      key={pin.name}
      type="button"
      aria-label={`Ghim ${n}: ${pin.note}`}
      style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
      aria-pressed={active === pin.name}
      onClick={() => onPin(mark)}
      // The spot is a dot, and the number stands above and to the right of it, so it never covers what it is about. Up close
      // (`--near` on the picture) it grows less than the picture does.
      className="absolute size-0 [transform:scale(var(--near,1))] border-0 bg-transparent p-0 before:absolute before:-left-1.5 before:-top-9 before:size-11 focus-visible:outline-none [&:focus-visible>span]:outline-2 [&:focus-visible>span]:outline-offset-2 [&:focus-visible>span]:outline-ring"
    >
      <span aria-hidden className={cn('absolute -left-1 -top-1 size-2 rounded-full border', pinTone(isFixed(mark)))} />
      <span
        aria-hidden
        className={cn(PIN_NUMBER, 'absolute -top-7 left-0.5 origin-bottom-left transition-transform hover:scale-115 motion-reduce:transition-none', pinTone(isFixed(mark)))}
      >
        {n}
      </span>
    </button>
    )
  })
}

/** How many times larger a picture is drawn up close. */
const NEAR = 2.3

/**
 * One picture as large as the frame lets it be, in a box of its own shape: what stands on it (`children`) is placed in
 * parts of the picture, not of the frame.
 */
export function Drawn({ picture, at, children }: { picture: Picture; /** The spot to draw up close at. */ at?: Pick<DesignPin, 'x' | 'y'>; children?: ReactNode }) {
  const [shape, setShape] = useState<number | null>(null)
  return (
    <span
      className="relative block origin-top-left transition-transform duration-300 ease-[cubic-bezier(.2,.7,.2,1)] motion-reduce:transition-none"
      style={{
        ...(shape ? { width: `min(100%, calc((var(--frame-h) - 2px) * ${shape}))`, aspectRatio: shape } : {}),
        // Drawn larger around the spot, which stays where it is.
        ...(at ? ({ transform: `translate(${(1 - NEAR) * at.x * 100}%, ${(1 - NEAR) * at.y * 100}%) scale(${NEAR})`, '--near': 0.5 } as CSSProperties) : {}),
      }}
    >
      <img
        src={picture.url}
        alt={picture.label}
        referrerPolicy="no-referrer"
        draggable={false}
        onLoad={({ currentTarget: image }) => (image.naturalWidth && image.naturalHeight ? setShape(image.naturalWidth / image.naturalHeight) : undefined)}
        className={cn('block', shape ? cn('size-full', CHECKER) : ROOM)}
      />
      {children}
    </span>
  )
}

/** The small pictures under a frame, to go from one to another. */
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

/** One side of the comparison: its picture with its pins, a video to play, or the name of a file no browser draws. */
export function SideFrame({
  source,
  picture,
  marks,
  active,
  onPin,
  onLarge,
}: {
  source: Source
  picture: Picture | undefined
  marks: readonly PinMark[]
  /** The pin the picture is drawn up close at. */
  active: string | null
  onPin: (mark: PinMark) => void
  onLarge: () => void
}) {
  const video = picture && videoType(picture.url)
  const at = marks.find(({ pin }) => pin.name === active)?.pin
  const near = at !== undefined
  const frame = useRef<HTMLDivElement>(null)
  // On a phone the line that was pressed stands far under the picture it is about.
  useEffect(() => {
    if (near) frame.current?.scrollIntoView?.({ block: 'nearest' })
  }, [near])
  return (
    <div ref={frame} className={cn(FRAME, 'scroll-mb-24 scroll-mt-20')}>
      {!picture ? (
        <p className="m-0 px-4 text-center text-[13.5px] text-muted">{source.round?.result_links ? 'Bản này gửi bằng link, xem bên dưới.' : 'Bản này không có ảnh.'}</p>
      ) : isDrawn(picture) ? (
        <Drawn key={picture.url} picture={picture} at={at}>
          <Pins marks={marks} active={active} onPin={onPin} />
        </Drawn>
      ) : video ? (
        <video src={picture.url} controls playsInline preload="metadata" aria-label={picture.label} className={ROOM} />
      ) : (
        <span className="flex max-w-full flex-col items-center gap-2 px-4 text-[13.5px]">
          <FileText className="size-9 text-icon" strokeWidth={1.5} aria-hidden />
          <span className="max-w-full truncate">{fileLabel(picture.name ?? fileName(picture.url)).short}</span>
        </span>
      )}
      {picture && isDrawn(picture) ? (
        <button
          type="button"
          aria-label={`Xem lớn: ${picture.label}`}
          title="Xem ảnh lớn"
          onClick={onLarge}
          className="absolute bottom-2 right-2 grid size-[34px] place-items-center rounded-control border border-line bg-surface text-fg hover:border-line-strong mobile:size-11"
        >
          <ZoomIn className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}

const ARROW = 5

/** "Chồng lên nhau": the picture before laid over the one after and cut where the slider stands. */
export function OverlayStage({ before, after, beforeNote }: { before: Picture; after: Picture; beforeNote: string }) {
  const [at, setAt] = useState(50)
  // An arrow goes far enough to see the difference; the pointer still stops anywhere.
  const onKeyDown = (event: KeyboardEvent) => {
    const by = { ArrowLeft: -ARROW, ArrowDown: -ARROW, ArrowRight: ARROW, ArrowUp: ARROW }[event.key]
    if (!by) return
    event.preventDefault()
    setAt(Math.min(100, Math.max(0, at + by)))
  }
  return (
    <div role="group" aria-label="So trước và sau" className={OVER_HEIGHT}>
      <div className={FRAME}>
        <Drawn key={after.url} picture={after} />
        <div data-testid="before-layer" className="absolute inset-0 grid place-items-center bg-app" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>
          <Drawn key={before.url} picture={before} />
        </div>
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent" style={{ left: `${at}%` }} />
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={at}
        aria-label="Kéo để so"
        aria-valuetext={`Trước ${at}%, Sau ${100 - at}%`}
        onChange={(event) => setAt(Number(event.target.value))}
        onKeyDown={onKeyDown}
        className="mt-2.5 block h-6 w-full accent-accent mobile:h-11"
      />
      <div className="flex justify-between gap-3 text-[13px] text-muted">
        <span className="min-w-0 truncate">Trước, {beforeNote}</span>
        <span className="shrink-0">Sau</span>
      </div>
    </div>
  )
}
