// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FrappeContext, type FrappeConfig } from 'frappe-react-sdk'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, type UiError } from '@vet/ui'
import { allowForLoadedMachine, bootOf, bootState, mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { BUTTONS, wordsOf } from '../../components/task/actions'
import { actions, DESIGNER, fields, NO_RIGHT, NOT_NOW, options, READ_ONLY, round, row, SELLER, sheet } from '../../test-support/design-board-fixtures'
import { pngFile } from '../../test-support/image-files'
import { menuMoves, pressMove } from '../../test-support/task-page'
import type { ListContext } from '../../lib/list-context'
import type { DesignBoardOptions, DesignOrderSheet, DesignTaskAction, DesignTaskRow, DesignTaskSheet } from '../../types/design-board'
import { DesignTaskPage } from './task'

const runs = vi.hoisted(() => ({
  claim: vi.fn(), unclaim: vi.fn(), submit: vi.fn(), upload: vi.fn(), edit: vi.fn(), resume: vi.fn(), cancelFix: vi.fn(), lock: vi.fn(), approve: vi.fn(), giveBack: vi.fn(),
  pause: vi.fn(), priority: vi.fn(), comment: vi.fn(), addPin: vi.fn(), removePin: vi.fn(),
}))
const live = vi.hoisted(() => ({ changed: undefined as (() => void) | undefined }))
const reload = vi.fn()
const get = vi.fn()
const state: { tasks: Record<string, DesignTaskSheet>; options: DesignBoardOptions | null } = { tasks: {}, options: null }
const DENIED: UiError = { kind: 'permission', status: 403, title: 'Không có quyền', detail: '' }

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({
  useDesignTaskChanged: (onChange: () => void) => {
    live.changed = onChange
  },
}))
vi.mock('../../lib/design-board-api', async (importOriginal) => {
  const idle = (run: () => unknown = () => undefined) => ({ run, busy: false })
  return {
    ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
    useDesignTask: (name: string) => ({ ...query(state.tasks[name] ?? null, state.tasks[name] ? {} : { error: DENIED }), reload }),
    useDesignBoardOptions: (enabled = true) => query(enabled ? state.options : null),
    useClaimDesignTask: () => idle(runs.claim),
    useUnclaimDesignTask: () => idle(runs.unclaim),
    useSubmitDesignTask: () => idle(runs.submit),
    useResumeDesignTask: () => idle(runs.resume),
    useCancelDesignFix: () => idle(runs.cancelFix),
    useLockDesignPoints: () => idle(runs.lock),
    useApproveDesignTask: () => idle(runs.approve),
    useReturnDesignTask: () => idle(runs.giveBack),
    usePauseDesignTask: () => idle(runs.pause),
    useSetDesignPriority: () => idle(runs.priority),
    useAddDesignComment: () => idle(runs.comment),
    useAddDesignPin: () => idle(runs.addPin),
    useRemoveDesignPin: () => idle(runs.removePin),
    useAssignDesignTask: () => idle(),
    useUpdateDesignTask: () => idle(),
    useEditSubmission: () => idle(runs.edit),
    uploadImages: runs.upload,
    useRecallSubmission: () => idle(),
    useWithdrawDesignTask: () => idle(),
    useVoidDesignTask: () => idle(),
    useVoidDesignSku: () => idle(),
    useWithdrawDesignApproval: () => idle(),
    useReviseDesignTask: () => idle(),
    useAnnotateDesignTask: () => idle(),
    useChangeDesignCategory: () => idle(),
    useCreateDesignTask: () => idle(),
    useSkuLookup: () => query(null),
    useDesignDuplicates: () => query([]),
  }
})

allowForLoadedMachine()

const WORK = ['design.board.read', 'design.task.work']
const DECIDE = ['design.board.read', 'design.task.decide']
const CATEGORY = { name: 'CAT-NAME', category_name: 'Đổi tên', points: 1, difficulty: null }

const task = (name: string, extra: Partial<DesignTaskSheet['task']> = {}, more: Partial<DesignTaskSheet> = {}) => sheet({ task: fields({ name, sku: `SKU-${name}`, theme: `Việc ${name}`, ...extra }), ...more })
const item = (extra: Partial<DesignOrderSheet> = {}): DesignOrderSheet => ({
  sku: 'TEE-1', variant: 'Áo thun', blank_variant: 'Unisex Tee', colour: 'Đen', size: 'L', store: 'E2EDS', picture: null, order: 'DEMO-1', order_open: true,
  print_specs: [{ offering: 'OFF-1', placement: 'Front', min_width_px: 4500, min_height_px: 5400, dpi: 300, aspect_ratio: null, background: 'transparent', formats: 'png' }], brief: [], ...extra,
})
const orderTask = (name: string, extra: Partial<DesignTaskSheet['task']> = {}, more: Partial<DesignTaskSheet> = {}) =>
  task(name, { work_type: 'order', category: null, placement: 'Front', request_text: null, reference_links: null, ...extra }, { order: item(), ...more })
const answer = (rows: Partial<DesignTaskRow>[], total = rows.length) => ({ message: { rows: rows.map(row), total } })

/** Where the person is, and what the way there carried. */
function Where() {
  const { pathname, search, state: carried } = useLocation()
  return <p data-testid="where" data-carried={JSON.stringify(carried)}>{pathname.startsWith('/design/task/') ? 'on a task' : `at ${pathname}${search}`}</p>
}

/** The names the queue would send, with the way back to it. */
const from = (names: string[], extra: Partial<ListContext> = {}): ListContext => ({ from: 'queue', back: '/design/queue?tab=active&page=2&q=mug', names, params: { open: 1, legacy: 0 }, order: 'due asc', start: 0, total: names.length, ...extra })

function open(path: string, { context = null, features = WORK }: { context?: ListContext | null; features?: string[] } = {}) {
  bootState.boot = bootOf(['VET Designer'], { features })
  bootState.pending = false
  const [pathname, search = ''] = path.split('?')
  const tree = () => (
    <FrappeContext.Provider value={{ call: { get } } as unknown as FrappeConfig}>
      <MemoryRouter initialEntries={[{ pathname, search: search && `?${search}`, state: context }]}>
        <SessionProvider value={{ user: DESIGNER, full_name: 'Designer One', roles: ['VET Designer'] }}>
          <Where />
          <main>
            <Routes>
              <Route path="/design/task/:name" element={<DesignTaskPage />} />
              <Route path="*" element={null} />
            </Routes>
          </main>
        </SessionProvider>
      </MemoryRouter>
    </FrappeContext.Provider>
  )
  const view = render(tree())
  return { ...view, again: () => view.rerender(tree()) }
}

