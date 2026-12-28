import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { roundPictures, type Picture, type Review } from '../../components/design-round-images'
import { Button, Kbd, Popover, PopoverContent, PopoverTrigger, type UiError } from '@vet/ui'
import { claimCategory, claimNeedsStep, claimWithUndo, type MoveRunner, type UndoMove, skuLabel, useApproveDesignTask, useClaimDesignTask, useDesignTaskRead, useUnclaimDesignTask } from '../../lib/design-board-api'
import { BRIEF_PICTURE_LABEL, briefPicture } from '../../lib/task-look'
import type { DesignTaskCard, DesignTaskRound, DesignTaskSheet } from '../../types/design-board'

const DesignLightbox = lazy(() => import('../../components/design-lightbox'))

export type BoardKey = 'next' | 'prev' | 'look' | 'approve' | 'return' | 'help' | 'claim' | 'mine' | 'search' | 'create' | 'clear' | 'select' | 'deselect' | 'filter' | 'date'
/** The keys that act on the board's head (its filters, its "Tạo task", its selection) rather than on a card: the screen answers them. */
export type BoardAction = 'mine' | 'search' | 'create' | 'clear' | 'deselect' | 'filter' | 'date'

/** What lies over the board and keeps the keys: a dialog (the Ctrl+K palette, a form, this hint), an open menu or list, the lightbox, a pin being placed. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .yarl__portal, [data-pin-composer]'
const CARD = '[data-column] [data-task]'

/** Focus a card without the browser's own scroll (it jumps while the card is still gliding), then scroll it just into view. */
const focusCard = (card: HTMLElement | null | undefined) => {
  card?.focus({ preventScroll: true })
  card?.scrollIntoView?.({ block: 'nearest' })
}

/** A key typed into a field is text there, not a shortcut. */
const typedIn = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

export const NO_PICTURE = 'Task chưa có ảnh để xem nhanh.'
export const NEWER_ROUND = 'Task có lần gửi mới hơn trên bảng. Mở task để xem trước khi duyệt.'
export const EDITED_ROUND = 'Designer vừa sửa kết quả. Mở task để xem trước khi duyệt.'

type KeyPress = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target' | 'defaultPrevented'> & Partial<Pick<KeyboardEvent, 'getModifierState'>>

/**
 * The shortcut a key press on the board stands for (J, K, Space, A, R, T, Q, F, D, /, N, X, Shift+X, Escape, ?), or null: a key with Ctrl,
 * Alt or Meta (Ctrl+K is the palette's), a key typed into a field, anything while a dialog, the lightbox or a pin is open,
 * A or R unless the person may decide (`design.task.decide`) on a card waiting for a decision, T unless the card is a task of the board
 * waiting to be taken, N unless the person may create, X (it selects the focused card) unless none is focused, and Escape
 * only for the selection. The hook lets Escape through when nothing is selected. Enter needs no shortcut: it presses the focused card.
 */
export function boardKey(event: KeyPress, focused: DesignTaskCard | null, mayDecide: boolean, root: ParentNode = document, mayCreate = false): BoardKey | null {
  // AltGr reports Ctrl and Alt together: on a layout that types / or ? with it, it is no modifier. A letter under
  // AltGr is a Ctrl+Alt shortcut of something else, so it stays one.
  const altGr = event.getModifierState?.('AltGraph') === true && !/^[a-z]$/i.test(event.key)
  if (event.defaultPrevented || ((event.altKey || event.ctrlKey) && !altGr) || event.metaKey || typedIn(event.target)) return null
  if (root.querySelector(OVERLAY)) return null
  // A key on a cell of the grid starts its editor: F and D (the head's own keys) are text there.
  const inCell = event.target instanceof Element && event.target.closest('[data-cell]') !== null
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
    case 't':
      return focused && focused.status === 'todo' && !focused.is_legacy ? 'claim' : null
    case 'q':
      return 'mine'
    case 'f':
      return inCell ? null : 'filter'
    case 'd':
      return inCell ? null : 'date'
    case '/':
      return 'search'
    case 'n':
      return mayCreate ? 'create' : null
    case 'x':
      return event.shiftKey ? 'clear' : focused ? 'select' : null
    case 'escape':
      return 'deselect'
    default:
      return null
  }
}

