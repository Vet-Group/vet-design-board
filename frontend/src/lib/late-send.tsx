import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { Button, cn, formatNumber, toUiError } from '@vet/ui'
import { designTaskPath } from './design-board-api'
import { useNextReview, type ListContext } from './list-context'

/**
 * Moves that can be taken back because they are not sent at once: a step waits here for `HOLD_MS`, and undoing it means
 * that no call is ever made. It lives outside React, in the memory of the page and nowhere else, so it outlasts the screen
 * it was pressed on: whatever ends the wait (the time, another step, another screen, a hidden or closed tab) sends it, once.
 */
export const HOLD_MS = 6000
/** The most tasks one step holds. All calls a closing tab still has on their way share 64 KiB in a browser. */
export const MAX_MEMBERS = 50
/** How long the word on a step that was taken stays, when it offers nothing. */
const SAID_MS = 6000

export type LateKind = 'approve' | 'return' | 'assign' | 'move'

/** One call of a step, whole: what the person saw and chose when they pressed. */
export interface LateMember {
  task: string
  /** What the task is called in a message. */
  name: string
  method: string
  args: Readonly<Record<string, unknown>>
}

export interface LateStep {
  kind: LateKind
  members: readonly LateMember[]
  /** Who the tasks go to, for `assign` and `move`. */
  to?: string
  /** Set for a person who decides: the next task that waits for them is offered after this one, in this list. */
  review?: { context: ListContext | null }
}

interface Step extends LateStep {
  id: number
}

interface Failure {
  member: LateMember
  /** The server's refusal, word for word; null when no answer came. */
  words: string | null
}

interface Result {
  id: number
  step: Step
  failures: readonly Failure[]
  /** The next task to decide; null when there is none, undefined while nobody knows. */
  next?: string | null
}

interface Store {
  /** The one step that can still be taken back. */
  held: Step | null
  /** Sent, and not answered yet. */
  sent: readonly Step[]
  results: readonly Result[]
  /** Where the page has a place of its own for the notice. */
  slot: HTMLElement | null
}

let store: Store = { held: null, sent: [], results: [], slot: null }
let timer: ReturnType<typeof setTimeout> | undefined
let lastId = 0
const watchers = new Set<() => void>()
const answered = new Set<(tasks: string[]) => void>()

function change(next: Partial<Store>) {
  store = { ...store, ...next }
  watchers.forEach((watcher) => watcher())
}

const subscribe = (watcher: () => void) => {
  watchers.add(watcher)
  return () => {
    watchers.delete(watcher)
  }
}
const useStore = (): Store => useSyncExternalStore(subscribe, () => store)

/** Takes the held step out, in one go with its timer: every end of the wait goes through here, so only one of them gets it. */
function claim(): Step | null {
  const step = store.held
  if (!step) return null
  clearTimeout(timer)
  change({ held: null })
  return step
}

/** Holds a step until its time is up; one still held goes out now, and nothing waits for its answer. False: too many tasks. */
export function holdStep(step: LateStep): boolean {
  if (!step.members.length || step.members.length > MAX_MEMBERS) return false
  flushStep()
  lastId += 1
  // What was said of the steps before is old news; what they were refused is not.
  change({ held: { ...step, id: lastId }, results: store.results.filter((result) => result.failures.length) })
  timer = setTimeout(flushStep, HOLD_MS)
  return true
}

/** Takes the held step back: nothing of it is sent. */
export const undoStep = (): void => void claim()

/** Sends the held step now. */
export function flushStep(): void {
  const step = claim()
  if (step) void send(step)
}

const SESSION_OVER = 'Phiên đã hết hạn. Tải lại trang rồi làm lại.'

/** One call, never made twice. `keepalive` from the start: the tab may close while it is on its way. */
async function post({ method, args }: LateMember): Promise<{ words: string | null } | null> {
  let response: Response
  try {
    response = await fetch(`/api/method/${method}`, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Frappe-CSRF-Token': window.csrf_token ?? '' },
      body: JSON.stringify(args),
    })
  } catch {
    return { words: null }
  }
  if (response.ok) return null
  // A gateway answers for a server that did not: the move may have been made.
  if (response.status === 502 || response.status === 504) return { words: null }
  const body = (await response.json().catch(() => ({}))) as { exc_type?: string }
  const error = toUiError({ ...body, httpStatus: response.status }, true)
  return { words: body.exc_type === 'CSRFTokenError' || error.kind === 'session' ? SESSION_OVER : error.detail || error.title }
}

