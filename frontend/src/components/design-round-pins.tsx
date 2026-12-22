import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { roundPictures } from './design-round-images'
import { PICTURE } from './design-task-lark-files'
import { Badge, CHECKER, ErrorNotice, Button, Textarea, cn, type UiError, formatServerDatetime } from '@vet/ui'
import { useAddDesignPin, useRemoveDesignPin } from '../lib/design-board-api'
import type { DesignPin, DesignTaskRound } from '../types/design-board'

const MAX_NOTE = 500
const STEP = 0.02
const NUMBER = 'flex size-5 flex-none items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-on-accent'
const MARKER = 'absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-surface text-[12px] font-semibold shadow'

interface Draft {
  url: string
  x: number
  y: number
  /** The note box is open; before that the arrow keys move the pin. */
  writing: boolean
}

/** A place on the image from 0 to 1, to the 4 places the server keeps (repeated arrow steps add float noise). */
const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000

/** The id of the line of a pin, which its number on the picture goes to. */
export const pinItemId = (round: DesignTaskRound, pin: DesignPin): string => `pin-${round.round_no}-${pin.name}`

/**
 * One picture of the round in a frame of a fixed height, as the task page shows it (`RoundPins` elsewhere lists every
 * picture that holds a pin). `listed`: the page lists the pins of this round itself, under the same ids.
 */
export interface PinStage {
  url: string
  frame: string
  image: string
  caption: ReactNode
  listed: boolean
  onOpen: () => void
  active: string | null
  setActive: (name: string | null) => void
}

/**
 * The pins of one round: numbered points on its images and the list of their notes, which a screen reader reads in
 * place of the points. While the round waits for a decision, a reviewer turns "Ghim ý kiến" on, clicks a point of an
 * image (or presses Enter on it for its middle, then moves the pin with the arrow keys) and writes the note. A pin's
 * number is its place among the round's pins, the same in the large view. Nothing when there is no pin and no right.
 */
