import { useEffect, useRef, useState } from 'react'
import type { UiError } from '@vet/ui'
import { claimCategory, type ClaimEntry, claimWithUndo, DESIGN_PRIORITY_LABEL, isOrderTask, type MoveRunner, skuLabel, taskShareLink, type Undoable, unclaimWithUndo, type UndoMove, useApproveDesignTask, useCancelDesignFix, useClaimDesignTask, useLockDesignPoints, useResumeDesignTask, useSetDesignPriority, useUnclaimDesignTask } from '../../lib/design-board-api'
import type { DesignBoardOptions, DesignPriority, DesignTaskSheet as SheetData } from '../../types/design-board'
import type { Review } from '../design-round-images'
import { addImages, BEGUN, resultTakes, skippedText, type TaskPrefill } from '../design-task-dialogs'
import { buttonStates, MORE, MOVED, type ButtonKey, type EditKey, type EditOpen, type OpenStep, type Step } from './actions'

/** How the sheet claims: the step whenever there is an order category to pick, whatever the task holds already. */
const sheetClaim = (task: SheetData['task'], options: DesignBoardOptions | null): ClaimEntry =>
  isOrderTask(task) && options?.order_categories?.length ? { way: 'step' } : { way: 'direct', category: claimCategory(task) }

/**
 * What a person does on one task, whatever draws it: which step is open, the moves that ask nothing (a claim, a resume, a
 * locked month), what takes one back, the files dropped on the task, and where the focus goes after. `states` says which
 * buttons there are (`buttonStates`); the drawing decides only where they stand.
 */