const textOf = (element: Element | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ')
const foot = () => screen.getByRole('region', { name: 'Thao tác với task' })
const press = pressMove
const said = () => screen.getByRole('status', { name: 'Kết quả thao tác' })
const heading = () => screen.getByRole('heading', { level: 1 }).textContent
const step = (name: 'Việc trước' | 'Việc sau') => screen.getByRole('button', { name })

beforeEach(() => {
  mockViewport(1440)
  state.tasks = {}
  state.options = options({ order_categories: [CATEGORY] })
  for (const run of Object.values(runs)) run.mockReset().mockResolvedValue('ok')
  runs.upload.mockImplementation((files: File[]) => Promise.resolve(files.length ? JSON.stringify(files.map((file) => `FILE-${file.name}`)) : undefined))
  let made = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${++made}`), revokeObjectURL: vi.fn() }))
  reload.mockReset()
  get.mockReset().mockResolvedValue(answer([]))
})
afterEach(settleThenCleanup)

describe('the page', () => {
  it('shows the task, what is asked and the facts, with no points while it is open', () => {
    state.tasks.T1 = orderTask('T1', { status: 'in_progress', designer: DESIGNER, points: 2 }, { order: item({ brief: [{ name: 'Tên', value: 'Lan' }, { name: 'internal', value: 'x', hidden: true }] }) })
    open('/design/task/T1')
    expect(heading()).toBe('Việc T1')
    const asked = screen.getByRole('region', { name: 'Khách ghi' })
    expect(textOf(asked)).toContain('TênLan')
    expect(textOf(asked)).not.toContain('internal')
    const brief = screen.getByRole('region', { name: 'Thông tin để làm' })
    expect(textOf(brief)).toContain('4.500×5.400 px, 300 DPInền trong suốt, PNG')
    expect(within(brief).getByRole('link', { name: 'Khuôn in' }).getAttribute('href')).toBe('/catalog-lookup')
    expect(within(brief).getByRole('link', { name: 'DEMO-1' })).toBeTruthy()
    expect(within(brief).queryByText('Điểm')).toBeNull()
  })

  it('gives the points once the task is done, and the order as a link only to who may open it', () => {
    state.tasks.T1 = orderTask('T1', { status: 'done', points: 0.75 }, { order: item({ order_open: false }) })
    open('/design/task/T1')
    expect(textOf(foot())).toContain('0,75 điểm')
    const brief = screen.getByRole('region', { name: 'Thông tin để làm' })
    expect(textOf(brief)).toContain('DEMO-1')
    expect(within(brief).queryByRole('link', { name: 'DEMO-1' })).toBeNull()
  })

  it('holds the points and the review of an order back while its file is being fixed', () => {
    state.tasks.T1 = orderTask('T1', { status: 'done', points: 0.75, fix_requested: 1, fix_note: 'Sai tên khách' }, { actions: actions(['submit']) })
    open('/design/task/T1')
    expect(screen.getByText('Sai tên khách')).toBeTruthy()
    expect(textOf(foot())).not.toContain('điểm')
    expect(screen.queryByText('Đánh giá')).toBeNull()
  })

  it('says nothing of the customer before the task is claimed', () => {
    state.tasks.T1 = orderTask('T1', { brief_shape: { fields: 2, photos: 1 } as never }, { actions: actions(['claim']) })
    open('/design/task/T1')
    const brief = screen.getByRole('region', { name: 'Khách ghi' })
    expect(textOf(brief)).toContain('Nhận việc để xem yêu cầu của khách.')
    expect(within(brief).queryByRole('button', { name: /^Chép/ })).toBeNull()
  })

  it('is one screen for a task that is not there and one of a store the person may not see', () => {
    open('/design/task/T404')
    expect(heading()).toBe('Không có task này')
    expect(screen.getByRole('link', { name: 'Về Việc thiết kế' }).getAttribute('href')).toBe('/design/queue')
  })

  it('only reads a task from Lark', () => {
    state.tasks.T1 = task('T1', { is_legacy: 1, status: 'done' }, { actions: actions([], { annotate: { allowed: false, reason: NO_RIGHT } }, READ_ONLY) })
    open('/design/task/T1')
    expect(screen.getByText('Task nhập từ Lark chỉ để xem.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Thao tác với task' })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('is the lean one for a Fulfillment person: that task and no way to another', () => {
    state.tasks.T1 = orderTask('T1', { status: 'done', points: null, points_status: null })
    open('/design/task/T1', { features: ['fulfillment.design_task'], context: from(['T1', 'T2']) })
    expect(heading()).toBe('Việc T1')
    expect(screen.queryByRole('link', { name: /Việc thiết kế|Bảng thiết kế/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Việc sau' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: /^Viết (cho|lời nhắn)/ })).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('is not there for a person with neither right', () => {
    open('/design/task/T1', { features: [] })
    expect(screen.queryByRole('heading', { name: /Việc T1/ })).toBeNull()
    expect(screen.queryByText('Không có task này')).toBeNull()
  })

  it('reads again when the task moved elsewhere, and when a move was refused for it', async () => {
    state.tasks.T1 = task('T1', { status: 'paused' }, { actions: actions(['resume']) })
    runs.resume.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã đổi trạng thái, tải lại để xem.' } satisfies UiError)
    open('/design/task/T1')
    act(() => live.changed?.())
    expect(reload).toHaveBeenCalledTimes(1)
    await press('Mở lại')
    expect(await within(foot()).findByText(/Task đã đổi trạng thái/)).toBeTruthy()
    expect(reload).toHaveBeenCalledTimes(2)
  })
})

describe('the moves', () => {
  it('has every move the server allows, as a button or in the menu', async () => {
    const all = Object.keys(actions()) as DesignTaskAction[]
    state.tasks.T1 = task('T1', { status: 'submitted', designer: DESIGNER, rounds_count: 1 }, { rounds: [round()], actions: actions(all) })
    open('/design/task/T1')
    const shown = within(foot()).getAllByRole('button').map((button) => button.textContent)
    const menu = await menuMoves()
    // "withdraw" is the void of a requester who may not void; one main move stands at a time.
    const words = wordsOf(state.tasks.T1, true)
    for (const entry of BUTTONS) if (entry.variant !== 'primary') expect([...shown, ...menu], entry.key).toContain(words[entry.key] ?? entry.label)
    expect(menu).toContain('Chép link task')
  })

  it('says beside the reader\'s own next step why it has to wait', () => {
    state.tasks.T1 = task('T1', { status: 'in_progress' }, { actions: actions([], { submit: { allowed: false, reason: 'Tháng này đang chốt điểm.' } }) })
    open('/design/task/T1')
    expect(within(foot()).getByRole('button', { name: 'Gửi duyệt V1' })).toHaveProperty('disabled', true)
    expect(within(foot()).getByText('Tháng này đang chốt điểm.')).toBeTruthy()
  })

  const REQUESTER = { allowed: false, reason: 'Chỉ người yêu cầu task này làm được.' }
  const HOLDER = { allowed: false, reason: 'Chỉ designer của task mới gửi kết quả được.' }
  it.each([
    ['the designer of a task sent back', 'returned', actions(['submit'], { approve: REQUESTER, return: REQUESTER, assign: REQUESTER, update: REQUESTER, pause: REQUESTER, void: REQUESTER }), ['Gửi duyệt V2'], []],
    ['the designer whose work waits', 'submitted', actions(['edit_submission', 'recall_submission'], { approve: REQUESTER, return: REQUESTER, assign: REQUESTER }), ['Rút về làm tiếp'], ['Gửi file khác thay']],
    ['the requester while it is drawn', 'in_progress', actions(['pause', 'assign'], { submit: HOLDER }), ['Giao việc'], ['Tạm ngưng']],
    ['a designer it was not given to', 'todo', actions([], { claim: { allowed: false, reason: 'Task đã giao cho người khác.' } }), [], []],
    ['a designer while it waits to be given out', 'todo', actions([], { claim: { allowed: false, reason: 'Task thiết kế chờ Creative Lead giao việc.' } }), [], []],
    ['the lead who drew it', 'submitted', actions(['assign'], { approve: { allowed: false, reason: 'Không tự duyệt kết quả mình gửi.' } }), [], ['Giao việc']],
  ] as const)('leaves out the moves of another person for %s', async (_who, status, given, names, menu) => {
    state.tasks.T1 = task('T1', { status, rounds_count: 1 }, { rounds: [round()], actions: given })
    open('/design/task/T1')
    expect(within(foot()).queryAllByRole('button').map((button) => button.textContent)).toEqual(['Việc khác', ...names])
    expect(await menuMoves()).toEqual([...menu, 'Chép link task'])
  })

  it('keeps the main move and the menu, whatever else the person may do', () => {
    state.tasks.T1 = task('T1', { status: 'submitted' }, { rounds: [round()], actions: actions(['approve', 'return', 'assign', 'update', 'pause', 'void', 'change_category']) })
    open('/design/task/T1', { features: DECIDE })
    expect(within(foot()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Việc khác', 'Duyệt kết quả'])
  })

  it('opens a step in one dialog under its own title, once', async () => {
    state.tasks.T1 = task('T1', { status: 'in_progress', designer: DESIGNER }, { actions: actions(['submit', 'pause']) })
    open('/design/task/T1')
    await press('Tạm ngưng')
    const dialog = await screen.findByRole('dialog', { name: 'Tạm ngưng việc này' })
    expect(within(dialog).getAllByRole('heading')).toHaveLength(1)
    expect(within(dialog).queryByRole('button', { name: 'Quay lại' })).toBeNull()
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Lý do/ }), 'Chờ ảnh')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tạm ngưng' }))
    expect(runs.pause).toHaveBeenCalledWith({ task: 'T1', seen_status: 'in_progress', reason: 'Chờ ảnh' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(textOf(said())).toContain('Đã tạm ngưng SKU-T1')
    await userEvent.click(within(said()).getByRole('button', { name: 'Hoàn tác' }))
    expect(runs.resume).toHaveBeenCalledWith({ task: 'T1' })
  })

  it.each([
    ['Mở lại', 'resume', 'paused', runs.resume, { task: 'T1' }],
    ['Trả lại việc', 'unclaim', 'in_progress', runs.unclaim, { task: 'T1', seen_status: 'in_progress' }],
    ['Huỷ yêu cầu sửa', 'cancel_fix', 'done', runs.cancelFix, { task: 'T1', seen_status: 'done' }],
  ] as const)('"%s" asks nothing', async (label, action, status, run, sent) => {
    state.tasks.T1 = task('T1', { status }, { actions: actions([action]) })
    open('/design/task/T1')
    await press(label)
    expect(run).toHaveBeenCalledWith(sent)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('"Chốt điểm" locks the task', async () => {
    runs.lock.mockResolvedValue({ locked: ['T1'], skipped: [] })
    state.tasks.T1 = task('T1', { status: 'done' }, { actions: actions(['lock_points']) })
    open('/design/task/T1')
    await press('Chốt điểm')
    expect(runs.lock).toHaveBeenCalledWith({ tasks: '["T1"]' })
    expect(textOf(said())).toContain('Đã chốt điểm SKU-T1')
  })

  it('"Thêm SKU khác" opens the form of a new task', async () => {
    state.tasks.T1 = task('T1', { status: 'done' }, { actions: actions(['sibling']) })
    open('/design/task/T1')
    await press('Thêm SKU khác')
    expect(await screen.findByRole('dialog', { name: 'Tạo task' })).toBeTruthy()
  })

  it('opens the decision a link asks for', async () => {
    state.tasks.T1 = task('T1', { status: 'submitted' }, { rounds: [round()], actions: actions(['approve', 'return']) })
    open('/design/task/T1?decide=1', { features: DECIDE })
    expect(await screen.findByRole('dialog', { name: 'Duyệt kết quả' })).toBeTruthy()
  })
})

describe('the state of a task at its foot', () => {
  const button = (name: string) => within(foot()).queryByRole('button', { name })
  it('lets the person who holds a task begin it, with no way back that would leave it with nobody', async () => {
    state.tasks.T1 = orderTask('T1', { designer: DESIGNER, category: 'CAT-NAME', category_locked: true }, { actions: actions(['claim', 'pause']) })
    open('/design/task/T1')
    expect(textOf(foot())).toContain('Chưa bắt đầu.')
    await press('Bắt đầu làm')
    expect(runs.claim).toHaveBeenCalledWith({ task: 'T1', seen_status: 'todo', category: 'CAT-NAME' })
    await waitFor(() => expect(textOf(said())).toContain('Đã bắt đầu. Thả file vào nửa “Sau” khi xong.'))
    expect(within(said()).queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('says why a task is paused, and who may take it up again', () => {
    const paused = (extra = {}) => task('T1', { status: 'paused', ...extra }, { events: [{ idx: 1, event: 'paused', by_user: DESIGNER, at: '2026-12-02 09:00:00', note: 'Chờ khách gửi lại ảnh' }], actions: actions(['resume']) })
    state.tasks.T1 = paused({ designer: DESIGNER })
    const { unmount } = open('/design/task/T1')
    expect(textOf(foot())).toContain('Đang tạm ngưng: Chờ khách gửi lại ảnh')
    expect(button('Làm tiếp')).toBeTruthy()
    unmount()
    state.tasks.T1 = paused()
    open('/design/task/T1')
    expect(button('Mở lại')).toBeTruthy()
  })

  it('says who a task sent waits for', () => {
    state.tasks.T1 = task('T1', { status: 'submitted', designer: DESIGNER, requested_by: SELLER, requested_by_name: 'Bưởi' }, { rounds: [round()], actions: actions(['recall_submission']) })
    open('/design/task/T1')
    expect(textOf(foot())).toContain('Đã gửi, đang chờ Bưởi duyệt.')
  })

  it('gives the file of a done task, or each of several, and the tasks that wait when none is next', async () => {
    get.mockResolvedValue({ message: { next: null } })
    const done = (files: string) => task('T1', { status: 'done', designer: DESIGNER }, { rounds: [round({ result_files: files, decision: 'approved' })] })
    state.tasks.T1 = done('/files/a.png')
    const { unmount } = open('/design/task/T1')
    expect(within(foot()).getByRole('link', { name: 'Tải file' }).getAttribute('href')).toContain('file_url=%2Ffiles%2Fa.png&download=1')
    expect((await within(foot()).findByRole('link', { name: 'Xem yêu cầu đang chờ' })).getAttribute('href')).toBe('/design/requests')
    unmount()
    state.tasks.T1 = done('/files/a.png\n/files/b.png')
    open('/design/task/T1')
    await press('Tải file')
    expect((await screen.findAllByRole('menuitem')).map((item) => item.getAttribute('href'))).toEqual([expect.stringContaining('a.png'), expect.stringContaining('b.png')])
  })

  it('changes the priority from the menu', async () => {
    state.tasks.T1 = task('T1', { status: 'in_progress' }, { actions: actions(['priority']) })
    runs.priority.mockResolvedValue({})
    open('/design/task/T1')
    await press('Ưu tiên: Bình thường')
    const dialog = await screen.findByRole('dialog', { name: 'Đổi mức ưu tiên' })
    expect(within(dialog).getByRole('button', { name: 'Lưu' })).toHaveProperty('disabled', true)
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Khẩn' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(runs.priority).toHaveBeenCalledWith({ task: 'T1', priority: 2 })
    await waitFor(() => expect(textOf(said())).toContain('Đã đổi mức ưu tiên SKU-T1: Khẩn'))
  })

  it('does not pause without a reason, and says what the server answers', async () => {
    state.tasks.T1 = task('T1', { status: 'in_progress', designer: DESIGNER }, { actions: actions(['pause']) })
    runs.pause.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã đổi trạng thái, tải lại để xem.' } satisfies UiError)
    open('/design/task/T1')
    await press('Tạm ngưng')
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạm ngưng việc này' }))
    expect(dialog.getByText('Việc rời khỏi hàng đang làm, hạn giữ nguyên.')).toBeTruthy()
    await userEvent.click(dialog.getByRole('button', { name: 'Tạm ngưng' }))
    expect(dialog.getByText('Cần ghi lý do.')).toBeTruthy()
    expect(runs.pause).not.toHaveBeenCalled()
    await userEvent.type(dialog.getByRole('textbox', { name: 'Lý do' }), 'Chờ')
    expect(dialog.getByText('3/1.000 ký tự')).toBeTruthy()
    await userEvent.click(dialog.getByRole('button', { name: 'Tạm ngưng' }))
    expect(runs.pause).toHaveBeenCalledWith({ task: 'T1', seen_status: 'in_progress', reason: 'Chờ' })
    expect(await dialog.findByText('Task đã đổi trạng thái, tải lại để xem.')).toBeTruthy()
  })
})

describe('claiming', () => {
  const claimable = (extra = {}) => orderTask('T1', extra, { actions: actions(['claim']) })

  it('takes at once a task whose category the lead chose', async () => {
    state.tasks.T1 = claimable({ category: 'CAT-GONE', category_locked: true })
    open('/design/task/T1')
    await press('Nhận việc')
    expect(runs.claim).toHaveBeenCalledWith({ task: 'T1', seen_status: 'todo', category: 'CAT-GONE' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks for the category of a task with none', async () => {
    state.tasks.T1 = claimable()
    open('/design/task/T1')
    await press('Nhận việc')
    expect(await screen.findByRole('dialog', { name: 'Nhận việc' })).toBeTruthy()
    expect(runs.claim).not.toHaveBeenCalled()
  })

  it('a link to the claim opens it only where there is something to ask, and never claims', async () => {
    state.tasks.T1 = claimable({ category: 'CAT-NAME' })
    const { unmount } = open('/design/task/T1?step=claim')
    expect(screen.queryByRole('dialog')).toBeNull()
    unmount()
    state.tasks.T1 = claimable()
    open('/design/task/T1?step=claim')
    expect(await screen.findByRole('dialog', { name: 'Nhận việc' })).toBeTruthy()
    expect(runs.claim).not.toHaveBeenCalled()
  })
})

describe('the list around the task', () => {
  it('goes back to the very list it came from', async () => {
    state.tasks.T1 = task('T1')
    open('/design/task/T1', { context: from(['T1']) })
    await userEvent.click(screen.getByRole('link', { name: 'Việc thiết kế' }))
    expect(await screen.findByText('at /design/queue?tab=active&page=2&q=mug')).toBeTruthy()
  })

  it.each([
    [WORK, 'Việc thiết kế', '/design/queue'],
    [DECIDE, 'Bảng thiết kế', '/design/board'],
  ])('opened from a link it has no neighbours, and a way back by right', (features, label, href) => {
    state.tasks.T1 = task('T1')
    open('/design/task/T1', { features })
    expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe(href)
    expect(screen.queryByRole('button', { name: 'Việc trước' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Việc sau' })).toBeNull()
  })

  it('walks the names with the list sent on, reading nothing', async () => {
    for (const name of ['T1', 'T2', 'T3']) state.tasks[name] = task(name)
    const context = from(['T1', 'T2', 'T3'])
    open('/design/task/T1', { context })
    expect(screen.getByText('Việc 1/3')).toBeTruthy()
    expect(step('Việc trước')).toHaveProperty('disabled', true)
    await userEvent.click(step('Việc sau'))
    await waitFor(() => expect(heading()).toBe('Việc T2'))
    expect(JSON.parse(screen.getByTestId('where').dataset.carried!)).toEqual(context)
    await userEvent.click(step('Việc sau'))
    await waitFor(() => expect(heading()).toBe('Việc T3'))
    expect(step('Việc sau')).toHaveProperty('disabled', true)
    expect(get).not.toHaveBeenCalled()
  })

  it('reaches row 26 from row 25 after row 25 was handed in and left the list', async () => {
    const names = Array.from({ length: 25 }, (_, index) => `T${index + 1}`)
    for (const name of ['T25', 'T26']) state.tasks[name] = task(name)
    get.mockResolvedValue(answer([...names.slice(0, 24), 'T26'].map((name) => ({ name }))))
    open('/design/task/T25', { context: from(names, { total: 26 }) })
    await userEvent.click(step('Việc sau'))
    await waitFor(() => expect(heading()).toBe('Việc T26'))
    expect(get).toHaveBeenCalledWith('vet_design_board.screens.design_board.rows', { filters: '{"open":1,"legacy":0}', start: 0, page_length: 50, order_by: 'due asc' })
    expect(screen.getByText('Việc 25/25')).toBeTruthy()
  })

  it('turns the side off that the list turns out to have nobody on', async () => {
    state.tasks.T1 = task('T1')
    get.mockResolvedValue(answer([{ name: 'T1' }]))
    open('/design/task/T1', { context: from(['T1'], { total: 2 }) })
    await userEvent.click(step('Việc sau'))
    await waitFor(() => expect(step('Việc sau')).toHaveProperty('disabled', true))
    expect(heading()).toBe('Việc T1')
  })

  it('stops at the ends of a list it cannot read', () => {
    state.tasks.T2 = task('T2')
    open('/design/task/T2', { context: { from: 'board', back: '/design/board?view=grid', names: ['T1', 'T2'] } })
    expect(screen.getByText('Việc 2/2')).toBeTruthy()
    expect(step('Việc trước')).toHaveProperty('disabled', false)
    expect(step('Việc sau')).toHaveProperty('disabled', true)
  })

  it('walks with J and K as on the board, but not while typing, with Ctrl, or under a dialog', async () => {
    for (const name of ['T1', 'T2']) state.tasks[name] = task(name, { status: 'in_progress' }, { actions: actions(['pause']) })
    open('/design/task/T1', { context: from(['T1', 'T2']) })
    await userEvent.keyboard('k{Control>}j{/Control}')
    expect(heading()).toBe('Việc T1')
    await userEvent.keyboard('j')
    await waitFor(() => expect(heading()).toBe('Việc T2'))
    await press('Tạm ngưng')
    const dialog = await screen.findByRole('dialog', { name: 'Tạm ngưng việc này' })
    fireEvent.keyDown(dialog, { key: 'k' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Huỷ' }))
    expect(heading()).toBe('Việc T2')
    const reply = screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ })
    await userEvent.type(reply, 'k')
    expect([heading(), (reply as HTMLTextAreaElement).value]).toEqual(['Việc T2', 'k'])
    // What was typed is asked about, as for the button.
    fireEvent.keyDown(document.body, { key: 'k' })
    expect(await screen.findByRole('dialog', { name: 'Rời task này?' })).toBeTruthy()
  })

  it('leaves the open step and what was written behind with the task', async () => {
    state.tasks.T1 = task('T1', { status: 'in_progress' }, { actions: actions(['pause']) })
    state.tasks.T2 = task('T2', { status: 'in_progress' }, { actions: actions(['pause']) })
    open('/design/task/T1', { context: from(['T1', 'T2']) })
    await userEvent.type(screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ }), 'Đang dở')
    await userEvent.click(step('Việc sau'))
    const question = await screen.findByRole('dialog', { name: 'Rời task này?' })
    await userEvent.click(within(question).getByRole('button', { name: 'Ở lại' }))
    await waitFor(() => expect(heading()).toBe('Việc T1'))
    expect(screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ })).toHaveProperty('value', 'Đang dở')
    await userEvent.click(step('Việc sau'))
    await userEvent.click(await screen.findByRole('button', { name: 'Bỏ và rời đi' }))
    await waitFor(() => expect(heading()).toBe('Việc T2'))
    expect(screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ })).toHaveProperty('value', '')
  })

  it('opens the next task with no step open when one was open on this', async () => {
    state.tasks.T1 = task('T1', { status: 'in_progress' }, { actions: actions(['pause']), related: { parent: [], revisions: [], siblings: [], replaces: [], replaced_by: [] } })
    state.tasks.T2 = task('T2', { status: 'in_progress' }, { actions: actions(['pause']) })
    open('/design/task/T1', { context: from(['T1', 'T2']) })
    await press('Tạm ngưng')
    fireEvent.change(await screen.findByRole('textbox', { name: /Lý do/ }), { target: { value: 'Chờ ảnh' } })
    // The dialog covers the page, so only a click sent straight to the button gets there.
    fireEvent.click(screen.getByLabelText('Việc sau'))
    fireEvent.click(await screen.findByText('Bỏ và rời đi'))
    await waitFor(() => expect(heading()).toBe('Việc T2'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks before the way back too', async () => {
    state.tasks.T1 = task('T1')
    open('/design/task/T1')
    await userEvent.type(screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ }), 'Đang dở')
    await userEvent.click(screen.getByRole('link', { name: 'Việc thiết kế' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Bỏ và rời đi' }))
    expect(await screen.findByText('at /design/queue')).toBeTruthy()
  })
})

describe('the task after this one', () => {
  const waiting = () => task('T1', { status: 'submitted' }, { rounds: [round()], actions: actions(['approve', 'return']) })
  const approve = async () => {
    await press('Duyệt kết quả')
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Duyệt' }))
  }

  it('"Task tiếp" is another one waiting for a decision, not the next row', async () => {
    state.tasks = { T1: waiting(), T2: task('T2'), T9: task('T9') }
    get.mockResolvedValue(answer([{ name: 'T1' }, { name: 'T9' }]))
    open('/design/task/T1', { features: DECIDE, context: from(['T1', 'T2'], { from: 'board', back: '/design/board?view=list', params: { design_store: 'E2EDS', status: 'todo' }, order: 'deadline' }) })
    await approve()
    await userEvent.click(await within(said()).findByRole('button', { name: 'Task tiếp' }))
    expect(JSON.parse(get.mock.calls[0]![1].filters)).toEqual({ design_store: 'E2EDS', status: 'submitted' })
    await waitFor(() => expect(heading()).toBe('Việc T9'))
  })

  it('"Task tiếp" is there from a link too, over the whole board', async () => {
    state.tasks = { T1: waiting() }
    get.mockResolvedValue(answer([{ name: 'T9' }]))
    open('/design/task/T1', { features: DECIDE })
    await approve()
    expect(await within(said()).findByRole('button', { name: 'Task tiếp' })).toBeTruthy()
    expect(JSON.parse(get.mock.calls[0]![1].filters)).toEqual({ legacy: 0, status: 'submitted' })
  })

  it('"Task tiếp" follows a return too, and no move that decides nothing', async () => {
    runs.giveBack.mockResolvedValue('returned')
    state.tasks = { T1: waiting() }
    get.mockResolvedValue(answer([{ name: 'T9' }]))
    const { unmount } = open('/design/task/T1', { features: DECIDE })
    await press('Duyệt kết quả')
    const dialog = await screen.findByRole('dialog', { name: 'Duyệt kết quả' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Lý do/ }), 'Chữ nhỏ')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Trả sửa' }))
    expect(await screen.findByRole('button', { name: 'Task tiếp' })).toBeTruthy()
    expect(runs.giveBack).toHaveBeenCalledWith(expect.objectContaining({ task: 'T1', reason: 'Chữ nhỏ' }))
    unmount()
    get.mockClear()
    state.tasks = { T1: task('T1', { status: 'paused' }, { actions: actions(['resume']) }) }
    open('/design/task/T1', { features: DECIDE })
    await press('Mở lại')
    await waitFor(() => expect(textOf(said())).toContain('Đã tiếp tục'))
    expect(get).not.toHaveBeenCalled()
  })

  it('has no "Task tiếp" when none waits, nor for a person who only works', async () => {
    state.tasks = { T1: waiting() }
    const { unmount } = open('/design/task/T1', { features: DECIDE })
    await approve()
    await waitFor(() => expect(get).toHaveBeenCalled())
    expect(within(said()).queryByRole('button', { name: 'Task tiếp' })).toBeNull()
    unmount()
    state.tasks = { T1: task('T1', { status: 'in_progress' }, { actions: actions(['pause']) }) }
    get.mockClear()
    open('/design/task/T1')
    await press('Tạm ngưng')
    fireEvent.change(await screen.findByRole('textbox', { name: /Lý do/ }), { target: { value: 'Chờ' } })
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm ngưng' }))
    await waitFor(() => expect(textOf(said())).toContain('Đã tạm ngưng'))
    expect(get).not.toHaveBeenCalled()
  })

  it('"Việc tiếp theo" is what the queue says once the task is handed in', async () => {
    state.tasks = { T1: task('T1', { status: 'in_progress' }, { actions: actions(['submit']) }), T7: task('T7') }
    get.mockResolvedValue({ message: { next: row({ name: 'T7' }) } })
    const view = open('/design/task/T1', { context: from(['T1', 'T2']) })
    expect(get).not.toHaveBeenCalled()
    state.tasks.T1 = task('T1', { status: 'submitted' }, { rounds: [round()] })
    view.again()
    await userEvent.click(await screen.findByRole('button', { name: 'Việc tiếp theo' }))
    expect(get).toHaveBeenCalledWith('vet_design_board.screens.design_queue.summary', undefined)
    await waitFor(() => expect(heading()).toBe('Việc T7'))
  })

  it('has no "Việc tiếp theo" when the queue is empty, nor for a person who only decides', async () => {
    state.tasks = { T1: task('T1', { status: 'done' }) }
    get.mockResolvedValue({ message: { next: null } })
    const { unmount } = open('/design/task/T1')
    await waitFor(() => expect(get).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Việc tiếp theo' })).toBeNull()
    unmount()
    get.mockClear()
    open('/design/task/T1', { features: DECIDE })
    expect(get).not.toHaveBeenCalled()
  })
})

describe('the work and the talk about it', () => {
  const pin = (name: string, extra = {}) => ({ name, round_no: 2, file_url: '/files/v2.png', x: 0.25, y: 0.5, note: `Ý ${name}`, author: SELLER, author_name: 'Khoa', creation: '2026-12-03 09:00:00', resolved_at: null, mine: 0, ...extra })
  const two = (extra: Partial<DesignTaskSheet> = {}) =>
    task('T1', { status: 'submitted' }, {
      reference_files: ['/files/ref.png'],
      rounds: [
        round({ round_no: 1, result_files: '/files/v1.png', decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 12:00:00', return_reason: 'Chữ nhỏ' }),
        round({ round_no: 2, result_files: '/files/v2.png', submitted_at: '2026-12-03 08:00:00', pins: [pin('P1'), pin('P2', { creation: '2026-12-03 09:05:00' })] as never }),
      ],
      ...extra,
    })
  const befores = () => within(screen.getByRole('group', { name: 'Trước' }))
  const large = () => within(screen.getByRole('region', { name: 'Thiết kế' })).getAllByRole('button', { name: /^Xem lớn/ }).map((button) => button.getAttribute('aria-label'))

  it('puts the newest version on the right, beside the last thing before it, and lets the person choose what is on the left', async () => {
    state.tasks.T1 = two()
    open('/design/task/T1')
    const stage = screen.getByRole('region', { name: 'Thiết kế' })
    expect(befores().getAllByRole('button').map((button) => button.textContent)).toEqual(['Tham khảo', 'V1'])
    expect(befores().getByRole('button', { name: 'V1' }).getAttribute('aria-pressed')).toBe('true')
    expect(textOf(stage)).toContain('V2, gửi 03/12/2026 08:00')
    expect(within(stage).getAllByRole('img').map((image) => image.getAttribute('src'))).toEqual(['/files/v1.png', '/files/v2.png'])
    expect(textOf(screen.getByRole('region', { name: 'Lý do trả lại V1' }))).toContain('Chữ nhỏ')
    await userEvent.click(befores().getByRole('button', { name: 'Tham khảo' }))
    expect(within(stage).getAllByRole('img').map((image) => image.getAttribute('src'))).toEqual(['/files/ref.png', '/files/v2.png'])
    expect(screen.queryByRole('region', { name: 'Lý do trả lại V1' })).toBeNull()
  })

  it('lays the two over one another when asked, and at first on a phone', async () => {
    state.tasks.T1 = two()
    open('/design/task/T1')
    expect(screen.queryByRole('group', { name: 'So trước và sau' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Chồng lên nhau' }))
    expect(within(screen.getByRole('group', { name: 'So trước và sau' })).getAllByRole('img').map((image) => image.getAttribute('src'))).toEqual(['/files/v2.png', '/files/v1.png'])
    cleanup()
    mockViewport(390)
    open('/design/task/T1')
    expect(screen.getByRole('group', { name: 'So trước và sau' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Cạnh nhau' }))
    expect(screen.queryByRole('group', { name: 'So trước và sau' })).toBeNull()
    expect(large()).toEqual(['Xem lớn: Lần 1 · ảnh 1', 'Xem lớn: Lần 2 · ảnh 1'])
  })

  it('gives the version sent back, with its pins, to the person who has to work on it, and says there is no file yet', () => {
    state.tasks.T1 = two({ actions: actions(['submit']) })
    state.tasks.T1.task = { ...state.tasks.T1.task, status: 'returned', designer: DESIGNER }
    state.tasks.T1.rounds[1] = { ...state.tasks.T1.rounds[1]!, decision: 'returned', decided_by: SELLER, decided_at: '2026-12-03 12:00:00' }
    open('/design/task/T1')
    expect(befores().getByRole('button', { name: 'V2' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Ghim 2: Ý P2' })).toBeTruthy()
    expect(textOf(screen.getByRole('region', { name: 'Thiết kế' }))).toContain('chưa có file')
    const over = screen.getByRole('button', { name: /^Chồng lên nhau/ })
    expect(over.getAttribute('aria-disabled')).toBe('true')
    expect(over.title).toBe('Cần ảnh ở cả hai bên mới chồng được')
    fireEvent.click(over)
    expect(screen.queryByRole('group', { name: 'So trước và sau' })).toBeNull()
  })

  it('has the person who holds the task begin it in the empty half', async () => {
    state.tasks.T1 = task('T1', { status: 'todo', designer: DESIGNER }, { actions: actions(['claim']) })
    open('/design/task/T1')
    const stage = within(screen.getByRole('region', { name: 'Thiết kế' }))
    expect(stage.getByText('Chưa bắt đầu')).toBeTruthy()
    await userEvent.click(stage.getByRole('button', { name: 'Bắt đầu làm' }))
    expect(runs.claim).toHaveBeenCalledTimes(1)
    cleanup()
    state.tasks.T1 = task('T1', { status: 'todo' }, { actions: actions(['claim']) })
    open('/design/task/T1')
    expect(screen.queryByRole('button', { name: 'Bắt đầu làm' })).toBeNull()
  })

  it('tells messages and history in one line of time, the newest four until all are asked for', async () => {
    state.tasks.T1 = two({
      comments: [{ name: 'C1', round_no: 2, author_name: 'Mai', body: 'Xem giúp nhé', creation: '2026-12-03 09:03:00' }],
      events: [
        { idx: 1, event: 'created', by_user: SELLER, at: '2026-12-01 09:00:00', note: null },
        { idx: 2, event: 'claimed', by_user: DESIGNER, at: '2026-12-01 10:00:00', note: `designer:  → ${DESIGNER}` },
        { idx: 3, event: 'submitted', by_user: DESIGNER, at: '2026-12-02 10:00:00', note: null },
        { idx: 4, event: 'paused', by_user: DESIGNER, at: '2026-12-02 11:00:00', note: 'Chờ ảnh' },
        { idx: 5, event: 'prioritized', by_user: SELLER, at: '2026-12-02 11:30:00', note: 'priority: 0 → 1' },
      ],
    })
    open('/design/task/T1')
    const lines = () => within(screen.getByRole('list', { name: 'Trao đổi và lịch sử' })).getAllByRole('listitem').map((line) => textOf(line).replace(/\d\d\/.*$/, ''))
    expect(lines()).toEqual(['Mai: Xem giúp nhé', `${SELLER} đổi mức ưu tiên: Cao`, 'Designer One tạm ngưng: Chờ ảnh', expect.stringMatching(/^Designer One gửi/)])
    await userEvent.click(screen.getByRole('button', { name: 'Xem cả 6 mục' }))
    expect(lines().slice(-2)).toEqual(['Designer One nhận việc', `${SELLER} tạo yêu cầu`])
    expect(screen.queryByRole('button', { name: /^Xem cả/ })).toBeNull()
  })

  it('names the version a move was made on, and gives the reason it was sent back with', () => {
    const data = two({
      events: [
        { idx: 1, event: 'submitted', by_user: DESIGNER, at: '2026-12-02 10:00:00', note: null },
        { idx: 2, event: 'returned', by_user: SELLER, at: '2026-12-02 12:00:00', note: 'Lần 1' },
        { idx: 3, event: 'submission_edited', by_user: DESIGNER, at: '2026-12-03 08:30:00', note: 'Lần 2: ảnh +1' },
      ],
    })
    data.rounds[0] = { ...data.rounds[0]!, submitted_at: '2026-12-02 10:00:00' }
    state.tasks.T1 = data
    open('/design/task/T1')
    const lines = within(screen.getByRole('list', { name: 'Trao đổi và lịch sử' })).getAllByRole('listitem').map(textOf)
    expect(lines[0]).toMatch(/^Designer One sửa file V2: ảnh \+1/)
    expect(lines[1]).toMatch(/^seller@example\.test trả lại V1: Chữ nhỏ/)
    expect(lines[2]).toMatch(/^Designer One gửi V1/)
  })

  describe('what the version sent back needs', () => {
    const back = () => {
      const data = two({ actions: actions(['submit']) })
      data.task = { ...data.task, status: 'returned', designer: DESIGNER }
      data.rounds[1] = { ...data.rounds[1]!, decision: 'returned', decided_by: SELLER, decided_at: '2026-12-03 12:00:00', return_reason: 'Gần xong rồi' }
      return data
    }
    const list = () => within(screen.getByRole('region', { name: `${SELLER} dặn sửa 2 chỗ` }))
    const near = () => (screen.getByRole('button', { name: 'Ghim 2: Ý P2' }).parentElement as HTMLElement).style.transform

    it('shows the spot of a line up close, and goes back', async () => {
      state.tasks.T1 = back()
      open('/design/task/T1')
      expect(list().getByText('Gần xong rồi')).toBeTruthy()
      const line = list().getByRole('button', { name: /Ý P2$/ })
      expect(near()).toBe('')
      await userEvent.click(line)
      expect(near()).toContain('scale(2.3)')
      expect(line.getAttribute('aria-pressed')).toBe('true')
      await userEvent.click(list().getByRole('button', { name: 'Thu nhỏ lại' }))
      expect(near()).toBe('')
      // Its number on the picture does the same.
      await userEvent.click(screen.getByRole('button', { name: 'Ghim 2: Ý P2' }))
      expect(near()).toContain('scale(2.3)')
      await userEvent.click(line)
      expect(near()).toBe('')
    })

    it('marks a line as fixed on the page only, and sends the marks with the next version', async () => {
      state.tasks.T1 = back()
      open('/design/task/T1')
      await userEvent.click(list().getByRole('button', { name: 'Đã sửa chỗ 1' }))
      expect(list().getByRole('button', { name: 'Bỏ đánh dấu chỗ 1' })).toBeTruthy()
      for (const [name, run] of Object.entries(runs)) expect([name, run.mock.calls.length]).toEqual([name, 0])
      await userEvent.upload(screen.getByLabelText('Chọn file thiết kế'), pngFile(2000, 2000, { name: 'v3.png', perMetre: 11811 }))
      await waitFor(() => expect(textOf(foot())).toContain('Còn 1 chỗ chưa đánh dấu đã sửa.'))
      await press('Gửi duyệt V3')
      await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ fixed_pins: '["P1"]' })))
    })

    it('shows what was said of an older version when that one is looked at', async () => {
      const data = back()
      data.rounds[0] = { ...data.rounds[0]!, decided_by: SELLER, pins: [pin('P0', { file_url: '/files/v1.png', resolved_at: '2026-12-03 08:00:00' })] as never }
      state.tasks.T1 = data
      open('/design/task/T1')
      await userEvent.click(befores().getByRole('button', { name: 'V1' }))
      const old = within(screen.getByRole('region', { name: `${SELLER} đã dặn ở V1` }))
      expect(textOf(old.getByRole('listitem'))).toMatch(/Ý P0đã sửa$/)
      expect(old.queryByRole('button', { name: /^(Đã sửa|Bỏ đánh dấu)/ })).toBeNull()
    })
  })

  it('takes back a pin of the person while the round waits for them', async () => {
    const data = two({ actions: actions(['approve', 'return']) })
    data.rounds[1]!.pins = [pin('P1', { mine: 1 })] as never
    state.tasks.T1 = data
    open('/design/task/T1', { features: DECIDE })
    await userEvent.click(screen.getByRole('button', { name: 'Xoá chỗ 1' }))
    expect(runs.removePin).toHaveBeenCalledWith({ task: 'T1', pin: 'P1' })
  })

  it('sends a reply and reads the task again', async () => {
    state.tasks.T1 = two()
    open('/design/task/T1')
    await userEvent.type(screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ }), 'Đã rõ')
    await userEvent.click(screen.getByRole('button', { name: 'Gửi lời nhắn' }))
    expect(runs.comment).toHaveBeenCalledWith({ name: 'T1', body: 'Đã rõ' })
    expect(reload).toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: /^Viết (cho|lời nhắn)/ })).toHaveProperty('value', '')
  })
})

it('keeps the bar above the tab bar of a phone, one move and the menu within reach', () => {
  mockViewport(390)
  state.tasks.T1 = task('T1', { status: 'in_progress', designer: DESIGNER }, { actions: actions(['submit', 'unclaim', 'pause', 'void'], {}, NOT_NOW) })
  open('/design/task/T1')
  expect(foot().parentElement!.className).toContain('mobile:bottom-(--vet-tabbar-h)')
  expect(within(foot()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Việc khác', 'Gửi duyệt V1'])
})

describe('handing in on the page', () => {
  const REFUSED: UiError = { kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'File này không dùng được cho đơn DEMO-1.' }
  const right = (name = 'front_v2.png') => pngFile(4500, 5400, { name, perMetre: 11811 })
  const small = () => pngFile(3000, 3600, { name: 'nho.png', perMetre: 11811 })
  const orderOf = (name: string, extra = {}, more = {}) => orderTask(name, { status: 'in_progress', designer: DESIGNER, ...extra }, { actions: actions(['submit', 'pause']), ...more })
  const storeOf = (name: string, extra = {}, more = {}) => task(name, { status: 'in_progress', designer: DESIGNER, ...extra }, { actions: actions(['submit', 'pause']), ...more })
  const panel = () => screen.getByRole('region', { name: 'Gửi kết quả' })
  const stage = () => within(screen.getByRole('region', { name: 'Thiết kế' }))
  /** The empty half to drop a file on, else the way to another file in a row: the first, or one more. */
  const zone = (name = 'Print file') => (stage().queryByLabelText(`Chọn ${name}`) ?? stage().queryByLabelText(`Thêm ${name}`) ?? stage().getByLabelText(/^Đổi /)) as HTMLInputElement
  const sendButton = () => within(foot()).getByRole('button', { name: /^Gửi (duyệt|vào đơn|link)/ }) as HTMLButtonElement
  const pick = (file: File | File[], name?: string) => userEvent.upload(zone(name), file)
  /** Sends the file of an order: the button, then yes to its question. */
  const send = async () => {
    await userEvent.click(sendButton())
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Gửi / }))
  }
  const checks = async (name: string) => within(await screen.findByRole('list', { name: `Kiểm tra ${name}` })).findAllByText(/px|DPI|Nền|nền/)
  const withCategory = { category: 'CAT-NAME' }

  it('sends the one print file of an order from the page, once its question is answered', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    runs.submit.mockResolvedValue({ status: 'done', state: 'taken_in' })
    open('/design/task/T1')
    expect(textOf(zone().closest('label')!)).toBe('Thả Print file vào đâyhoặc bấm để chọn. PNG, JPG hoặc PDF, tối đa 50 MB.Cỡ in 4.500×5.400 px, 300 DPI')
    expect(textOf(panel())).toContain('Chưa có, thả vào nửa “Sau” ở trên.')
    expect(textOf(foot())).toContain('Còn thiếu Print file.')
    await pick(right())
    expect((await checks('front_v2.png')).map((badge) => badge.textContent)).toEqual(['4.500×5.400 px', '300 DPI', 'Nền trong suốt'])
    expect(textOf(foot())).toContain('Gửi xong là file vào thẳng đơn, không ai duyệt lại.')
    await send()
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(textOf(said())).toContain('Đã gửi vào đơn DEMO-1.'))
    expect(runs.submit).toHaveBeenCalledTimes(1)
    expect(runs.submit).toHaveBeenCalledWith({ task: 'T1', seen_status: 'in_progress', result_links: undefined, result_files: '["FILE-front_v2.png"]', note: undefined, category: 'CAT-NAME', fixed_pins: undefined })
    expect(reload).toHaveBeenCalled()
    // Not once more before the page knows what became of it.
    expect(screen.queryByRole('region', { name: 'Gửi kết quả' })).toBeNull()
    expect(within(foot()).queryByRole('button', { name: 'Gửi kết quả' })).toBeNull()
  })

  it('only informs of a file under the size asked for: it may be sent', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    open('/design/task/T1')
    await pick(small())
    expect((await checks('nho.png'))[0]!.textContent).toBe('3.000×3.600 px, tối thiểu 4.500×5.400')
    expect(within(panel()).getByText('File này in ra có thể bị mờ. Vẫn gửi được, nhưng nên xuất lại đúng cỡ.')).toBeTruthy()
    await userEvent.click(sendButton())
    expect(within(await screen.findByRole('dialog')).getByText('File nhỏ hơn cỡ in, có thể bị mờ.')).toBeTruthy()
  })

  it('asks for the category of a task given out without one', async () => {
    state.tasks.T1 = orderOf('T1')
    open('/design/task/T1')
    expect(textOf(foot())).toContain('Còn thiếu Print file và loại thiết kế.')
    expect(within(panel()).queryByText('Chọn loại thiết kế trước khi gửi.')).toBeNull()
    await userEvent.click(sendButton())
    expect(stage().getByText('Thả Print file vào nửa “Sau” trước khi gửi.')).toBeTruthy()
    expect(document.activeElement).toBe(zone())
    await pick(right())
    expect(textOf(foot())).toContain('Còn thiếu loại thiết kế.')
    await userEvent.click(sendButton())
    expect(within(panel()).getByText('Chọn loại thiết kế trước khi gửi.')).toBeTruthy()
    expect(document.activeElement).toBe(within(panel()).getByRole('combobox', { name: /Loại thiết kế/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(runs.upload).not.toHaveBeenCalled()
  })

  it('keeps everything when the server refuses, in its own words, until the file is another', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    runs.submit.mockRejectedValue(REFUSED)
    open('/design/task/T1')
    await pick(right())
    await send()
    expect(await within(panel()).findByText('File này không dùng được cho đơn DEMO-1.')).toBeTruthy()
    expect(within(panel()).getByText('front_v2.png')).toBeTruthy()
    expect(sendButton().disabled).toBe(false)
    expect(reload).toHaveBeenCalled()
    await pick(right('front_v3.png'))
    expect(within(panel()).queryByText('File này không dùng được cho đơn DEMO-1.')).toBeNull()
    expect(within(panel()).queryByText('front_v2.png')).toBeNull()
    expect(within(panel()).getByText('front_v3.png')).toBeTruthy()
  })

  it('still says the refusal when the task turned out to have moved on', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    runs.submit.mockRejectedValue({ ...REFUSED, detail: 'Task đã đổi trạng thái, tải lại để xem.' })
    const view = open('/design/task/T1')
    await pick(right())
    await send()
    await within(panel()).findByText(/Task đã đổi trạng thái/)
    state.tasks.T1 = orderTask('T1', { status: 'paused' }, { actions: actions(['resume']) })
    view.again()
    expect(within(foot()).getByText(/Task đã đổi trạng thái/)).toBeTruthy()
  })

  it('takes the first of several files and says the rest was left out', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    open('/design/task/T1')
    fireEvent.drop(zone().closest('label')!, { dataTransfer: { types: ['Files'], files: [right('a.png'), right('b.png'), right('c.png')] } })
    expect(await within(panel()).findByText('Chỉ nhận một file: đã lấy a.png, bỏ 2 file còn lại.')).toBeTruthy()
    expect(within(within(panel()).getByRole('list', { name: 'Print file đã chọn' })).getByText('a.png')).toBeTruthy()
    expect(within(panel()).queryByText('b.png')).toBeNull()
  })

  it('takes a file dropped anywhere on the page, or pasted', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    open('/design/task/T1')
    fireEvent.dragEnter(document.body, { dataTransfer: { types: ['Files'] } })
    fireEvent.drop(document.querySelector('[data-sheet-drop]')!, { dataTransfer: { types: ['Files'], files: [right('drop.png')] } })
    expect(await within(panel()).findByText('drop.png')).toBeTruthy()
    fireEvent.paste(document.body, { clipboardData: { types: ['Files'], files: [right('paste.png')] } })
    expect(await within(panel()).findByText('paste.png')).toBeTruthy()
    expect(within(panel()).queryByText('drop.png')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sends a preview with a link on the NAS instead, and holds the preview to no print size', async () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    runs.submit.mockResolvedValue({ status: 'done', state: 'link' })
    open('/design/task/T1')
    await userEvent.click(within(panel()).getByRole('button', { name: 'File quá lớn? Gửi ảnh xem trước và link NAS' }))
    await pick(small(), 'ảnh xem trước')
    expect((await checks('nho.png')).map((check) => check.textContent)).toEqual(['3.000×3.600 px', '300 DPI'])
    expect(within(panel()).queryByText(/tối thiểu/)).toBeNull()
    expect(textOf(foot())).toContain('Còn thiếu link NAS.')
    await userEvent.type(within(panel()).getByLabelText(/Link NAS Print file/), 'smb://nas/front.png')
    await send()
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ result_links: 'smb://nas/front.png', result_files: '["FILE-nho.png"]' })))
  })

  it.each([
    ['only the print file for a fix of a task whose file is in the order', null, false],
    ['a link again for a fix of a task handed in as a link', 'smb://nas/front.png', true],
  ])('takes %s', (_, result_links, offered) => {
    state.tasks.T1 = orderOf('T1', { ...withCategory, status: 'done', fix_requested: 1, rounds_count: 1 }, { rounds: [round({ result_links, result_files: 'https://files.example.test/front.png' })] })
    open('/design/task/T1')
    expect(textOf(panel())).toContain('Print file')
    expect(within(panel()).queryByRole('button', { name: 'File quá lớn? Gửi ảnh xem trước và link NAS' }) !== null).toBe(offered)
  })

  it('takes up to ten pictures for another task, each held to what the server warns of', async () => {
    state.tasks.T1 = storeOf('T1')
    open('/design/task/T1')
    expect(textOf(foot())).toContain('Còn thiếu file thiết kế.')
    await pick([right('a.png'), small()], 'file thiết kế')
    expect((await checks('nho.png')).map((check) => check.textContent)).toEqual(['3.000×3.600 px', '300 DPI'])
    await pick(right('c.png'), 'file thiết kế')
    await userEvent.click(sendButton())
    await waitFor(() => expect(runs.submit).toHaveBeenCalledWith(expect.objectContaining({ result_files: '["FILE-a.png","FILE-nho.png","FILE-c.png"]' })))
    await waitFor(() => expect(textOf(said())).toContain('Đã gửi V1 cho'))
  })

  it('shows the file picked beside the version before it, each with what was read from it', async () => {
    state.tasks.T1 = orderOf('T1', { ...withCategory, status: 'returned' }, { rounds: [round({ round_no: 1, result_files: '/files/v1.png', submitted_at: '2026-12-03 08:00:00', file_check: [{ file: 'v1.png', width: 4500, height: 5100, warnings: [] }] })] })
    open('/design/task/T1')
    const stage = screen.getByRole('region', { name: 'Thiết kế' })
    const pictures = () => within(stage).getAllByRole('img').map((image) => image.getAttribute('alt'))
    expect(pictures()).toEqual(['Lần 1 · ảnh 1'])
    await pick(right())
    expect(pictures()).toHaveLength(2)
    expect(textOf(stage)).toContain('Gửi 03/12/2026 08:00')
    expect(textOf(stage)).toContain('4500×5100 px')
    await userEvent.click(within(stage).getByRole('button', { name: 'Chồng lên nhau' }))
    expect(within(stage).getByRole('group', { name: 'So trước và sau' })).toBeTruthy()
    // Without the file there is nothing to lay over.
    await userEvent.click(within(panel()).getByRole('button', { name: /^Bỏ / }))
    expect(within(stage).queryByRole('group', { name: 'So trước và sau' })).toBeNull()
    expect(pictures()).toEqual(['Lần 1 · ảnh 1'])
  })

  it('a link to the hand-in brings the zone up, with no dialog', () => {
    state.tasks.T1 = orderOf('T1', withCategory)
    open('/design/task/T1?step=submit')
    expect(document.activeElement).toBe(zone())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves what waits for a decision to the step that edits it', async () => {
    const waiting = round({ round_no: 1, edits: 2, result_files: '/files/v1.png', result_links: 'https://a.test/1' })
    state.tasks.T1 = task('T1', { status: 'submitted', designer: DESIGNER }, { rounds: [waiting], actions: actions(['edit_submission']) })
    runs.edit.mockRejectedValueOnce({ ...REFUSED, detail: 'Kết quả đã được sửa ở nơi khác.' })
    open('/design/task/T1')
    expect(screen.queryByRole('region', { name: 'Gửi kết quả' })).toBeNull()
    await press('Gửi file khác thay')
    const dialog = await screen.findByRole('dialog', { name: 'Gửi file khác thay' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Link kết quả' }), '0')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog).findByText(/Kết quả đã được sửa ở nơi khác/)).toBeTruthy()
    expect(runs.edit).toHaveBeenCalledWith(expect.objectContaining({ seen_round: 1, seen_edits: 2, result_links: 'https://a.test/10' }))
  })

  describe('and the next task', () => {
    const both = () => {
      state.tasks.T1 = storeOf('T1')
      state.tasks.T2 = storeOf('T2')
      return open('/design/task/T1', { context: from(['T1', 'T2']) })
    }
    const fill = async () => {
      await pick(right('a.png'), 'file thiết kế')
      await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm link kết quả' }))
      await userEvent.type(within(panel()).getByLabelText('Link kết quả'), 'https://a.test/1')
      await userEvent.type(within(panel()).getByLabelText(/Ghi chú/), 'Của T1')
    }

    it('asks first, keeps all of it for who stays, and carries none of it over', async () => {
      both()
      await fill()
      await userEvent.click(step('Việc sau'))
      await userEvent.click(await screen.findByRole('button', { name: 'Ở lại' }))
      expect(heading()).toBe('Việc T1')
      expect(within(panel()).getByText('a.png')).toBeTruthy()
      expect(within(panel()).getByLabelText(/Ghi chú/)).toHaveProperty('value', 'Của T1')
      await userEvent.click(step('Việc sau'))
      await userEvent.click(await screen.findByRole('button', { name: 'Bỏ và rời đi' }))
      await waitFor(() => expect(heading()).toBe('Việc T2'))
      expect(within(panel()).queryByText('a.png')).toBeNull()
      expect(within(panel()).queryByLabelText('Link kết quả')).toBeNull()
      await userEvent.click(within(panel()).getByRole('button', { name: 'Thêm link kết quả' }))
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
      await userEvent.type(within(panel()).getByLabelText('Link kết quả'), 'https://b.test/2')
      await userEvent.click(sendButton())
      await waitFor(() => expect(runs.submit).toHaveBeenCalledWith({ task: 'T2', seen_status: 'in_progress', result_links: 'https://b.test/2', result_files: undefined, note: undefined, category: undefined, fixed_pins: undefined }))
      expect(runs.submit).toHaveBeenCalledTimes(1)
    })

    it('asks for a picked file alone', async () => {
      both()
      await pick(right('a.png'), 'file thiết kế')
      await userEvent.click(step('Việc sau'))
      expect(await screen.findByRole('dialog', { name: 'Rời task này?' })).toBeTruthy()
    })

    it('hands nothing in when the upload ends after the person left', async () => {
      let end: (names: string) => void = () => undefined
      runs.upload.mockReturnValue(new Promise<string>((resolve) => (end = resolve)))
      both()
      await fill()
      await userEvent.click(sendButton())
      await userEvent.click(step('Việc sau'))
      await userEvent.click(await screen.findByRole('button', { name: 'Bỏ và rời đi' }))
      await waitFor(() => expect(heading()).toBe('Việc T2'))
      await act(async () => end('["FILE-a.png"]'))
      expect(runs.submit).not.toHaveBeenCalled()
      expect(textOf(document.body)).not.toContain('Task đã đổi trạng thái')
    })

    it('says nothing on the next task of a hand-in that ends late', async () => {
      let end = () => undefined as void
      runs.submit.mockReturnValue(new Promise((resolve) => (end = () => resolve('submitted'))))
      both()
      await fill()
      await userEvent.click(sendButton())
      await waitFor(() => expect(runs.submit).toHaveBeenCalled())
      await userEvent.click(step('Việc sau'))
      await userEvent.click(await screen.findByRole('button', { name: 'Bỏ và rời đi' }))
      await waitFor(() => expect(heading()).toBe('Việc T2'))
      await act(async () => end())
      expect(textOf(document.body)).not.toContain('Đã gửi V')
      expect(panel()).toBeTruthy()
    })
  })
})

it('pulls the bar down only where the frame leaves room under the page, so the menu stays put on a desktop', () => {
  state.tasks.T1 = task('T1', { status: 'in_progress', designer: DESIGNER })
  open('/design/task/T1')
  const classes = foot().parentElement!.className.split(' ')
  expect(classes).toContain('mobile:-mb-(--vet-main-pad-y)')
  expect(classes).not.toContain('-mb-(--vet-main-pad-y)')
})

it('is as wide as the queue, with a bar as wide as the frame around it', () => {
  // The frame is 1664px wide, and the page in it 1440px.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return this.tagName === 'MAIN' ? 1664 : 1440 })
  try {
    state.tasks.T1 = task('T1', { status: 'in_progress', designer: DESIGNER })
    open('/design/task/T1')
    expect(document.querySelector('.vet-board-wide')).toBeNull()
    expect(foot().closest('main')).toBeTruthy()
    expect(foot().parentElement!.style.getPropertyValue('--task-bar-side')).toBe('112px')
  } finally {
    width.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('says beside the status that a task is urgent, and its hour in the head', () => {
  state.tasks.T1 = orderTask('T1', { status: 'in_progress', designer: DESIGNER, priority: 2, deadline: '2026-12-02 09:00:00' })
  open('/design/task/T1')
  const header = screen.getByRole('heading', { level: 1 }).closest('header')!
  expect(within(header).getByText('Ưu tiên khẩn').previousElementSibling?.textContent).toBe('Đang làm')
  expect(textOf(header)).toContain('Bạn đang giữ')
  expect(textOf(header)).toContain('Hạn 02/12/2026 09:00')
})
