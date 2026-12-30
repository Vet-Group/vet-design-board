import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine'
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter'
import { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview'
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview'
import { autoScrollForElements, autoScrollWindowForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element'
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { cn, type UiError } from '@vet/ui'
import type { CardDensity } from './board-card'
import { claimCategory, claimNeedsStep, claimWithUndo, columnOf, type MoveRunner, type UndoMove, skuLabel, unclaimWithUndo, useClaimDesignTask, useDesignTaskRead, usePauseDesignTask, useResumeDesignTask, useUnclaimDesignTask } from '../../lib/design-board-api'
import type { DesignActionState, DesignColumnStatus, DesignTaskAction, DesignTaskCard, DesignTaskSheet } from '../../types/design-board'

/** The step of the sheet a dropped card opens, for a move that asks for files, a decision or a reason. */
export type DropStep = 'submit' | 'decide' | 'pause' | 'claim'

interface Lead {
  action: DesignTaskAction
  /** Null: the move asks for nothing and runs as the card drops. */
  step: DropStep | null
}

/**
 * The moves of `vet_design_board/core/design_task_flow.py` that end in each column, in the order they are tried; `resume` only leads to
 * the column the task was paused from, `unclaim` only takes a task in design. Whether the person may take one is the server's answer, never worked out here.
 */
const LEADS_TO: Record<DesignColumnStatus, readonly Lead[]> = {
  todo: [
    { action: 'resume', step: null },
    { action: 'unclaim', step: null },
  ],
  in_progress: [
    { action: 'claim', step: null },
    { action: 'resume', step: null },
  ],
  submitted: [{ action: 'submit', step: 'submit' }],
  returned: [
    { action: 'return', step: 'decide' },
    { action: 'resume', step: null },
  ],
  done: [{ action: 'approve', step: 'decide' }],
  paused: [{ action: 'pause', step: 'pause' }],
}

export const CHECKING = 'Đang kiểm tra task…'
export const NO_MOVE = 'Không có bước nào chuyển task sang cột này.'
/** The reason a resume taken back gives for pausing the task again. */
const UNDO_RESUME = 'Hoàn tác thao tác tiếp tục'
/** The longest reason the server takes (`design_task_flow.MAX_REASON`). */
const MAX_REASON = 1000
export const CROSS_LANE = 'Thả thẻ trong làn của nó: nhận hay trả việc thì thẻ tự sang làn mới; muốn giao cho người khác thì dùng "Giao cho…".'

type DropState = DesignActionState & { lead: Lead | null }

/** What dropping the task on `column` does, by the server's answer for each move: the first move it allows, or why not. */
export function dropState(column: DesignColumnStatus, sheet: DesignTaskSheet): DropState {
  const leads = LEADS_TO[column].filter(
    (lead) => (lead.action !== 'resume' || sheet.task.paused_from === column) && (lead.action !== 'unclaim' || sheet.task.status === 'in_progress'),
  )
  const lead = leads.find((entry) => sheet.actions[entry.action].allowed)
  if (lead) return { allowed: true, reason: null, lead }
  return { allowed: false, reason: (leads[0] && sheet.actions[leads[0].action].reason) || NO_MOVE, lead: null }
}

interface Drag {
  card: DesignTaskCard
  sheet: DesignTaskSheet | null
  error: UiError | null
}

const CARD = 'designTaskCard'
const cardOf = (data: Record<string | symbol, unknown>): DesignTaskCard | null => (data[CARD] as DesignTaskCard | undefined) ?? null
const errorText = (error: UiError): string => error.detail || error.title
/** The lane of a card on a board of lanes by designer: its designer's id, empty for one nobody holds. */
export const laneKey = (card: DesignTaskCard): string => card.designer ?? ''

/** A ring that fades round the card a drop moved, once it is in its new column. */
function flashLanded(task: string, to: DesignColumnStatus) {
  requestAnimationFrame(() => {
    const cards = document.querySelectorAll<HTMLElement>(`[data-column="${to}"] [data-task]`)
    const card = [...cards].find((element) => element.dataset.task === task)
    card?.animate([{ boxShadow: '0 0 0 3px var(--vet-success-dot)' }, { boxShadow: '0 0 0 3px transparent' }], { duration: 600, easing: 'ease-out' })
  })
}

/** Null on the card's own column: no move, nothing to say. */
function stateOf(column: DesignColumnStatus, drag: Drag | null): DropState | null {
  if (!drag || column === columnOf(drag.sheet?.task ?? drag.card)) return null
  if (drag.error) return { allowed: false, reason: errorText(drag.error), lead: null }
  return drag.sheet ? dropState(column, drag.sheet) : { allowed: false, reason: CHECKING, lead: null }
}

/** The column of the board an element of the page is in, if any; a cell of another lane than `lane` is no place for the card (`foreign`). */
function columnAt(target: EventTarget | null, lane: string | null): { column: DesignColumnStatus | null; foreign: boolean } {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  const cell = element?.closest<HTMLElement>('[data-column]')
  if (!cell) return { column: null, foreign: false }
  if (cell.dataset.lane !== undefined && cell.dataset.lane !== lane) return { column: null, foreign: true }
  return { column: (cell.dataset.column as DesignColumnStatus | undefined) ?? null, foreign: false }
}

/**
 * Dragging a card of the board onto another column. As a card starts to move its sheet is read, so each column knows
 * from the server whether its move is open: a column it is not is no drop target and shows the reason, which is also
 * said when the card is let go over it. A move that asks for nothing (claim, give back, resume) runs through the same call as the
 * button of the sheet; one that asks for files, a decision or a reason opens the sheet at that step. The buttons of the
 * sheet stay the way for a keyboard and a screen reader. On a board of lanes a card drops only on a column of its own lane.
 */
export function useBoardDrag(handlers: {
  move: MoveRunner
  onSay: (text: string) => void
  onStep: (task: string, step: DropStep) => void
  /** Says what was done; `undo` takes it back, offered for as long as the message stays. */
  onDone: (message: string, undo: UndoMove) => void
}) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const [over, setOver] = useState<DesignColumnStatus | null>(null)
  const read = useDesignTaskRead().run
  const claim = useClaimDesignTask().run
  const resume = useResumeDesignTask().run
  const unclaim = useUnclaimDesignTask().run
  const pause = usePauseDesignTask().run
  // What the listeners of the drag, bound once, read when they fire.
  const latest = useRef({ drag, over, foreign: false, handlers, read, claim, resume, unclaim, pause })
  useEffect(() => {
    latest.current = { ...latest.current, drag, handlers, read, claim, resume, unclaim, pause }
  })

  useEffect(() => {
    const start = (card: DesignTaskCard) => {
      setDrag({ card, sheet: null, error: null })
      latest.current.read({ name: card.name }).then(
        (sheet) => setDrag((current) => (current?.card.name === card.name ? { ...current, sheet } : current)),
        (error: UiError) => setDrag((current) => (current?.card.name === card.name ? { ...current, error } : current)),
      )
    }
    const land = async (card: DesignTaskCard, sheet: DesignTaskSheet, column: DesignColumnStatus, lead: Lead) => {
      const { handlers: on, claim: claimRun, resume: resumeRun, unclaim: unclaimRun, pause: pauseRun } = latest.current
      if (lead.step) return on.onStep(card.name, lead.step)
      try {
        // An order task with no category is claimed on its sheet, where the category is picked.
        if (lead.action === 'claim' && claimNeedsStep(sheet.task)) return on.onStep(card.name, 'claim')
        if (lead.action === 'claim') {
          const said = await claimWithUndo({ task: card.name, sku: card.sku, seen: sheet.task.status, move: on.move, claim: claimRun, unclaim: unclaimRun, category: claimCategory(sheet.task) })
          on.onDone(said.message, said.undo)
          flashLanded(card.name, 'in_progress')
        } else if (lead.action === 'unclaim') {
          const said = await unclaimWithUndo({ task: card.name, sku: card.sku, seen: sheet.task.status, move: on.move, claim: claimRun, unclaim: unclaimRun, category: claimCategory(sheet.task) })
          on.onDone(said.message, said.undo)
          flashLanded(card.name, 'todo')
        } else {
          // The column the server resumed it to, which is where the pause starts from again.
          const to = (await on.move(card.name, column, () => resumeRun({ task: card.name }))) as DesignColumnStatus
          // The pause is taken up again with the reason it had.
          const earlier = sheet.events.filter((event) => event.event === 'paused').at(-1)?.note
          const reason = (earlier ? `${UNDO_RESUME}: ${earlier}` : UNDO_RESUME).slice(0, MAX_REASON)
          on.onDone(`Đã tiếp tục ${skuLabel(card.sku)}`, (again) => again(card.name, 'paused', () => pauseRun({ task: card.name, seen_status: to, reason })))
          flashLanded(card.name, to)
        }
      } catch (error) {
        on.onSay(errorText(error as UiError))
      }
    }
    const finish = (dropped: DesignColumnStatus | null) => {
      const { drag: current, over: under, foreign } = latest.current
      latest.current.over = null
      latest.current.foreign = false
      setDrag(null)
      setOver(null)
      // Let go over the cell of another lane: nothing takes the card, and the card says why.
      if (!dropped && foreign && current) return latest.current.handlers.onSay(CROSS_LANE)
      // A drop lands only on a column whose move is open; let go over another column, the card says why it stayed.
      const column = dropped ?? under
      const state = column ? stateOf(column, current) : null
      if (!current || !column || !state) return
      if (dropped && state.lead && current.sheet) void land(current.card, current.sheet, column, state.lead)
      else if (!state.allowed && state.reason) latest.current.handlers.onSay(state.reason)
    }
    const track = (event: DragEvent) => {
      const held = latest.current.drag
      const { column, foreign } = columnAt(event.target, held && laneKey(held.card))
      latest.current.over = column
      // Before the held card is known (the first dragenter can come first) no cell is another lane's.
      latest.current.foreign = held !== null && foreign
      setOver(column)
    }
    const stop = combine(
      monitorForElements({
        canMonitor: ({ source }) => cardOf(source.data) !== null,
        onDragStart: ({ source }) => {
          const card = cardOf(source.data)
          if (card) start(card)
        },
        onDrop: ({ location }) => finish((location.current.dropTargets[0]?.data.column as DesignColumnStatus | undefined) ?? null),
      }),
      // A card held near the edge of the window scrolls the page, so a column below the fold can be reached.
      autoScrollWindowForElements({ canScroll: ({ source }) => cardOf(source.data) !== null }),
    )
    window.addEventListener('dragenter', track, true)
    return () => {
      stop()
      window.removeEventListener('dragenter', track, true)
    }
  }, [])

  /** Whether the card being dragged may drop on `column` now; the drop targets ask it again as the card moves. */
  const allows = useCallback((column: DesignColumnStatus) => stateOf(column, latest.current.drag)?.allowed ?? false, [])
  return { dragging: drag?.card.name ?? null, lane: drag ? laneKey(drag.card) : null, over, stateOf: (column: DesignColumnStatus) => stateOf(column, drag), allows }
}

export type BoardDrag = ReturnType<typeof useBoardDrag>

/**
 * What follows the pointer while a card is dragged: its picture and SKU on a small raised tag beside the pointer, not a
 * see-through copy of the whole card that hides the columns it passes over. The picture is the card's own, already
 * loaded, so it is there in the first frame.
 */
export function renderDragPreview(container: HTMLElement, card: DesignTaskCard, source: HTMLElement) {
  const tag = document.createElement('div')
  tag.className =
    'flex max-w-[260px] items-center gap-2 rounded-card border border-line-strong bg-surface p-1.5 pr-3 text-sm font-semibold text-heading shadow-raised'
  const picture = source.querySelector('img')
  if (picture?.complete && picture.naturalWidth) {
    const copy = picture.cloneNode() as HTMLImageElement
    // Drawn now, not lazily: the browser takes its picture of the tag as the drag starts.
    copy.removeAttribute('loading')
    copy.decoding = 'sync'
    copy.className = 'size-9 flex-none rounded-md object-cover'
    tag.append(copy)
  }
  const label = document.createElement('span')
  label.className = cn('min-w-0 truncate', card.sku ? 'font-mono' : 'text-secondary')
  label.textContent = skuLabel(card.sku)
  tag.append(label)
  container.append(tag)
}

/**
 * Cards below the fold of a long column are not laid out until they near the screen: `content-visibility` keeps the
 * height of the last render (the guess of its density until then), and it clips what a card paints outside its box, so
 * the 4px of padding (taken back by the margin) leave room for the drop ring and the shadow of a hovered card.
 */
const SKIPPED = {
  wide: '[content-visibility:auto] [contain-intrinsic-block-size:auto_330px]',
  // A wide card with no picture is about as tall as a compact one with its chips.
  plain: '[content-visibility:auto] [contain-intrinsic-block-size:auto_190px]',
  compact: '[content-visibility:auto] [contain-intrinsic-block-size:auto_150px]',
  // A task taken over from Lark: two lines (`SlimBody`).
  slim: '[content-visibility:auto] [contain-intrinsic-block-size:auto_52px]',
} as const

/** A card of the board that can be dragged to another column; a task taken over from Lark only shows. */
export function DragCard({ card, drag, density, children }: { card: DesignTaskCard; drag: BoardDrag; density: CardDensity; children: ReactNode }) {
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element || card.is_legacy) return undefined
    return draggable({
      element,
      getInitialData: () => ({ [CARD]: card }),
      onGenerateDragPreview: ({ nativeSetDragImage }) =>
        setCustomNativeDragPreview({
          nativeSetDragImage,
          getOffset: pointerOutsideOfPreview({ x: '12px', y: '8px' }),
          render: ({ container }) => renderDragPreview(container, card, element),
        }),
    })
  }, [card])
  return (
    <li ref={ref} data-flip={card.name} className={cn('-m-1 p-1 mobile:mx-0', drag.dragging === card.name ? 'opacity-50' : SKIPPED[card.is_legacy ? 'slim' : density === 'wide' && !card.cover ? 'plain' : density])}>
      {children}
    </li>
  )
}