async function send(step: Step) {
  // Every call leaves in this turn; none waits for another.
  const calls = step.members.map(post)
  change({ sent: [...store.sent, step] })
  const answers = await Promise.all(calls)
  const failures = answers.flatMap((failure, index) => (failure ? [{ member: step.members[index]!, words: failure.words }] : []))
  change({ sent: store.sent.filter((entry) => entry !== step), results: [...store.results, { id: step.id, step, failures }] })
  const tasks = step.members.map((member) => member.task)
  answered.forEach((read) => read(tasks))
}

const dismiss = (id: number) => change({ results: store.results.filter((result) => result.id !== id) })
const setNext = (id: number, next: string | null) => change({ results: store.results.map((result) => (result.id === id ? { ...result, next } : result)) })

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushStep)
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? flushStep() : undefined))
}

/** The step of this task that is held or on its way: until the server answers it is neither done nor to be made again. */
export function useLateStep(task: string): LateStep | null {
  const { held, sent } = useStore()
  return [...(held ? [held] : []), ...sent].find((step) => step.members.some((member) => member.task === task)) ?? null
}

/** Calls `read` with the tasks of a step once the server answered it, whatever it said. */
export function useLateAnswered(read: (tasks: string[]) => void): void {
  const latest = useRef(read)
  useEffect(() => {
    latest.current = read
  })
  useEffect(() => {
    const call = (tasks: string[]) => latest.current(tasks)
    answered.add(call)
    return () => {
      answered.delete(call)
    }
  }, [])
}

const WORDS: Record<LateKind, { doing: string; done: string; step: string }> = {
  approve: { doing: 'Đang duyệt', done: 'Đã duyệt', step: 'duyệt' },
  return: { doing: 'Đang trả sửa', done: 'Đã trả sửa', step: 'trả sửa' },
  assign: { doing: 'Đang giao', done: 'Đã giao', step: 'giao' },
  move: { doing: 'Đang chuyển', done: 'Đã chuyển', step: 'chuyển' },
}

const toWhom = ({ to }: LateStep) => (to ? ` cho ${to}` : '')
const nameOf = ({ members }: LateStep) => members[0]!.name

/** "Đang duyệt MUG-1": what a step is until the server answered. */
export const lateDoing = (step: LateStep): string => `${WORDS[step.kind].doing} ${step.kind === 'move' ? `${formatNumber(step.members.length)} việc` : nameOf(step)}${toWhom(step)}`

function lateDone({ step, failures }: Result): string {
  const { done } = WORDS[step.kind]
  if (step.kind !== 'move') return `${done} ${nameOf(step)}${toWhom(step)}`
  const all = step.members.length
  return `${done} ${failures.length ? `${formatNumber(all - failures.length)}/` : ''}${formatNumber(all)} việc${toWhom(step)}`
}

const failed = (step: LateStep, { member, words }: Failure) => (words === null ? `Chưa rõ kết quả của bước ${WORDS[step.kind].step} ${member.name}. Mở task để xem.` : `${member.name}: ${words}`)

/** The place a page keeps for the notice, where it covers none of the buttons at its foot. */
export function LateSendSlot() {
  const [element, setElement] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!element) return
    change({ slot: element })
    return () => {
      if (store.slot === element) change({ slot: null })
    }
  }, [element])
  return <div ref={setElement} className="contents" />
}

/** The held step with its "Hoàn tác", and what became of the ones before. Once in the space, whatever screen is open. */
export function LateSendNotice() {
  const { held, sent, results, slot } = useStore()
  const { pathname } = useLocation()
  // Another screen, or the space left: the person went on, so the step does too, and what was taken needs no more words.
  useEffect(
    () => () => {
      flushStep()
      if (store.results.some((result) => !result.failures.length)) change({ results: store.results.filter((result) => result.failures.length) })
    },
    [pathname],
  )
  const notices = (
    <div role="status" aria-label="Bước vừa bấm" className="flex min-w-0 max-w-full flex-col items-end gap-2 empty:hidden mobile:items-stretch">
      {results.map((result) => (
        <ResultNotice key={result.id} result={result} here={pathname} pending={[...sent, ...(held ? [held] : [])]} />
      ))}
      {sent.map((step) => (
        <Strip key={step.id}>
          <p className={SAID}>{lateDoing(step)}</p>
        </Strip>
      ))}
      {held ? (
        <Strip key={held.id} onEscape={undoStep}>
          <p className={SAID}>{lateDoing(held)}</p>
          <Button size="sm" className={TOUCH} onClick={undoStep}>
            Hoàn tác
          </Button>
        </Strip>
      ) : null}
    </div>
  )
  if (slot) return createPortal(notices, slot)
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-end px-4 mobile:bottom-[calc(var(--vet-tabbar-h)+env(safe-area-inset-bottom)+12px)] mobile:justify-center">{notices}</div>
  )
}

