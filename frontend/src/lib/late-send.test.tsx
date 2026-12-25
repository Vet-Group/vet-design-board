// @vitest-environment jsdom
import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FrappeContext, type FrappeConfig } from 'frappe-react-sdk'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesignSpace } from '../routes/design/space'
import { flushStep, HOLD_MS, holdStep, LateSendSlot, type LateStep, MAX_MEMBERS, undoStep, useLateAnswered, useLateStep } from './late-send'

vi.mock('./design-board-realtime', () => ({ DesignTaskBridge: () => null }))

interface Call {
  url: string
  init: RequestInit
  answer: (status: number, body?: unknown) => Promise<void>
  fail: () => Promise<void>
}
let calls: Call[] = []
const get = vi.fn()
const heard = vi.fn()
const storage = vi.spyOn(Storage.prototype, 'setItem')

const approve = (task: string): LateStep => ({ kind: 'approve', members: [{ task, name: `SKU-${task}`, method: 'app.approve', args: { task, seen_round: 2, seen_edits: 1 } }] })
const assign: LateStep = { kind: 'assign', to: 'Mận', members: [{ task: 'T1', name: 'SKU-T1', method: 'app.assign', args: { task: 'T1', designer: 'man@example.test', seen_status: 'todo', seen_round: 0, priority: 'High', note: 'Gấp' } }] }
const moveOf = (count: number): LateStep => ({
  kind: 'move',
  to: 'Mận',
  members: Array.from({ length: count }, (_, index) => ({ task: `T${index + 1}`, name: `SKU-T${index + 1}`, method: 'app.assign', args: { task: `T${index + 1}`, seen_round: index } })),
})

const way: { go: (path: string) => void } = { go: () => undefined }
function Screen() {
  const navigate = useNavigate()
  useEffect(() => {
    way.go = navigate
  })
  const step = useLateStep('T1')
  useLateAnswered(heard)
  return <p data-testid="t1">{step ? step.kind : 'free'}</p>
}

/** The space at `/design/*`, as the shell mounts it, and another app beside it. */
function open(slot = false) {
  return render(
    <FrappeContext.Provider value={{ call: { get } } as unknown as FrappeConfig}>
      <MemoryRouter initialEntries={['/design/task/T1']}>
        <Routes>
          <Route path="/design" element={<DesignSpace />}>
            <Route path="*" element={<><Screen />{slot ? <div data-testid="place"><LateSendSlot /></div> : null}</>} />
          </Route>
          <Route path="*" element={<Screen />} />
        </Routes>
      </MemoryRouter>
    </FrappeContext.Provider>,
  )
}

const notice = () => screen.getByRole('status', { name: 'Bước vừa bấm' })
const hold = (step: LateStep) => act(() => void holdStep(step))
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const sent = () => calls.map((call) => (JSON.parse(call.init.body as string) as { task: string }).task)
const leavePage = () => act(() => void window.dispatchEvent(new Event('pagehide')))
const hide = () => {
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  state.mockRestore()
}

beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  window.csrf_token = 'token-1'
  get.mockReset().mockResolvedValue({ message: { rows: [], total: 0 } })
  heard.mockReset()
  storage.mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          calls.push({
            url,
            init,
            answer: (status, body = { message: 'done' }) => act(async () => { resolve(new Response(JSON.stringify(body), { status })); await vi.advanceTimersByTimeAsync(0) }),
            fail: () => act(async () => { reject(new TypeError('Failed to fetch')); await vi.advanceTimersByTimeAsync(0) }),
          })
        }),
    ),
  )
})
afterEach(async () => {
  // Nothing of one test is left in the page's memory for the next.
  act(() => undoStep())
  for (const call of calls) await call.answer(200)
  cleanup()
  open()
  for (const close of screen.queryAllByRole('button', { name: 'Đóng thông báo' })) fireEvent.click(close)
  await wait(HOLD_MS * 2)
  expect(notice().textContent).toBe('')
  cleanup()
  expect(storage).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a step that is held', () => {
  it('sends nothing for its time, then one call as it was pressed, that outlives the tab', async () => {
    open()
    hold(approve('T1'))
    expect(notice().textContent).toBe('Đang duyệt SKU-T1Hoàn tác')
    expect(screen.getByTestId('t1').textContent).toBe('approve')
    await wait(HOLD_MS - 1)
    expect(calls).toHaveLength(0)
    window.csrf_token = 'token-2'
    await wait(1)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('/api/method/app.approve')
    expect(calls[0]!.init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Frappe-CSRF-Token': 'token-2' } })
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ task: 'T1', seen_round: 2, seen_edits: 1 })
    await wait(HOLD_MS * 3)
    expect(calls).toHaveLength(1)
  })

  it('is never sent once taken back, by its button or by Escape in the notice', async () => {
    open()
    hold(assign)
    expect(notice().textContent).toContain('Đang giao SKU-T1 cho Mận')
    fireEvent.click(within(notice()).getByRole('button', { name: 'Hoàn tác' }))
    expect(notice().textContent).toBe('')
    expect(screen.getByTestId('t1').textContent).toBe('free')
    hold(assign)
    fireEvent.keyDown(within(notice()).getByRole('button', { name: 'Hoàn tác' }), { key: 'Escape' })
    await wait(HOLD_MS * 2)
    leavePage()
    expect(calls).toHaveLength(0)
  })

  it('sends all there is to an assignment in one call', async () => {
    open()
    hold(assign)
    await wait(HOLD_MS)
    expect(calls.map((call) => call.url)).toEqual(['/api/method/app.assign'])
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(assign.members[0]!.args)
    await calls[0]!.answer(200)
    expect(notice().textContent).toBe('Đã giao SKU-T1 cho Mận')
  })

  it.each([
    ['another step', () => hold(approve('T2')), ['T1']],
    ['another screen of the space', () => act(() => way.go('/design/queue')), ['T1']],
    ['the space left', () => act(() => way.go('/orders')), ['T1']],
    ['a hidden tab', hide, ['T1']],
    ['a page that goes', leavePage, ['T1']],
  ] as const)('goes out once at %s', async (_what, end, tasks) => {
    open()
    hold(approve('T1'))
    end()
    expect(sent()).toEqual(tasks)
    act(() => undoStep())
    await wait(HOLD_MS * 2)
    expect(sent()).toEqual(tasks)
  })

  it('goes out at most once when two ends meet', async () => {
    const view = open()
    hold(approve('T1'))
    await wait(HOLD_MS)
    leavePage()
    expect(sent()).toEqual(['T1'])
    hold(approve('T2'))
    hide()
    leavePage()
    expect(sent()).toEqual(['T1', 'T2'])
    hold(approve('T3'))
    view.unmount()
    leavePage()
    expect(sent()).toEqual(['T1', 'T2', 'T3'])
    hold(approve('T4'))
    act(() => undoStep())
    act(() => flushStep())
    await wait(HOLD_MS)
    expect(sent()).toEqual(['T1', 'T2', 'T3'])
  })

  it('does not wait for the answer of the one before', () => {
    open()
    hold(approve('T1'))
    hold(approve('T2'))
    expect(sent()).toEqual(['T1'])
    leavePage()
    expect(sent()).toEqual(['T1', 'T2'])
  })
})

describe('several tasks at once', () => {
  it('sends them in one turn and says how many were taken, and what one was refused', async () => {
    open()
    hold(moveOf(3))
    expect(notice().textContent).toContain('Đang chuyển 3 việc cho Mận')
    act(() => flushStep())
    expect(sent()).toEqual(['T1', 'T2', 'T3'])
    await calls[0]!.answer(200)
    await calls[1]!.answer(417, { exc_type: 'ValidationError', _server_messages: JSON.stringify([JSON.stringify({ message: 'Task đã đổi trạng thái.' })]) })
    expect(notice().textContent).toBe('Đang chuyển 3 việc cho Mận')
    await calls[2]!.answer(200)
    expect(notice().textContent).toContain('Đã chuyển 2/3 việc cho Mận')
    expect(notice().textContent).toContain('SKU-T2: Task đã đổi trạng thái.')
    expect(within(notice()).getByRole('link', { name: 'Mở task' }).getAttribute('href')).toBe('/design/task/T2')
    expect(heard).toHaveBeenCalledWith(['T1', 'T2', 'T3'])
  })

  it('takes no more than fifty', async () => {
    open()
    expect(holdStep(moveOf(MAX_MEMBERS + 1))).toBe(false)
    await wait(HOLD_MS)
    expect(notice().textContent).toBe('')
    expect(calls).toHaveLength(0)
  })
})