/**
 * A column of the board as a drop target. While a card is dragged, a column its move is open to is outlined (filled
 * under the pointer), and any other one shows the server's reason over its top. The outline itself does not animate.
 * `lane` makes it the cell of a lane (a designer's id, empty for none): only a card of that lane may drop on it, and a
 * cell of another lane shows nothing.
 */
export function DropColumn({
  status,
  drag,
  lane,
  className,
  children,
  ...props
}: { status: DesignColumnStatus; drag: BoardDrag; lane?: string } & ComponentProps<'section'>) {
  const ref = useRef<HTMLElement>(null)
  const { allows } = drag
  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => {
        const card = cardOf(source.data)
        return card !== null && (lane === undefined || laneKey(card) === lane) && allows(status)
      },
      getData: () => ({ column: status }),
    })
  }, [allows, status, lane])
  const state = lane !== undefined && drag.lane !== lane ? null : drag.stateOf(status)
  return (
    <section
      ref={ref}
      data-column={status}
      data-lane={lane}
      // A cell of a lane has no head over it, and room for the reason while a card is dragged, so it never spills onto the next lane.
      className={cn('relative bg-app', className, lane !== undefined && 'min-h-24', state?.allowed && 'border-dashed border-line-strong', state?.allowed && drag.over === status && 'bg-selected')}
      {...props}
    >
      {children}
      {state && !state.allowed ? (
        <p
          className={cn(
            'absolute inset-x-1.5 z-10 m-0 rounded-control border border-line bg-surface px-2 py-1.5 text-xs text-secondary shadow-pop',
            // A folded column is too narrow to read it; the reason is still said when the card is let go.
            lane === undefined ? 'top-9' : 'top-1.5',
            '[[data-collapsed]_&]:hidden',
            // The check usually answers within a blink: "checking" fades in only if it takes longer, so a quick drag does not flicker.
            state.reason === CHECKING && 'transition-opacity delay-200 duration-150 starting:opacity-0',
          )}
        >
          {state.reason}
        </p>
      ) : null}
    </section>
  )
}

