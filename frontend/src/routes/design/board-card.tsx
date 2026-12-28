import { ImageIcon, Lock, Maximize2 } from 'lucide-react'
import { Fragment, lazy, memo, Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DueSoonBadge, lateDays, PriorityChip, SalesChip } from '../../components/task/banners'
import { briefShapeText } from '../../components/task/order-facts'
import { StatusTag } from '../../components/task-tags'
import {
  Badge,
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
  formatClock,
  formatNumber,
  formatServerDatetime,
  parseServerDatetime,
  todayInVietnam,
  personColours,
} from '@vet/ui'
import { columnOf, DESIGN_STATUS_LABEL, DESIGN_WORK_TYPE_LABEL, isOrderTask, skuLabel, usePrefetchDesignTask } from '../../lib/design-board-api'
import { BRIEF_PICTURE_LABEL, briefPicture } from '../../lib/task-look'
import type { DesignBoardOptions, DesignTaskCard, DesignTaskStatus } from '../../types/design-board'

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

/** How long a mouse stays on a card, or the focus on it, before its sheet is read ahead: a quick fly-over reads nothing. */
const WARM_SHEET_MS = 120

/** How the board draws its cards: wide puts the cover on top; compact ("Gọn") the whole SKU across the top, then a small square beside one line of words each. */
export type CardDensity = 'wide' | 'compact'

const CARD_DENSITY_KEY = 'vet.design-card:'
/** What the lock beside "Lark" on a card says, as the task's sheet does: such a task only reads, but for the review of a done one. */
const larkReadOnly = (card: DesignTaskCard) => (card.status === 'done' ? 'Task nhập từ Lark, chỉ xem. Riêng phần đánh giá vẫn cập nhật được.' : 'Task nhập từ Lark, chỉ xem.')
/** A task that is not being worked on has no deadline to hurry for. */
const RESTING = new Set(['done', 'paused', 'void'])
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

