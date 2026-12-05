import { ImageIcon, Maximize2 } from 'lucide-react'
import { lazy, Suspense, useState, type KeyboardEvent } from 'react'
import { lateDays } from '@/components/design-task-sheet'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/cn'
import { DESIGN_WORK_TYPE_LABEL } from '@/lib/design-board-api'
import { formatNumber, formatServerDatetime, todayInVietnam } from '@/lib/format'
import { personColours } from '@/lib/person-color'
import type { DesignBoardOptions, DesignTaskCard } from '@/types/design-board'

const DesignLightbox = lazy(() => import('@/components/design-lightbox'))

/** How the board draws its cards: "Rộng" puts the cover on top, "Gọn" a small square beside the words. */
export type CardDensity = 'wide' | 'compact'

export const CARD_DENSITIES: { key: CardDensity; label: string }[] = [
  { key: 'wide', label: 'Rộng' },
  { key: 'compact', label: 'Gọn' },
]

const CARD_DENSITY_KEY = 'vet.design-card:'
/** A task that is not being worked on has no deadline to hurry for. */
const RESTING = new Set(['done', 'paused', 'void'])

function readCardDensity(user: string): CardDensity {
  try {
    return window.localStorage.getItem(CARD_DENSITY_KEY + user) === 'compact' ? 'compact' : 'wide'
  } catch {
    return 'wide' // storage blocked: the default, for as long as the page is open
  }
}

/** The card density of `user`, remembered on this browser. */
export function useCardDensity(user: string): [CardDensity, (next: CardDensity) => void] {
  const [density, setDensity] = useState(() => readCardDensity(user))
  const choose = (next: CardDensity) => {
    setDensity(next)
    try {
      window.localStorage.setItem(CARD_DENSITY_KEY + user, next)
    } catch {
      // A preference that cannot be saved is not worth an error message.
    }
  }
  return [density, choose]
}

/** The initials of the avatar: the first letters of the last two words ("Trần Thị Bích Phượng" is "BP"). */
export function nameInitials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean).slice(-2)
  return words.length ? words.map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('vi') : '?'
}

export const storeLabel = (options: DesignBoardOptions | null, store: string): string =>
  options?.stores.find((entry) => entry.name === store)?.label || store

/** The deadline as a chip: late in red with how late, due today in amber, else the day. Colour is never the only sign. */
function DueChip({ card }: { card: DesignTaskCard }) {
  if (!card.deadline) return null
  if (card.overdue) return <Badge tone="danger">Quá hạn {lateDays(card.deadline)} ngày</Badge>
  const when = formatServerDatetime(card.deadline)
  if (card.deadline.slice(0, 10) === todayInVietnam() && !RESTING.has(card.status)) return <Badge tone="warn">Hạn hôm nay {when.slice(6, 11)}</Badge>
  return <Badge tone="neutral">Hạn {when.slice(0, 5)}</Badge>
}

