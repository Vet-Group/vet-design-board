import { lazy, Suspense, useState, type PointerEvent } from 'react'
import { Download } from 'lucide-react'
import { Thumb, ZoomThumb, Badge, Button, Select, cn, fileLabel, CHECKER, FIT_IMAGE } from '@vet/ui'
import { sizeText } from '../lib/file-facts'
import type { DesignFileCheck, DesignFileWarning, DesignTaskRound } from '../types/design-board'

const DesignLightbox = lazy(() => import('./design-lightbox'))

/** A file of a round the browser plays as a video, by its extension; anything else shows as a picture. */
const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }

export function videoType(url: string): string | null {
  const extension = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase()
  return (extension && VIDEO_TYPES[extension]) || null
}

/** A pin on a picture, numbered by its place among the pins of the round (`design-round-pins`). */
export interface PicturePin {
  n: number
  x: number
  y: number
  note: string
}

/**
 * What the lightbox of a round waiting for a decision offers who may decide it: "Duyệt" and "Trả sửa",
 * each only when the server allows it. Both close the lightbox first.
 */
export interface Review {
  onApprove?: () => void
  onReturn?: () => void
}

export interface Picture {
  url: string
  /** A small preview for the thumbnail; the original is still what opens and downloads. */
  preview?: string
  label: string
  /** The file's own name, under a `medium` tile. */
  name?: string
  pins?: PicturePin[]
  /** Its size in pixels, where it is known: "4.500×5.400 px". */
  size?: string
  /** On a `medium` tile: added by the round's latest edit ("Mới"), or taken out by it ("Đã gỡ", greyed). */
  mark?: 'added' | 'removed'
}

