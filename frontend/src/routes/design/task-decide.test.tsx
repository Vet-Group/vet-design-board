// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allowForLoadedMachine, mockViewport, query } from '@vet/ui/test-support'
import { flushStep, undoStep } from '../../lib/late-send'
import { actions, DESIGNER, fields, NOT_NOW, options, round, row, SELLER, sheet } from '../../test-support/design-board-fixtures'
import { pressMove, renderTaskPage } from '../../test-support/task-page'
import type { DesignPin, DesignTaskSheet } from '../../types/design-board'

const runs = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn() }))
const reload = vi.fn()
const refetch = vi.fn()
const get = vi.fn()
const post = vi.fn()
const state: { sheet: DesignTaskSheet | null } = { sheet: null }

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-board-api', async (importOriginal) => {
  const idle = (run: () => unknown = () => undefined) => ({ run, busy: false })
  return {
    ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
    useDesignTask: () => ({ ...query(state.sheet), reload, refetch }),
    useDesignBoardOptions: () => query(options()),
    useAddDesignPin: () => idle(runs.add),
    useRemoveDesignPin: () => idle(runs.remove),
    ...Object.fromEntries(
      ['Create', 'Claim', 'Unclaim', 'Resume', 'Submit', 'Pause', 'Assign', 'Update', 'Void', 'Withdraw', 'Revise', 'Annotate'].map((name) => [`use${name}DesignTask`, () => idle()]),
    ),
    useCancelDesignFix: () => idle(),
    useLockDesignPoints: () => idle(),
    useSetDesignPriority: () => idle(),
    useEditSubmission: () => idle(),
    useRecallSubmission: () => idle(),
    useVoidDesignSku: () => idle(),
    useWithdrawDesignApproval: () => idle(),
    useChangeDesignCategory: () => idle(),
    useAddDesignComment: () => idle(),
    useSkuLookup: () => query(null),
    useDesignDuplicates: () => query([]),
  }
})

allowForLoadedMachine()

const OTHER = 'other@example.test'
const V2 = '/private/files/v2.png'
const pin = (name: string, extra: Partial<DesignPin> = {}): DesignPin => ({ name, file_url: V2, x: 0.25, y: 0.5, note: `Ý ${name}`, author: 'lead@example.test', author_name: null, creation: '2026-12-03 10:00:00', mine: 1, ...extra })
const waiting = ({ pins = [] as DesignPin[], may = ['approve', 'return'] as Parameters<typeof actions>[0], files = V2 as string | null, extra = {} as Partial<DesignTaskSheet['task']> } = {}) =>
  sheet({
    task: fields({ status: 'submitted', designer: OTHER, first_designer: OTHER, rounds_count: 2, ...extra }),
    rounds: [
      round({ decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 12:00:00', result_files: '/private/files/v1.png' }),
      round({ round_no: 2, result_files: files, edits: 1, pins }),
    ],
    actions: actions(may, {}, NOT_NOW),
  })
const DECIDE = ['design.board.read', 'design.task.decide']
const open = (data: DesignTaskSheet, { search = '', features = DECIDE } = {}) => {
  state.sheet = data
  return renderTaskPage(data.task.name, { search, features, get })
}

const foot = () => screen.getByRole('region', { name: 'Thao tác với task' })
const move = (name: 'Duyệt' | 'Trả sửa') => within(foot()).getByRole<HTMLButtonElement>('button', { name })
const notice = () => screen.getByRole('status', { name: 'Bước vừa bấm' })
const panel = () => screen.getByRole('region', { name: 'Quyết định của bạn' })
const words = () => within(panel()).getByRole<HTMLTextAreaElement>('textbox', { name: /Lời dặn chung/ })
const lines = () => within(panel()).queryAllByRole<HTMLInputElement>('textbox', { name: /cần sửa gì$/ })
const picture = () => screen.getByRole('button', { name: /^Bấm vào hình để đánh dấu/ })
/** A click at that part of the picture, which is 200 by 100 on the screen. */
const click = (x: number, y: number) => {
  picture().getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 100, right: 300, bottom: 150, x: 100, y: 50, toJSON: () => ({}) })
  return act(async () => void fireEvent.click(picture(), { clientX: 100 + 200 * x, clientY: 50 + 100 * y, detail: 1 }))
}
const send = () => act(async () => flushStep())
const sent = () => post.mock.calls.map(([url, init]) => [String(url).split('.').at(-1), JSON.parse((init as RequestInit).body as string)])

