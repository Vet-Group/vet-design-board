import { lazy, Suspense, useState } from 'react'
import { CHECKER, FIT_IMAGE } from '@/components/image-zoom'
import { Thumb } from '@/components/line-files'
import { Select } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import type { DesignTaskRound } from '@/types/design-board'

const DesignLightbox = lazy(() => import('@/components/design-lightbox'))

export interface Picture {
  url: string
  label: string
}

/** The images a round sent (one URL a line), named by the round and their place. */
export const roundPictures = (round: DesignTaskRound): Picture[] =>
  (round.result_files ?? '')
    .split('\n')
    .filter(Boolean)
    .map((url, index) => ({ url, label: `Lần ${round.round_no} · ảnh ${index + 1}` }))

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