export function RoundPins({ task, round, canPin, onChanged, stage }: { task: string; round: DesignTaskRound; canPin: boolean; onChanged: (message: string) => void; stage?: PinStage }) {
  const [pinning, setPinning] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [note, setNote] = useState('')
  const [ownActive, setOwnActive] = useState<string | null>(null)
  const { active, setActive } = stage ?? { active: ownActive, setActive: setOwnActive }
  const [failure, setFailure] = useState<UiError | null>(null)
  const add = useAddDesignPin()
  const remove = useRemoveDesignPin()
  const pins = round.pins ?? []
  if (!pins.length && !canPin && !stage) return null
  // Pinning ends when the right does (another reviewer decided the round and the sheet came back without it).
  const on = pinning && canPin
  const open = on ? draft : null

  const pictures = pinnable(round)
  const many = pictures.length > 1
  const shown = stage ? pictures.filter((picture) => picture.url === stage.url) : on ? pictures : pictures.filter((picture) => pins.some((pin) => pin.file_url === picture.url))
  const itemId = (pin: DesignPin) => pinItemId(round, pin)
  const placeOf = pinPlace(round)

  const run = async (work: () => Promise<unknown>, message: string) => {
    setFailure(null)
    try {
      await work()
      onChanged(message)
      return true
    } catch (error) {
      setFailure(error as UiError)
      return false
    }
  }
  const toggleId = `pin-toggle-${round.round_no}`
  const save = async () => {
    if (!draft) return
    const n = pins.length + 1
    const added = await run(
      () => add.run({ task, round_no: round.round_no, file_url: draft.url, x: draft.x, y: draft.y, note: note.trim() }),
      `Đã thêm ghim ${n}`,
    )
    if (added) {
      setDraft(null)
      setNote('')
    }
  }
  const cancel = () => {
    setDraft(null)
    setNote('')
  }

  const head = (
      <div className="flex flex-wrap items-center gap-2">
        {stage ? null : <h4 className="m-0 text-[13px] font-medium">Ghim trên ảnh ({pins.length})</h4>}
        {canPin ? (
          <Button
            id={toggleId}
            size="sm"
            className="mobile:h-11"
            aria-pressed={on}
            onClick={() => {
              setPinning(!on)
              cancel()
            }}
          >
            Ghim ý kiến
          </Button>
        ) : null}
      </div>
  )
  return (
    <div className="flex flex-col gap-2">
      {stage ? null : head}
      {failure ? <ErrorNotice error={failure} /> : null}
      {on && !pictures.length ? <p className="m-0 text-[12.5px] text-muted">Lần này không có ảnh để ghim.</p> : null}
      {shown.map((picture) => (
        <PinnedImage
          key={picture.url}
          url={picture.url}
          alt={picture.label}
          pins={pins.map((pin, index) => ({ pin, n: index + 1 })).filter(({ pin }) => pin.file_url === picture.url)}
          pinning={on}
          draft={open?.url === picture.url ? open : null}
          nextNumber={pins.length + 1}
          active={active}
          setActive={setActive}
          itemId={itemId}
          stage={stage}
          onDraft={(next) => setDraft({ url: picture.url, ...next })}
          onCancel={cancel}
        >
          {open?.url === picture.url && open.writing ? (
            <form
              data-pin-composer
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void save()
              }}
            >
              <label className="flex flex-col gap-1 text-[13px] font-medium">
                {`Ghi chú ghim ${pins.length + 1}${many ? ` · ảnh ${picture.k}` : ''}`}
                <Textarea
                  autoFocus
                  maxLength={MAX_NOTE}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="mobile:h-11" variant="primary" disabled={note.trim() === '' || add.busy}>
                  Lưu ghim
                </Button>
                <Button size="sm" className="mobile:h-11" onClick={cancel} disabled={add.busy}>
                  Huỷ
                </Button>
              </div>
            </form>
          ) : null}
        </PinnedImage>
      ))}
      {stage && canPin ? head : null}
      {pins.length && !stage?.listed ? (
        <ol aria-label={`Ghim lần ${round.round_no}`} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {pins.map((pin, index) => (
            <li
              key={pin.name}
              id={itemId(pin)}
              tabIndex={-1}
              onFocus={() => setActive(pin.name)}
              onBlur={() => setActive(null)}
              onMouseEnter={() => setActive(pin.name)}
              onMouseLeave={() => setActive(null)}
              className={cn('flex gap-2 rounded-control p-1.5 text-[13px]', active === pin.name && 'bg-selected')}
            >
              <span aria-hidden className={NUMBER}>
                {index + 1}
              </span>
              <span className="sr-only">{`Ghim ${index + 1}: `}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                {placeOf(pin) ? <span className="text-[12px] text-muted">{placeOf(pin)}</span> : null}
                <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{pin.note}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
                  {pin.author_name || pin.author} · {formatServerDatetime(pin.creation)}
                  {pin.resolved_at ? <Badge tone="success">Đã sửa</Badge> : null}
                </span>
              </div>
              {pin.mine && canPin ? (
                <Button
                  size="sm"
                  className="mobile:h-11"
                  variant="ghost"
                  disabled={remove.busy}
                  onClick={async () => {
                    // The button goes with its pin: the focus goes back to the toggle, not to the page.
                    if (await run(() => remove.run({ task, pin: pin.name }), 'Đã xoá ghim')) document.getElementById(toggleId)?.focus()
                  }}
                >
                  Xoá ghim
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}

/** The latest round before round `before` that has pins: the one whose notes the next hand-in answers. */
/** The images of `round` that take pins, each with its number among the round's files (the number the large view shows). */
function pinnable(round: DesignTaskRound) {
  return roundPictures(round)
    .map((picture, index) => ({ ...picture, k: index + 1 }))
    .filter((picture) => PICTURE.test(picture.url))
}

/**
 * Where a pin of `round` is, for its line: "ảnh k" when the round has several images, "Ảnh đã gỡ" when the designer took
 * its image out of the round ("Sửa kết quả"; the pin stays), nothing for the one image of the round.
 */
export function pinPlace(round: DesignTaskRound): (pin: DesignPin) => string | null {
  const pictures = pinnable(round)
  return (pin) => {
    const k = pictures.find((picture) => picture.url === pin.file_url)?.k
    return k === undefined ? 'Ảnh đã gỡ' : pictures.length > 1 ? `ảnh ${k}` : null
  }
}

export function pinnedRound(rounds: readonly DesignTaskRound[], before: number): DesignTaskRound | undefined {
  return rounds.filter((round) => round.round_no < before && round.pins?.length).at(-1)
}

/**
 * The pins of `round` as a checklist for the reviewer of the round that answers them: each note with "Đã sửa" when the
 * designer ticked it handing the new round in, "Chưa sửa" otherwise, and how many are fixed.
 */
export function FixedChecklist({ round }: { round: DesignTaskRound }) {
  const pins = round.pins ?? []
  const fixed = pins.filter((pin) => pin.resolved_at).length
  const placeOf = pinPlace(round)
  return (
    <section aria-label={`Ý góp ý lần ${round.round_no}`} className="flex flex-col gap-1.5">
      <h4 className="m-0 text-[13px] font-medium tabular-nums">
        Ý góp ý lần {round.round_no}: đã sửa {fixed}/{pins.length}
      </h4>
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {pins.map((pin, index) => (
          <li key={pin.name} className="flex items-start gap-2 text-[13px]">
            <span aria-hidden className={NUMBER}>
              {index + 1}
            </span>
            <span className="sr-only">{`Ghim ${index + 1}: `}</span>
            <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {placeOf(pin) ? <><span className="text-muted">{`${placeOf(pin)} ·`}</span>{' '}</> : null}
              {pin.note}
            </span>
            {pin.resolved_at ? <Badge tone="success">Đã sửa</Badge> : <Badge tone="warn">Chưa sửa</Badge>}
          </li>
        ))}
      </ol>
    </section>
  )
}

function PinnedImage({
  url,
  alt,
  pins,
  pinning,
  draft,
  nextNumber,
  active,
  setActive,
  itemId,
  stage,
  onDraft,
  onCancel,
  children,
}: {
  url: string
  alt: string
  pins: { pin: DesignPin; n: number }[]
  pinning: boolean
  draft: Draft | null
  nextNumber: number
  active: string | null
  setActive: (name: string | null) => void
  itemId: (pin: DesignPin) => string
  stage?: PinStage
  onDraft: (draft: Omit<Draft, 'url'>) => void
  onCancel: () => void
  children: ReactNode
}) {
  const image = useRef<HTMLImageElement>(null)
  const imageButton = useRef<HTMLButtonElement>(null)
  const draftMarker = useRef<HTMLButtonElement>(null)
  // Saving or dropping the new pin takes its note box (and the focus in it) away: the focus goes back to the image.
  const hadDraft = useRef(false)
  useEffect(() => {
    if (hadDraft.current && !draft && document.activeElement === document.body) imageButton.current?.focus()
    hadDraft.current = draft !== null
  }, [draft])
  const place = (event: MouseEvent<HTMLButtonElement>) => {
    // A key press clicks with `detail` 0: the pin starts in the middle and the arrow keys move it.
    if (event.detail === 0 || !image.current) {
      onDraft({ x: 0.5, y: 0.5, writing: false })
      requestAnimationFrame(() => draftMarker.current?.focus())
      return
    }
    const rect = image.current.getBoundingClientRect()
    onDraft({ x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height), writing: true })
  }
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!draft) return
    const by: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }
    const delta = by[event.key]
    if (delta) {
      event.preventDefault()
      onDraft({ ...draft, x: clamp(draft.x + delta[0]), y: clamp(draft.y + delta[1]) })
    }
  }
  const picture = <img ref={image} src={url} alt={alt} referrerPolicy="no-referrer" className={cn('block max-w-full', stage ? cn('rounded-[8px] border border-line', CHECKER, stage.image) : 'max-h-[60vh]')} />
  return (
    // Escape in the new pin or its note drops the pin only; the sheet's Escape skips `data-pin-composer`.
    <div
      className="flex flex-col gap-2"
      data-pin-composer={draft ? '' : undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && draft) {
          onCancel()
          imageButton.current?.focus()
        }
      }}
    >
      <Framed stage={stage}>
      <div className={cn('relative inline-block max-w-full', stage ? null : 'self-start')}>
        {pinning ? (
          <button ref={imageButton} type="button" aria-label="Bấm vào ảnh để ghim, Enter để ghim ở giữa" onClick={place} className="block cursor-crosshair border-0 bg-transparent p-0">
            {picture}
          </button>
        ) : stage ? (
          <button type="button" aria-label={`Xem lớn: ${alt}`} title="Bấm để xem lớn" onClick={stage.onOpen} className="block cursor-zoom-in border-0 bg-transparent p-0">
            {picture}
          </button>
        ) : (
          picture
        )}
        {pins.map(({ pin, n }) => (
          <button
            key={pin.name}
            type="button"
            aria-label={`Ghim ${n}: ${pin.note}`}
            style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
            onClick={() => document.getElementById(itemId(pin))?.focus()}
            onMouseEnter={() => setActive(pin.name)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(pin.name)}
            onBlur={() => setActive(null)}
            className={cn(MARKER, active === pin.name ? 'scale-125 bg-ink text-on-ink' : 'bg-accent text-on-accent')}
          >
            {n}
          </button>
        ))}
        {draft ? (
          <button
            ref={draftMarker}
            type="button"
            aria-label={`Ghim ${nextNumber} mới: phím mũi tên để dời, Enter để ghi chú`}
            style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}
            onKeyDown={move}
            onClick={() => onDraft({ ...draft, writing: true })}
            className={cn(MARKER, 'bg-ink text-on-ink ring-2 ring-accent')}
          >
            {nextNumber}
          </button>
        ) : null}
      </div>
      </Framed>
      {children}
    </div>
  )
}

function Framed({ stage, children }: { stage?: PinStage; children: ReactNode }) {
  return stage ? (
    <div className={stage.frame}>
      {children}
      {stage.caption}
    </div>
  ) : (
    <>{children}</>
  )
}