beforeEach(() => {
  mockViewport(1440)
  for (const run of Object.values(runs)) run.mockReset()
  let made = 0
  runs.add.mockImplementation(async () => `NEW${++made}`)
  runs.remove.mockResolvedValue(null)
  reload.mockReset()
  refetch.mockReset().mockResolvedValue(null)
  get.mockReset().mockResolvedValue({ message: { rows: [], total: 0 } })
  post.mockReset().mockImplementation(async (url: string) => new Response(JSON.stringify({ message: url.endsWith('approve') ? 'done' : 'returned' }), { status: 200 }))
  vi.stubGlobal('fetch', post)
})
afterEach(async () => {
  act(() => undoStep())
  for (const close of screen.queryAllByRole('button', { name: 'Đóng thông báo' })) fireEvent.click(close)
  cleanup()
  vi.unstubAllGlobals()
})

describe('deciding on the page of a task', () => {
  it('says whose task waits, and to who handed in their own that it is theirs to decide', () => {
    open(waiting())
    expect(foot().textContent).toContain('other@example.test đang chờ bạn quyết.')
    cleanup()
    open(waiting({ extra: { designer: DESIGNER } }))
    expect(foot().textContent).toContain('Task của chính bạn đang chờ bạn quyết.')
    cleanup()
    open(waiting({ may: [], extra: { designer: DESIGNER } }))
    expect(foot().textContent).toMatch(/Đã gửi, đang chờ .* duyệt\./)
  })

  it('approves what the person saw, a while after the press and not before', async () => {
    open(waiting())
    expect(foot().textContent).toContain('other@example.test đang chờ bạn quyết.')
    await pressMove('Duyệt')
    expect(notice().textContent).toContain('Đang duyệt MUG-ABC61')
    expect(screen.getByText('Đang duyệt')).toBeTruthy()
    expect([move('Duyệt').disabled, move('Trả sửa').disabled]).toEqual([true, true])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(post).not.toHaveBeenCalled()
    await send()
    expect(sent()).toEqual([['approve', { task: 'DT-0001', seen_round: 2, seen_edits: 1 }]])
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('takes a decision back whole, with the words still there', async () => {
    open(waiting())
    await userEvent.type(words(), 'Chữ nhỏ quá')
    await pressMove('Trả sửa')
    expect(words().readOnly).toBe(true)
    await userEvent.click(within(notice()).getByRole('button', { name: 'Hoàn tác' }))
    expect(move('Trả sửa').disabled).toBe(false)
    expect(words()).toHaveProperty('value', 'Chữ nhỏ quá')
    expect(words().readOnly).toBe(false)
    await send()
    expect(post).not.toHaveBeenCalled()
  })

  it('sends nothing back without a spot or a word, and says what is missing', async () => {
    open(waiting())
    await pressMove('Trả sửa')
    expect(within(panel()).getByText('Ghi lời dặn hoặc đánh dấu một chỗ trên hình trước khi trả sửa.')).toBeTruthy()
    expect(document.activeElement).toBe(words())
    expect(notice().textContent).toBe('')
    await userEvent.type(words(), 'Sai màu')
    expect(within(panel()).queryByText(/^Ghi lời dặn hoặc/)).toBeNull()
    await pressMove('Trả sửa')
    await send()
    expect(sent()).toEqual([['return_', { task: 'DT-0001', seen_round: 2, seen_edits: 1, reason: 'Sai màu' }]])
  })

  it('leads with sending back once spots are marked, and speaks for them', async () => {
    open(waiting({ pins: [pin('P1'), pin('P2')] }))
    expect(foot().textContent).toContain('Trả lại other@example.test với 2 chỗ cần sửa.')
    expect(within(panel()).getByRole('heading', { name: 'Bạn đánh dấu 2 chỗ' })).toBeTruthy()
    await pressMove('Trả sửa')
    await send()
    expect(sent()[0]![1]).toMatchObject({ reason: 'Xem 2 chỗ đã ghim' })
  })

  it('shows the refusal of the server word for word, and the task as it is then', async () => {
    post.mockImplementation(async () => new Response(JSON.stringify({ exc_type: 'ValidationError', _server_messages: JSON.stringify([JSON.stringify({ message: 'Designer vừa sửa kết quả. Xem lại rồi duyệt.' })]) }), { status: 417 }))
    open(waiting())
    await pressMove('Duyệt')
    await send()
    expect(await within(notice()).findByText('MUG-ABC61: Designer vừa sửa kết quả. Xem lại rồi duyệt.')).toBeTruthy()
    await waitFor(() => expect(move('Duyệt').disabled).toBe(false))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('offers the next task to decide once the server took this one', async () => {
    get.mockResolvedValue({ message: { rows: [row({ name: 'DT-0001' }), row({ name: 'DT-0009' })], total: 2 } })
    open(waiting())
    await pressMove('Duyệt')
    expect(get).not.toHaveBeenCalled()
    await send()
    await userEvent.click(await within(notice()).findByRole('link', { name: 'Task chờ duyệt kế tiếp' }))
    await waitFor(() => expect(screen.getByTestId('at').textContent).toBe('/design/task/DT-0009'))
  })

  it('decides from the large picture as from the foot', async () => {
    open(waiting())
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const older = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(within(older).queryByRole('button', { name: 'Duyệt' })).toBeNull()
    fireEvent.keyDown(document.querySelector('.yarl__container') as HTMLElement, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(notice().textContent).toContain('Đang duyệt MUG-ABC61'))
  })
})

describe('marking what to fix', () => {
  it('puts a spot where the picture is clicked and saves it once its words are written', async () => {
    open(waiting())
    await click(0.25, 0.75)
    expect(document.activeElement).toBe(lines()[0])
    await userEvent.type(lines()[0]!, 'Viền dày quá{Enter}')
    expect(runs.add).toHaveBeenCalledWith({ task: 'DT-0001', round_no: 2, file_url: V2, x: 0.25, y: 0.75, note: 'Viền dày quá' })
    expect(reload).toHaveBeenCalled()
    // It stands there before the task is read again, and once after.
    expect(screen.getByRole('button', { name: 'Ghim 1: Viền dày quá' }).style.left).toBe('25%')
    expect(lines().map((line) => line.value)).toEqual(['Viền dày quá'])
  })

  it('takes a spot with no words yet along to the next click, and saves one that has them', async () => {
    open(waiting())
    await click(0.1, 0.1)
    await click(0.2, 0.2)
    expect(lines()).toHaveLength(1)
    await userEvent.type(lines()[0]!, 'Lệch')
    await click(0.8, 0.8)
    await waitFor(() => expect(lines()).toHaveLength(2))
    expect(runs.add).toHaveBeenCalledTimes(1)
    expect(runs.add).toHaveBeenCalledWith(expect.objectContaining({ x: 0.2, y: 0.2, note: 'Lệch' }))
    expect(lines()[1]).toHaveProperty('value', '')
  })

  it('saves the words being written before the work is sent back', async () => {
    open(waiting())
    await click(0.5, 0.5)
    await userEvent.type(lines()[0]!, 'Đổi màu')
    await pressMove('Trả sửa')
    await waitFor(() => expect(notice().textContent).toContain('Đang trả sửa MUG-ABC61'))
    expect(runs.add).toHaveBeenCalledTimes(1)
    await send()
    expect(sent()[0]![1]).toMatchObject({ reason: 'Xem 1 chỗ đã ghim' })
  })

  it('does not send the work back with a spot that says nothing, or that the server refused', async () => {
    open(waiting())
    await click(0.5, 0.5)
    await pressMove('Trả sửa')
    expect(await within(panel()).findByText('Ghi chỗ này cần sửa gì, hoặc bấm Xoá.')).toBeTruthy()
    runs.add.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Mỗi lần gửi ghim tối đa 30 điểm.' })
    await userEvent.type(lines()[0]!, 'Đổi màu')
    await pressMove('Trả sửa')
    expect(await within(panel()).findByText('Mỗi lần gửi ghim tối đa 30 điểm.')).toBeTruthy()
    expect(notice().textContent).toBe('')
    expect(lines()[0]).toHaveProperty('value', 'Đổi màu')
  })

  it('works from the keyboard: Enter for the middle, arrows to move, Enter to write, Delete to drop', async () => {
    open(waiting())
    picture().focus()
    await userEvent.keyboard('{Enter}')
    const spot = () => screen.getByRole('button', { name: /^Chỗ 1 mới/ })
    await waitFor(() => expect(document.activeElement).toBe(spot()))
    await userEvent.keyboard('{ArrowRight}{ArrowUp}')
    expect([spot().style.left, spot().style.top]).toEqual(['52%', '48%'])
    await userEvent.keyboard('{Enter}')
    expect(document.activeElement).toBe(lines()[0])
    await userEvent.keyboard('Giữa{Enter}')
    expect(runs.add).toHaveBeenCalledWith(expect.objectContaining({ x: 0.52, y: 0.48, note: 'Giữa' }))
    picture().focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{Delete}')
    expect(screen.queryByRole('button', { name: /^Chỗ 2 mới/ })).toBeNull()
    expect(document.activeElement).toBe(picture())
    screen.getByRole('button', { name: 'Ghim 1: Giữa' }).focus()
    await userEvent.keyboard('{Delete}')
    await waitFor(() => expect(lines()).toHaveLength(0))
    expect(runs.remove).toHaveBeenCalledWith({ task: 'DT-0001', pin: 'NEW1' })
  })

  it('changes the words of a spot of theirs, the new ones there before the old ones go', async () => {
    const order: string[] = []
    runs.add.mockImplementation(async () => (order.push('add'), 'NEW1'))
    runs.remove.mockImplementation(async () => void order.push('remove'))
    open(waiting({ pins: [pin('P1'), pin('P2', { mine: 0, author_name: 'Chị Lan' })] }))
    expect(within(panel()).getByRole('heading', { name: 'Đã đánh dấu 2 chỗ' })).toBeTruthy()
    // One of another person only reads.
    expect(lines().map((line) => line.value)).toEqual(['Ý P1'])
    await userEvent.clear(lines()[0]!)
    fireEvent.blur(lines()[0]!)
    expect(lines()[0]).toHaveProperty('value', 'Ý P1')
    await userEvent.type(lines()[0]!, ' rõ hơn{Enter}')
    await waitFor(() => expect(order).toEqual(['add', 'remove']))
    expect(runs.add).toHaveBeenCalledWith({ task: 'DT-0001', round_no: 2, file_url: V2, x: 0.25, y: 0.5, note: 'Ý P1 rõ hơn' })
    expect(lines().map((line) => line.value)).toEqual(['Ý P1 rõ hơn'])
  })

  it('removes a spot, not saving what was being changed in its line', async () => {
    open(waiting({ pins: [pin('P1')] }))
    await userEvent.type(lines()[0]!, ' thêm')
    await userEvent.click(within(panel()).getByRole('button', { name: 'Xoá chỗ 1' }))
    await waitFor(() => expect(lines()).toHaveLength(0))
    expect(runs.add).not.toHaveBeenCalled()
    expect(foot().textContent).toContain('đang chờ bạn quyết.')
  })

  it('goes from a number on the picture to its line', async () => {
    open(waiting({ pins: [pin('P1'), pin('P2')] }))
    await userEvent.click(screen.getByRole('button', { name: 'Ghim 2: Ý P2' }))
    expect(document.activeElement).toBe(lines()[1])
  })

  it('is for the pictures side by side, the way they stand first on a phone too', async () => {
    mockViewport(390)
    open(waiting())
    expect(picture()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Chồng lên nhau' }))
    expect(screen.queryByRole('button', { name: /^Bấm vào hình/ })).toBeNull()
    expect(within(panel()).getByText('Muốn đánh dấu chỗ cần sửa thì chuyển về Cạnh nhau')).toBeTruthy()
  })

  it('shows the mockup of the version only to look at, and leads back to the result to mark a spot', async () => {
    const data = waiting({ pins: [pin('P1')] })
    data.rounds[1]!.mockups = ['/private/files/shirt.jpg']
    open(data)
    const after = () => within(screen.getByRole('region', { name: 'Thiết kế' }))
    await userEvent.click(after().getByRole('button', { name: 'Mockup' }))
    expect(after().getByRole('img', { name: 'Mockup V2' }).getAttribute('src')).toBe('/private/files/shirt.jpg')
    expect(screen.queryByRole('button', { name: /^Bấm vào hình/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ghim 1: Ý P1' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Tải shirt.jpg' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Chồng lên nhau/ }).getAttribute('aria-disabled')).toBe('true')
    // What was said of the result stays, and a word may be added.
    expect(lines()).toHaveLength(1)
    await userEvent.click(after().getByRole('button', { name: 'Hình in' }))
    expect(picture()).toBeTruthy()
  })

  it('says how to mark a spot while the mockup shows', async () => {
    const data = waiting()
    data.rounds[1]!.mockups = ['/private/files/shirt.jpg']
    open(data)
    await userEvent.click(screen.getByRole('button', { name: 'Mockup' }))
    expect(within(panel()).getByText('Muốn đánh dấu chỗ cần sửa thì chuyển về Hình in')).toBeTruthy()
  })

  it('has words only for a version with no picture', () => {
    open(waiting({ files: null }))
    expect(screen.queryByRole('button', { name: /^Bấm vào hình/ })).toBeNull()
    expect(within(panel()).getAllByRole('textbox')).toHaveLength(1)
    expect(words().placeholder).toBe('Bắt buộc khi trả sửa')
  })
})

describe('the link to a decision', () => {
  it('brings the new version into sight, with the page ready to decide', () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    open(waiting(), { search: '?decide=1' })
    expect(scrolled).toHaveBeenCalled()
    expect(picture()).toBeTruthy()
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it.each([
    ['a designer', ['design.board.read', 'design.task.work']],
    ['a Creative Lead who does not decide', ['design.board.read', 'design.task.manage']],
    ['another requester', ['design.board.read', 'design.task.create']],
  ])('is the page to read, with no error, for %s', (_who, features) => {
    open(waiting({ may: [] }), { search: '?decide=1', features })
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy()
    expect(within(foot()).queryByRole('button', { name: /Duyệt|Trả sửa/ })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Quyết định của bạn' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Bấm vào hình/ })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('goes by what the server allows on the task, not by the rights of the person', async () => {
    // A requester who may decide their own, and the designer of a task they asked for themselves.
    open(waiting(), { features: ['design.board.read', 'design.task.create'] })
    expect(move('Duyệt').disabled).toBe(false)
    cleanup()
    open(waiting({ extra: { requested_by: DESIGNER, designer: DESIGNER }, may: ['recall_submission'] }), { features: DECIDE })
    expect(within(foot()).queryByRole('button', { name: /Duyệt|Trả sửa/ })).toBeNull()
  })

  it('draws nothing of a decision on the task of an order', () => {
    open(waiting({ extra: { work_type: 'order', category: null }, may: ['edit_submission'] }), { search: '?decide=1' })
    expect(within(foot()).queryByRole('button', { name: /Duyệt|Trả sửa/ })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Quyết định của bạn' })).toBeNull()
  })
})