/**
 * Scrolls `element` while a card is held near its edge. Registered on a column's scroll box and on the box that holds
 * the columns, the library walks from the innermost to the outer one, so the column and the board scroll one after the
 * other as the card is held in the same corner.
 */
export const scrollWhileHeld = (element: HTMLElement) => autoScrollForElements({ element, canScroll: ({ source }) => cardOf(source.data) !== null })

/**
 * The cards of a column, in the part of it that scrolls on a computer (the head stays above it, and the reason a drop is
 * refused stays over the column). A card held near its top or bottom edge scrolls it, as the page scrolls near the
 * window's edge. On a phone (`scrolls` false) the page scrolls and this is a plain box.
 */
export function ColumnScroll({ scrolls, className, children, ...props }: { scrolls: boolean } & ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = ref.current
    return element && scrolls ? scrollWhileHeld(element) : undefined
  }, [scrolls])
  return (
    // `-m-2 p-2`: the box spreads over the column's own padding, so the ring and the shadow of a card (and of a hovered one) have room before the box clips them.
    <div ref={ref} data-column-scroll={scrolls || undefined} className={cn('flex flex-col gap-2', scrolls && '-m-2 min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [[data-selecting]_&]:pb-24', className)} {...props}>
      {children}
    </div>
  )
}
