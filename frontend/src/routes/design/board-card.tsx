import { ImageIcon, Maximize2 } from 'lucide-react'
import { lazy, memo, Suspense, useState, type KeyboardEvent } from 'react'
import { lateDays, PriorityChip, SalesChip } from '../../components/design-task-sheet'
import {
  Badge,
  cn,
  formatNumber,
  formatServerDatetime,
  parseServerDatetime,
  todayInVietnam,
  personColours,
} from '@vet/ui'
import { DESIGN_WORK_TYPE_LABEL, skuLabel } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignTaskCard } from '../../types/design-board'

const loadLightbox = () => import('../../components/design-lightbox')
const DesignLightbox = lazy(loadLightbox)

const warmed = new Set<string>()

/**
 * A mouse on the quick look button: fetch the viewer's code and the large picture once, so the look opens at once.
 * Not on a click or a touch of the card, nor on J/K or Tab (the original can weigh several megabytes), and not when
 * the browser asks to save data.
 */
function warmQuickLook(full: string) {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  if (warmed.has(full) || saveData) return
  warmed.add(full)
  // Warm-up only: opening the look reports a failed load itself.
  loadLightbox().catch(() => undefined)
  const picture = new Image()
  picture.referrerPolicy = 'no-referrer'
  picture.src = full
}

/** How the board draws its cards: wide puts the cover on top; compact ("Gọn") a small square beside one line of words each. */
export type CardDensity = 'wide' | 'compact'

const CARD_DENSITY_KEY = 'vet.design-card:'
/** A task that is not being worked on has no deadline to hurry for. */
const RESTING = new Set(['done', 'paused', 'void'])
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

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

/** The deadline of a task still to finish: late in red with how late, due today in amber, else the day. Colour is never the only sign. */
function DueChip({ card }: { card: DesignTaskCard }) {
  if (!card.deadline || card.status === 'done') return null
  if (card.overdue) return <Badge tone="danger">Quá hạn {lateDays(card.deadline)} ngày</Badge>
  const when = formatServerDatetime(card.deadline)
  if (card.deadline.slice(0, 10) === todayInVietnam() && !RESTING.has(card.status)) return <Badge tone="warn">Hạn hôm nay {when.slice(6, 11)}</Badge>
  return <Badge tone="neutral">Hạn {when.slice(0, 5)}</Badge>
}

/** How long a task in review has waited since its latest hand-in; past a day it counts in days and turns amber. */
export function waiting(since: string, now: Date = new Date()): { text: string; late: boolean } {
  const ms = Math.max(0, now.getTime() - parseServerDatetime(since).getTime())
  if (ms > DAY_MS) return { text: `chờ duyệt ${Math.floor(ms / DAY_MS)} ngày`, late: true }
  const hours = Math.floor(ms / HOUR_MS)
  return { text: hours < 1 ? 'chờ duyệt dưới 1 giờ' : `chờ duyệt ${hours} giờ`, late: false }
}

/** The chips of a card: the priority (only high and urgent), the deadline (none once done), the wait for review, the round, sales and the Lark origin. */
function CardChips({ card }: { card: DesignTaskCard }) {
  const due = Boolean(card.deadline) && card.status !== 'done'
  // A done task is no longer wanted by a date or a level.
  const priority = card.status === 'done' ? 0 : card.priority
  const wait = card.status === 'submitted' && card.last_submitted_at ? waiting(card.last_submitted_at) : null
  if (!due && !wait && priority < 1 && card.rounds_count <= 1 && !card.has_sales && !card.sales && !card.is_legacy) return null
  return (
    <span className="mt-0.5 flex flex-wrap gap-1 text-left text-[12.5px] tabular-nums">
      <PriorityChip priority={priority} />
      <DueChip card={card} />
      {wait ? <Badge tone={wait.late ? 'warn' : 'neutral'}>{wait.text}</Badge> : null}
      {card.rounds_count > 1 ? <Badge tone="neutral">Lần {formatNumber(card.rounds_count)}</Badge> : null}
      <SalesChip task={card} />
      {card.is_legacy ? (
        <Badge tone="line" className="px-1.5 text-[11px] text-muted">
          Lark
        </Badge>
      ) : null}
    </span>
  )
}

/**
 * What a card and a phone row of the list show: the SKU, where and what, the category, who, then the chips unless
 * `chips` is false (the compact card puts them under its picture, where they have the card's whole width). `compact`
 * keeps each line to one, ending in an ellipsis.
 */