/** The name a file was uploaded with, from its URL. */
export function fileName(url: string): string {
  const last = url.split('?')[0]!.split('/').pop() || url
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

const SITE_FILE = /^\/(?:private\/)?files\//

/**
 * The attributes of a link that saves a file. A file of this site goes through `open_file` with `download=1`, which
 * tells the store to send it as an attachment: the `download` attribute alone is ignored once the link is sent on to
 * the store, so the browser opened the picture instead. A file elsewhere opens in a new tab, as before.
 */
export function downloadLink(url: string) {
  return SITE_FILE.test(url)
    ? { href: `/api/method/vet_erp.api.files.open_file?file_url=${encodeURIComponent(url)}&download=1`, download: '' }
    : { href: url, download: '', target: '_blank', rel: 'noreferrer noopener' }
}

/** The images a round sent (one URL a line), named by the round and their place, each with the round's pins on it. */
export const roundPictures = (round: DesignTaskRound): Picture[] => {
  const pins = (round.pins ?? []).map((pin, index) => ({ url: pin.file_url, n: index + 1, x: pin.x, y: pin.y, note: pin.note }))
  return (round.result_files ?? '')
    .split('\n')
    .filter(Boolean)
    .map((url, index) => {
      const on = pins.filter((pin) => pin.url === url).map(({ n, x, y, note }) => ({ n, x, y, note }))
      const preview = round.thumbs?.[url]
      // The check lists the images in the order of the round; it may not have run yet.
      const check = round.file_check?.[index]
      return { url, label: `Lần ${round.round_no} · ảnh ${index + 1}`, name: fileName(url), ...(preview ? { preview } : {}), ...(check?.width && check.height ? { size: sizeText(check.width, check.height) } : {}), ...(on.length ? { pins: on } : {}) }
    })
}

/**
 * The pictures of one round, or of the brief: pressing one opens them all in the lightbox from that one, so the arrow
 * keys move between the pictures of the same round. `small` thumbnails with their download, `medium` tiles with the
 * file's name and its download (the results of a round), or `large` tiles as wide as their column for the comparison.
 */
export function Pictures({ pictures, size = 'small', review }: { pictures: Picture[]; size?: 'small' | 'medium' | 'large'; review?: Review }) {
  const [shown, setShown] = useState<number | null>(null)
  const large = size === 'large'
  if (!pictures.length) return large ? <p className="m-0 text-[12.5px] text-muted">Lần này không có ảnh.</p> : null
  return (
    <div className={large ? 'flex flex-col gap-2' : cn('flex flex-wrap gap-2', size === 'medium' && 'gap-3 mobile:grid mobile:grid-cols-2')}>
      {pictures.map((picture, index) =>
        size === 'medium' ? (
          <MediumTile key={picture.url} picture={picture} onOpen={() => setShown(index)} />
        ) : large ? (
          <div key={picture.url} className="flex flex-col gap-1">
            <button
              type="button"
              aria-label={`Xem lớn: ${picture.label}`}
              title="Bấm để xem lớn"
              onClick={() => setShown(index)}
              className={cn('relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-[8px] border border-line p-0 hover:border-line-strong', CHECKER)}
            >
              <img src={picture.url} alt={picture.label} loading="lazy" decoding="async" referrerPolicy="no-referrer" className={FIT_IMAGE} />
            </button>
            {picture.size ? <span className="text-center text-[12.5px] text-muted">{picture.size}</span> : null}
          </div>
        ) : (
          <Thumb key={picture.url} small label={picture.label} url={picture.url} preview={picture.preview} missing="" onOpen={() => setShown(index)} />
        ),
      )}
      {shown === null ? null : (
        <Suspense fallback={null}>
          <DesignLightbox pictures={pictures} index={shown} onClose={() => setShown(null)} review={review} />
        </Suspense>
      )}
    </div>
  )
}

/** A result image about 144px wide (half the row on a phone), its file name under it and the download beside the name. */
function MediumTile({ picture, onOpen }: { picture: Picture; onOpen: () => void }) {
  const name = fileLabel(picture.name ?? picture.label)
  return (
    <figure className={cn('m-0 flex w-36 flex-none flex-col gap-1 animate-fade-in mobile:w-auto', picture.mark === 'removed' && 'opacity-60 grayscale')}>
      <ZoomThumb url={picture.url} preview={picture.preview} alt={picture.label} title={picture.label} missing="" onOpen={onOpen} className={cn('size-36 rounded-[8px] mobile:aspect-square mobile:size-auto mobile:w-full', CHECKER)} />
      <figcaption className="flex min-w-0 items-center justify-between gap-1 text-[12px] text-muted">
        {picture.mark ? <Badge tone={picture.mark === 'added' ? 'info' : 'neutral'}>{picture.mark === 'added' ? 'Mới' : 'Đã gỡ'}</Badge> : null}
        <span className="mr-auto truncate" title={name.full}>
          {name.short}
        </span>
        <a
          {...downloadLink(picture.url)}
          className="grid size-8 shrink-0 place-items-center rounded-control text-fg-2 hover:bg-selected mobile:size-11"
          aria-label={`Tải ${name.full}`}
          title={`Tải ${name.full}`}
        >
          <Download className="size-4" aria-hidden />
        </a>
      </figcaption>
    </figure>
  )
}

const WARNING_LABEL: Record<DesignFileWarning, (check: DesignFileCheck) => string> = {
  low_dpi: (check) => `DPI thấp (${check.dpi})`,
  small: (check) => `Ảnh nhỏ (${Math.min(check.width ?? 0, check.height ?? 0)} px)`,
  unreadable: () => 'Không mở được ảnh',
}

/**
 * What the server read from each result image of a round, a line each: "art.png · 4500×5400 px · 300 DPI · nền trong
 * suốt", then a chip per warning. Nothing before the check ran, nor for a round without images. `unnamed`: the name of its
 * one file already stands beside it.
 */
export function RoundFileCheck({ round, unnamed = false }: { round: DesignTaskRound; unnamed?: boolean }) {
  if (!round.file_check?.length) return null
  return (
    <ul aria-label={`Kiểm tra ảnh lần ${round.round_no}`} className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px] text-muted">
      {round.file_check.map((check, index) => (
        <li key={index} className="flex flex-wrap items-center gap-1.5">
          <span>
            {[unnamed ? '' : check.file, check.width ? `${check.width}×${check.height} px` : '', check.dpi ? `${check.dpi} DPI` : '', check.transparent ? 'nền trong suốt' : '']
              .filter(Boolean)
              .join(' · ')}
          </span>
          {check.warnings.length ? <span className="sr-only">: </span> : null}
          {check.warnings.map((code) => (
            <Badge key={code} tone="attention">
              {/* A code from a newer server than this page shows as it is. */}
              {(WARNING_LABEL as Partial<Record<string, (check: DesignFileCheck) => string>>)[code]?.(check) ?? code}
            </Badge>
          ))}
        </li>
      ))}
    </ul>
  )
}

