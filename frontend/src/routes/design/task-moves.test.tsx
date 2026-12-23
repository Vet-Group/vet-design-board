// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, OTHER_DESIGNER, READ_ONLY, SELLER, actions, fields, options, round, sheet } from '../../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../../types/design-board'
import { renderTaskPage } from '../../test-support/task-page'

const runs = {
  claim: vi.fn(),
  unclaim: vi.fn(),
  resume: vi.fn(),
  pause: vi.fn(),
  lock: vi.fn(),
  approve: vi.fn(),
  giveBack: vi.fn(),
  assign: vi.fn(),
  priority: vi.fn(),
  withdraw: vi.fn(),
  edit: vi.fn(),
  recall: vi.fn(),
}
const state: { sheet: SheetData | null; error: UiError | null } = { sheet: null, error: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignTask: () => query(state.error ? null : state.sheet, { error: state.error }),
  useDesignBoardOptions: () => query(options()),
  useCreateDesignTask: () => idle(),
  useDesignDuplicates: () => query([]),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(runs.unclaim),
  useResumeDesignTask: () => idle(runs.resume),
  useCancelDesignFix: () => idle(),
  useLockDesignPoints: () => idle(runs.lock),
  useApproveDesignTask: () => idle(runs.approve),
  useReturnDesignTask: () => idle(runs.giveBack),
  useAssignDesignTask: () => idle(runs.assign),
  useSetDesignPriority: () => idle(runs.priority),
  useUpdateDesignTask: () => idle(),
  useSubmitDesignTask: () => idle(),
  useEditSubmission: () => idle(runs.edit),
  useRecallSubmission: () => idle(runs.recall),
  usePauseDesignTask: () => idle(runs.pause),
  useVoidDesignTask: () => idle(),
  useVoidDesignSku: () => idle(),
  useWithdrawDesignApproval: () => idle(runs.withdraw),
  useReviseDesignTask: () => idle(),
  useAnnotateDesignTask: () => idle(),
  useChangeDesignCategory: () => idle(),
  useAddDesignPin: () => idle(),
  useAddDesignComment: () => idle(),
  useRemoveDesignPin: () => idle(),
  useSkuLookup: () => query(null),
}))

allowForLoadedMachine()

const said = () => screen.getByRole('status', { name: 'Kết quả thao tác' }).querySelector('p')?.textContent ?? ''

function renderPage(data: SheetData, decide = false, reviewer = false) {
  state.sheet = data
  return renderTaskPage(data.task.name, { search: decide ? '?decide=1' : '', features: ['design.board.read', 'design.task.work', ...(reviewer ? ['design.task.decide'] : [])] })
}

/** The one of the versions of the work the panel shows. */
const show = (version: string) => userEvent.click(within(screen.getByRole('group', { name: 'Bản đang xem' })).getByRole('button', { name: version }))
const work = () => screen.getByRole('region', { name: 'Thiết kế' })

const bar = () => screen.queryByRole('group', { name: 'Thao tác' })
const barButtons = () => within(screen.getByRole('group', { name: 'Thao tác' })).getAllByRole('button').map((button) => button.textContent)

/** On a computer the moves past the main flow wait in the "Thêm" menu. */
const openMore = () => userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
const menuLabels = () => screen.getAllByRole('menuitem').map((item) => item.textContent)

beforeEach(() => {
  mockViewport(1440)
  state.error = null
  for (const run of Object.values(runs)) run.mockReset()
})
afterEach(cleanup)

const submitted = (extra: Partial<SheetData> = {}) =>
  sheet({ task: fields({ status: 'submitted', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 1 }), rounds: [round()], ...extra })