function readCardDensity(user: string): CardDensity {
  try {
    return window.localStorage.getItem(CARD_DENSITY_KEY + user) === 'wide' ? 'wide' : 'compact'
  } catch {
    return 'compact' // storage blocked: the default, for as long as the page is open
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

/** "Hạn 05/12", or in words how late a task in hand is ("Quá hạn 3 ngày"): colour is never the only sign. */
export function DueText({ card }: { card: DesignTaskCard }) {
  if (!card.deadline) return null
  if (card.overdue) return <span className="font-medium text-danger-strong">Quá hạn {lateDays(card.deadline)} ngày</span>
  return (
    <span className="inline-flex items-center gap-1">
      Hạn {formatServerDatetime(card.deadline).slice(0, 5)}
      <DueSoonBadge task={card} />
    </span>
  )
}

/**
 * "Nhận việc" of a card. An order task is claimed with the category that scores it: the button opens the list of them,
 * with their points, and a pick claims the card.
 */
function ClaimButton({
  card,
  options,
  claiming,
  compact,
  onClaim,
}: {
  card: DesignTaskCard
  options: DesignBoardOptions | null
  claiming: boolean
  compact: boolean
  onClaim: (category?: string) => void
}) {
  const categories = options?.order_categories ?? []
  // With no order category to pick, an order task is claimed without one (`design_order.category_needed`).
  // A category the Creative Lead chose is kept by the claim: nothing to pick.
  const order = isOrderTask(card) && categories.length > 0 && !card.category_locked
  const [open, setOpen] = useState(false)
  const button = (
    <Button
      size="sm"
      aria-label={`${claiming ? 'Đang nhận việc' : 'Nhận việc'} ${skuLabel(card.sku)}`}
      aria-disabled={claiming || undefined}
      aria-busy={claiming || undefined}
      onClick={order ? undefined : () => onClaim()}
      // Over the gap `ClaimGap` leaves at the end of the card's last row: 30px high on a desk, 44px to touch on a phone.
      className={cn('absolute min-w-[6.5rem] mobile:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50', compact ? 'bottom-[9px] right-[9px]' : 'bottom-[11px] right-[11px]')}
    >
      {claiming ? 'Đang nhận…' : 'Nhận việc'}
    </Button>
  )
  if (!order) return button
  return (
    // Closed as a category is picked, so a refused claim does not leave it open over the card.
    <Popover open={open && !claiming} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="end" aria-label={`Chọn loại thiết kế ${skuLabel(card.sku)}`} className="w-72 p-1 text-[13px]">
        <p className="px-2 py-1 text-[12.5px] text-muted">Chọn loại thiết kế để nhận việc</p>
        <ul className="flex flex-col">
          {categories.map((category) => (
            <li key={category.name}>
              <button
                type="button"
                disabled={claiming}
                className="flex min-h-9 w-full items-center justify-between gap-2 rounded-control px-2 py-1.5 text-left hover:bg-app focus-visible:bg-app disabled:opacity-50"
                onClick={() => {
                  setOpen(false)
                  onClaim(category.name)
                }}
              >
                <span>{category.category_name}</span>
                <span className="tabular-nums text-muted">{formatNumber(category.points)} điểm</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

export const storeLabel = (options: DesignBoardOptions | null, store: string | null): string =>
  options?.stores.find((entry) => entry.name === store)?.label || store || ''

/** A done task with no fix asked of it: one with a fix asked is open work again, in "Cần sửa". */
const finished = (card: DesignTaskCard) => columnOf(card) === 'done'

/** The deadline of a task still to finish: late in red with how late, due today in amber, else the day. Colour is never the only sign. */
function DueChip({ card }: { card: DesignTaskCard }) {
  if (!card.deadline || finished(card)) return null
  // A Lark row is finished on Lark: the column header counts it apart, the card does not nag.
  if (card.overdue) return card.is_legacy ? null : <Badge tone="danger">Quá hạn {lateDays(card.deadline)} ngày</Badge>
  const when = formatServerDatetime(card.deadline)
  if (card.deadline.slice(0, 10) === todayInVietnam() && !RESTING.has(columnOf(card))) return <Badge tone="warn">Hạn hôm nay {formatClock(parseServerDatetime(card.deadline))}</Badge>
  return <Badge tone="neutral">Hạn {when.slice(0, 5)}</Badge>
}

/** How long a task in review has waited since its latest hand-in; past a day it counts in days and turns amber. */
export function waiting(since: string, now: Date = new Date()): { text: string; late: boolean } {
  const ms = Math.max(0, now.getTime() - parseServerDatetime(since).getTime())
  if (ms > DAY_MS) return { text: `chờ duyệt ${Math.floor(ms / DAY_MS)} ngày`, late: true }
  const hours = Math.floor(ms / HOUR_MS)
  return { text: hours < 1 ? 'chờ duyệt dưới 1 giờ' : `chờ duyệt ${hours} giờ`, late: false }
}

/** From this many days in one column a card's age turns amber. */
const AGE_LATE_DAYS = 7
/** Under this many days in one column a card shows no age: a day of waiting is normal and would read like the late chip. */
const AGE_SHOWN_DAYS = 2

/** What the days in a column are called on the card; "Chờ duyệt" has its own clock (`waiting`), "Xong" none. */
const AGE_WORD: Partial<Record<DesignTaskStatus, string>> = { todo: 'chờ nhận', in_progress: 'đang làm', returned: 'cần sửa', paused: 'tạm ngưng' }

/**
 * How long a task of the board has stood in its column, in whole days: since it entered its status (`status_since`, a
 * resume or a return counts as entering), else since it was asked for ("Chờ làm") or first taken ("Đang thiết kế").
 * Null under two days, for a Lark row (its dates are history, not work waiting) and in the columns without a word. Amber
 * from a week, except in "Tạm ngưng", where waiting is what a pause is for.
 */
export function columnAge(card: DesignTaskCard, now: Date = new Date()): { text: string; late: boolean } | null {
  const word = AGE_WORD[columnOf(card)]
  if (card.is_legacy || !word) return null
  const since = card.status_since ?? (card.status === 'todo' ? card.requested_at : card.status === 'in_progress' ? card.started_at : null)
  if (!since) return null
  const days = Math.floor(Math.max(0, now.getTime() - parseServerDatetime(since).getTime()) / DAY_MS)
  if (days < AGE_SHOWN_DAYS) return null
  return { text: `${word} ${formatNumber(days)} ngày`, late: columnOf(card) !== 'paused' && days >= AGE_LATE_DAYS }
}

/** What a card's chips are, or null when it has none. */
function chipsOf(card: DesignTaskCard, status: boolean) {
  const due = Boolean(card.deadline) && !finished(card)
  // A done task is no longer wanted by a date or a level.
  const priority = finished(card) ? 0 : card.priority
  const wait = card.status === 'submitted' && card.last_submitted_at ? waiting(card.last_submitted_at) : null
  const age = columnAge(card)
  if (!status && !due && !wait && !age && priority < 1 && card.rounds_count <= 1 && !card.returns && !card.has_sales && !card.sales && !card.is_legacy && !card.fix_requested && !card.due_soon && !card.brief_shape) return null
  return { priority, wait, age }
}

/**
 * Room for the claim button at the end of a card's last row. The button itself stands over this gap, so a chip or a name
 * wraps to a line before it, never under it, at any width of the card.
 */
function ClaimGap() {
  return <span aria-hidden className="ml-auto h-[30px] w-[6.5rem] flex-none mobile:h-11" />
}

/**
 * The chips of a card: its status where no column says it (`status`, the gallery), the priority (only high and urgent),
 * the deadline (none once done), the days in its column, the wait for review, the times it was sent back ("Lần sửa N", else
 * the round), sales, "Cần sửa file" on an order task Fulfillment sent back, and the Lark origin.
 */
function CardChips({ card, status = false, reserve = false }: { card: DesignTaskCard; status?: boolean; reserve?: boolean }) {
  const chips = chipsOf(card, status)
  if (!chips) return null
  const { priority, wait, age } = chips
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-1 text-left text-[12.5px] tabular-nums">
      {status ? <StatusTag task={card} labels={DESIGN_STATUS_LABEL} /> : null}
      <PriorityChip priority={priority} />
      <DueChip card={card} />
      <DueSoonBadge task={card} />
      {age ? <Badge tone={age.late ? 'warn' : 'neutral'}>{age.text}</Badge> : null}
      {wait ? <Badge tone={wait.late ? 'warn' : 'neutral'}>{wait.text}</Badge> : null}
      {card.returns ? (
        <Badge tone="neutral">Lần sửa {formatNumber(card.returns)}</Badge>
      ) : card.rounds_count > 1 ? (
        <Badge tone="neutral">Lần {formatNumber(card.rounds_count)}</Badge>
      ) : null}
      <SalesChip task={card} />
      {card.fix_requested ? <Badge tone="warn">Cần sửa file</Badge> : null}
      {card.is_legacy ? (
        <Badge tone="line" className="gap-1 px-1.5 text-[11px] text-muted" title={larkReadOnly(card)}>
          <Lock aria-hidden className="size-2.5" />
          Lark
        </Badge>
      ) : null}
      {/* Before the claim, what the customer asked for in shape only: the values are read on the sheet. */}
      {card.status === 'todo' && briefShapeText(card.brief_shape) ? <span className="basis-full text-[12px] text-muted">{briefShapeText(card.brief_shape)}</span> : null}
      {reserve ? <ClaimGap /> : null}
    </span>
  )
}

/**
 * A SKU that may wrap only after its separators ("HANDBAG-AMZ-" / "VETA-057-"), never inside a part, because a part is
 * what a designer reads and types back. The browser would not break before a digit on its own ("VETA-057"), so each
 * separator gets a break point; `[overflow-wrap:anywhere]` on the caller still breaks a single part wider than its box.
 */
export function SkuText({ sku }: { sku: string }) {
  const parts = sku.split(/(?<=[-/_.])/u)
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 ? <wbr /> : null}
    </Fragment>
  ))
}

/** The SKU, whole: the code a designer reads and searches by wraps at its hyphens rather than end in an ellipsis. */
function SkuLine({ card, className }: { card: DesignTaskCard; className?: string }) {
  return (
    <span className={cn('text-[13px] font-semibold [overflow-wrap:anywhere]', card.sku ? 'font-mono text-fg' : 'text-muted', className)}>
      {card.sku ? <SkuText sku={card.sku} /> : skuLabel(card.sku)}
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
  sku = true,
  status = false,
  reserve = false,
}: {
  card: DesignTaskCard
  options: DesignBoardOptions | null
  chips?: boolean
  compact?: boolean
  /** False where the SKU has a line of its own above (the compact card). */
  sku?: boolean
  /** The status among the chips, where no column says it (the gallery). */
  status?: boolean
  /** The claim button stands over the card's foot: its last row ends in a gap for it (the chips' row when they follow, else the designer's). */
  reserve?: boolean
}) {
  const designer = card.designer_name || card.designer
  const chipsHere = chips && chipsOf(card, status) !== null
  const designerRow = reserve && !chipsHere
  const tone = card.designer ? personColours(card.designer) : null
  // A Lark row may have no store: the line then holds the kind of work alone, not a stray separator. Design is the
  // usual kind, so only the others (video, a returned order) are named.
  const where = [storeLabel(options, card.design_store), card.work_type === 'design' ? null : DESIGN_WORK_TYPE_LABEL[card.work_type]].filter(Boolean).join(' · ')
  const kind = [card.category_name, card.theme].filter(Boolean).join(' · ')
  return (
    <span className={cn('flex min-w-0 flex-col text-left text-[12.5px]', compact ? 'gap-0.5' : 'gap-1')}>
      {sku ? <SkuLine card={card} /> : null}
      {where ? (
        <span className={cn('text-muted', compact ? 'truncate' : 'line-clamp-2 [overflow-wrap:anywhere]')} title={where}>
          {where}
        </span>
      ) : null}
      {compact && kind ? (
        // A compact card keeps its height: the design type and the theme share one line.
        <span className="truncate" title={kind}>
          {kind}
        </span>
      ) : null}
      {!compact && card.category_name ? (
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={card.category_name}>
          {card.category_name}
        </span>
      ) : null}
      {!compact && card.theme ? (
        <span className="line-clamp-2 font-medium text-fg [overflow-wrap:anywhere]" title={card.theme}>
          {card.theme}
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
          {designerRow ? <ClaimGap /> : null}
        </span>
      ) : (
        <span className={cn('text-muted', designerRow && 'flex items-center')}>
          Chưa giao
          {designerRow ? <ClaimGap /> : null}
        </span>
      )}
      {chips ? <CardChips card={card} status={status} reserve={reserve} /> : null}
    </span>
  )
}

/**
 * The picture of a card, whole inside its frame (4:3 on a wide card, a square in "Gọn") and never cropped: a design
 * is checked to its edges, so a square mockup or two shirts side by side keep every part, the frame's colour filling the
 * rest. It fades in once loaded. Without one, or when it fails to load: on a wide card nothing (the SKU below says it
 * all, so no strip repeats it); in "Gọn" an image sign, the whole SKU being on the line above; a tile of the gallery keeps
 * the frame of a picture. Never a broken image.
 */
function Cover({ card, compact, frame, onFail }: { card: DesignTaskCard; compact: boolean; frame: boolean; onFail: () => void }) {
  const [shown, setShown] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const picture = shown === 'failed' ? null : card.cover
  const prefix = card.sku?.split('-')[0]
  // Nothing to show on a wide card without a picture: no empty strip above the text.
  if (!compact && !frame && !picture) return null
  return (
    <span
      aria-hidden
      className={cn(
        'relative grid flex-none place-items-center overflow-hidden bg-app text-muted',
        compact ? 'size-12 rounded-[8px]' : 'aspect-[4/3] w-full',
        // A picture on its way: the frame pulses, so it reads as loading rather than as a card without one.
        picture && shown === 'loading' && 'animate-pulse',
      )}
    >
      {frame && !picture ? (
        // A tile of the gallery keeps the frame of a picture, so the grid stays even: the sign and the SKU's start in it.
        <span className="grid place-items-center gap-1">
          <ImageIcon className="size-6" />
          {prefix ? <span className="max-w-full truncate px-1 font-mono text-[12px] font-semibold">{prefix}</span> : null}
        </span>
      ) : (
        <ImageIcon className="size-4" />
      )}
      {picture ? (
        <img
          src={picture}
          alt=""
          width={640}
          height={480}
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
            'absolute inset-0 size-full object-contain transition-opacity duration-200 ease-out',
            shown === 'loaded' ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
    </span>
  )
}

/** A tile of the gallery: the picture is the tile, so the words are the SKU, the status and the designer's initials. */
function GalleryBody({ card }: { card: DesignTaskCard }) {
  const designer = card.designer_name || card.designer
  const tone = card.designer ? personColours(card.designer) : null
  return (
    <span className="flex min-w-0 flex-col gap-1 text-left text-[12.5px]">
      <SkuLine card={card} />
      <span className="flex min-w-0 items-center gap-1.5">
        <StatusTag task={card} labels={DESIGN_STATUS_LABEL} />
        {tone && designer ? (
          <span style={{ color: tone.color, background: tone.background }} title={designer} className="grid size-5 flex-none place-items-center rounded-full text-[9.5px] font-semibold">
            <span aria-hidden>{nameInitials(designer)}</span>
            <span className="sr-only">{designer}</span>
          </span>
        ) : null}
        {card.is_legacy ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted" title={larkReadOnly(card)}>
            <Lock aria-hidden className="size-2.5" />
            Lark
          </span>
        ) : null}
      </span>
    </span>
  )
}

/**
 * A task taken over from Lark is history, not work to chase: its SKU, then where, who and its origin in one muted line.
 * No picture frame and no chips (the column header counts the Lark tasks that are late, apart from the board's own).
 */
function SlimBody({ card, options, room }: { card: DesignTaskCard; options: DesignBoardOptions | null; room: boolean }) {
  const designer = card.designer_name || card.designer
  const where = [storeLabel(options, card.design_store), card.work_type === 'design' ? null : DESIGN_WORK_TYPE_LABEL[card.work_type]].filter(Boolean)
  return (
    <span className={cn('flex min-w-0 flex-col text-left text-[12.5px] leading-4', room && 'pr-8 mobile:pr-11')} title={[skuLabel(card.sku), ...where, designer, larkReadOnly(card)].filter(Boolean).join(' · ')}>
      <SkuLine card={card} className="truncate leading-4" />
      <span className="truncate text-muted">
        {[
          ...where,
          designer ? (
            <Fragment key="designer">
              <span aria-hidden>{nameInitials(designer)}</span>
              <span className="sr-only">{designer}</span>
            </Fragment>
          ) : null,
          <Fragment key="lark">
            <Lock aria-hidden className="mr-0.5 inline size-2.5 align-[-1px]" />Lark
          </Fragment>,
        ]
          .filter(Boolean)
          .map((part, at) => (
            <Fragment key={at}>
              {at ? ' · ' : null}
              {part}
            </Fragment>
          ))}
      </span>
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
  selected = false,
  onSelect,
  gallery = false,
  onClaim,
}: {
  card: DesignTaskCard
  options: DesignBoardOptions | null
  density: CardDensity
  onOpen: (name: string) => void
  /** The board's multi-select: Ctrl+click or Cmd+click toggles the card instead of opening it. Not offered where it is left out (the gallery). */
  selected?: boolean
  onSelect?: (name: string) => void
  /** A tile of the gallery: no column says its status, so a chip does, and a card with no picture keeps the frame of one. */
  gallery?: boolean
  /** Takes the card for the viewer and says its own failure; the card shows it pending until it settles. */
  /** `category`: what an order task is claimed with (`design_order.order_category`), picked in the card's popover. */
  onClaim?: (card: DesignTaskCard, category?: string) => Promise<void>
}) {
  const [looking, setLooking] = useState(false)
  const [claiming, setClaiming] = useState(false)
  // The sheet is read ahead once the mouse or the focus has rested on the card, so that opening it shows the task at once.
  const prefetch = usePrefetchDesignTask()
  const warming = useRef<ReturnType<typeof setTimeout>>(undefined)
  const warmSheet = () => {
    clearTimeout(warming.current)
    warming.current = setTimeout(() => prefetch(card.name), WARM_SHEET_MS)
  }
  const coolSheet = () => clearTimeout(warming.current)
  useEffect(() => coolSheet, [])
  // The cover that failed to load: no quick look on an image that is not there.
  const [failed, setFailed] = useState<string | null>(null)
  const compact = density === 'compact'
  const slim = Boolean(card.is_legacy) && !gallery
  const brief = briefPicture(card)
  const full = card.cover && card.cover !== failed ? card.cover_full ?? brief : null
  // The server says who may claim the card (`claimable`): a general design task waits for the Creative Lead to give it out.
  const claimable = Boolean(onClaim) && card.status === 'todo' && Boolean(card.claimable)
  const cover = <Cover key={card.cover ?? ''} card={card} compact={compact} frame={gallery} onFail={() => setFailed(card.cover)} />
  // The space bar of a focused button clicks it on release; with a quick look it opens the image, not the sheet.
  const onSpace = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' || !full) return
    event.preventDefault()
    if (event.type === 'keydown' && !event.repeat) setLooking(true)
  }
  return (
    <div className={cn('group relative transition-[translate] duration-150 ease-out hover:-translate-y-px', gallery && 'h-full')}>
      <button
        type="button"
        data-task={card.name}
        data-density={density}
        onClick={(event) => {
          // The sheet reads for itself as it opens.
          coolSheet()
          return onSelect && (event.ctrlKey || event.metaKey) ? onSelect(card.name) : onOpen(card.name)
        }}
        onPointerEnter={(event) => event.pointerType === 'mouse' && warmSheet()}
        onPointerLeave={coolSheet}
        onFocus={warmSheet}
        onBlur={coolSheet}
        data-selected={selected || undefined}
        onKeyDown={onSpace}
        onKeyUp={onSpace}
        aria-keyshortcuts={[full && 'Space', onSelect && 'X'].filter(Boolean).join(' ') || undefined}
        className={cn(
          'flex w-full flex-col overflow-hidden rounded-card border border-line bg-surface text-left transition-[box-shadow,border-color] duration-150 ease-out hover:border-line-strong group-hover:shadow-raised data-selected:border-ink data-selected:bg-selected data-selected:ring-2 data-selected:ring-ink data-selected:hover:border-ink',
          (compact || slim) && 'gap-1 p-2',
          gallery && 'h-full',
        )}
      >
        {/* A selected card says so in its name: a screen reader hears the state the ring shows. */}
        {selected ? <span className="sr-only">Đã chọn: </span> : null}
        {slim ? (
          <SlimBody card={card} options={options} room={Boolean(full)} />
        ) : gallery ? (
          <>
            {cover}
            <span className="min-w-0 p-2">
              <GalleryBody card={card} />
            </span>
          </>
        ) : compact ? (
          <>
            {/* The SKU across the card, beside the quick look button and as tall as it; the rest beside the picture, under both. */}
            <SkuLine card={card} className={cn(full && 'min-h-7 pr-8 mobile:min-h-11 mobile:pr-11')} />
            <span className="flex items-start gap-2">
              {cover}
              <span className="min-w-0 flex-1">
                <CardBody card={card} options={options} chips={false} compact sku={false} reserve={claimable && chipsOf(card, gallery) === null} />
              </span>
            </span>
            <CardChips card={card} status={gallery} reserve={claimable} />
          </>
        ) : (
          <>
            {cover}
            <span className="min-w-0 p-2.5">
              <CardBody card={card} options={options} status={gallery} reserve={claimable} />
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
            'absolute grid place-items-center rounded-control border border-line bg-surface/90 text-fg shadow-card transition-opacity duration-150 ease-out hover:bg-selected',
            // With a mouse it shows on the card's hover or its own focus, so it does not sit on the corner of every picture;
            // a touch screen has no hover, so it stays.
            '[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
            // At the top right corner of the card; 44px to touch on a phone, where the words of "Gọn" leave it room.
            compact || slim ? 'right-1 top-1 size-7 mobile:size-11' : 'right-1.5 top-1.5 size-8 mobile:size-11',
          )}
        >
          <Maximize2 className="size-3.5" aria-hidden />
        </button>
      ) : null}
      {claimable ? (
        // A sibling of the card's button, not inside it: a button never holds a button. Pending, it stays focusable
        // (`aria-disabled`, not `disabled`), so the keyboard keeps its place until the card moves.
        <ClaimButton
          card={card}
          options={options}
          claiming={claiming}
          compact={compact}
          onClaim={(category) => {
            if (claiming) return
            setClaiming(true)
            void onClaim?.(card, category).finally(() => setClaiming(false))
          }}
        />
      ) : null}
      {looking && full ? (
        <Suspense fallback={null}>
          <DesignLightbox pictures={[{ url: full, label: brief ? BRIEF_PICTURE_LABEL : skuLabel(card.sku) }]} index={0} onClose={() => setLooking(false)} />
        </Suspense>
      ) : null}
    </div>
  )
})