/** What a card and a phone row of the list show: the SKU, where and what, the category, who, the deadline, the round and chips. */
export function CardBody({ card, options }: { card: DesignTaskCard; options: DesignBoardOptions | null }) {
  const designer = card.designer_name || card.designer
  const tone = card.designer ? personColours(card.designer) : null
  return (
    <span className="flex min-w-0 flex-col gap-1 text-left text-[12.5px]">
      <span className="font-mono text-[13px] font-semibold text-fg [word-break:break-all]">{card.sku}</span>
      <span className="line-clamp-2 text-muted [overflow-wrap:anywhere]" title={`${storeLabel(options, card.design_store)} · ${DESIGN_WORK_TYPE_LABEL[card.work_type]}`}>
        {storeLabel(options, card.design_store)} · {DESIGN_WORK_TYPE_LABEL[card.work_type]}
      </span>
      {card.category_name ? (
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={card.category_name}>
          {card.category_name}
        </span>
      ) : null}
      {tone && designer ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            style={{ color: tone.color, background: tone.background }}
            className="grid size-5 flex-none place-items-center rounded-full text-[9.5px] font-semibold"
          >
            {nameInitials(designer)}
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{designer}</span>
        </span>
      ) : (
        <span className="text-muted">Chưa giao</span>
      )}
      {card.deadline || card.rounds_count > 1 || card.has_sales || card.is_legacy ? (
        <span className="mt-0.5 flex flex-wrap gap-1 tabular-nums">
          <DueChip card={card} />
          {card.rounds_count > 1 ? <Badge tone="neutral">Lần {formatNumber(card.rounds_count)}</Badge> : null}
          {card.has_sales ? <Badge tone="success">Có Sales</Badge> : null}
          {card.is_legacy ? (
            <Badge tone="line" className="px-1.5 text-[11px] text-muted">
              Lark
            </Badge>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}

/**
 * The picture of a card: its cover fading in once loaded, or a tint of the category (of the kind of work when it has
 * none) with the start of the SKU while there is none or it fails to load. Never a broken image.
 */
function Cover({ card, compact }: { card: DesignTaskCard; compact: boolean }) {
  const [shown, setShown] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const tint = personColours(card.category ?? card.work_type)
  const prefix = card.sku.split('-')[0]
  return (
    <span
      aria-hidden
      style={{ color: tint.color, background: tint.background }}
      className={cn('relative grid flex-none place-items-center overflow-hidden', compact ? 'size-14 rounded-[8px]' : 'aspect-[16/10] w-full')}
    >
      {prefix ? <span className={cn('max-w-full truncate px-1 font-mono font-semibold', compact ? 'text-[12px]' : 'text-[18px]')}>{prefix}</span> : <ImageIcon className="size-5" />}
      {card.cover && shown !== 'failed' ? (
        <img
          src={card.cover}
          alt=""
          width={640}
          height={400}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setShown('loaded')}
          onError={() => setShown('failed')}
          className={cn(
            'absolute inset-0 size-full object-cover transition-opacity duration-200 ease-out motion-reduce:transition-none',
            shown === 'loaded' ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
    </span>
  )
}

/**
 * A card of the board: a button that opens the task's sheet (`data-task` lets the sheet give focus back to it). With
 * a cover, the button on it and the space bar on the focused card open the image large instead ("Xem nhanh").
 */
export function BoardCard({
  card,
  options,
  density,
  onOpen,
}: {
  card: DesignTaskCard
  options: DesignBoardOptions | null
  density: CardDensity
  onOpen: (name: string) => void
}) {
  const [looking, setLooking] = useState(false)
  const compact = density === 'compact'
  const full = card.cover_full
  // The space bar of a focused button clicks it on release; with a quick look it opens the image, not the sheet.
  const onSpace = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' || !full) return
    event.preventDefault()
    if (event.type === 'keydown' && !event.repeat) setLooking(true)
  }
  return (
    <div className="group relative transition-[translate] duration-150 ease-out hover:-translate-y-px motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      <button
        type="button"
        data-task={card.name}
        onClick={() => onOpen(card.name)}
        onKeyDown={onSpace}
        onKeyUp={onSpace}
        aria-keyshortcuts={full ? 'Space' : undefined}
        className={cn(
          'flex w-full overflow-hidden rounded-card border border-line bg-surface text-left transition-[box-shadow,background-color] duration-150 ease-out hover:bg-selected group-hover:shadow-raised motion-reduce:transition-none',
          compact ? 'items-start gap-2.5 p-2.5' : 'flex-col',
        )}
      >
        <Cover key={card.cover ?? ''} card={card} compact={compact} />
        <span className={cn('min-w-0', compact ? 'flex-1' : 'p-2.5')}>
          <CardBody card={card} options={options} />
        </span>
      </button>
      {full ? (
        <button
          type="button"
          aria-label={`Xem nhanh ảnh ${card.sku}`}
          title="Xem nhanh (phím cách)"
          onClick={() => setLooking(true)}
          className={cn(
            'absolute grid place-items-center rounded-control border border-line bg-surface/90 text-fg shadow-card hover:bg-selected',
            // In "Gọn", over the bottom right corner of the 56px picture (inside the card's border and padding).
            compact ? 'left-[39px] top-[39px] size-7' : 'right-1.5 top-1.5 size-8 mobile:size-10',
          )}
        >
          <Maximize2 className="size-3.5" aria-hidden />
        </button>
      ) : null}
      {looking && full ? (
        <Suspense fallback={null}>
          <DesignLightbox pictures={[{ url: full, label: card.sku }]} index={0} onClose={() => setLooking(false)} />
        </Suspense>
      ) : null}
    </div>
  )
}
