import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { roundPictures, type Picture, type Review } from '@/components/design-round-images'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { type MoveRunner, skuLabel, useApproveDesignTask, useDesignTaskRead } from '@/lib/design-board-api'
import type { UiError } from '@/lib/errors'
import type { DesignTaskCard, DesignTaskSheet } from '@/types/design-board'

const DesignLightbox = lazy(() => import('@/components/design-lightbox'))

export type BoardKey = 'next' | 'prev' | 'look' | 'approve' | 'return' | 'help'

/** What lies over the board and keeps the keys: a dialog (the sheet, the Ctrl+K palette, a form, this hint), an open menu or list, the lightbox, a pin being placed. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .yarl__portal, [data-pin-composer]'
const CARD = '[data-column] [data-task]'

/** A key typed into a field is text there, not a shortcut. */
const typedIn = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

export const NO_PICTURE = 'Task chưa có ảnh để xem nhanh.'
export const NEWER_ROUND = 'Task có lần nộp mới hơn trên bảng. Mở task để xem trước khi duyệt.'

type KeyPress = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'target' | 'defaultPrevented'>

/**
 * The shortcut a key press on the board stands for (J, K, Space, A, R, ?), or null: a key with Ctrl, Alt or Meta (Ctrl+K
 * is the palette's), a key typed into a field, anything while a dialog, the lightbox or a pin is open, and A or R unless
 * the person is a Creative Lead on a card waiting for a decision. Enter needs no shortcut: it presses the focused card.
 */
export function boardKey(event: KeyPress, focused: DesignTaskCard | null, mayDecide: boolean, root: ParentNode = document): BoardKey | null {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || typedIn(event.target)) return null
  if (root.querySelector(OVERLAY)) return null
  const decides = Boolean(focused && mayDecide && focused.status === 'submitted' && !focused.is_legacy)
  switch (event.key.toLowerCase()) {
    case 'j':
      return 'next'
    case 'k':
      return 'prev'
    case '?':
      return 'help'
    case ' ':
      return focused ? 'look' : null
    case 'a':
      return decides ? 'approve' : null
    case 'r':
      return decides ? 'return' : null
    default:
      return null
  }
}

const errorText = (error: UiError): string => error.detail || error.title

/** What the quick look of a card shows: the pictures of its last round, else its cover, else the pictures of its brief. */
function lookPictures(card: DesignTaskCard, sheet: DesignTaskSheet): Picture[] {
  const last = sheet.rounds.at(-1)
  const pictures = last ? roundPictures(last) : []
  if (pictures.length) return pictures
  if (card.cover_full) return [{ url: card.cover_full, label: skuLabel(card.sku) }]
  return sheet.reference_files.map((url, index) => ({ url, label: `Ảnh tham khảo ${index + 1}` }))
}

/** The round the quick look shows, when it is the last one of a task waiting for a decision: the one "Duyệt" names. */
function lookedRound(sheet: DesignTaskSheet): number | null {
  const last = sheet.rounds.at(-1)
  return sheet.task.status === 'submitted' && last && roundPictures(last).length ? last.round_no : null
}

const cardElement = (name: string): HTMLElement | undefined => Array.from(document.querySelectorAll<HTMLElement>(CARD)).find((element) => element.dataset.task === name)

/** The card the focus goes to once `name` leaves its column: the one under it, else the one above. */
function nextInColumn(name: string): string | null {
  const element = cardElement(name)
  const column = element?.closest('[data-column]')
  if (!element || !column) return null
  const list = Array.from(column.querySelectorAll<HTMLElement>(CARD))
  const at = list.indexOf(element)
  return (list[at + 1] ?? list[at - 1])?.dataset.task ?? null
}

const cardElements = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(CARD)).filter((element) => (typeof element.checkVisibility === 'function' ? element.checkVisibility() : true))

/**
 * The keys of the board, Linear-style: J and K move the focus to the next or the card before (in the order of the
 * columns), Space opens the quick look of the focused card, Enter its sheet. For a Creative Lead on a card waiting for
 * a decision, A approves the round the board shows, through the same call and checks as "Duyệt" in the sheet, and R
 * opens the sheet's "Duyệt bài nộp", where sending the work back asks for its reason. Nothing else is decided here.
 */