const SAID = 'm-0 min-w-0 flex-auto break-words'
const TOUCH = 'shrink-0 mobile:h-11 mobile:px-4'

/** The look of `ActionToast` of @vet/ui, which stands in one fixed place and holds one message at a time. */
function Strip({ onEscape, onHold, className, children }: { onEscape?: () => void; onHold?: (held: boolean) => void; className?: string; children: ReactNode }) {
  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !onEscape) return
        event.stopPropagation()
        onEscape()
      }}
      onMouseEnter={() => onHold?.(true)}
      onMouseLeave={() => onHold?.(false)}
      onFocus={() => onHold?.(true)}
      onBlur={() => onHold?.(false)}
      className={cn('animate-fade-in pointer-events-auto flex min-h-11 min-w-0 max-w-[min(520px,100%)] items-center gap-3 rounded-control bg-ink px-3.5 py-2 text-[13px] text-on-ink shadow-pop', className)}
    >
      {children}
    </div>
  )
}

function ResultNotice({ result, here, pending }: { result: Result; here: string; pending: readonly LateStep[] }) {
  const { id, step, failures, next } = result
  const taken = failures.length === 0
  const lookUp = useNextReview()
  const [held, setHeld] = useState(false)
  // Tasks decided and not answered yet still read as waiting.
  const skip = [...pending, step].flatMap((entry) => entry.members.map((member) => member.task))
  const latest = useRef({ lookUp, skip })
  useEffect(() => {
    latest.current = { lookUp, skip }
  })
  const asking = taken && step.review !== undefined && next === undefined
  const [unread, setUnread] = useState(false)
  useEffect(() => {
    if (!asking) return
    let on = true
    latest.current.lookUp(step.review?.context ?? null, latest.current.skip).then(
      (found) => (on ? setNext(id, found) : undefined),
      () => (on ? setUnread(true) : undefined),
    )
    return () => {
      on = false
    }
  }, [asking, id, step])
  const offered = next && designTaskPath(next) !== here ? next : null
  const leaves = taken && !held && !offered && (!asking || unread)
  useEffect(() => {
    if (!leaves) return
    const gone = setTimeout(() => dismiss(id), SAID_MS)
    return () => clearTimeout(gone)
  }, [leaves, id])

  const close = (
    <button type="button" title="Đóng" aria-label="Đóng thông báo" onClick={() => dismiss(id)} className="grid size-8 shrink-0 place-items-center rounded-control opacity-80 hover:opacity-100 mobile:size-11">
      <X className="size-4" aria-hidden />
    </button>
  )
  return (
    <Strip onHold={setHeld} className={offered ? 'mobile:flex-wrap mobile:gap-y-1' : undefined}>
      {taken ? <p className={cn(SAID, 'mobile:flex-1')}>{`${lateDone(result)}${next === null ? '. Hết task chờ duyệt.' : ''}`}</p> : null}
      {offered ? (
        // On a phone the way on takes a line of its own, under what was said and its close button.
        <Button size="sm" className={cn(TOUCH, 'mobile:order-last mobile:mb-1.5 mobile:basis-full')} asChild>
          <Link to={designTaskPath(offered)} state={step.review?.context ?? null} onClick={(event) => (event.defaultPrevented ? undefined : dismiss(id))}>
            Task chờ duyệt kế tiếp
          </Link>
        </Button>
      ) : null}
      {taken ? null : (
        <div className="grid min-w-0 flex-auto gap-2">
          {step.kind === 'move' ? <p className={SAID}>{lateDone(result)}</p> : null}
          {failures.map((failure) => (
            <div key={failure.member.task} className="flex min-w-0 items-center gap-3">
              <p className={cn(SAID, 'max-h-32 overflow-y-auto')}>{failed(step, failure)}</p>
              {designTaskPath(failure.member.task) === here ? null : (
                <Button size="sm" className={TOUCH} asChild>
                  <Link to={designTaskPath(failure.member.task)}>Mở task</Link>
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {close}
    </Strip>
  )
}
