// @vitest-environment jsdom
import { act, cleanup, renderHook,  } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { actions, DESIGNER, fields, NOT_NOW, options, round, sheet } from '../../test-support/design-board-fixtures'
import { claimEntry } from '../../lib/design-board-api'
import type { DesignTaskSheet } from '../../types/design-board'
import { BUTTONS, MOVED, type ButtonKey, type OpenStep } from './actions'
import { useTaskActions } from './use-task-actions'

const runs = { claim: vi.fn(), unclaim: vi.fn(), resume: vi.fn(), cancelFix: vi.fn(), lock: vi.fn(), priority: vi.fn() }
/** What the server answers each of them: the status the task has now, and for the points which tasks were locked. */
const ANSWERS = { claim: 'in_progress', unclaim: 'todo', resume: 'in_progress', cancelFix: 'done', lock: { locked: ['DT-0001'], skipped: [] }, priority: 'in_progress' }
const idle = (run: () => unknown) => ({ run, busy: false })

vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(runs.unclaim),
  useResumeDesignTask: () => idle(runs.resume),
  useCancelDesignFix: () => idle(runs.cancelFix),
  useLockDesignPoints: () => idle(runs.lock),
  useSetDesignPriority: () => idle(runs.priority),
}))

const refused: UiError = { kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã có người nhận.' }

function mount(data: DesignTaskSheet, given: { opening?: OpenStep; categories?: boolean; claimVia?: typeof claimEntry } = {}) {
  const calls = { onCreateFrom: vi.fn(), onDecide: vi.fn(), onDone: vi.fn(), onSay: vi.fn(), submitHere: vi.fn(), move: vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run()) }
  const board = options(given.categories ? { order_categories: [{ name: 'CAT-ORDER', category_name: 'Đổi tên khách', points: 0.5, difficulty: null }] } : {})
  const { result } = renderHook(() =>
    useTaskActions({ data, opening: given.opening ?? null, options: board, claimVia: given.claimVia, ...calls, move: calls.move as never }),
  )
  return { ...calls, result, press: (key: ButtonKey) => act(async () => result.current.press(key)) }
}

beforeEach(() => {
  for (const key of Object.keys(ANSWERS) as (keyof typeof ANSWERS)[]) runs[key].mockReset().mockResolvedValue(ANSWERS[key])
})
afterEach(cleanup)

/** The buttons that act at once; every other opens the step of its own name, but "submit", which the page holds open. */
const AT_ONCE: ButtonKey[] = ['claim', 'unclaim', 'resume', 'sibling', 'lock', 'cancel_fix', 'approve', 'return']