export function CardBody({
  card,
  options,
  chips = true,
  compact = false,
}: {
  card: DesignTaskCard
  options: DesignBoardOptions | null
  chips?: boolean
  compact?: boolean
}) {
  const designer = card.designer_name || card.designer
  const tone = card.designer ? personColours(card.designer) : null
  // A Lark row may have no store: the line then starts at the kind of work, not at a stray separator.
  const where = [storeLabel(options, card.design_store), DESIGN_WORK_TYPE_LABEL[card.work_type]].filter(Boolean).join(' · ')
  return (
    <span className={cn('flex min-w-0 flex-col text-left text-[12.5px]', compact ? 'gap-0.5' : 'gap-1')}>
      <span className={cn('text-[13px] font-semibold', compact ? 'truncate' : '[overflow-wrap:anywhere]', card.sku ? 'font-mono text-fg' : 'text-muted')}>{skuLabel(card.sku)}</span>
      <span className={cn('text-muted', compact ? 'truncate' : 'line-clamp-2 [overflow-wrap:anywhere]')} title={where}>
        {where}
      </span>
      {card.category_name ? (
        <span className={compact ? 'truncate' : 'line-clamp-2 [overflow-wrap:anywhere]'} title={card.category_name}>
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
          <span className="min-w-0 truncate" title={designer}>
            {designer}
          </span>
        </span>
      ) : (
        <span className="text-muted">Chưa giao</span>
      )}
      {chips ? <CardChips card={card} /> : null}
    </span>
  )
}

/**
 * The picture of a card: its cover fading in once loaded. Without one, or when it fails to load, the start of the SKU
 * on a quiet strip (a square in "Gọn"), so the cards with real pictures stand out; a wide card with no SKU either
 * draws nothing. Never a broken image.
 */
function Cover({ card, compact, onFail }: { card: DesignTaskCard; compact: boolean; onFail: () => void }) {
  const [shown, setShown] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const picture = shown === 'failed' ? null : card.cover
  const prefix = card.sku?.split('-')[0]
  // Nothing to show on a wide card (no picture, no SKU yet): no empty strip above the text.
  if (!compact && !picture && !prefix) return null
  return (
    <span
      aria-hidden
      className={cn(
        'relative grid flex-none place-items-center overflow-hidden bg-app text-muted',
        compact ? 'size-10 rounded-[8px]' : picture ? 'aspect-[16/10] w-full' : 'h-7 w-full border-b border-divider',
      )}
    >
      {prefix ? <span className="max-w-full truncate px-1 font-mono text-[12px] font-semibold">{prefix}</span> : <ImageIcon className="size-4" />}
      {picture ? (
        <img
          src={picture}
          alt=""
          width={640}
          height={400}
          loading="lazy"
          decoding="async"
          // A drag from the picture moves the card, not the image's URL.
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setShown('loaded')}
          onError={() => {
            setShown('failed')
            onFail()
          }}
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
// Memoised: a drag over a column, a toast or a focus change renders the board again, not each of its cards.
export const BoardCard = memo(function BoardCard({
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
  // The cover that failed to load: no quick look on an image that is not there.
  const [failed, setFailed] = useState<string | null>(null)
  const compact = density === 'compact'
  const full = card.cover && card.cover !== failed ? card.cover_full : null
  const cover = <Cover key={card.cover ?? ''} card={card} compact={compact} onFail={() => setFailed(card.cover)} />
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
        data-density={density}
        onClick={() => onOpen(card.name)}
        onKeyDown={onSpace}
        onKeyUp={onSpace}
        aria-keyshortcuts={full ? 'Space' : undefined}
        className={cn(
          'flex w-full flex-col overflow-hidden rounded-card border border-line bg-surface text-left transition-[box-shadow,border-color] duration-150 ease-out hover:border-line-strong group-hover:shadow-raised motion-reduce:transition-none',
          compact && 'gap-1 p-2',
        )}
      >
        {compact ? (
          <>
            <span className="flex items-start gap-2">
              {cover}
              <span className={cn('min-w-0 flex-1', full && 'pr-8 mobile:pr-11')}>
                <CardBody card={card} options={options} chips={false} compact />
              </span>
            </span>
            <CardChips card={card} />
          </>
        ) : (
          <>
            {cover}
            <span className="min-w-0 p-2.5">
              <CardBody card={card} options={options} />
            </span>
          </>
        )}
      </button>
      {full ? (
        <button
          type="button"
          aria-label={`Xem nhanh ảnh ${skuLabel(card.sku)}`}
          title="Xem nhanh (phím cách)"
          onClick={() => setLooking(true)}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') warmQuickLook(full)
          }}
          className={cn(
            'absolute grid place-items-center rounded-control border border-line bg-surface/90 text-fg shadow-card hover:bg-selected',
            // At the top right corner of the card; 44px to touch on a phone, where the words of "Gọn" leave it room.
            compact ? 'right-1 top-1 size-7 mobile:size-11' : 'right-1.5 top-1.5 size-8 mobile:size-11',
          )}
        >
          <Maximize2 className="size-3.5" aria-hidden />
        </button>
      ) : null}
      {looking && full ? (
        <Suspense fallback={null}>
          <DesignLightbox pictures={[{ url: full, label: skuLabel(card.sku) }]} index={0} onClose={() => setLooking(false)} />
        </Suspense>
      ) : null}
    </div>
  )
})
