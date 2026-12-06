import { lazy, Suspense, useState } from 'react'
import { CHECKER, FIT_IMAGE } from '@/components/image-zoom'
import { Thumb } from '@/components/line-files'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import type { DesignFileCheck, DesignFileWarning, DesignTaskRound } from '@/types/design-board'

const DesignLightbox = lazy(() => import('@/components/design-lightbox'))

/** A pin on a picture, numbered by its place among the pins of the round (`design-round-pins`). */
export interface PicturePin {
  n: number
  x: number
  y: number
  note: string
}

export interface Picture {
  url: string
  label: string
  pins?: PicturePin[]
}

/** The images a round sent (one URL a line), named by the round and their place, each with the round's pins on it. */
export const roundPictures = (round: DesignTaskRound): Picture[] => {
  const pins = (round.pins ?? []).map((pin, index) => ({ url: pin.file_url, n: index + 1, x: pin.x, y: pin.y, note: pin.note }))
  return (round.result_files ?? '')
    .split('\n')
    .filter(Boolean)
    .map((url, index) => {
      const on = pins.filter((pin) => pin.url === url).map(({ n, x, y, note }) => ({ n, x, y, note }))
      return { url, label: `Lần ${round.round_no} · ảnh ${index + 1}`, ...(on.length ? { pins: on } : {}) }
    })
}

/**
 * The pictures of one round, or of the brief: pressing one opens them all in the lightbox from that one, so the arrow
 * keys move between the pictures of the same round. Small thumbnails with their download, or `large` tiles as wide as
 * their column for the comparison.
 */
export function Pictures({ pictures, large = false }: { pictures: Picture[]; large?: boolean }) {
  const [shown, setShown] = useState<number | null>(null)
  if (!pictures.length) return large ? <p className="m-0 text-[12.5px] text-muted">Lần này không có ảnh.</p> : null
  return (
    <div className={large ? 'flex flex-col gap-2' : 'flex flex-wrap gap-2'}>
      {pictures.map((picture, index) =>
        large ? (
          <button
            key={picture.url}
            type="button"
            aria-label={`Xem lớn: ${picture.label}`}
            title="Bấm để xem lớn"
            onClick={() => setShown(index)}
            className={cn('relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-[8px] border border-line p-0 hover:border-line-strong', CHECKER)}
          >
            <img src={picture.url} alt={picture.label} loading="lazy" referrerPolicy="no-referrer" className={FIT_IMAGE} />
          </button>
        ) : (
          <Thumb key={picture.url} small label={picture.label} url={picture.url} missing="" onOpen={() => setShown(index)} />
        ),
      )}
      {shown === null ? null : (
        <Suspense fallback={null}>
          <DesignLightbox pictures={pictures} index={shown} onClose={() => setShown(null)} />
        </Suspense>
      )}
    </div>
  )
}

const WARNING_LABEL: Record<DesignFileWarning, (check: DesignFileCheck) => string> = {
  low_dpi: (check) => `DPI thấp (${check.dpi})`,
  small: (check) => `Ảnh nhỏ (${Math.min(check.width ?? 0, check.height ?? 0)} px)`,
  unreadable: () => 'Không mở được ảnh',
}

/**
 * What the server read from each result image of a round, a line each: "art.png · 4500×5400 px · 300 DPI · nền trong
 * suốt", then a chip per warning. Nothing before the check ran, nor for a round without images.
 */
export function RoundFileCheck({ round }: { round: DesignTaskRound }) {
  if (!round.file_check?.length) return null
  return (
    <ul aria-label={`Kiểm tra ảnh lần ${round.round_no}`} className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px] text-muted">
      {round.file_check.map((check, index) => (
        <li key={index} className="flex flex-wrap items-center gap-1.5">
          <span>
            {[check.file, check.width ? `${check.width}×${check.height} px` : '', check.dpi ? `${check.dpi} DPI` : '', check.transparent ? 'nền trong suốt' : '']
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

/** Two rounds side by side, each chosen from the rounds of the task: the two last ones to start. */
export function RoundCompare({ rounds }: { rounds: DesignTaskRound[] }) {
  const [chosen, setChosen] = useState(() => rounds.slice(-2).map((round) => round.round_no))
  return (
    <section aria-label="So sánh các lần nộp" className="grid grid-cols-2 gap-3">
      {chosen.map((roundNo, side) => {
        const round = rounds.find((entry) => entry.round_no === roundNo) ?? rounds[0]!
        return (
          <div key={side} className="flex min-w-0 flex-col gap-2">
            <Select
              aria-label={side === 0 ? 'Lần bên trái' : 'Lần bên phải'}
              value={round.round_no}
              onChange={(event) => setChosen((current) => current.map((entry, at) => (at === side ? Number(event.target.value) : entry)))}
            >
              {rounds.map((entry) => (
                <option key={entry.round_no} value={entry.round_no}>
                  Lần {entry.round_no}
                </option>
              ))}
            </Select>
            <Pictures key={round.round_no} pictures={roundPictures(round)} large />
          </div>
        )
      })}
    </section>
  )
}