export function useBoardKeys({
  cards,
  enabled,
  mayDecide,
  move,
  onSay,
  onDone,
  onDecide,
}: {
  cards: DesignTaskCard[]
  enabled: boolean
  mayDecide: boolean
  move: MoveRunner
  onSay: (text: string) => void
  onDone: (message: string) => void
  onDecide: (task: string) => void
}) {
  const read = useDesignTaskRead().run
  const approve = useApproveDesignTask().run
  const [look, setLook] = useState<{ card: DesignTaskCard; pictures: Picture[]; review?: Review } | null>(null)
  const [help, setHelp] = useState(false)
  // One decision at a time: a second A while the first is on its way sends nothing.
  const deciding = useRef(false)
  // The quick look last asked for: an answer to an older one, or one that comes after the person moved on, shows nothing.
  const looking = useRef(0)

  const once = async (work: () => Promise<void>) => {
    if (deciding.current) return
    deciding.current = true
    try {
      await work()
    } catch (error) {
      onSay(errorText(error as UiError))
    } finally {
      deciding.current = false
    }
  }
  const approveRound = async (card: DesignTaskCard, seen: number) => {
    const next = nextInColumn(card.name)
    await move(card.name, 'done', () => approve({ task: card.name, seen_round: seen }))
    onDone(`Đã duyệt ${skuLabel(card.sku)}`)
    // The approved card has left the column: the focus stays in it, on the card that took its place.
    if (next) cardElement(next)?.focus()
  }
  const approveCard = (card: DesignTaskCard) =>
    once(async () => {
      const sheet = await read({ name: card.name })
      const round = sheet.rounds.at(-1)
      if (!sheet.actions.approve.allowed) return onSay(sheet.actions.approve.reason || 'Bạn không duyệt được task này.')
      // The round the person saw on the board: one handed in since is never decided unseen.
      if (!round || round.round_no !== card.rounds_count) return onSay(NEWER_ROUND)
      await approveRound(card, round.round_no)
    })
  const lookAt = async (card: DesignTaskCard) => {
    const asked = ++looking.current
    try {
      const sheet = await read({ name: card.name })
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>(CARD)?.dataset.task : undefined
      if (asked !== looking.current || focused !== card.name || document.querySelector(OVERLAY)) return
      const pictures = lookPictures(card, sheet)
      if (!pictures.length) return onSay(NO_PICTURE)
      // A Creative Lead decides the round they are looking at from the lightbox, as the server allows.
      const seen = mayDecide ? lookedRound(sheet) : null
      const review: Review | undefined =
        seen === null
          ? undefined
          : {
              onApprove: sheet.actions.approve.allowed ? () => void once(() => approveRound(card, seen)) : undefined,
              onReturn: sheet.actions.return.allowed ? () => onDecide(card.name) : undefined,
            }
      setLook({ card, pictures, review })
    } catch (error) {
      onSay(errorText(error as UiError))
    }
  }

  // What the listeners, bound once, read when a key is pressed.
  const latest = useRef({ cards, enabled, mayDecide, approveCard, lookAt, onDecide })
  useEffect(() => {
    latest.current = { cards, enabled, mayDecide, approveCard, lookAt, onDecide }
  })

  useEffect(() => {
    let spaceTaken = false
    const onKeyDown = (event: KeyboardEvent) => {
      const current = latest.current
      if (!current.enabled) return
      const element = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>(CARD) : null
      const focused = (element && current.cards.find((card) => card.name === element.dataset.task)) ?? null
      const key = boardKey(event, focused, current.mayDecide)
      if (!key) return
      event.preventDefault()
      if (key === 'next' || key === 'prev') {
        const list = cardElements()
        const at = element ? list.indexOf(element) : -1
        const to = key === 'next' ? (list[at + 1] ?? (at < 0 ? list[0] : undefined)) : at < 0 ? list.at(-1) : list[at - 1]
        to?.focus()
        to?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
        return
      }
      if (key === 'help') return setHelp(true)
      if (event.repeat || !focused) return
      if (key === 'look') {
        // The card's own space bar (and the click a button gets when it is let go) gives way to this quick look.
        event.stopPropagation()
        spaceTaken = true
        void current.lookAt(focused)
      } else if (key === 'approve') void current.approveCard(focused)
      else current.onDecide(focused.name)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== ' ' || !spaceTaken) return
      spaceTaken = false
      event.preventDefault()
      event.stopPropagation()
    }
    // Capture: the board decides before the focused card does.
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('keyup', onKeyUp, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('keyup', onKeyUp, true)
    }
  }, [])

  const closeLook = () => {
    const name = look?.card.name
    setLook(null)
    // Back on the board, focus goes to the card the quick look was opened from.
    if (name) cardElement(name)?.focus()
  }
  const quickLook = look ? (
    <Suspense fallback={null}>
      <DesignLightbox pictures={look.pictures} index={0} onClose={closeLook} review={look.review} />
    </Suspense>
  ) : null
  return { quickLook, help, setHelp }
}

const SHORTCUTS: { keys: string[]; text: string; lead?: true }[] = [
  { keys: ['J', 'K'], text: 'Thẻ sau, thẻ trước' },
  { keys: ['Space'], text: 'Xem nhanh ảnh' },
  { keys: ['Enter'], text: 'Mở task' },
  { keys: ['A'], text: 'Duyệt bài đang chờ', lead: true },
  { keys: ['R'], text: 'Trả sửa (cần lý do)', lead: true },
  { keys: ['Ctrl', 'K'], text: 'Tìm nhanh' },
]

/** The "?" of the board's head: the keys of the board, A and R only for a Creative Lead. The ? key opens it too. */
export function ShortcutHint({ open, onOpenChange, mayDecide }: { open: boolean; onOpenChange: (open: boolean) => void; mayDecide: boolean }) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary" aria-label="Phím tắt" aria-keyshortcuts="?" title="Phím tắt (?)" className="mobile:hidden">
          ?
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Phím tắt của bảng" className="p-3">
        <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[13px]">
          {SHORTCUTS.filter((entry) => mayDecide || !entry.lead).map((entry) => (
            <div key={entry.text} className="contents">
              <dt className="flex gap-1">
                {entry.keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </dt>
              <dd className="m-0">{entry.text}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}