export const errorText = (error: UiError): string => error.detail || error.title

/** What the quick look of a card shows: the pictures of its last round, else its cover, else the picture of the brief on its card, else those of its sheet. */
function lookPictures(card: DesignTaskCard, sheet: DesignTaskSheet): Picture[] {
  const last = sheet.rounds.at(-1)
  const pictures = last ? roundPictures(last) : []
  if (pictures.length) return pictures
  if (card.cover_full) return [{ url: card.cover_full, label: skuLabel(card.sku) }]
  const brief = briefPicture(card)
  if (brief) return [{ url: brief, label: BRIEF_PICTURE_LABEL }]
  return sheet.reference_files.map((url, index) => ({ url, label: `Ảnh tham khảo ${index + 1}` }))
}

/** The round the quick look shows, when it is the last one of a task waiting for a decision: the one "Duyệt" names. */
function lookedRound(sheet: DesignTaskSheet): DesignTaskRound | null {
  const last = sheet.rounds.at(-1)
  return sheet.task.status === 'submitted' && last && roundPictures(last).length ? last : null
}

export const cardElement = (name: string): HTMLElement | undefined => Array.from(document.querySelectorAll<HTMLElement>(CARD)).find((element) => element.dataset.task === name)

/** The cards of the column of `name` in J and K order (on a board of lanes the column is several cells), and where `name` stands among them. */
function columnOf(name: string): { list: HTMLElement[]; at: number } | null {
  const element = cardElement(name)
  const status = element?.closest<HTMLElement>('[data-column]')?.dataset.column
  if (!element || !status) return null
  const list = cardElements().filter((entry) => entry.closest<HTMLElement>('[data-column]')?.dataset.column === status)
  return { list, at: list.indexOf(element) }
}

/** The card the focus goes to once `name` leaves its column: the one under it, else the one above. */
export function nextInColumn(name: string): string | null {
  const column = columnOf(name)
  return column ? (column.list[column.at + 1] ?? column.list[column.at - 1])?.dataset.task ?? null : null
}

/** The tasks of the column of `name`, as the board draws them; only itself when it has no card on the board. */
export const columnNames = (name: string): string[] => columnOf(name)?.list.flatMap((card) => card.dataset.task ?? []) ?? [name]

const cardElements = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(CARD)).filter((element) => (typeof element.checkVisibility === 'function' ? element.checkVisibility() : true))

/**
 * The keys of the board, Linear-style: J and K move the focus to the next or the card before (in the order of the
 * columns), Space opens the quick look of the focused card, Enter its page. For who may decide on a card waiting for
 * a decision, A approves the round the board shows, through the same call and checks as "Duyệt" on the page of the task, and R
 * opens that page's "Duyệt kết quả", where sending the work back asks for its reason. T takes a "Chờ làm" card through
 * the call of "Nhận việc"; X selects the focused card (`onSelect`); the keys of the head (Q, F, D, /, N, Shift+X, Escape) are the screen's to answer (`onAction`).
 */