describe('the answer', () => {
  it('is not told before it is there', async () => {
    open()
    hold(approve('T1'))
    await wait(HOLD_MS * 3)
    expect(notice().textContent).toBe('Đang duyệt SKU-T1')
    expect(screen.getByTestId('t1').textContent).toBe('approve')
    expect(heard).not.toHaveBeenCalled()
    await calls[0]!.answer(200)
    expect(notice().textContent).toBe('Đã duyệt SKU-T1')
    expect(screen.getByTestId('t1').textContent).toBe('free')
    expect(heard).toHaveBeenCalledWith(['T1'])
    await wait(HOLD_MS)
    expect(notice().textContent).toBe('')
  })

  it('offers the next task to decide, in the list the first was opened from', async () => {
    get.mockResolvedValue({ message: { rows: [{ name: 'T1' }, { name: 'T9' }], total: 2 } })
    open()
    hold({ ...approve('T1'), review: { context: { from: 'team', back: '/design/team', names: ['T1'], params: { design_store: 'S1' }, order: 'due asc' } } })
    await wait(HOLD_MS)
    expect(get).not.toHaveBeenCalled()
    await calls[0]!.answer(200)
    const [, asked] = get.mock.calls[0] as [string, { filters: string; order_by: string }]
    expect([JSON.parse(asked.filters), asked.order_by]).toEqual([{ design_store: 'S1', status: 'submitted' }, 'due asc'])
    const next = within(notice()).getByRole('link', { name: 'Task chờ duyệt kế tiếp' })
    expect(next.getAttribute('href')).toBe('/design/task/T9')
    await wait(HOLD_MS * 3)
    expect(notice().textContent).toContain('Đã duyệt SKU-T1')
    fireEvent.click(next)
    expect(notice().textContent).toBe('')
  })

  it('says so when no task waits any more, and nothing of it when that could not be read', async () => {
    open()
    hold({ ...approve('T1'), review: { context: null } })
    act(() => flushStep())
    await calls[0]!.answer(200)
    expect(notice().textContent).toBe('Đã duyệt SKU-T1. Hết task chờ duyệt.')
    get.mockRejectedValue({ httpStatus: 500 })
    hold({ ...approve('T2'), review: { context: null } })
    act(() => flushStep())
    await calls[1]!.answer(200)
    expect(notice().textContent).toBe('Đã duyệt SKU-T2')
  })

  it.each(['before', 'after'] as const)('waits for the person who left the space, when a refusal comes %s they are back', async (when) => {
    open()
    hold(approve('T1'))
    act(() => way.go('/orders'))
    const refuse = () => calls[0]!.answer(417, { exc_type: 'ValidationError', _server_messages: JSON.stringify([JSON.stringify({ message: 'Đã có lần gửi mới hơn.' })]) })
    if (when === 'before') await refuse()
    act(() => way.go('/design/queue'))
    if (when === 'after') await refuse()
    expect(notice().textContent).toContain('SKU-T1: Đã có lần gửi mới hơn.')
    await wait(HOLD_MS * 5)
    act(() => way.go('/design/board'))
    hold(approve('T2'))
    expect(notice().textContent).toContain('SKU-T1: Đã có lần gửi mới hơn.')
    fireEvent.click(within(notice()).getByRole('button', { name: 'Đóng thông báo' }))
    expect(notice().textContent).toBe('Đang duyệt SKU-T2Hoàn tác')
  })

  it.each([
    ['a session that is over', (call: Call) => call.answer(400, { exc_type: 'CSRFTokenError', exception: 'frappe.exceptions.CSRFTokenError: Invalid Request' }), 'SKU-T1: Phiên đã hết hạn. Tải lại trang rồi làm lại.'],
    ['a server that failed', (call: Call) => call.answer(500, {}), 'SKU-T1: Máy chủ báo lỗi'],
    ['a gateway with no answer from the server', (call: Call) => call.answer(504, {}), 'Chưa rõ kết quả của bước duyệt SKU-T1. Mở task để xem.'],
    ['a network that is gone', (call: Call) => call.fail(), 'Chưa rõ kết quả của bước duyệt SKU-T1. Mở task để xem.'],
  ])('is never asked for again after %s', async (_what, end, words) => {
    open()
    hold(approve('T1'))
    await wait(HOLD_MS)
    await end(calls[0]!)
    expect(within(notice()).getByText(words)).toBeTruthy()
    expect(within(notice()).queryByRole('button', { name: /gửi lại|thử lại/i })).toBeNull()
    expect(heard).toHaveBeenCalledWith(['T1'])
    await wait(HOLD_MS * 5)
    leavePage()
    expect(calls).toHaveLength(1)
    expect(within(notice()).getByText(words)).toBeTruthy()
  })
})

it('stands where the page has a place for it', () => {
  open(true)
  hold(approve('T1'))
  expect(within(screen.getByTestId('place')).getByRole('status', { name: 'Bước vừa bấm' }).textContent).toContain('Đang duyệt SKU-T1')
  expect(screen.getAllByRole('status', { name: 'Bước vừa bấm' })).toHaveLength(1)
})
