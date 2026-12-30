import { useCallback, useRef, useState } from 'react'
import { Button, type UiError } from '@vet/ui'
import { Combobox, type ComboOption } from '../../components/combobox'
import { DESIGN_PRIORITIES, DESIGN_PRIORITY_LABEL, skuLabel, useAssignDesignTask, useSetDesignPriority } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignPriority, DesignTaskCard, DesignTaskStatus } from '../../types/design-board'
import { errorText } from './board-keys'

/** The statuses "Giao cho" runs from (`design_task_flow`); the server checks the rest of the rules for each task. */
const ASSIGNABLE: ReadonlySet<DesignTaskStatus> = new Set(['todo', 'in_progress', 'returned', 'paused'])

const PRIORITY_OPTIONS: ComboOption[] = DESIGN_PRIORITIES.map((level) => ({ value: String(level), label: DESIGN_PRIORITY_LABEL[level] }))

/**
 * The board's multi-select: the cards picked by Ctrl+click, Cmd+click or X. It belongs to the filters it was made under
 * (`scope`) and starts again when they change; a card that leaves the board (or whose column folds) is dropped from it
 * for good, except while the board is not read (`cards` is null: an error, offline), which leaves it as it is. While a bulk
 * action runs (`running` says how far) the selection holds still: the run works on the cards picked when it started, and
 * what it leaves selected is set when it ends.
 */
export function useBoardSelection(cards: DesignTaskCard[] | null, scope: string) {
  const [state, setState] = useState<{ scope: string; names: ReadonlySet<string> }>({ scope, names: new Set() })
  const [running, setRunning] = useState<string | null>(null)
  const onBoard = new Set((cards ?? []).map((card) => card.name))
  let names = state.names
  if (state.scope !== scope) {
    names = new Set()
    setState({ scope, names })
  } else if (cards && [...names].some((name) => !onBoard.has(name))) {
    names = new Set([...names].filter((name) => onBoard.has(name)))
    setState({ scope, names })
  }
  const busy = running !== null
  const picked = (cards ?? []).filter((card) => names.has(card.name))
  const toggle = useCallback(
    (name: string) => {
      if (busy) return
      setState((now) => {
        const next = new Set(now.scope === scope ? now.names : [])
        if (!next.delete(name)) next.add(name)
        return { scope, names: next }
      })
    },
    [busy, scope],
  )
  const keep = useCallback((kept: string[]) => setState({ scope, names: new Set(kept) }), [scope])
  const clear = useCallback(() => {
    if (!busy) keep([])
  }, [busy, keep])
  return { names, picked, toggle, keep, clear, busy, running, setRunning }
}

export type BoardSelection = ReturnType<typeof useBoardSelection>

interface BulkAction {
  /** "Đang giao": what the bar says while the run is on its way, before "7/20…". */
  doing: string
  /** "Đã giao": what was done, as the toast tells it. */
  verb: string
  /** What follows the count when all went through: the designer, the priority. */
  target: string
  /** What the skipped tasks could not take: "không giao được". */
  cannot: string
  /** A task whose status cannot take the action, or a Lark one (read-only), is skipped; the server decides for every other. */
  eligible: (card: DesignTaskCard) => boolean
  call: (card: DesignTaskCard) => Promise<unknown>
}

/**
 * The bar at the bottom while cards are selected: "Giao cho…" and "Ưu tiên" run once per task, one after the other, through
 * the calls the sheet uses, so the server checks each task on its own. A failure does not stop the rest; the cards that
 * failed stay selected, with the first reason in the toast, and a run that went through clears the selection. Both pickers
 * are comboboxes, so nothing runs until a choice is confirmed (Enter or a click). The bar stays while a run is on its way,
 * with its progress, even if the filters changed meanwhile and reset the selection. The count is also told by a live
 * region that is always mounted, so a screen reader hears the first selection too.
 */