export function useBoardKeys({
  cards,
  enabled,
  mayDecide,
  mayCreate,
  selecting,
  move,
  onSay,
  onDone,
  onDecide,
  onClaimStep,
  onSelect,
  onAction,
  onUndo,
}: {
  cards: DesignTaskCard[]
  enabled: boolean
  mayDecide: boolean
  mayCreate: boolean
  /** Whether Escape is the board's (a selection to drop, no bulk action running); else it goes on to whoever else listens. */
  selecting: boolean
  move: MoveRunner
  onSay: (text: string) => void
  onDone: (message: string, undo?: UndoMove) => void
  onDecide: (task: string) => void
  /** Opens the page of an order task at its claim step, to pick the category. */
  onClaimStep: (task: string) => void
  /** Selects the focused card on X; null where the person may not select (or a bulk action runs): X is then no key of the board. */
  onSelect: ((task: string) => void) | null
  onAction: (action: BoardAction) => void
  /** Takes back the move the toast on screen offers to (Ctrl or Cmd + Z); null while no toast offers one. */
  onUndo: (() => void) | null
}) {
  const read = useDesignTaskRead().run
  const approve = useApproveDesignTask().run
  const claim = useClaimDesignTask().run
  const unclaim = useUnclaimDesignTask().run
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
  // `seen`: the round and the edit of it the person saw (`approve` refuses a round changed since).
  const approveRound = async (card: DesignTaskCard, seen: DesignTaskRound) => {
    const next = nextInColumn(card.name)
    await move(card.name, 'done', () => approve({ task: card.name, seen_round: seen.round_no, seen_edits: seen.edits }))
    onDone(`Đã duyệt ${skuLabel(card.sku)}`)
    // The approved card has left the column: the focus stays in it, on the card that took its place.
    if (next) focusCard(cardElement(next))
  }
  const approveCard = (card: DesignTaskCard) =>
    once(async () => {
      const sheet = await read({ name: card.name })
      const round = sheet.rounds.at(-1)
      if (!sheet.actions.approve.allowed) return onSay(sheet.actions.approve.reason || 'Bạn không duyệt được task này.')
      // The round the person saw on the board: one handed in since is never decided unseen.
      if (!round || round.round_no !== card.rounds_count) return onSay(NEWER_ROUND)
      // Nor one its designer changed after the card was drawn: the approval names the edit on the board, not the read's.
      if (round.edits !== (card.last_edits ?? 0)) return onSay(EDITED_ROUND)
      await approveRound(card, round)
    })
  const claimCard = (card: DesignTaskCard) =>
    once(async () => {
      const sheet = await read({ name: card.name })
      if (!sheet.actions.claim.allowed) return onSay(sheet.actions.claim.reason || 'Bạn không nhận được task này.')
      const next = nextInColumn(card.name)
      // An order task with no category is claimed on its sheet, where the category is picked.
      if (claimNeedsStep(sheet.task)) return onClaimStep(card.name)
      const said = await claimWithUndo({ task: card.name, sku: card.sku, seen: sheet.task.status, move, claim, unclaim, category: claimCategory(sheet.task) })
      onDone(said.message, said.undo)
      // The claimed card has left "Chờ làm": the focus stays in it, on the card that took its place.
      if (next) focusCard(cardElement(next))
    })
  const lookAt = async (card: DesignTaskCard) => {
    const asked = ++looking.current
    try {
      const sheet = await read({ name: card.name })
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>(CARD)?.dataset.task : undefined
      if (asked !== looking.current || focused !== card.name || document.querySelector(OVERLAY)) return
      const pictures = lookPictures(card, sheet)
      if (!pictures.length) return onSay(NO_PICTURE)
      // Who may decide decides the round they are looking at from the lightbox, as the server allows.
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
  const latest = useRef({ cards, enabled, mayDecide, mayCreate, selecting, approveCard, claimCard, lookAt, onDecide, onSelect, onAction, onUndo })
  // A layout effect: a key pressed as soon as the toast is on the screen must already find its undo.
  useLayoutEffect(() => {
    latest.current = { cards, enabled, mayDecide, mayCreate, selecting, approveCard, claimCard, lookAt, onDecide, onSelect, onAction, onUndo }
  })

  useEffect(() => {
    let spaceTaken = false
    const onKeyDown = (event: KeyboardEvent) => {
      const current = latest.current
      // Ctrl or Cmd + Z (not the Shift one, which is redo) is the toast's "Hoàn tác" once, unless a field, a dialog or an open list takes the key.
      if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        if (!current.onUndo || event.defaultPrevented || typedIn(event.target) || document.querySelector(OVERLAY)) return
        event.preventDefault()
        if (event.repeat) return
        const undo = current.onUndo
        // Until the board has drawn again without the toast, a second press finds none.
        latest.current = { ...current, onUndo: null }
        return undo()
      }
      const element = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>(CARD) : null
      const focused = (element && current.cards.find((card) => card.name === element.dataset.task)) ?? null
      const key = boardKey(event, focused, current.mayDecide, document, current.mayCreate)
      // F and D open the filters of the head, which every view has; the other keys are the board's alone.
      if (!key || (!current.enabled && key !== 'filter' && key !== 'date') || (key === 'deselect' && !current.selecting) || (key === 'select' && !current.onSelect)) return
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
      if (event.repeat) return
      if (key === 'mine' || key === 'search' || key === 'create' || key === 'clear' || key === 'deselect' || key === 'filter' || key === 'date') return current.onAction(key)
      if (!focused) return
      if (key === 'select') current.onSelect?.(focused.name)
      else if (key === 'look') {
        // The card's own space bar (and the click a button gets when it is let go) gives way to this quick look.
        event.stopPropagation()
        spaceTaken = true
        void current.lookAt(focused)
      } else if (key === 'approve') void current.approveCard(focused)
      else if (key === 'claim') void current.claimCard(focused)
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
    if (name) focusCard(cardElement(name))
  }
  const quickLook = look ? (
    <Suspense fallback={null}>
      <DesignLightbox pictures={look.pictures} index={0} onClose={closeLook} review={look.review} />
    </Suspense>
  ) : null
  return { quickLook, help, setHelp }
}

const SHORTCUTS: { keys: string[]; text: string; lead?: true; create?: true; mine?: true; select?: true }[] = [
  { keys: ['J', 'K'], text: 'Thẻ sau, thẻ trước (cả khi đang mở task, cùng cột)' },
  { keys: ['Space'], text: 'Xem nhanh ảnh' },
  { keys: ['Enter'], text: 'Mở task' },
  { keys: ['A'], text: 'Duyệt kết quả đang chờ', lead: true },
  { keys: ['R'], text: 'Trả sửa (cần lý do)', lead: true },
  { keys: ['T'], text: 'Nhận việc (thẻ Chờ làm)' },
  { keys: ['Q'], text: 'Bật hoặc tắt', mine: true },
  { keys: ['F'], text: 'Lọc' },
  { keys: ['D'], text: 'Ngày' },
  { keys: ['/'], text: 'Tìm SKU' },
  { keys: ['N'], text: 'Tạo task', create: true },
  { keys: ['X'], text: 'Chọn hoặc bỏ chọn thẻ (Ctrl hoặc Cmd + nhấp cũng được)', select: true },
  { keys: ['Esc'], text: 'Bỏ chọn các thẻ', select: true },
  { keys: ['Shift', 'X'], text: 'Xoá lọc' },
  { keys: ['Ctrl', 'K'], text: 'Tìm nhanh' },
  { keys: ['Ctrl', 'Z'], text: 'Hoàn tác khi thông báo có nút "Hoàn tác" (Cmd + Z cũng được)' },
]

/** The "?" of the board's head: the keys of the board, A and R only for who may decide, N only for who may create, X and Esc only for who may select. The ? key opens it too. */
export function ShortcutHint({ open, onOpenChange, mayDecide, mayCreate, maySelect, mineLabel }: { open: boolean; onOpenChange: (open: boolean) => void; mayDecide: boolean; mayCreate: boolean; maySelect: boolean; mineLabel: string }) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary" aria-label="Phím tắt" aria-keyshortcuts="?" title="Phím tắt (?)" className="mobile:hidden">
          ?
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Phím tắt của bảng" className="p-3">
        <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[13px]">
          {SHORTCUTS.filter((entry) => (mayDecide || !entry.lead) && (mayCreate || !entry.create) && (maySelect || !entry.select)).map((entry) => (
            <div key={entry.text} className="contents">
              <dt className="flex gap-1">
                {entry.keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </dt>
              <dd className="m-0">{entry.mine ? `${entry.text} "${mineLabel}"` : entry.text}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}