export function useTaskActions({
  data,
  decide,
  opening,
  options,
  move,
  reviewer,
  claimVia,
  submitHere,
  onCreateFrom,
  onDone,
  onSay,
}: {
  data: SheetData
  decide: boolean
  opening: OpenStep | null
  options: DesignBoardOptions | null
  move: MoveRunner
  reviewer: boolean
  /** How "Nhận việc" takes the task (`claimEntry` for a designer's own screens); without it, as the sheet does. */
  claimVia?: (task: SheetData['task'], options: DesignBoardOptions | null) => ClaimEntry
  /** The hand-in stands open beside the task, not as a step: it takes the files dropped. */
  submitHere?: (files: File[]) => void
  onCreateFrom: (prefill: TaskPrefill) => void
  onDone: (message: string, decided?: boolean, takeBack?: () => void) => void
  onSay: (message: string) => void
}) {
  const { task } = data
  const [asking, setAsking] = useState<Step | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  // Image files dropped on the sheet, which the step they opened takes as picked.
  const [dropped, setDropped] = useState<File[] | null>(null)
  // One undo at a time: a second click while the first is on its way sends nothing.
  const undoing = useRef(false)
  const [failure, setFailure] = useState<UiError | null>(null)
  const claim = useClaimDesignTask()
  const unclaim = useUnclaimDesignTask()
  const resume = useResumeDesignTask()
  const cancelFix = useCancelDesignFix()
  const lock = useLockDesignPoints()
  const setPriority = useSetDesignPriority()
  const approve = useApproveDesignTask()
  const bar = useRef<HTMLDivElement>(null)
  const pinnedBar = useRef<HTMLDivElement>(null)
  const opener = useRef<ButtonKey | null>(null)
  // The words of the field pencil that opened the step, when one did (`Editable`'s `data-edit`).
  const pencilOpener = useRef<string | null>(null)
  // After an undo, the move taken back may be made again: the focus goes to its button once it is drawn, or to the menu it is in.
  const refocus = useRef<ButtonKey | typeof MORE | null>(null)
  const states = buttonStates(data)
  const lastRound = data.rounds.at(-1) ?? null
  // A link from a submission's notice opens the decision at once, for a person who may decide, and a card dropped on a
  // column opens the step of its move, for a person who may take it; once only.
  const asked = decide ? (data.actions.approve.allowed && lastRound ? 'decide' : null) : opening && data.actions[opening].allowed && !(submitHere && opening === 'submit') ? opening : null
  // A link never claims by itself: it opens the step only where claiming asks for something.
  const opens = !(asked === 'claim' && claimVia && claimVia(task, options).way !== 'step')
  const step: Step | null = asking ?? (dismissed || !opens ? null : asked)

  const find = (selector: string) => bar.current?.querySelector<HTMLElement>(selector) ?? pinnedBar.current?.querySelector<HTMLElement>(selector)
  useEffect(() => {
    if (!refocus.current) return
    const button = find(`[data-action="${refocus.current}"]`)
    if (!button) return
    button.focus()
    refocus.current = null
  })
  useEffect(() => {
    if (step || !opener.current) return
    const target = `[data-action="${opener.current}"]`
    // A step opened from a field's pencil gives the focus back to that pencil, drawn again once the step closes.
    const pencil = pencilOpener.current ? document.querySelector<HTMLElement>(`[data-edit="${pencilOpener.current}"]`) : null
    // A move picked from the "Việc khác" menu has no button of its own: the focus goes back to that menu's button.
    ;(pencil ?? find(target) ?? find(`[data-action="${MORE}"]`))?.focus()
    opener.current = null
    pencilOpener.current = null
  }, [step])

  const back = () => {
    setAsking(null)
    setDismissed(true)
    setDropped(null)
  }
  // From the lightbox of the last round: "Duyệt" through the call of the decision step, "Trả sửa" opens that step for its reason.
  const review: Review | undefined =
    reviewer && task.status === 'submitted' && lastRound && !step
      ? {
          onApprove: data.actions.approve.allowed
            ? () =>
                void direct(async () => {
                  await move(task.name, 'done', () => approve.run({ task: task.name, seen_round: lastRound.round_no, seen_edits: lastRound.edits }))
                  return `Đã duyệt ${skuLabel(task.sku)}`
                }, true)
            : undefined,
          onReturn: data.actions.return.allowed
            ? () => {
                setFailure(null)
                setAsking('decide')
              }
            : undefined,
        }
      : undefined
  const done = (message: string, undo?: UndoMove) => {
    back()
    // A pause is taken back by resuming: the board shows the card back where it was at once, as it showed it paused.
    const pauseUndo: UndoMove | undefined = step === 'pause' ? (again) => again(task.name, task.status, () => resume.run({ task: task.name })) : undefined
    const way = undo ?? pauseUndo
    onDone(message, step === 'decide', way ? () => takeBack(way, step === 'pause' ? 'pause' : 'edit') : undefined)
  }
  // `reverse`: the button of the move taken back. A refusal replaces the message (and its button) with the server's words.
  const takeBack = async (undo: UndoMove, reverse?: ButtonKey) => {
    if (undoing.current) return
    undoing.current = true
    // A step open beside the message is for a state the undo is about to change.
    back()
    setBusy(true)
    setFailure(null)
    try {
      await undo(move)
      refocus.current = reverse === 'claim' ? reverse : reverse ? MORE : null
      onDone('Đã hoàn tác')
    } catch (error) {
      const refused = error as UiError
      onDone(refused.detail || refused.title)
    } finally {
      setBusy(false)
      undoing.current = false
    }
  }
  // A move that can be taken back says so with the way back, which the message offers as "Hoàn tác"; `reverse` is the
  // button of that move once it is back in the bar.
  const direct = async (work: () => Promise<string | Undoable>, decided = false, reverse?: ButtonKey) => {
    setBusy(true)
    setFailure(null)
    try {
      const said = await work()
      if (typeof said === 'string') onDone(said, decided)
      else onDone(said.message, decided, () => takeBack(said.undo, reverse))
    } catch (error) {
      setFailure(error as UiError)
    } finally {
      setBusy(false)
    }
  }
  // True once the server has taken the level; a refusal is shown by `direct` and the control goes back to the server's.
  const changePriority = async (priority: DesignPriority) => {
    let saved = false
    await direct(async () => {
      await setPriority.run({ task: task.name, priority })
      saved = true
      return `Đã đổi mức ưu tiên ${skuLabel(task.sku)}: ${DESIGN_PRIORITY_LABEL[priority]}`
    })
    return saved
  }
  // Through a promise, so that a browser with no clipboard (a page that is not secure) is told as a refusal is. The shell
  // serves its screens under /workspace (the router's basename), as the link of the Lark card does.
  const copyLink = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(`${location.origin}/workspace${taskShareLink(task.name)}`))
      .then(
        () => onSay('Đã chép link task.'),
        () => onSay('Không chép được link. Hãy chép từ thanh địa chỉ.'),
      )
  const press = (key: ButtonKey) => {
    opener.current = key
    const entry = key === 'claim' ? (claimVia ?? sheetClaim)(task, options) : null
    if (entry?.way === 'wait') return
    if (entry?.way === 'step') {
      setFailure(null)
      setAsking('claim')
    } else if (entry) {
      void direct(
        async () => {
          const taken = await claimWithUndo({ task: task.name, sku: task.sku, seen: task.status, move, claim: claim.run, unclaim: unclaim.run, category: entry.category })
          return task.designer ? BEGUN : taken
        },
        false,
        'claim',
      )
    } else if (key === 'unclaim') {
      void direct(() => unclaimWithUndo({ task: task.name, sku: task.sku, seen: task.status, move, claim: claim.run, unclaim: unclaim.run, category: claimCategory(task) }), false, 'unclaim')
    } else if (key === 'resume') {
      void direct(async () => {
        await resume.run({ task: task.name })
        return `Đã tiếp tục ${skuLabel(task.sku)}`
      })
    } else if (key === 'cancel_fix') {
      void direct(async () => {
        await cancelFix.run({ task: task.name, seen_status: task.status })
        return `Đã huỷ yêu cầu sửa file ${skuLabel(task.sku)}`
      })
    } else if (key === 'lock') {
      void direct(async () => {
        const answer = await lock.run({ tasks: JSON.stringify([task.name]) })
        if (!answer.locked.includes(task.name)) throw { kind: 'server', status: 0, title: 'Máy chủ báo lỗi', detail: MOVED } satisfies UiError
        return `Đã chốt điểm ${skuLabel(task.sku)}`
      })
    } else if (key === 'sibling') {
      onCreateFrom({
        work_type: task.work_type === 'video' ? 'video' : 'design',
        design_store: task.design_store,
        personalized: task.personalized,
        reuse: { name: task.sku_ref ?? '', sku: task.sku ?? '' },
      })
    } else {
      setFailure(null)
      setAsking(key === 'void' && !data.actions.void.allowed && states.withdraw ? 'withdraw' : key)
    }
  }

  // Files dropped on the sheet hand in the work, or add to the round waiting for a decision, for whoever may do that.
  const dropTo = step || busy || !options ? null : data.actions.submit.allowed ? 'submit' : states.edit && lastRound ? 'edit' : null
  const takes = dropTo ? resultTakes(task, dropTo === 'edit' ? (lastRound ?? undefined) : undefined) : null
  // A round that already holds the most images takes no more by a drop.
  const drop =
    dropTo && takes && takes.max > 0
      ? {
          label: `Thả ${takes.types ? 'file' : 'ảnh'} để ${dropTo === 'submit' ? 'gửi kết quả' : 'thêm vào kết quả'}`,
          onDrop: (files: File[]) => {
            if (submitHere && dropTo === 'submit') return submitHere(files)
            // Nothing the step would take: say so, and open nothing.
            const { skipped } = addImages([], files, takes.max, takes.types)
            if (skipped === files.length) return onSay(skippedText(skipped, takes.max, takes.types))
            press(dropTo)
            setDropped(files)
          },
        }
      : null
  // A field of the brief opens the step of its move, for a person who may take it now (no step open, nothing on its way).
  const editable = (key: EditKey): EditOpen | undefined =>
    states[key]?.allowed && !step && !busy && options
      ? (verb) => {
          press(key)
          pencilOpener.current = verb
        }
      : undefined
  return { bar, pinnedBar, states, step, busy, failure, dropped, review, drop, back, done, press, editable, changePriority, copyLink }
}