export function BulkBar({ selection, designers, onSay, onDone }: { selection: BoardSelection; designers: DesignBoardOptions['designers']; onSay: (text: string) => void; onDone: () => void }) {
  const assign = useAssignDesignTask().run
  const setPriority = useSetDesignPriority().run
  const { picked, busy, running } = selection
  const bar = useRef<HTMLDivElement>(null)
  const live = <div role="status" className="sr-only">{picked.length ? `Đã chọn ${picked.length} task` : ''}</div>
  if (!picked.length && !busy) return live

  const run = async ({ doing, verb, target, cannot, eligible, call }: BulkAction) => {
    const todo = picked.filter(eligible)
    const skipped = picked.length - todo.length
    const failed: { card: DesignTaskCard; message: string }[] = []
    try {
      for (const [index, card] of todo.entries()) {
        selection.setRunning(`${doing} ${index + 1}/${todo.length}…`)
        try {
          await call(card)
        } catch (error) {
          failed.push({ card, message: errorText(error as UiError) })
        }
      }
    } finally {
      selection.setRunning(null)
    }
    const note = skipped ? `bỏ qua ${skipped} task ${cannot} ở trạng thái này` : ''
    const done = failed[0]
      ? `${verb} ${todo.length - failed.length}/${todo.length} task; ${skuLabel(failed[0].card.sku)}: ${failed[0].message}`
      : todo.length
        ? `${verb} ${todo.length} task${target}`
        : ''
    onSay(done && note ? `${done}; ${note}` : done || `Đã ${note}`)
    selection.keep(failed.map((entry) => entry.card.name))
    onDone()
    // The bar's own button may be gone with the selection: the focus goes to the first card still selected, else to the first one that was.
    const back = failed[0]?.card.name ?? picked[0]?.name
    // Later than the list that just closed, which gives the focus back to its own button; and only if the person did not
    // move it elsewhere meanwhile (the SKU search, a filter): typed letters would become keys of the board.
    setTimeout(() => {
      const at = document.activeElement
      if (at && at !== document.body && !bar.current?.contains(at)) return
      Array.from(document.querySelectorAll<HTMLElement>('[data-column] [data-task]')).find((element) => element.dataset.task === back)?.focus()
    }, 0)
  }

  const options: ComboOption[] = designers.map((designer) => ({ value: designer.name, label: designer.full_name || designer.name }))
  const give = (designer: string) => {
    const label = options.find((option) => option.value === designer)?.label ?? designer
    return run({
      doing: 'Đang giao',
      verb: 'Đã giao',
      target: ` cho ${label}`,
      cannot: 'không giao được',
      eligible: (card) => !card.is_legacy && ASSIGNABLE.has(card.status),
      call: (card) => assign({ task: card.name, designer, seen_status: card.status }),
    })
  }
  const prioritise = (value: string) => {
    const priority = Number(value) as DesignPriority
    return run({
      doing: 'Đang đổi ưu tiên',
      verb: 'Đã đổi ưu tiên của',
      target: ` thành ${DESIGN_PRIORITY_LABEL[priority]}`,
      cannot: 'không đổi được ưu tiên',
      eligible: (card) => !card.is_legacy && card.status !== 'done',
      call: (card) => setPriority({ task: card.name, priority }),
    })
  }

  return (
    <>
      {live}
      <div
        ref={bar}
        role="region"
        aria-label="Thao tác với các task đã chọn"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4 mobile:bottom-[calc(var(--vet-tabbar-h)+env(safe-area-inset-bottom))] mobile:px-0"
      >
        <div className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-2 shadow-pop mobile:w-full mobile:rounded-b-none mobile:border-x-0 mobile:border-b-0">
          <span className="px-1 text-[13px] font-medium">{running ?? `${picked.length} task đã chọn`}</span>
          <div className="w-44 mobile:min-w-0 mobile:flex-1">
            <Combobox aria-label="Giao cho…" options={options} value="" onChange={(designer) => void give(designer)} placeholder="Giao cho…" emptyText="Không có designer khớp." disabled={busy} />
          </div>
          <div className="w-40 mobile:min-w-0 mobile:flex-1">
            <Combobox aria-label="Ưu tiên" options={PRIORITY_OPTIONS} value="" onChange={(level) => void prioritise(level)} placeholder="Ưu tiên" emptyText="Không có mức nào khớp." disabled={busy} />
          </div>
          <Button size="sm" variant="ghost" className="mobile:h-11" disabled={busy} onClick={selection.clear}>
            Bỏ chọn
          </Button>
        </div>
      </div>
    </>
  )
}