describe('the page of a task: per person', () => {
  it('gives a Seller the decision on a submitted task and another product of the SKU, nothing of the designer', () => {
    renderPage(submitted({ actions: actions(['approve', 'return', 'sibling']) }))
    expect(barButtons()).toEqual(['Thêm SKU khác', 'Duyệt kết quả'])
  })

  it('writes the titles of its blocks in sentence case, not capitals that stack the diacritics', () => {
    renderPage(sheet({ actions: actions([], {}, NOT_NOW) }))
    const titles = screen.getAllByRole('heading', { level: 2 })
    expect(titles.length).toBeGreaterThan(0)
    for (const title of titles) expect(title.className).not.toContain('uppercase')
  })

  it('lets a Designer claim a task, without the move of whoever holds it', async () => {
    runs.claim.mockResolvedValue('in_progress')
    renderPage(sheet({ actions: actions(['claim'], { submit: { allowed: false, reason: 'Chỉ designer của task mới gửi kết quả được.' } }, NOT_NOW) }))
    expect(barButtons()).toEqual(['Nhận việc'])
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(said()).toBe('Đã nhận việc MUG-ABC61'))
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
  })

  it('lets the designer who holds a task give it back, and offers it to nobody else', async () => {
    runs.unclaim.mockResolvedValue('todo')
    const mine = sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['unclaim', 'submit'], {}, NOT_NOW) })
    renderPage(mine)
    // The move a designer makes most stands last, at the edge.
    expect(barButtons()).toEqual(['Trả lại việc', 'Gửi kết quả'])
    await userEvent.click(screen.getByRole('button', { name: 'Trả lại việc' }))
    await waitFor(() => expect(said()).toBe('Đã trả lại việc MUG-ABC61'))
    expect(runs.unclaim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
    cleanup()
    // A reason from the server for anyone else leaves the button out rather than shown disabled.
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions([], { unclaim: { allowed: false, reason: 'Chỉ designer đang giữ task mới trả lại được.' } }, NOT_NOW) }))
    expect(screen.queryByRole('button', { name: 'Trả lại việc' })).toBeNull()
  })

  it('offers to take back a pause by resuming, and says what the server answers when it refuses', async () => {
    runs.pause.mockResolvedValue('paused')
    runs.resume.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã được tiếp tục bởi người khác.' } satisfies UiError)
    runs.resume.mockResolvedValueOnce('in_progress')
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await waitFor(() => expect(said()).toBe('Đã tạm ngưng MUG-ABC61'))
    expect(said()).toBe('Đã tạm ngưng MUG-ABC61')
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    // The refusal takes the place of the message, and its button goes with it.
    await waitFor(() => expect(said()).toBe('Task đã được tiếp tục bởi người khác.'))
    expect(runs.resume).toHaveBeenCalledWith({ task: 'DT-0001' })
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('takes back a pause, and the focus goes to the button of the pause', async () => {
    runs.pause.mockResolvedValue('paused')
    runs.resume.mockResolvedValue('in_progress')
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(said()).toBe('Đã hoàn tác'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tạm ngưng' })))
  })

  it('sends one resume for a double click on the undo of a pause', async () => {
    runs.pause.mockResolvedValue('paused')
    let answer!: (status: string) => void
    runs.resume.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await screen.findByRole('button', { name: 'Hoàn tác' })
    await userEvent.dblClick(screen.getByRole('button', { name: 'Hoàn tác' }))
    expect(runs.resume).toHaveBeenCalledTimes(1)
    answer('in_progress')
    await waitFor(() => expect(said()).toBe('Đã hoàn tác'))
    expect(runs.resume).toHaveBeenCalledTimes(1)
  })

  it('shows no undo while the task cannot be read', async () => {
    runs.pause.mockResolvedValue('paused')
    const view = renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await screen.findByRole('button', { name: 'Hoàn tác' })
    state.error = { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi.' }
    state.sheet = null
    view.again()
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('offers no undo after a move that has none', async () => {
    runs.resume.mockResolvedValue('in_progress')
    renderPage(sheet({ task: fields({ status: 'paused', designer: DESIGNER }), actions: actions(['resume'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
    await screen.findByText('Đã tiếp tục MUG-ABC61')
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('offers to take back a claim by giving the task back', async () => {
    runs.claim.mockResolvedValue('in_progress')
    runs.unclaim.mockResolvedValue('todo')
    renderPage(sheet({ actions: actions(['claim'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await screen.findByText('Đã nhận việc MUG-ABC61')
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(said()).toBe('Đã hoàn tác'))
    expect(runs.unclaim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    // The button of the claim is back in the bar once the sheet is read again: the focus goes to it.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Nhận việc' })))
  })

  it('says what the server answers when it refuses to take back giving a task back', async () => {
    runs.unclaim.mockResolvedValue('todo')
    runs.claim.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã giao cho người khác.' } satisfies UiError)
    runs.claim.mockResolvedValueOnce('in_progress')
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['unclaim'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Trả lại việc' }))
    await screen.findByText('Đã trả lại việc MUG-ABC61')
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(said()).toBe('Task đã giao cho người khác.'))
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('takes back giving a task back by claiming it again', async () => {
    runs.unclaim.mockResolvedValue('todo')
    runs.claim.mockResolvedValue('in_progress')
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['unclaim'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Trả lại việc' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(said()).toBe('Đã hoàn tác'))
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
  })

  it('shows a refused claim in the server words, verbatim', async () => {
    runs.claim.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã giao cho người khác.' } satisfies UiError)
    renderPage(sheet({ actions: actions(['claim']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    expect(await screen.findByText('Task đã giao cho người khác.')).toBeTruthy()
    expect(said()).toBe('')
  })

  it('gives a Creative Lead the points of a done task, and says when the task moved before the lock', async () => {
    const done = sheet({ task: fields({ status: 'done', designer: DESIGNER, done_day: '2026-12-03' }), rounds: [round({ decision: 'approved' })], actions: actions(['revise', 'annotate', 'void_sku', 'sibling', 'change_category', 'lock_points'], {}, NOT_NOW) })
    runs.lock.mockResolvedValueOnce({ locked: [], skipped: ['DT-0001'] })
    renderPage(done)
    // No main move on a done task: two of the others stand beside the menu.
    expect(barButtons()).toEqual(['Thêm', 'Yêu cầu sửa thêm', 'Thêm SKU khác'])
    await openMore()
    expect(menuLabels()).toEqual(['Cập nhật đánh giá', 'Đổi loại thiết kế', 'Chốt điểm', 'Huỷ SKU', 'Chép link task'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chốt điểm' }))
    expect(runs.lock).toHaveBeenCalledWith({ tasks: '["DT-0001"]' })
    expect(await screen.findByText('Task đã đổi trạng thái, tải lại để xem.')).toBeTruthy()
  })

  it('offers "Rút duyệt" on a done task only when the server allows it', async () => {
    runs.withdraw.mockResolvedValue('returned')
    const done = (allowed: boolean) =>
      sheet({
        task: fields({ status: 'done', designer: DESIGNER, done_day: '2026-12-03', rounds_count: 1 }),
        rounds: [round({ decision: 'approved' })],
        actions: actions(['revise'], { withdraw_approval: allowed ? { allowed: true, reason: null } : { allowed: false, reason: 'Tháng 2026-06 đã chốt điểm, cần mở lại tháng đó.' } }, NOT_NOW),
      })
    renderPage(done(true))
    expect(barButtons()).toEqual(['Yêu cầu sửa thêm', 'Rút duyệt'])
    await userEvent.click(screen.getByRole('button', { name: 'Rút duyệt' }))
    const step = screen.getByRole('dialog', { name: 'Rút duyệt' })
    expect(step.textContent).toContain('Task về Cần sửa, điểm lần duyệt này bị gỡ cho tới khi duyệt lại.')
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Sai file')
    await userEvent.click(within(step).getByRole('button', { name: 'Rút duyệt' }))
    await waitFor(() => expect(said()).toBe('Đã rút duyệt MUG-ABC61'))
    expect(runs.withdraw).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 1, reason: 'Sai file' })
    cleanup()
    // Refused, whatever the reason: it is no next step of the reader.
    renderPage(done(false))
    expect(barButtons()).toEqual(['Yêu cầu sửa thêm'])
    cleanup()
    // No right or wrong status: left out quietly.
    renderPage(sheet({ task: fields({ status: 'done' }), actions: actions(['revise'], {}, NOT_NOW) }))
    expect(barButtons()).toEqual(['Yêu cầu sửa thêm'])
  })

  it('labels a withdrawn round with who withdrew it, when and why, and never as approved', async () => {
    const withdrawn = round({ decision: 'withdrawn', decided_by: DESIGNER, decided_at: '2026-12-04 08:00:00', return_reason: 'Sai file' })
    renderPage(sheet({ task: fields({ status: 'done', designer: DESIGNER }), rounds: [withdrawn, round({ round_no: 2, decision: 'approved', decided_by: DESIGNER, decided_at: '2026-12-05 08:00:00' })], actions: actions() }))
    expect(within(work()).getByText('Đã duyệt')).toBeTruthy()
    await show('V1')
    expect(within(work()).getByText('Đã rút duyệt')).toBeTruthy()
    expect(within(work()).queryByText('Đã duyệt')).toBeNull()
    expect(work().textContent).toContain('04/12/2026 08:00')
    expect(screen.getByRole('region', { name: 'Lý do trả lại V1' }).textContent).toContain('Sai file')
  })

  it('tells a designer whose approval was withdrawn why, on top of the returned task', () => {
    renderPage(sheet({ task: fields({ status: 'returned', designer: DESIGNER }), rounds: [round({ decision: 'withdrawn', decided_by: SELLER, decided_at: '2026-12-04 08:00:00', return_reason: 'Sai file' })], actions: actions(['submit']) }))
    const notice = screen.getByRole('alert')
    expect(notice.textContent).toContain('Rút duyệt lần 1')
    expect(notice.textContent).toContain('Sai file')
  })

  it('locks the points of a done task for a Creative Lead', async () => {
    runs.lock.mockResolvedValueOnce({ locked: ['DT-0001'], skipped: [] })
    renderPage(sheet({ task: fields({ status: 'done' }), actions: actions(['lock_points'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Chốt điểm' }))
    await waitFor(() => expect(said()).toBe('Đã chốt điểm MUG-ABC61'))
  })

  it('leaves out the moves of the points the server refuses, for whatever reason', () => {
    for (const reason of ['Chưa đặt tháng cuối của Lark trong cài đặt bảng thiết kế.', 'Điểm đã chốt.']) {
      const refused = { allowed: false, reason }
      renderPage(sheet({ task: fields({ status: 'done' }), actions: actions([], { change_category: refused, lock_points: refused }, NOT_NOW) }))
      expect(bar()).toBeNull()
      cleanup()
    }
  })

  it('shows an Ops Lead who only reads the brief and no buttons', () => {
    renderPage(submitted())
    expect(bar()).toBeNull()
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    expect(within(brief).getByText('Cat on a mug')).toBeTruthy()
    expect(within(brief).getByRole('link', { name: 'https://example.test/ref-1' })).toBeTruthy()
  })

  it('hands focus back to the button that opened a step once the step closes', async () => {
    renderPage(sheet({ actions: actions(['assign', 'update']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Giao cho' }))
    const step = screen.getByRole('dialog', { name: 'Giao cho' })
    expect(within(step).getByRole('combobox', { name: 'Designer' })).toBe(document.activeElement)
    await userEvent.click(within(step).getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Giao cho' })).toBe(document.activeElement))
  })

})

describe('the page of a task: priority', () => {
  const priorityControl = () => screen.queryByRole('combobox', { name: 'Mức ưu tiên' }) as HTMLSelectElement | null

  it('gives the person who may change it a control with the three levels, set to the task level', () => {
    renderPage(sheet({ task: fields({ priority: 1 }), actions: actions(['priority']) }))
    const control = priorityControl() as HTMLSelectElement
    expect(control.value).toBe('1')
    expect(within(control).getAllByRole('option').map((option) => option.textContent)).toEqual(['Bình thường', 'Cao', 'Khẩn'])
  })

  it('saves the picked level when the person leaves the control, once, and says so', async () => {
    runs.priority.mockResolvedValue('todo')
    renderPage(sheet({ task: fields({ priority: 1 }), actions: actions(['priority']) }))
    await userEvent.selectOptions(priorityControl() as HTMLSelectElement, 'Khẩn')
    expect(runs.priority).not.toHaveBeenCalled()
    await userEvent.tab()
    expect(runs.priority).toHaveBeenCalledTimes(1)
    expect(runs.priority).toHaveBeenCalledWith({ task: 'DT-0001', priority: 2 })
    await waitFor(() => expect(said()).toBe('Đã đổi mức ưu tiên MUG-ABC61: Khẩn'))
  })

  it('saves on Enter, and not at each step of the arrow keys', async () => {
    runs.priority.mockResolvedValue('todo')
    renderPage(sheet({ task: fields({ priority: 0 }), actions: actions(['priority']) }))
    const control = priorityControl() as HTMLSelectElement
    control.focus()
    fireEvent.change(control, { target: { value: '1' } })
    fireEvent.change(control, { target: { value: '2' } })
    expect(runs.priority).not.toHaveBeenCalled()
    fireEvent.keyDown(control, { key: 'Enter' })
    await waitFor(() => expect(runs.priority).toHaveBeenCalledTimes(1))
    expect(runs.priority).toHaveBeenCalledWith({ task: 'DT-0001', priority: 2 })
  })

  it('saves nothing when the level is the one the server has', async () => {
    renderPage(sheet({ task: fields({ priority: 1 }), actions: actions(['priority']) }))
    const control = priorityControl() as HTMLSelectElement
    control.focus()
    fireEvent.change(control, { target: { value: '2' } })
    fireEvent.change(control, { target: { value: '1' } })
    fireEvent.blur(control)
    fireEvent.keyDown(control, { key: 'Enter' })
    expect(runs.priority).not.toHaveBeenCalled()
  })

  it('keeps the control enabled while saving and ignores a second save in flight', async () => {
    let finish: (status: string) => void = () => undefined
    runs.priority.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    renderPage(sheet({ task: fields({ priority: 0 }), actions: actions(['priority']) }))
    const control = priorityControl() as HTMLSelectElement
    control.focus()
    fireEvent.change(control, { target: { value: '2' } })
    fireEvent.keyDown(control, { key: 'Enter' })
    await waitFor(() => expect(runs.priority).toHaveBeenCalledTimes(1))
    expect(control.disabled).toBe(false)
    fireEvent.blur(control)
    fireEvent.keyDown(control, { key: 'Enter' })
    expect(runs.priority).toHaveBeenCalledTimes(1)
    finish('todo')
    await waitFor(() => expect(control.value).toBe('2'))
  })

  it('shows everyone else the level as words with no control, however high it is', () => {
    renderPage(sheet({ task: fields({ priority: 2 }), actions: actions([], { priority: { allowed: false, reason: 'Chỉ người yêu cầu hoặc Creative Lead đổi được mức ưu tiên.' } }) }))
    expect(priorityControl()).toBeNull()
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    expect(within(brief).getByText('Khẩn')).toBeTruthy()
    // The head of the sheet carries the same mark as the card.
    expect(screen.getByText('Ưu tiên khẩn')).toBeTruthy()
  })

  it('reads Bình thường for a normal task and marks nothing in the head', () => {
    renderPage(sheet({ task: fields({ priority: 0 }), actions: actions() }))
    expect(within(screen.getByRole('region', { name: 'Yêu cầu' })).getByText('Bình thường')).toBeTruthy()
    expect(screen.queryByText(/^Ưu tiên /)).toBeNull()
  })

  it('shows the refusal of the server when the change fails', async () => {
    runs.priority.mockRejectedValue({ kind: 'server', status: 403, title: 'Không có quyền', detail: 'Bạn không có quyền này.' } satisfies UiError)
    renderPage(sheet({ actions: actions(['priority']) }))
    await userEvent.selectOptions(priorityControl() as HTMLSelectElement, 'Cao')
    await userEvent.tab()
    expect(within(await screen.findByRole('alert')).getByText('Bạn không có quyền này.')).toBeTruthy()
    expect(said()).toBe('')
    // The control shows the server's level again, not the one that was refused.
    expect((priorityControl() as HTMLSelectElement).value).toBe('0')
  })
})

describe('the page of a task: decide link', () => {
  it('opens the decision at once when the person may approve', () => {
    renderPage(submitted({ actions: actions(['approve', 'return']) }), true)
    const step = screen.getByRole('dialog', { name: 'Duyệt kết quả' })
    expect(within(step).getByText('Trạng thái')).toBeTruthy()
    expect(within(step).getByText('Kết quả')).toBeTruthy()
    expect(bar()).toBeNull()
  })

  it('opens only the page for someone who may not approve', () => {
    renderPage(submitted({ actions: actions([], { approve: { allowed: false, reason: 'Không tự duyệt kết quả mình gửi.' } }) }), true)
    expect(screen.queryByRole('dialog', { name: 'Duyệt kết quả' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(bar()).toBeNull()
  })

  it('approves the round the person saw and closes the decision', async () => {
    runs.approve.mockResolvedValue('done')
    renderPage(submitted({ actions: actions(['approve', 'return']) }), true)
    await userEvent.click(screen.getByRole('button', { name: 'Duyệt' }))
    expect(runs.approve).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 1, seen_edits: 0 })
    await waitFor(() => expect(said()).toBe('Đã duyệt MUG-ABC61'))
    expect(screen.queryByRole('dialog', { name: 'Duyệt kết quả' })).toBeNull()
  })
})

describe('the page of a task: comments', () => {
  it('says there is none and takes none on a task from Lark', () => {
    renderPage(sheet({ task: fields({ is_legacy: 1, status: 'done' }), events: [], actions: actions([], {}, READ_ONLY) }))
    const comments = screen.getByRole('region', { name: 'Góp ý và lịch sử' })
    expect(within(comments).getByText('Chưa có góp ý nào.')).toBeTruthy()
    expect(within(comments).queryByRole('textbox')).toBeNull()
  })
})

describe('the page of a task: states', () => {
  it('says a task from Lark is read only and links it there, without buttons', () => {
    renderPage(
      sheet({ task: fields({ is_legacy: 1, legacy_url: 'https://lark.example.test/record/1', status: 'in_progress' }), actions: actions([], {}, READ_ONLY) }),
    )
    expect(screen.getByText('Task nhập từ Lark chỉ để xem.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Mở trên Lark' }).getAttribute('href')).toBe('https://lark.example.test/record/1')
    expect(screen.getByRole('link', { name: 'Mở trên Lark' }).className).toContain('mobile:h-11')
    // The notice says where it comes from: no second chip.
    expect(screen.queryByText('Lark')).toBeNull()
    expect(bar()).toBeNull()
    expect(screen.queryByRole('region', { name: 'Tệp từ Lark' })).toBeNull()
  })

  it('counts the orders that hold the SKU in the header, apart from the "Có Sales" mark a person set, and shows nothing without either', () => {
    renderPage(sheet({ task: fields({ sales: 4 }) }))
    expect(screen.getByText('4 đơn có SKU này')).toBeTruthy()
    // The count is not the mark: 4 orders beside a mark of "Không" must not read as "Có sales".
    expect(screen.queryByText(/^Có sales/i)).toBeNull()
    cleanup()
    renderPage(sheet({ task: fields({ sales: 4, has_sales: 1 }) }))
    expect(screen.getByText('4 đơn có SKU này')).toBeTruthy()
    expect(screen.getByText('Có Sales')).toBeTruthy()
    cleanup()
    // Done: "Đánh giá" holds the mark, and the header does not say it again.
    renderPage(sheet({ task: fields({ status: 'done', sales: 4, has_sales: 1 }) }))
    expect(screen.getByText('4 đơn có SKU này')).toBeTruthy()
    expect(screen.getAllByText('Có Sales')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Đánh giá' })).getByText('Có Sales')).toBeTruthy()
    cleanup()
    renderPage(sheet({ task: fields() }))
    expect(screen.queryByText(/đơn có SKU này|^Có sales/i)).toBeNull()
  })

  it('shows the files copied from Lark beside the Lark link', () => {
    const lark_files = [{ field: 'lark_result', label: 'Ảnh kết quả', files: [{ url: '/private/files/result-a1b2.png', name: 'result.png' }] }]
    renderPage(
      sheet({ task: fields({ is_legacy: 1, legacy_url: 'https://lark.example.test/record/1', status: 'done' }), lark_files, actions: actions([], {}, READ_ONLY) }),
    )
    expect(screen.getByRole('link', { name: 'Mở trên Lark' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Tệp từ Lark' })).getByText('Ảnh kết quả')).toBeTruthy()
  })

  it('shows the note and the Lark result link and level of a task in its brief, and nothing for an empty one', () => {
    const legacy_data = JSON.stringify({ level: 'Dễ', result_link: 'https://example.test/result-1', approval_rate: '90%' })
    renderPage(sheet({ task: fields({ is_legacy: 1, status: 'done', note: 'Giữ màu cũ', legacy_data }), actions: actions([], {}, READ_ONLY) }))
    const brief = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    expect(brief.getByText('Ghi chú')).toBeTruthy()
    expect(brief.getByText('Giữ màu cũ')).toBeTruthy()
    expect(brief.getByRole('link', { name: 'https://example.test/result-1' }).getAttribute('href')).toBe('https://example.test/result-1')
    expect(brief.getByText('Cấp độ')).toBeTruthy()
    expect(brief.getByText('Dễ')).toBeTruthy()
    cleanup()
    renderPage(sheet({ task: fields({ is_legacy: 1, status: 'done' }), actions: actions([], {}, READ_ONLY) }))
    const empty = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    for (const label of ['Ghi chú', 'Link kết quả', 'Cấp độ']) expect(empty.queryByText(label)).toBeNull()
  })

  it('names people by the names the server gives, a partner key never shown, and shows the brief images', () => {
    renderPage(
      sheet({
        task: fields({ designer: 'p-1', designer_name: 'Lan', requested_by: 'p-2', requested_by_name: 'Partner Seller' }),
        events: [{ idx: 1, event: 'created', by_user: 'p-2', by_user_name: 'Partner Seller', at: '2026-12-01 09:00:00', note: null }],
        reference_files: ['/private/files/brief.png'],
      }),
    )
    const brief = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    expect(brief.getByText('Lan')).toBeTruthy()
    expect(brief.getByText(/^Partner Seller/)).toBeTruthy()
    expect(brief.getByText('Ảnh tham khảo')).toBeTruthy()
    expect(screen.queryByText(/p-[12]/)).toBeNull()
  })

  it('leaves out of the brief the rows that say nothing new: same first designer, a quantity of 1, no deadline, points before done', () => {
    renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER, first_designer: OTHER_DESIGNER, quantity: 3, deadline: null }) }))
    const brief = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    expect(brief.getByText('Designer đầu tiên')).toBeTruthy()
    expect(brief.getByText('Số lượng')).toBeTruthy()
    for (const label of ['Hạn', 'Điểm', 'Cá nhân hoá']) expect(brief.queryByText(label)).toBeNull()
    cleanup()
    renderPage(sheet({ task: fields({ status: 'done', designer: DESIGNER, first_designer: DESIGNER, quantity: 1, points: 3, requested_by: null }) }))
    const done = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    for (const label of ['Designer đầu tiên', 'Số lượng']) expect(done.queryByText(label)).toBeNull()
    expect(done.getByText('Điểm')).toBeTruthy()
    expect(done.getByText('Người yêu cầu').parentElement?.textContent).toBe('Người yêu cầu—')
  })

  it('says why a task was voided', () => {
    renderPage(sheet({ task: fields({ status: 'void', void_reason: 'Sai store' }), actions: actions([], {}, NOT_NOW) }))
    expect(screen.getByText('Đã huỷ task: Sai store')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Thêm SKU khác' })).toBeNull()
  })

  it('shows the newest round first, a returned one with its reason, each with who sent and who decided it', async () => {
    renderPage(
      submitted({
        rounds: [
          round({ decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 11:00:00', return_reason: 'Màu chưa đúng' }),
          round({ round_no: 2, submitted_at: '2026-12-03 09:00:00', edits: 1, edited_at: '2026-12-03 09:41:00', decision: 'approved', decided_by: SELLER, decided_at: '2026-12-03 10:00:00' }),
        ],
      }),
    )
    expect(work().textContent).toContain('Designer One gửi 03/12/2026 09:00, sửa 03/12/2026 09:41')
    expect(work().textContent).toContain('Đã duyệtseller@example.test, 03/12/2026 10:00')
    await show('V1')
    expect(work().textContent).toContain('Trả sửaseller@example.test, 02/12/2026 11:00')
    expect(work().textContent).not.toContain('sửa 03/12')
    expect(within(screen.getByRole('region', { name: 'Lý do trả lại V1' })).getByText('Màu chưa đúng')).toBeTruthy()
  })

  it('says no decision on a round that waits for one, nor on an order task', () => {
    for (const data of [submitted(), sheet({ task: fields({ status: 'done', work_type: 'order', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ decision: 'approved' })], actions: actions([], {}, NOT_NOW) })]) {
      renderPage(data)
      expect(within(work()).queryByText(/Đã duyệt|Chờ duyệt/)).toBeNull()
      cleanup()
    }
  })

  it('names the file of the image shown, with a download that saves it in place', () => {
    renderPage(submitted({ rounds: [round({ result_files: '/private/files/front%20v2.png' })] }))
    const rounds = screen.getByRole('region', { name: 'Thiết kế' })
    const link = within(rounds).getByRole('link', { name: 'Tải front v2.png' })
    // Through `open_file` with download=1, so the store sends it as an attachment; no new tab.
    expect(link.getAttribute('href')).toBe('/api/method/vet_erp.api.files.open_file?file_url=%2Fprivate%2Ffiles%2Ffront%2520v2.png&download=1')
    expect(link.hasAttribute('download')).toBe(true)
    expect(link.getAttribute('target')).toBeNull()
  })

  it('lets the designer edit the round waiting for a decision, the toast offering the way back', async () => {
    runs.edit.mockImplementation(async (args: { seen_edits: number }) => ({ status: 'submitted', edits: args.seen_edits + 1 }))
    renderPage(submitted({ actions: actions(['edit_submission'], {}, NOT_NOW) }))
    expect(barButtons()).toEqual(['Sửa kết quả'])
    await userEvent.click(screen.getByRole('button', { name: 'Sửa kết quả' }))
    expect(screen.getByRole('heading', { name: 'Sửa kết quả' })).toBeTruthy()
    const links = screen.getByRole('textbox', { name: /^Link kết quả/ })
    await userEvent.type(links, '{Enter}https://example.test/result-2')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(said()).toBe('Đã sửa kết quả MUG-ABC61'))
    expect(runs.edit).toHaveBeenCalledWith(expect.objectContaining({ task: 'DT-0001', seen_round: 1, seen_edits: 0, result_links: 'https://example.test/result-1\nhttps://example.test/result-2' }))
    // "Hoàn tác" sends the round back as it was, against the edit just made.
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(said()).toBe('Đã hoàn tác'))
    expect(runs.edit.mock.calls[1]?.[0]).toEqual({ task: 'DT-0001', seen_round: 1, seen_edits: 1, result_links: 'https://example.test/result-1', result_files: '[]' })
  })

  it('offers no edit of the round to anyone the server refuses it', () => {
    renderPage(submitted({ actions: actions(['approve', 'return'], { edit_submission: { allowed: false, reason: 'Chỉ designer của task mới sửa kết quả được.' } }) }))
    expect(screen.queryByRole('button', { name: /Sửa kết quả/ })).toBeNull()
  })

  it('lets the designer take the round waiting for a decision back, once confirmed', async () => {
    runs.recall.mockResolvedValue('in_progress')
    renderPage(submitted({ actions: actions(['edit_submission', 'recall_submission'], {}, NOT_NOW) }))
    expect(barButtons()).toEqual(['Sửa kết quả', 'Rút kết quả về làm'])
    await userEvent.click(screen.getByRole('button', { name: 'Rút kết quả về làm' }))
    const step = screen.getByRole('dialog', { name: 'Rút kết quả về làm tiếp?' })
    expect(within(step).getByText('Người yêu cầu sẽ không duyệt được lần gửi này cho tới khi bạn gửi lại.')).toBeTruthy()
    expect(runs.recall).not.toHaveBeenCalled()
    await userEvent.click(within(step).getByRole('button', { name: 'Rút kết quả về làm' }))
    await waitFor(() => expect(said()).toBe('Đã rút kết quả MUG-ABC61 về làm'))
    expect(runs.recall).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 1, seen_edits: 0 })
  })

  it('leaves the round as it was when the designer goes back from the recall', async () => {
    renderPage(submitted({ actions: actions(['recall_submission'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Rút kết quả về làm' }))
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(screen.queryByRole('dialog', { name: 'Rút kết quả về làm tiếp?' })).toBeNull()
    expect(runs.recall).not.toHaveBeenCalled()
  })

  it('offers no recall to anyone the server refuses it', () => {
    renderPage(submitted({ actions: actions(['approve', 'return'], { recall_submission: { allowed: false, reason: 'Chỉ designer của task mới rút kết quả được.' } }) }))
    expect(screen.queryByRole('button', { name: /Rút kết quả/ })).toBeNull()
  })

  it('heads a recalled round "Đã rút về" and waits on nobody', () => {
    renderPage(
      sheet({
        task: fields({ status: 'in_progress', designer: DESIGNER, rounds_count: 1 }),
        rounds: [round({ decision: 'recalled', decided_by: DESIGNER, decided_at: '2026-12-02 11:00:00' })],
        actions: actions(['submit'], {}, NOT_NOW),
      }),
    )
    const rounds = screen.getByRole('region', { name: 'Thiết kế' })
    expect(within(rounds).getByText('Đã rút về')).toBeTruthy()
    expect(within(rounds).queryByText('Chờ duyệt')).toBeNull()
  })

  it('marks the images the last edit added and shows the round as it was before that edit', async () => {
    const [a, b, c] = ['/private/files/a.png', '/private/files/b.png', '/private/files/c.png']
    renderPage(submitted({ rounds: [round({ edits: 1, edited_at: '2026-12-02 10:30:00', result_files: `${a}\n${c}`, previous_files: `${a}\n${b}`, previous_links: 'https://example.test/result-1' })] }))
    const rounds = screen.getByRole('region', { name: 'Thiết kế' })
    const tile = (name: string, within_: HTMLElement) => within(within_).getByText(name).closest('figure')!
    expect(within(rounds).queryByText('Mới')).toBeNull()
    await userEvent.click(within(screen.getByRole('group', { name: 'Ảnh của bản này' })).getAllByRole('button')[1]!)
    expect(within(rounds).getByRole('link', { name: /^Tải c.png/ }).textContent).toBe('Tải c.pngMới')
    expect(screen.queryByRole('region', { name: 'Bản trước khi sửa' })).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Xem bản trước khi sửa' })
    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const before = screen.getByRole('region', { name: 'Bản trước khi sửa' })
    expect(toggle.getAttribute('aria-controls')).toBe(before.id)
    expect(within(tile('b.png', before)).getByText('Đã gỡ')).toBeTruthy()
    expect(within(tile('a.png', before)).queryByText('Đã gỡ')).toBeNull()
    await userEvent.click(toggle)
    expect(screen.queryByRole('region', { name: 'Bản trước khi sửa' })).toBeNull()
  })

  it('offers no earlier version and no new marks on an edited round already decided', () => {
    const [a, b, c] = ['/private/files/a.png', '/private/files/b.png', '/private/files/c.png']
    const edited = { edits: 1, edited_at: '2026-12-02 10:30:00', result_files: `${a}\n${c}`, previous_files: `${a}\n${b}`, previous_links: 'https://example.test/result-1' }
    for (const decision of ['approved', 'returned', 'recalled', 'withdrawn'] as const) {
      renderPage(sheet({ task: fields({ status: decision === 'approved' ? 'done' : decision === 'recalled' ? 'in_progress' : 'returned', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ ...edited, decision, decided_by: SELLER, decided_at: '2026-12-02 11:00:00' })], actions: actions([], {}, NOT_NOW) }))
      expect(screen.queryByRole('button', { name: 'Xem bản trước khi sửa' })).toBeNull()
      expect(screen.queryByText('Mới')).toBeNull()
      cleanup()
    }
  })

  it('offers no earlier version of a round never edited', () => {
    renderPage(submitted({ rounds: [round({ result_files: '/private/files/a.png' })] }))
    expect(screen.queryByRole('button', { name: 'Xem bản trước khi sửa' })).toBeNull()
    expect(screen.queryByText('Mới')).toBeNull()
  })

  it('keeps the reason of the latest return for the banner alone while the task waits on a fix, and every older one in its round', async () => {
    renderPage(
      sheet({
        task: fields({ status: 'returned', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 2 }),
        rounds: [
          round({ decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 11:00:00', return_reason: 'Màu chưa đúng' }),
          round({ round_no: 2, submitted_at: '2026-12-03 09:00:00', decision: 'returned', decided_by: SELLER, decided_at: '2026-12-03 10:00:00', return_reason: 'Chữ quá nhỏ' }),
        ],
        actions: actions(['submit'], {}, NOT_NOW),
      }),
    )
    expect(screen.getByRole('alert').textContent).toContain('Chữ quá nhỏ')
    expect(screen.queryByRole('region', { name: /^Lý do trả lại/ })).toBeNull()
    await show('V1')
    expect(screen.getByRole('region', { name: 'Lý do trả lại V1' }).textContent).toContain('Màu chưa đúng')
  })

  it('opens a related task from "Liên quan"', async () => {
    renderPage(
      sheet({ related: { parent: [], revisions: [{ name: 'DT-0002', sku: 'MUG-ABC61', status: 'todo' }], siblings: [], replaces: [], replaced_by: [] } }),
    )
    const related = screen.getByRole('region', { name: 'Liên quan' })
    expect(within(related).getByText('Task sửa thêm (1)')).toBeTruthy()
    await userEvent.click(within(related).getByRole('button', { name: 'MUG-ABC61 · Chờ làm' }))
    await waitFor(() => expect(screen.getByTestId('at').textContent).toBe('/design/task/DT-0002'))
  })

  it('shows the error of the read with "Thử lại"', () => {
    state.error = { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi tạm thời.' }
    renderPage(sheet())
    expect(screen.getByText('Máy chủ báo lỗi')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy()
  })

  it('says nobody took it, and how late it is, on a task in hand', () => {
    renderPage(sheet({ task: fields({ deadline: '2026-11-01 10:00:00', status: 'in_progress' }) }))
    expect(within(screen.getByRole('region', { name: 'Yêu cầu' })).getByText('Chưa ai nhận')).toBeTruthy()
    expect(screen.getByText(/^trễ /)).toBeTruthy()
  })
})

describe('the page of a task: pictures', () => {
  // The lightbox is a lazy chunk: its first import transforms the whole library, which on a loaded machine takes longer
  // than the one second `findBy*` waits. Importing it here keeps that cost out of the first test's wait for the dialog.
  beforeAll(async () => {
    await import('../../components/design-lightbox')
  })

  const twoRounds = () =>
    submitted({
      rounds: [
        round({ decision: 'returned', result_files: '/private/files/r1-a.png\n/private/files/r1-b.png' }),
        round({ round_no: 2, submitted_at: '2026-12-03 09:00:00', result_files: '/private/files/r2-a.png' }),
      ],
    })
  const current = () => document.querySelector('.yarl__slide_current img')?.getAttribute('alt')

  it('opens a picture of a round large and pages through the pictures of that round only', async () => {
    const view = renderPage(twoRounds())
    await show('V1')
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(current()).toBe('Lần 1 · ảnh 1')
    expect(within(lightbox).getByRole('button', { name: 'Phóng to' })).toBeTruthy()
    // The keys are pressed on the lightbox itself. The lightbox listens for them from an effect that a busy run may
    // not have run yet when it shows, so the first press is repeated until it lands; the last picture stops it.
    const keys = document.querySelector('.yarl__container') as HTMLElement
    await waitFor(() => {
      fireEvent.keyDown(keys, { key: 'ArrowRight' })
      expect(current()).toBe('Lần 1 · ảnh 2')
    })
    fireEvent.keyDown(keys, { key: 'ArrowRight' })
    expect(current()).toBe('Lần 1 · ảnh 2')
    // A render of the page under it (the task is read again) keeps the picture the person is on.
    view.again()
    expect(current()).toBe('Lần 1 · ảnh 2')
    expect(document.querySelector('img[alt="Lần 2 · ảnh 1"].yarl__slide_image')).toBeNull()
    // A busy run can drop a press made while the slide still moves, so it is repeated too; the first picture stops it.
    await waitFor(() => {
      const back = within(lightbox).queryByRole('button', { name: 'Ảnh trước' })
      if (back && current() !== 'Lần 1 · ảnh 1') fireEvent.click(back)
      expect(current()).toBe('Lần 1 · ảnh 1')
    })
    // Escape closes the lightbox and leaves the page.
    fireEvent.keyDown(keys, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull())
    expect(work()).toBeTruthy()
  })

  it('lets a Creative Lead approve or send back the last round from its lightbox, through the decision of the page', async () => {
    runs.approve.mockResolvedValue('done')
    const waiting = submitted({
      task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 2 }),
      rounds: [round({ round_no: 1, result_files: '/private/files/r1.png', decision: 'returned' }), round({ round_no: 2, result_files: '/private/files/r2.png' })],
      actions: actions(['approve', 'return']),
    })
    renderPage(waiting, false, true)
    // An older round decides nothing.
    await show('V1')
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const older = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(within(older).queryByRole('button', { name: 'Duyệt' })).toBeNull()
    fireEvent.keyDown(document.querySelector('.yarl__container') as HTMLElement, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull())
    await show('V2')
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).getByRole('button', { name: 'Trả sửa' }))
    // "Trả sửa" opens the decision step, where the reason is asked for.
    expect(await screen.findByRole('dialog', { name: 'Duyệt kết quả' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(runs.approve).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 2, seen_edits: 0 }))
    await waitFor(() => expect(said()).toBe('Đã duyệt MUG-ABC61'))
  })

  it('offers no decision in the lightbox to a person who is not a Creative Lead', async () => {
    renderPage(submitted({ rounds: [round({ result_files: '/private/files/r1.png' })], actions: actions(['approve', 'return']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(within(lightbox).queryByRole('button', { name: 'Duyệt' })).toBeNull()
  })

  it('opens a brief image large, without arrows when it is the only one', async () => {
    renderPage(sheet({ reference_files: ['/private/files/brief.png'] }))
    await userEvent.click(within(screen.getByRole('region', { name: 'Yêu cầu' })).getByRole('button', { name: 'Xem lớn: Ảnh tham khảo 1' }))
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(current()).toBe('Ảnh tham khảo 1')
    expect(within(lightbox).queryByRole('button', { name: 'Ảnh sau' })).toBeNull()
  })

  it('compares two rounds side by side, the last two to start', async () => {
    renderPage(sheet({ ...twoRounds(), rounds: [...twoRounds().rounds, round({ round_no: 3, result_files: '/private/files/r3-a.png' })] }))
    expect(screen.queryByRole('region', { name: 'So sánh các lần gửi' })).toBeNull()
    expect(screen.getByRole('button', { name: 'So sánh các lần gửi' }).className).toContain('mobile:h-11')
    await userEvent.click(screen.getByRole('button', { name: 'So sánh các lần gửi' }))
    const compare = screen.getByRole('region', { name: 'So sánh các lần gửi' })
    const left = within(compare).getByRole('combobox', { name: 'Lần bên trái' }) as HTMLSelectElement
    expect(left.value).toBe('2')
    expect((within(compare).getByRole('combobox', { name: 'Lần bên phải' }) as HTMLSelectElement).value).toBe('3')
    expect(within(compare).getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' })).toBeTruthy()
    await userEvent.selectOptions(left, '1')
    expect(within(compare).getAllByRole('button', { name: /^Xem lớn: Lần 1/ })).toHaveLength(2)
    await userEvent.click(within(compare).getByRole('button', { name: 'Xem lớn: Lần 3 · ảnh 1' }))
    await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(current()).toBe('Lần 3 · ảnh 1')
  })

  it('offers no comparison for a single round', () => {
    renderPage(submitted())
    expect(screen.queryByRole('button', { name: 'So sánh các lần gửi' })).toBeNull()
  })
})