describe('useTaskActions, a button at a time', () => {
  it.each(BUTTONS.map((entry) => entry.key).filter((key) => key !== 'submit' && !AT_ONCE.includes(key)))('"%s" opens its step and calls nothing', async (key) => {
    const { result, press } = mount(sheet({ rounds: [round()], actions: actions(['void']) }))
    expect(result.current.step).toBeNull()
    await press(key)
    expect(result.current.step).toBe(key)
    for (const run of Object.values(runs)) expect(run).not.toHaveBeenCalled()
    act(() => result.current.back())
    expect(result.current.step).toBeNull()
  })

  it('"void" of a requester who may only take the task back opens that step', async () => {
    const { result, press } = mount(sheet({ actions: actions(['priority']) }))
    await press('void')
    expect(result.current.step).toBe('withdraw')
  })

  it('"claim" takes a task at once, with the way back', async () => {
    const { onDone, move, press } = mount(sheet())
    await press('claim')
    expect(move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'in_progress'])
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
    expect(onDone).toHaveBeenCalledWith('Đã nhận việc MUG-ABC61', expect.any(Function))
    await act(async () => onDone.mock.calls[0]![1]())
    expect(runs.unclaim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
    expect(onDone).toHaveBeenLastCalledWith('Đã hoàn tác')
  })

  it('"claim" of an order task asks for the category while there is one to pick, and goes at once with none', async () => {
    const order = sheet({ task: fields({ work_type: 'order' }) })
    const asked = mount(order, { categories: true })
    await asked.press('claim')
    expect(asked.result.current.step).toBe('claim')
    expect(runs.claim).not.toHaveBeenCalled()
    const bare = mount(order)
    await bare.press('claim')
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', category: 'CAT-WRAP' })
  })

  it('"unclaim" gives the task back', async () => {
    const { onDone, press } = mount(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }) }))
    await press('unclaim')
    expect(runs.unclaim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
    expect(onDone).toHaveBeenCalledWith('Đã trả lại việc MUG-ABC61', expect.any(Function))
  })

  it('"resume" goes on with a paused task', async () => {
    const { onDone, press } = mount(sheet({ task: fields({ status: 'paused' }) }))
    await press('resume')
    expect(runs.resume).toHaveBeenCalledWith({ task: 'DT-0001' })
    expect(onDone).toHaveBeenCalledWith('Đã tiếp tục MUG-ABC61')
  })

  it('"cancel_fix" takes back a fix asked of a done order task', async () => {
    const { onDone, press } = mount(sheet({ task: fields({ work_type: 'order', status: 'done', fix_requested: 1 }) }))
    await press('cancel_fix')
    expect(runs.cancelFix).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'done' })
    expect(onDone).toHaveBeenCalledWith('Đã huỷ yêu cầu sửa file MUG-ABC61')
  })

  it('"lock" locks the points, and says when the task moved before', async () => {
    runs.lock.mockResolvedValueOnce({ locked: ['DT-0001'], skipped: [] }).mockResolvedValueOnce({ locked: [], skipped: ['DT-0001'] })
    const { result, onDone, press } = mount(sheet({ task: fields({ status: 'done' }) }))
    await press('lock')
    expect(runs.lock).toHaveBeenCalledWith({ tasks: '["DT-0001"]' })
    expect(onDone).toHaveBeenCalledWith('Đã chốt điểm MUG-ABC61')
    await press('lock')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(result.current.failure?.detail).toBe(MOVED)
  })

  it('"sibling" starts a new task from this one', async () => {
    const { onCreateFrom, press } = mount(sheet({ task: fields({ personalized: 1 }) }))
    await press('sibling')
    expect(onCreateFrom).toHaveBeenCalledWith({ work_type: 'design', design_store: 'E2EDS', personalized: 1, reuse: { name: 'SKU-0001', sku: 'MUG-ABC61' } })
  })

  it('keeps a refusal in the server words, and is free again after it', async () => {
    runs.claim.mockRejectedValueOnce(refused)
    const { result, onDone, press } = mount(sheet())
    await press('claim')
    expect(result.current.failure).toEqual(refused)
    expect(result.current.busy).toBe(false)
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('useTaskActions, what else opens a step', () => {
  it('opens the step a link names once, and only for a person who may take it', () => {
    const may = mount(sheet({ actions: actions(['pause']) }), { opening: 'pause' })
    expect(may.result.current.step).toBe('pause')
    act(() => may.result.current.back())
    expect(may.result.current.step).toBeNull()
    expect(mount(sheet({ actions: actions([], {}, NOT_NOW) }), { opening: 'pause' }).result.current.step).toBeNull()
  })

  it('hands files dropped by the designer who may hand in to the form on the page, and opens no step', async () => {
    const file = new File(['x'], 'art.png', { type: 'image/png' })
    const { result, submitHere } = mount(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['submit']) }))
    await act(async () => result.current.drop!.onDrop([file]))
    expect(submitHere).toHaveBeenCalledExactlyOnceWith([file])
    expect(result.current.step).toBeNull()
    expect(mount(sheet()).result.current.drop).toBeNull()
  })

  it('opens the change of the round that waits with the files dropped, and says a file it cannot take', async () => {
    const waiting = sheet({ task: fields({ status: 'submitted', designer: DESIGNER }), rounds: [round()], actions: actions(['edit_submission']) })
    const { result, onSay } = mount(waiting)
    await act(async () => result.current.drop!.onDrop([new File(['x'], 'notes.txt', { type: 'text/plain' })]))
    expect(onSay).toHaveBeenCalledTimes(1)
    expect(result.current.step).toBeNull()
    const file = new File(['x'], 'art.png', { type: 'image/png' })
    await act(async () => result.current.drop!.onDrop([file]))
    expect(result.current.step).toBe('edit')
    expect(result.current.dropped).toEqual([file])
  })

  it('leaves the decision to the page, from the foot and from the large picture', async () => {
    const waiting = sheet({ task: fields({ status: 'submitted' }), rounds: [round({ edits: 2 })], actions: actions(['approve', 'return']) })
    const { result, onDecide, press } = mount(waiting)
    await press('return')
    act(() => result.current.review!.onApprove!())
    act(() => result.current.review!.onReturn!())
    expect(onDecide.mock.calls).toEqual([['return'], ['approve'], ['return']])
    expect(result.current.step).toBeNull()
    const reads = mount(sheet({ task: fields({ status: 'submitted' }), rounds: [round()], actions: actions(['approve']) }))
    expect(reads.result.current.review).toEqual({ onApprove: expect.any(Function), onReturn: undefined })
  })
})

describe('claiming the way a designer\'s own screens do (`claimVia`)', () => {
  const orderTask = (extra = {}) => sheet({ task: fields({ work_type: 'order', category: null, ...extra }), actions: actions(['claim']) })

  it('sends at once the category the task holds, where the sheet still asks', async () => {
    const own = mount(orderTask({ category: 'CAT-ORDER' }), { categories: true, claimVia: claimEntry })
    await own.press('claim')
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', category: 'CAT-ORDER' })
    expect(own.result.current.step).toBeNull()
    const sheetsWay = mount(orderTask({ category: 'CAT-ORDER' }), { categories: true })
    await sheetsWay.press('claim')
    expect(sheetsWay.result.current.step).toBe('claim')
  })

  it('asks for the category of a task with none', async () => {
    const { result, press } = mount(orderTask(), { categories: true, claimVia: claimEntry })
    await press('claim')
    expect(result.current.step).toBe('claim')
    expect(runs.claim).not.toHaveBeenCalled()
  })

  it('a link opens the step only when there is something to ask', () => {
    expect(mount(orderTask(), { opening: 'claim', categories: true, claimVia: claimEntry }).result.current.step).toBe('claim')
    expect(mount(orderTask({ category: 'CAT-ORDER' }), { opening: 'claim', categories: true, claimVia: claimEntry }).result.current.step).toBeNull()
    expect(runs.claim).not.toHaveBeenCalled()
  })
})
