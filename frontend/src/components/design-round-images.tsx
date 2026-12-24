import { lazy, Suspense, useState,  } from 'react'
import { Download } from 'lucide-react'
import { Thumb, ZoomThumb, Badge, cn, fileLabel, CHECKER, FIT_IMAGE } from '@vet/ui'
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

/** The pictures of the work on the product that came with a round. */
export const mockupPictures = (round: DesignTaskRound): Picture[] =>
  (round.mockups ?? []).map((url, index, all) => ({
    url,
    label: `Mockup V${round.round_no}${all.length > 1 ? ` · ảnh ${index + 1}` : ''}`,
    name: fileName(url),
    ...(round.thumbs?.[url] ? { preview: round.thumbs[url] } : {}),
  }))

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