export type CompareMode = 'side' | 'slider' | 'overlay' | 'diff'

export const COMPARE_MODES: { key: CompareMode; label: string }[] = [
  { key: 'side', label: 'Cạnh nhau' },
  { key: 'slider', label: 'Thanh trượt' },
  { key: 'overlay', label: 'Chồng ảnh' },
  { key: 'diff', label: 'Khác biệt' },
]

/**
 * Two rounds, each chosen from the rounds of the task (the two last ones to start): side by side, or one picture of
 * each in the same frame, the left round left of a divider the person drags ("Thanh trượt") or the right round laid
 * over the left one at the opacity they choose ("Chồng ảnh"), or the two subtracted, so what did not change goes black
 * ("Khác biệt"). The pins of the right round stay on its picture, except in the subtraction. The `fresh` pictures, picked
 * but not sent, are one more to choose, the last.
 */
export function RoundCompare({ rounds, fresh = [] }: { rounds: DesignTaskRound[]; fresh?: Picture[] }) {
  const sources = [...rounds.map((round) => ({ key: String(round.round_no), label: `Lần ${round.round_no}`, pictures: roundPictures(round) })), ...(fresh.length ? [{ key: 'new', label: 'File mới, chưa gửi', pictures: fresh }] : [])]
  const [chosen, setChosen] = useState(() => sources.slice(-2).map((source) => source.key))
  const [mode, setMode] = useState<CompareMode>('side')
  const [at, setAt] = useState(50)
  const [index, setIndex] = useState(0)
  const pair = chosen.map((key) => sources.find((entry) => entry.key === key) ?? sources.at(-1)!)
  // Only pictures overlap: a video of the round stays in the side by side view and the lightbox.
  const images = pair.map((source) => source.pictures.filter((picture) => !videoType(picture.url)))
  const most = Math.max(...images.map((list) => list.length))
  // Another round may have fewer pictures than the one chosen before.
  const shownAt = Math.max(0, Math.min(index, most - 1))
  return (
    <section aria-label="So sánh các lần gửi" className="flex flex-col gap-3">
      <CompareModes modes={COMPARE_MODES} mode={mode} onMode={setMode} />
      <div className="grid grid-cols-2 gap-3">
        {pair.map((source, side) => (
          <div key={side} className="flex min-w-0 flex-col gap-2">
            <Select
              aria-label={side === 0 ? 'Lần bên trái' : 'Lần bên phải'}
              value={source.key}
              onChange={(event) => setChosen((current) => current.map((entry, at) => (at === side ? event.target.value : entry)))}
            >
              {sources.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </Select>
            {mode === 'side' ? <Pictures key={source.key} pictures={source.pictures} size="large" /> : null}
          </div>
        ))}
      </div>
      {mode === 'side' ? null : (
        <>
          {most > 1 ? (
            <Select aria-label="Ảnh so sánh" value={shownAt} onChange={(event) => setIndex(Number(event.target.value))}>
              {Array.from({ length: most }, (_, at) => (
                <option key={at} value={at}>
                  Ảnh {at + 1}
                </option>
              ))}
            </Select>
          ) : null}
          <StackedView before={images[0]![shownAt]} after={images[1]![shownAt]} mode={mode} at={at} onAt={setAt} />
        </>
      )}
    </section>
  )
}

/** The buttons of the ways to compare, the one shown pressed. */
export function CompareModes({ modes, mode, onMode }: { modes: { key: CompareMode; label: string }[]; mode: CompareMode; onMode: (mode: CompareMode) => void }) {
  return (
    <div role="group" aria-label="Cách so sánh" className="flex flex-wrap gap-1">
      {modes.map((entry) => (
        <Button key={entry.key} size="sm" className="mobile:h-11" variant={mode === entry.key ? 'ink' : 'secondary'} aria-pressed={mode === entry.key} onClick={() => onMode(entry.key)}>
          {entry.label}
        </Button>
      ))}
    </div>
  )
}

/**
 * Two pictures in the same frame (`Stacked`) and the range that moves the divider or sets the opacity of the right one,
 * which `rightName` names ("lần bên phải" for rounds).
 */
export function StackedView({
  before,
  after,
  mode,
  at,
  onAt,
  rightName = 'lần bên phải',
}: {
  before?: Picture
  after?: Picture
  mode: Exclude<CompareMode, 'side'>
  at: number
  onAt: (at: number) => void
  rightName?: string
}) {
  return (
    <>
      <Stacked before={before} after={after} mode={mode} at={at} onAt={onAt} />
      {mode === 'diff' ? null : (
        <input
          type="range"
          min={0}
          max={100}
          value={at}
          aria-label={mode === 'slider' ? 'Vị trí thanh chia' : `Độ hiện của ${rightName}`}
          aria-valuetext={`${at}%`}
          onChange={(event) => onAt(Number(event.target.value))}
          className="w-full accent-accent"
        />
      )}
    </>
  )
}

/** One picture of each round in the same frame, sized by the right one: the left one clipped at `at` %, the right one at `at` % opacity, or the right one subtracted from the left (`difference`: what did not change goes black). */
function Stacked({ before, after, mode, at, onAt }: { before?: Picture; after?: Picture; mode: Exclude<CompareMode, 'side'>; at: number; onAt: (at: number) => void }) {
  if (!before || !after) return <p className="m-0 text-[12.5px] text-muted">Một trong hai lần không có ảnh này.</p>
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    if (mode !== 'slider' || event.buttons !== 1) return
    const box = event.currentTarget.getBoundingClientRect()
    if (box.width) onAt(Math.round(Math.min(100, Math.max(0, ((event.clientX - box.left) / box.width) * 100))))
  }
  // The divider keeps following a drag that leaves the frame, and a drag that ends outside it.
  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (mode === 'slider') event.currentTarget.setPointerCapture?.(event.pointerId)
    follow(event)
  }
  const right = (
    <img
      src={after.url}
      alt={after.label}
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className="relative block h-auto w-full"
      style={mode === 'overlay' ? { opacity: at / 100 } : mode === 'diff' ? { mixBlendMode: 'difference' } : undefined}
    />
  )
  const left = (
    <img
      src={before.url}
      alt={before.label}
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className="absolute inset-0 size-full object-contain"
      style={mode === 'slider' ? { clipPath: `inset(0 ${100 - at}% 0 0)` } : undefined}
    />
  )
  return (
    <div
      onPointerDown={grab}
      onPointerMove={follow}
      className={cn('relative w-full touch-pan-y select-none overflow-hidden rounded-[8px] border border-line', mode === 'diff' ? 'isolate bg-app' : CHECKER, mode === 'slider' && 'cursor-ew-resize')}
    >
      {mode === 'slider' ? (
        <>
          {right}
          {left}
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent" style={{ left: `${at}%` }} />
        </>
      ) : (
        <>
          {/* The colour rule allows no black, so the backdrop is the frame minus itself: transparent parts of both pictures show black, as unchanged ones do. */}
          {mode === 'diff' ? <span aria-hidden className="pointer-events-none absolute inset-0 bg-app mix-blend-difference" /> : null}
          {left}
          {right}
        </>
      )}
      {(after.pins ?? [])
        // Under the left round's picture a pin of the right one would point at the wrong thing.
        .filter((pin) => mode === 'overlay' || (mode === 'slider' && pin.x * 100 >= at))
        .map((pin) => (
          <span
            key={pin.n}
            style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}
            className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-surface bg-accent text-[12px] font-semibold text-on-accent shadow"
          >
            <span aria-hidden>{pin.n}</span>
            <span className="sr-only">{`Ghim ${pin.n}: ${pin.note}`}</span>
          </span>
        ))}
    </div>
  )
}
