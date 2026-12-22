// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, OTHER_DESIGNER, READ_ONLY, SELLER, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../types/design-board'
import { DesignTaskSheet } from './design-task-sheet'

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

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.error ? null : state.sheet, { error: state.error }),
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

function renderSheet(data: SheetData, decide = false, reviewer = false) {
  state.sheet = data
  const props = {
    onClose: vi.fn(),
    onOpenTask: vi.fn(),
    onSearch: vi.fn(),
    onCreateFrom: vi.fn(),
    onDone: vi.fn(),
    move: vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run()),
  }
  const sheetOf = () => <DesignTaskSheet task={data.task.name} decide={decide} reviewer={reviewer} options={options()} {...props} move={props.move as never} />
  const view = render(sheetOf())
  return { ...props, rerender: () => view.rerender(sheetOf()) }
}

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

describe('DesignTaskSheet per person', () => {
  it('gives a Seller the decision on a submitted task and another product of the SKU, nothing of the designer', () => {
    renderSheet(submitted({ actions: actions(['approve', 'return', 'sibling']) }))
    expect(screen.getByRole('dialog', { name: 'MUG-ABC61' })).toBeTruthy()
    // A single move past the main flow stays a button: a menu of one is a tap more for nothing.
    expect(barButtons()).toEqual(['Duyệt kết quả', 'Thêm SKU khác'])
  })

  it('writes the titles of its blocks in sentence case, not capitals that stack the diacritics', () => {
    renderSheet(sheet({ actions: actions([], {}, NOT_NOW) }))
    const titles = screen.getAllByRole('heading', { level: 3 })
    expect(titles.length).toBeGreaterThan(0)
    for (const title of titles) expect(title.className).not.toContain('uppercase')
  })

  it('lets a Designer claim a task and shows why they cannot hand it in yet', async () => {
    runs.claim.mockResolvedValue('in_progress')
    const props = renderSheet(
      sheet({ actions: actions(['claim'], { submit: { allowed: false, reason: 'Chỉ designer của task mới gửi kết quả được.' } }, NOT_NOW) }),
    )
    // A main move refused with its reason stays a disabled button, the reason beside it.
    const submit = screen.getByRole('button', { name: 'Gửi kết quả' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(within(bar() as HTMLElement).getByText('Chỉ designer của task mới gửi kết quả được.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã nhận việc MUG-ABC61'))
    // The board's toast is under the modal, so the sheet itself says what was done.
    expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã nhận việc MUG-ABC61')
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'in_progress'])
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
  })

  it('lets the designer who holds a task give it back, and offers it to nobody else', async () => {
    runs.unclaim.mockResolvedValue('todo')
    const mine = sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['unclaim', 'submit'], {}, NOT_NOW) })
    const props = renderSheet(mine)
    // The move a designer makes most comes first.
    expect(barButtons().slice(0, 2)).toEqual(['Gửi kết quả', 'Trả lại việc'])
    await userEvent.click(screen.getByRole('button', { name: 'Trả lại việc' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã trả lại việc MUG-ABC61'))
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'todo'])
    expect(runs.unclaim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
    cleanup()
    // A reason from the server for anyone else leaves the button out rather than shown disabled.
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions([], { unclaim: { allowed: false, reason: 'Chỉ designer đang giữ task mới trả lại được.' } }, NOT_NOW) }))
    expect(screen.queryByRole('button', { name: 'Trả lại việc' })).toBeNull()
  })

  it('offers to take back a pause by resuming, and says what the server answers when it refuses', async () => {
    runs.pause.mockResolvedValue('paused')
    runs.resume.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã được tiếp tục bởi người khác.' } satisfies UiError)
    runs.resume.mockResolvedValueOnce('in_progress')
    const props = renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã tạm ngưng MUG-ABC61'))
    expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã tạm ngưng MUG-ABC61')
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    // The refusal takes the place of the message, and its button goes with it.
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Task đã được tiếp tục bởi người khác.'))
    expect(runs.resume).toHaveBeenCalledWith({ task: 'DT-0001' })
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('takes back a pause, and the focus goes to the button of the pause', async () => {
    runs.pause.mockResolvedValue('paused')
    runs.resume.mockResolvedValue('in_progress')
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã hoàn tác'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tạm ngưng' })))
  })

  it('sends one resume for a double click on the undo of a pause, through the runner of the board', async () => {
    runs.pause.mockResolvedValue('paused')
    let answer!: (status: string) => void
    runs.resume.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const props = renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await screen.findByRole('button', { name: 'Hoàn tác' })
    props.move.mockClear()
    await userEvent.dblClick(screen.getByRole('button', { name: 'Hoàn tác' }))
    expect(runs.resume).toHaveBeenCalledTimes(1)
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'in_progress'])
    answer('in_progress')
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã hoàn tác'))
    expect(runs.resume).toHaveBeenCalledTimes(1)
  })

  it('shows no undo while the sheet cannot be read', async () => {
    runs.pause.mockResolvedValue('paused')
    const props = renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
    await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
    await screen.findByRole('button', { name: 'Hoàn tác' })
    state.error = { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi.' }
    props.rerender()
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('offers no undo after a move that has none', async () => {
    runs.resume.mockResolvedValue('in_progress')
    renderSheet(sheet({ task: fields({ status: 'paused', designer: DESIGNER }), actions: actions(['resume'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
    await screen.findByText('Đã tiếp tục MUG-ABC61')
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('offers to take back a claim by giving the task back, through the runner of the board', async () => {
    runs.claim.mockResolvedValue('in_progress')
    runs.unclaim.mockResolvedValue('todo')
    const props = renderSheet(sheet({ actions: actions(['claim'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await screen.findByText('Đã nhận việc MUG-ABC61')
    props.move.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã hoàn tác'))
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'todo'])
    expect(runs.unclaim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    // The button of the claim is back in the bar once the sheet is read again: the focus goes to it.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Nhận việc' })))
  })

  it('closes a step that is open beside the message when the move is taken back', async () => {
    runs.claim.mockResolvedValue('in_progress')
    runs.unclaim.mockResolvedValue('todo')
    renderSheet(sheet({ actions: actions(['claim', 'submit'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    await screen.findByText('Đã nhận việc MUG-ABC61')
    await userEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }))
    expect(screen.getByRole('region', { name: 'Gửi kết quả' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã hoàn tác'))
    expect(screen.queryByRole('region', { name: 'Gửi kết quả' })).toBeNull()
  })

  it('says what the server answers when it refuses to take back giving a task back', async () => {
    runs.unclaim.mockResolvedValue('todo')
    runs.claim.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã giao cho người khác.' } satisfies UiError)
    runs.claim.mockResolvedValueOnce('in_progress')
    const props = renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['unclaim'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Trả lại việc' }))
    await screen.findByText('Đã trả lại việc MUG-ABC61')
    props.move.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Task đã giao cho người khác.'))
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'in_progress'])
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
    expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
  })

  it('takes back giving a task back by claiming it again', async () => {
    runs.unclaim.mockResolvedValue('todo')
    runs.claim.mockResolvedValue('in_progress')
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['unclaim'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Trả lại việc' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã hoàn tác'))
    expect(runs.claim).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' })
  })

  it('shows a refused claim in the server words, verbatim', async () => {
    runs.claim.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã giao cho người khác.' } satisfies UiError)
    const props = renderSheet(sheet({ actions: actions(['claim']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Nhận việc' }))
    expect(await screen.findByText('Task đã giao cho người khác.')).toBeTruthy()
    expect(props.onDone).not.toHaveBeenCalled()
  })

  it('gives a Creative Lead the points of a done task, and says when the task moved before the lock', async () => {
    const done = sheet({ task: fields({ status: 'done', designer: DESIGNER, done_day: '2026-12-03' }), rounds: [round({ decision: 'approved' })], actions: actions(['revise', 'annotate', 'void_sku', 'sibling', 'change_category', 'lock_points'], {}, NOT_NOW) })
    runs.lock.mockResolvedValueOnce({ locked: [], skipped: ['DT-0001'] })
    renderSheet(done)
    // Nothing of the main flow is open on a done task: every move waits in the menu.
    expect(barButtons()).toEqual(['Thêm'])
    await openMore()
    expect(menuLabels()).toEqual(['Yêu cầu sửa thêm', 'Thêm SKU khác', 'Cập nhật đánh giá', 'Đổi loại thiết kế', 'Chốt điểm', 'Huỷ SKU', 'Chép link task'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chốt điểm' }))
    expect(runs.lock).toHaveBeenCalledWith({ tasks: '["DT-0001"]' })
    expect(await screen.findByText('Task đã đổi trạng thái, tải lại để xem.')).toBeTruthy()
  })

  it('offers "Rút duyệt" in the menu of a done task only when the server allows it', async () => {
    runs.withdraw.mockResolvedValue('returned')
    const done = (allowed: boolean) =>
      sheet({
        task: fields({ status: 'done', designer: DESIGNER, done_day: '2026-12-03', rounds_count: 1 }),
        rounds: [round({ decision: 'approved' })],
        actions: actions(['revise'], { withdraw_approval: allowed ? { allowed: true, reason: null } : { allowed: false, reason: 'Tháng 2026-06 đã chốt điểm, cần mở lại tháng đó.' } }, NOT_NOW),
      })
    const props = renderSheet(done(true))
    await openMore()
    expect(menuLabels()).toEqual(['Yêu cầu sửa thêm', 'Rút duyệt', 'Chép link task'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rút duyệt' }))
    const step = screen.getByRole('region', { name: 'Rút duyệt' })
    expect(step.textContent).toContain('Task về Cần sửa, điểm lần duyệt này bị gỡ cho tới khi duyệt lại.')
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Sai file')
    await userEvent.click(within(step).getByRole('button', { name: 'Rút duyệt' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã rút duyệt MUG-ABC61'))
    expect(runs.withdraw).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 1, reason: 'Sai file' })
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'returned'])
    cleanup()
    // Refused for a reason the person can act on (a closed month): shown disabled with that reason beside it.
    renderSheet(done(false))
    await openMore()
    expect(screen.getByRole('menuitem', { name: /^Rút duyệt/ }).getAttribute('aria-disabled')).toBe('true')
    expect(within(screen.getByRole('menu')).getByText('Tháng 2026-06 đã chốt điểm, cần mở lại tháng đó.')).toBeTruthy()
    cleanup()
    // No right or wrong status: left out quietly.
    renderSheet(sheet({ task: fields({ status: 'done' }), actions: actions(['revise'], {}, NOT_NOW) }))
    expect(barButtons()).toEqual(['Yêu cầu sửa thêm'])
  })

  it('labels a withdrawn round with who withdrew it, when and why, and never as approved', () => {
    const withdrawn = round({ decision: 'withdrawn', decided_by: DESIGNER, decided_at: '2026-12-04 08:00:00', return_reason: 'Sai file' })
    renderSheet(sheet({ task: fields({ status: 'done', designer: DESIGNER }), rounds: [withdrawn, round({ round_no: 2, decision: 'approved', decided_by: DESIGNER, decided_at: '2026-12-05 08:00:00' })], actions: actions() }))
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    expect(rounds.textContent).toMatch(/Đã rút duyệt · /)
    expect(within(rounds).getByRole('region', { name: 'Lý do rút duyệt lần 1' }).textContent).toContain('Sai file')
    expect(rounds.textContent?.match(/Đã duyệt · /g)).toHaveLength(1)
  })

  it('tells a designer whose approval was withdrawn why, on top of the returned task', () => {
    renderSheet(sheet({ task: fields({ status: 'returned', designer: DESIGNER }), rounds: [round({ decision: 'withdrawn', decided_by: SELLER, decided_at: '2026-12-04 08:00:00', return_reason: 'Sai file' })], actions: actions(['submit']) }))
    const notice = screen.getByRole('alert')
    expect(notice.textContent).toContain('Rút duyệt lần 1')
    expect(notice.textContent).toContain('Sai file')
  })

  it('locks the points of a done task for a Creative Lead', async () => {
    runs.lock.mockResolvedValueOnce({ locked: ['DT-0001'], skipped: [] })
    const props = renderSheet(sheet({ task: fields({ status: 'done' }), actions: actions(['lock_points'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Chốt điểm' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã chốt điểm MUG-ABC61'))
  })

  it('shows why points cannot be re-scored beside the disabled moves of the menu, and leaves out locked points', async () => {
    const refused = { allowed: false, reason: 'Chưa đặt tháng cuối của Lark trong cài đặt bảng thiết kế.' }
    renderSheet(sheet({ task: fields({ status: 'done' }), actions: actions([], { change_category: refused, lock_points: refused }, NOT_NOW) }))
    await openMore()
    for (const name of [/^Đổi loại thiết kế/, /^Chốt điểm/]) expect(screen.getByRole('menuitem', { name }).getAttribute('aria-disabled')).toBe('true')
    // Two moves refused in a row for the same reason say it once, under the last.
    expect(within(screen.getByRole('menu')).getAllByText(refused.reason).filter((line) => !line.className.includes('sr-only'))).toHaveLength(1)
    cleanup()
    const locked = { allowed: false, reason: 'Điểm đã chốt.' }
    renderSheet(sheet({ task: fields({ status: 'done', points_status: 'locked' }), actions: actions([], { change_category: locked, lock_points: locked }, NOT_NOW) }))
    expect(bar()).toBeNull()
  })

  it('shows an Ops Lead who only reads the brief and no buttons', () => {
    renderSheet(submitted())
    expect(bar()).toBeNull()
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    expect(within(brief).getByText('Cat on a mug')).toBeTruthy()
    expect(within(brief).getByRole('link', { name: 'https://example.test/ref-1' })).toBeTruthy()
  })

  it('hands focus back to the button that opened a step once the step closes', async () => {
    renderSheet(sheet({ actions: actions(['assign', 'update']) }))
    await openMore()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Giao cho' }))
    const step = screen.getByRole('region', { name: 'Giao cho' })
    expect(within(step).getByRole('combobox', { name: 'Designer' })).toBe(document.activeElement)
    await userEvent.click(within(step).getByRole('button', { name: 'Quay lại' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm' })).toBe(document.activeElement))
  })

  it('starts "Tạo task" for another product of the SKU from the task', async () => {
    const props = renderSheet(sheet({ task: fields({ status: 'done', personalized: 1 }), actions: actions(['sibling']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm SKU khác' }))
    expect(props.onCreateFrom).toHaveBeenCalledWith({
      work_type: 'design',
      design_store: 'E2EDS',
      personalized: 1,
      reuse: { name: 'SKU-0001', sku: 'MUG-ABC61' },
    })
  })
})

describe('DesignTaskSheet priority', () => {
  const priorityControl = () => screen.queryByRole('combobox', { name: 'Mức ưu tiên' }) as HTMLSelectElement | null

  it('gives the person who may change it a control with the three levels, set to the task level', () => {
    renderSheet(sheet({ task: fields({ priority: 1 }), actions: actions(['priority']) }))
    const control = priorityControl() as HTMLSelectElement
    expect(control.value).toBe('1')
    expect(within(control).getAllByRole('option').map((option) => option.textContent)).toEqual(['Bình thường', 'Cao', 'Khẩn'])
  })

  it('saves the picked level when the person leaves the control, once, and says so', async () => {
    runs.priority.mockResolvedValue('todo')
    const props = renderSheet(sheet({ task: fields({ priority: 1 }), actions: actions(['priority']) }))
    await userEvent.selectOptions(priorityControl() as HTMLSelectElement, 'Khẩn')
    expect(runs.priority).not.toHaveBeenCalled()
    await userEvent.tab()
    expect(runs.priority).toHaveBeenCalledTimes(1)
    expect(runs.priority).toHaveBeenCalledWith({ task: 'DT-0001', priority: 2 })
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã đổi mức ưu tiên MUG-ABC61: Khẩn'))
  })

  it('saves on Enter, and not at each step of the arrow keys', async () => {
    runs.priority.mockResolvedValue('todo')
    renderSheet(sheet({ task: fields({ priority: 0 }), actions: actions(['priority']) }))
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
    renderSheet(sheet({ task: fields({ priority: 1 }), actions: actions(['priority']) }))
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
    renderSheet(sheet({ task: fields({ priority: 0 }), actions: actions(['priority']) }))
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
    renderSheet(sheet({ task: fields({ priority: 2 }), actions: actions([], { priority: { allowed: false, reason: 'Chỉ người yêu cầu hoặc Creative Lead đổi được mức ưu tiên.' } }) }))
    expect(priorityControl()).toBeNull()
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    expect(within(brief).getByText('Khẩn')).toBeTruthy()
    // The head of the sheet carries the same mark as the card.
    expect(screen.getByText('Ưu tiên khẩn')).toBeTruthy()
  })

  it('reads Bình thường for a normal task and marks nothing in the head', () => {
    renderSheet(sheet({ task: fields({ priority: 0 }), actions: actions() }))
    expect(within(screen.getByRole('region', { name: 'Yêu cầu' })).getByText('Bình thường')).toBeTruthy()
    expect(screen.queryByText(/^Ưu tiên /)).toBeNull()
  })

  it('shows the refusal of the server when the change fails', async () => {
    runs.priority.mockRejectedValue({ kind: 'server', status: 403, title: 'Không có quyền', detail: 'Bạn không có quyền này.' } satisfies UiError)
    const props = renderSheet(sheet({ actions: actions(['priority']) }))
    await userEvent.selectOptions(priorityControl() as HTMLSelectElement, 'Cao')
    await userEvent.tab()
    expect(within(await screen.findByRole('alert')).getByText('Bạn không có quyền này.')).toBeTruthy()
    expect(props.onDone).not.toHaveBeenCalled()
    // The control shows the server's level again, not the one that was refused.
    expect((priorityControl() as HTMLSelectElement).value).toBe('0')
  })
})

describe('DesignTaskSheet decide link', () => {
  it('opens the decision at once when the person may approve', () => {
    renderSheet(submitted({ actions: actions(['approve', 'return']) }), true)
    const step = screen.getByRole('region', { name: 'Duyệt kết quả' })
    expect(within(step).getByText('Trạng thái')).toBeTruthy()
    expect(within(step).getByText('Kết quả')).toBeTruthy()
    expect(bar()).toBeNull()
  })

  it('opens only the sheet for someone who may not approve', () => {
    renderSheet(submitted({ actions: actions([], { approve: { allowed: false, reason: 'Không tự duyệt kết quả mình gửi.' } }) }), true)
    expect(screen.queryByRole('region', { name: 'Duyệt kết quả' })).toBeNull()
    expect(screen.getByText('Không tự duyệt kết quả mình gửi.')).toBeTruthy()
  })

  it('approves the round the person saw and closes the decision', async () => {
    runs.approve.mockResolvedValue('done')
    const props = renderSheet(submitted({ actions: actions(['approve', 'return']) }), true)
    await userEvent.click(screen.getByRole('button', { name: 'Duyệt' }))
    expect(runs.approve).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 1, seen_edits: 0 })
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã duyệt MUG-ABC61'))
    expect(screen.queryByRole('region', { name: 'Duyệt kết quả' })).toBeNull()
  })
})

describe('DesignTaskSheet comments', () => {
  it('opens on the comments with the box to write one, and keeps the history behind its tab, each with its row count', async () => {
    renderSheet(
      sheet({
        comments: [{ name: 'c1', round_no: 0, author_name: 'Trần An', body: 'Chữ nhỏ quá', creation: '2026-12-01 10:00:00' }],
        events: [
          { idx: 1, event: 'created', by_user: SELLER, at: '2026-12-01 09:00:00', note: null },
          { idx: 2, event: 'assigned', by_user: SELLER, at: '2026-12-01 09:30:00', note: null },
        ],
      }),
    )
    const comments = screen.getByRole('tab', { name: 'Bình luận 1' })
    const history = screen.getByRole('tab', { name: 'Lịch sử 2' })
    expect(comments.getAttribute('aria-selected')).toBe('true')
    expect(history.getAttribute('aria-selected')).toBe('false')
    const panel = screen.getByRole('tabpanel', { name: 'Bình luận 1' })
    expect(within(panel).getByText('Chữ nhỏ quá')).toBeTruthy()
    expect(within(panel).getByRole('textbox', { name: 'Viết bình luận' })).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Lịch sử' })).toBeNull()
    await userEvent.click(history)
    expect(history.getAttribute('aria-selected')).toBe('true')
    // Newest first, each row with what was done, who and when.
    const rows = within(screen.getByRole('list', { name: 'Lịch sử' })).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/^Giao việc/), expect.stringMatching(/^Tạo task/)])
    expect(screen.queryByRole('textbox', { name: 'Viết bình luận' })).toBeNull()
    // The arrow keys walk the tabs.
    history.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(comments.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(comments)
  })

  it('keeps a comment typed and not yet sent while the history is looked at', async () => {
    renderSheet(sheet({ events: [{ idx: 1, event: 'created', by_user: SELLER, at: '2026-12-01 09:00:00', note: null }] }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Viết bình luận' }), 'Chữ nhỏ quá')
    await userEvent.click(screen.getByRole('tab', { name: /^Lịch sử/ }))
    expect(screen.queryByRole('textbox', { name: 'Viết bình luận' })).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: /^Bình luận/ }))
    expect((screen.getByRole('textbox', { name: 'Viết bình luận' }) as HTMLTextAreaElement).value).toBe('Chữ nhỏ quá')
  })

  it('says there is none and takes none on a task from Lark', () => {
    renderSheet(sheet({ task: fields({ is_legacy: 1, status: 'done' }), actions: actions([], {}, READ_ONLY) }))
    const comments = screen.getByRole('tabpanel')
    expect(within(comments).getByText('Chưa có bình luận nào.')).toBeTruthy()
    expect(within(comments).queryByRole('textbox')).toBeNull()
  })
})

describe('DesignTaskSheet states', () => {
  it('says a task from Lark is read only and links it there, without buttons', () => {
    renderSheet(
      sheet({ task: fields({ is_legacy: 1, legacy_url: 'https://lark.example.test/record/1', status: 'in_progress' }), actions: actions([], {}, READ_ONLY) }),
    )
    expect(screen.getByText('Task nhập từ Lark, chỉ xem.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Mở trên Lark' }).getAttribute('href')).toBe('https://lark.example.test/record/1')
    expect(screen.getByRole('link', { name: 'Mở trên Lark' }).className).toContain('mobile:h-11')
    // The notice says where it comes from: no second chip.
    expect(screen.queryByText('Lark')).toBeNull()
    expect(bar()).toBeNull()
    expect(screen.queryByRole('region', { name: 'Tệp từ Lark' })).toBeNull()
  })

  it('counts the orders that hold the SKU in the header, apart from the "Có Sales" mark a person set, and shows nothing without either', () => {
    renderSheet(sheet({ task: fields({ sales: 4 }) }))
    expect(screen.getByText('4 đơn có SKU này')).toBeTruthy()
    // The count is not the mark: 4 orders beside a mark of "Không" must not read as "Có sales".
    expect(screen.queryByText(/^Có sales/i)).toBeNull()
    cleanup()
    renderSheet(sheet({ task: fields({ sales: 4, has_sales: 1 }) }))
    expect(screen.getByText('4 đơn có SKU này')).toBeTruthy()
    expect(screen.getByText('Có Sales')).toBeTruthy()
    cleanup()
    // Done: "Đánh giá" holds the mark, and the header does not say it again.
    renderSheet(sheet({ task: fields({ status: 'done', sales: 4, has_sales: 1 }) }))
    expect(screen.getByText('4 đơn có SKU này')).toBeTruthy()
    expect(screen.getAllByText('Có Sales')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Đánh giá' })).getByText('Có Sales')).toBeTruthy()
    cleanup()
    renderSheet(sheet({ task: fields() }))
    expect(screen.queryByText(/đơn có SKU này|^Có sales/i)).toBeNull()
  })

  it('shows the files copied from Lark beside the Lark link', () => {
    const lark_files = [{ field: 'lark_result', label: 'Ảnh kết quả', files: [{ url: '/private/files/result-a1b2.png', name: 'result.png' }] }]
    renderSheet(
      sheet({ task: fields({ is_legacy: 1, legacy_url: 'https://lark.example.test/record/1', status: 'done' }), lark_files, actions: actions([], {}, READ_ONLY) }),
    )
    expect(screen.getByRole('link', { name: 'Mở trên Lark' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Tệp từ Lark' })).getByText('Ảnh kết quả')).toBeTruthy()
  })

  it('shows the note and the Lark result link and level of a task in its brief, and nothing for an empty one', () => {
    const legacy_data = JSON.stringify({ level: 'Dễ', result_link: 'https://example.test/result-1', approval_rate: '90%' })
    renderSheet(sheet({ task: fields({ is_legacy: 1, status: 'done', note: 'Giữ màu cũ', legacy_data }), actions: actions([], {}, READ_ONLY) }))
    const brief = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    expect(brief.getByText('Ghi chú')).toBeTruthy()
    expect(brief.getByText('Giữ màu cũ')).toBeTruthy()
    expect(brief.getByRole('link', { name: 'https://example.test/result-1' }).getAttribute('href')).toBe('https://example.test/result-1')
    expect(brief.getByText('Cấp độ')).toBeTruthy()
    expect(brief.getByText('Dễ')).toBeTruthy()
    cleanup()
    renderSheet(sheet({ task: fields({ is_legacy: 1, status: 'done' }), actions: actions([], {}, READ_ONLY) }))
    const empty = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    for (const label of ['Ghi chú', 'Link kết quả', 'Cấp độ']) expect(empty.queryByText(label)).toBeNull()
  })

  it('chips an urgent priority in the header, and leaves a high one to its field', () => {
    renderSheet(sheet({ task: fields({ priority: 2 }) }))
    expect(screen.getByText('Ưu tiên khẩn')).toBeTruthy()
    cleanup()
    renderSheet(sheet({ task: fields({ priority: 1 }) }))
    expect(screen.queryByText('Ưu tiên cao')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Yêu cầu' })).getAllByText('Cao').length).toBeGreaterThan(0)
  })

  it('keeps "Cập nhật đánh giá" for a done task from Lark', async () => {
    renderSheet(sheet({ task: fields({ is_legacy: 1, status: 'done' }), actions: actions(['annotate'], {}, READ_ONLY) }))
    expect(barButtons()).toEqual(['Thêm'])
    await openMore()
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Cập nhật đánh giá', 'Chép link task'])
  })

  it('names people by the names the server gives, a partner key never shown, and shows the brief images', () => {
    renderSheet(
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
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER, first_designer: OTHER_DESIGNER, quantity: 3, deadline: null }) }))
    const brief = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    expect(brief.getByText('Designer đầu tiên')).toBeTruthy()
    expect(brief.getByText('Số lượng')).toBeTruthy()
    for (const label of ['Hạn', 'Điểm', 'Cá nhân hoá']) expect(brief.queryByText(label)).toBeNull()
    cleanup()
    renderSheet(sheet({ task: fields({ status: 'done', designer: DESIGNER, first_designer: DESIGNER, quantity: 1, points: 3, requested_by: null }) }))
    const done = within(screen.getByRole('region', { name: 'Yêu cầu' }))
    for (const label of ['Designer đầu tiên', 'Số lượng']) expect(done.queryByText(label)).toBeNull()
    expect(done.getByText('Điểm')).toBeTruthy()
    // No requester: the time alone, not a dash in front of it.
    const requester = done.getByText('Người yêu cầu').parentElement?.textContent ?? ''
    expect(requester).toMatch(/\d{2}:\d{2}/)
    expect(requester).not.toContain('—')
  })

  it('says why a task was voided', () => {
    renderSheet(sheet({ task: fields({ status: 'void', void_reason: 'Sai store' }), actions: actions([], {}, NOT_NOW) }))
    expect(screen.getByText('Đã huỷ task: Sai store')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Thêm SKU khác' })).toBeNull()
  })

  it('lists the rounds newest first, a returned round with its reason in the reason frame', () => {
    renderSheet(
      submitted({
        rounds: [
          round({ decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 11:00:00', return_reason: 'Màu chưa đúng' }),
          round({ round_no: 2, submitted_at: '2026-12-03 09:00:00', decision: 'approved', decided_by: SELLER, decided_at: '2026-12-03 10:00:00' }),
        ],
      }),
    )
    const rounds = within(screen.getByRole('region', { name: 'Kết quả thiết kế' })).getAllByRole('listitem')
    expect(within(rounds[0]!).getByText('Lần 2')).toBeTruthy()
    expect(rounds[0]?.textContent).toContain('Designer One · ')
    expect(rounds[0]?.textContent).toContain('Đã duyệt · seller@example.test')
    expect(rounds[1]?.textContent).toContain('Lần 1')
    expect(within(screen.getByRole('region', { name: 'Lý do trả sửa lần 1' })).getByText('Màu chưa đúng')).toBeTruthy()
  })

  it('heads each round with its number, its decision and when it was last changed, the older ones folded', async () => {
    renderSheet(
      submitted({
        task: fields({ status: 'submitted', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 2 }),
        rounds: [
          round({ decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 11:00:00', return_reason: 'Màu chưa đúng' }),
          round({ round_no: 2, submitted_at: '2026-12-03 09:00:00', edits: 1, edited_at: '2026-12-03 09:41:00' }),
        ],
      }),
    )
    const [latest, older] = within(screen.getByRole('region', { name: 'Kết quả thiết kế' })).getAllByRole('listitem')
    // The task's own state says it waits: the latest round does not say it again.
    expect(within(latest!).queryByText('Chờ duyệt')).toBeNull()
    expect(screen.getByText('Chờ duyệt')).toBeTruthy()
    expect(latest!.textContent).toContain(' · đã sửa 09:41')
    expect(latest!.querySelector('details')).toBeNull()
    const folded = older!.querySelector('details')!
    expect(folded.open).toBe(false)
    expect(within(older!).getByText('Trả sửa')).toBeTruthy()
    expect(older!.textContent).not.toContain('đã sửa')
    await userEvent.click(within(older!).getByText('Lần 1'))
    expect(folded.open).toBe(true)
  })

  it('says the decision on the latest round once, in its line, and no decision on an order task', () => {
    const chips = () => within(screen.getByRole('region', { name: 'Kết quả thiết kế' })).queryAllByText('Chờ duyệt')
    // An older round left undecided (a reassigned task) and the latest of a task back in progress wait on nobody.
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER, rounds_count: 2 }), rounds: [round(), round({ round_no: 2 })], actions: actions([], {}, NOT_NOW) }))
    expect(chips()).toHaveLength(0)
    cleanup()
    renderSheet(sheet({ task: fields({ status: 'done', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ decision: 'approved', decided_by: SELLER, decided_at: '2026-12-02 11:00:00' })] }))
    expect(within(screen.getByRole('region', { name: 'Kết quả thiết kế' })).getAllByText(/Đã duyệt/)).toHaveLength(1)
    cleanup()
    renderSheet(sheet({ task: fields({ status: 'done', work_type: 'order', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions([], {}, NOT_NOW) }))
    expect(chips()).toHaveLength(0)
    expect(within(screen.getByRole('region', { name: 'Kết quả thiết kế' })).queryByText('Đã duyệt')).toBeNull()
  })

  it('names the file of each image of a round under it, with a download that saves it in place', () => {
    renderSheet(submitted({ rounds: [round({ result_files: '/private/files/front%20v2.png' })] }))
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    expect(within(rounds).getByText('front v2.png')).toBeTruthy()
    const link = within(rounds).getByRole('link', { name: 'Tải front v2.png' })
    // Through `open_file` with download=1, so the store sends it as an attachment; no new tab.
    expect(link.getAttribute('href')).toBe('/api/method/vet_erp.api.files.open_file?file_url=%2Fprivate%2Ffiles%2Ffront%2520v2.png&download=1')
    expect(link.hasAttribute('download')).toBe(true)
    expect(link.getAttribute('target')).toBeNull()
  })

  it('lets the designer edit the round waiting for a decision from its card, the toast offering the way back', async () => {
    runs.edit.mockImplementation(async (args: { seen_edits: number }) => ({ status: 'submitted', edits: args.seen_edits + 1 }))
    const props = renderSheet(submitted({ actions: actions(['edit_submission'], {}, NOT_NOW) }))
    // One button, on the round it changes.
    expect(bar()).toBeNull()
    expect(screen.getAllByRole('button', { name: /Sửa kết quả/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Sửa kết quả lần 1' }))
    expect(screen.getByRole('heading', { name: 'Sửa kết quả' })).toBeTruthy()
    const links = screen.getByRole('textbox', { name: /^Link kết quả/ })
    await userEvent.type(links, '{Enter}https://example.test/result-2')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã sửa kết quả MUG-ABC61'))
    expect(runs.edit).toHaveBeenCalledWith(expect.objectContaining({ task: 'DT-0001', seen_round: 1, seen_edits: 0, result_links: 'https://example.test/result-1\nhttps://example.test/result-2' }))
    // "Hoàn tác" sends the round back as it was, against the edit just made.
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã hoàn tác'))
    expect(runs.edit.mock.calls[1]?.[0]).toEqual({ task: 'DT-0001', seen_round: 1, seen_edits: 1, result_links: 'https://example.test/result-1', result_files: '[]' })
  })

  it('offers no edit of the round to anyone the server refuses it', () => {
    renderSheet(submitted({ actions: actions(['approve', 'return'], { edit_submission: { allowed: false, reason: 'Chỉ designer của task mới sửa kết quả được.' } }) }))
    expect(screen.queryByRole('button', { name: /Sửa kết quả/ })).toBeNull()
  })

  it('lets the designer take the round waiting for a decision back, once confirmed', async () => {
    runs.recall.mockResolvedValue('in_progress')
    const props = renderSheet(submitted({ actions: actions(['edit_submission', 'recall_submission'], {}, NOT_NOW) }))
    expect(bar()).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Rút kết quả lần 1 về làm' }))
    const step = screen.getByRole('region', { name: 'Rút kết quả về làm tiếp?' })
    expect(within(step).getByText('Người yêu cầu sẽ không duyệt được lần gửi này cho tới khi bạn gửi lại.')).toBeTruthy()
    expect(runs.recall).not.toHaveBeenCalled()
    await userEvent.click(within(step).getByRole('button', { name: 'Rút kết quả về làm' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã rút kết quả MUG-ABC61 về làm'))
    expect(runs.recall).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 1, seen_edits: 0 })
    expect(props.move).toHaveBeenCalledWith('DT-0001', 'in_progress', expect.any(Function))
  })

  it('leaves the round as it was when the designer goes back from the recall', async () => {
    renderSheet(submitted({ actions: actions(['recall_submission'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Rút kết quả lần 1 về làm' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    expect(screen.queryByRole('region', { name: 'Rút kết quả về làm tiếp?' })).toBeNull()
    expect(runs.recall).not.toHaveBeenCalled()
  })

  it('offers no recall to anyone the server refuses it', () => {
    renderSheet(submitted({ actions: actions(['approve', 'return'], { recall_submission: { allowed: false, reason: 'Chỉ designer của task mới rút kết quả được.' } }) }))
    expect(screen.queryByRole('button', { name: /Rút kết quả/ })).toBeNull()
  })

  it('keeps the two moves of the round on a phone, 44px high and in the round, which stands above the brief', async () => {
    mockViewport(375)
    renderSheet(submitted({ actions: actions(['edit_submission', 'recall_submission'], {}, NOT_NOW) }))
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    for (const name of ['Sửa kết quả lần 1', 'Rút kết quả lần 1 về làm']) expect(within(rounds).getByRole('button', { name }).className).toContain('mobile:h-11')
    expect(rounds.compareDocumentPosition(screen.getByRole('region', { name: 'Yêu cầu' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Rút kết quả lần 1 về làm' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    // The focus goes back to the button of the round.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rút kết quả lần 1 về làm' })).toBe(document.activeElement))
  })

  it('heads a recalled round "Đã rút về" and waits on nobody', () => {
    renderSheet(
      sheet({
        task: fields({ status: 'in_progress', designer: DESIGNER, rounds_count: 1 }),
        rounds: [round({ decision: 'recalled', decided_by: DESIGNER, decided_at: '2026-12-02 11:00:00' })],
        actions: actions(['submit'], {}, NOT_NOW),
      }),
    )
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    expect(rounds.textContent).toMatch(/Đã rút về · /)
    expect(within(rounds).queryByText('Chờ duyệt')).toBeNull()
  })

  it('marks the images the last edit added and shows the round as it was before that edit', async () => {
    const [a, b, c] = ['/private/files/a.png', '/private/files/b.png', '/private/files/c.png']
    renderSheet(submitted({ rounds: [round({ edits: 1, edited_at: '2026-12-02 10:30:00', result_files: `${a}\n${c}`, previous_files: `${a}\n${b}`, previous_links: 'https://example.test/result-1' })] }))
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    const tile = (name: string, within_: HTMLElement) => within(within_).getByText(name).closest('figure')!
    expect(within(tile('c.png', rounds)).getByText('Mới')).toBeTruthy()
    expect(within(tile('a.png', rounds)).queryByText('Mới')).toBeNull()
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
      renderSheet(sheet({ task: fields({ status: decision === 'approved' ? 'done' : decision === 'recalled' ? 'in_progress' : 'returned', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ ...edited, decision, decided_by: SELLER, decided_at: '2026-12-02 11:00:00' })], actions: actions([], {}, NOT_NOW) }))
      expect(screen.queryByRole('button', { name: 'Xem bản trước khi sửa' })).toBeNull()
      expect(screen.queryByText('Mới')).toBeNull()
      cleanup()
    }
  })

  it('offers no earlier version of a round never edited', () => {
    renderSheet(submitted({ rounds: [round({ result_files: '/private/files/a.png' })] }))
    expect(screen.queryByRole('button', { name: 'Xem bản trước khi sửa' })).toBeNull()
    expect(screen.queryByText('Mới')).toBeNull()
  })

  it('keeps the reason of the latest return for the banner alone while the task waits on a fix, and every older one in its round', () => {
    renderSheet(
      sheet({
        task: fields({ status: 'returned', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 2 }),
        rounds: [
          round({ decision: 'returned', decided_by: SELLER, decided_at: '2026-12-02 11:00:00', return_reason: 'Màu chưa đúng' }),
          round({ round_no: 2, submitted_at: '2026-12-03 09:00:00', decision: 'returned', decided_by: SELLER, decided_at: '2026-12-03 10:00:00', return_reason: 'Chữ quá nhỏ' }),
        ],
        actions: actions(['submit'], {}, NOT_NOW),
      }),
    )
    expect(screen.getByRole('region', { name: 'Lý do trả sửa lần 1' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Lý do trả sửa lần 2' })).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Chữ quá nhỏ')
  })

  it.each([
    ['submitted', true],
    ['returned', true],
    ['todo', false],
    ['in_progress', false],
  ] as const)('orders the hand-ins against the request in the DOM for a %s task (hand-ins first: %s)', (status, roundsFirst) => {
    renderSheet(sheet({ task: fields({ status, designer: DESIGNER, first_designer: DESIGNER, rounds_count: 1 }), rounds: [round()] }))
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    const before = roundsFirst ? rounds : brief
    const after = roundsFirst ? brief : rounds
    expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens a related task from "Liên quan"', async () => {
    const props = renderSheet(
      sheet({ related: { parent: [], revisions: [{ name: 'DT-0002', sku: 'MUG-ABC61', status: 'todo' }], siblings: [], replaces: [], replaced_by: [] } }),
    )
    const related = screen.getByRole('region', { name: 'Liên quan' })
    expect(within(related).getByText('Task sửa thêm (1)')).toBeTruthy()
    await userEvent.click(within(related).getByRole('button', { name: 'MUG-ABC61 · Chờ làm' }))
    expect(props.onOpenTask).toHaveBeenCalledWith('DT-0002')
  })

  it('shows the error of the read with "Thử lại"', () => {
    state.error = { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi tạm thời.' }
    renderSheet(sheet())
    expect(screen.getByText('Máy chủ báo lỗi')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy()
  })

  it('says a refused link names no task it can show, and offers its name as a SKU search', async () => {
    state.error = { kind: 'permission', status: 403, title: 'Bạn không có quyền thực hiện việc này', detail: null }
    const { onSearch } = renderSheet(sheet({ task: fields({ name: 'HOD2DT-DEMO1' }) }))
    expect(screen.getByText('Không tìm thấy task này')).toBeTruthy()
    expect(screen.queryByText('Bạn không có quyền thực hiện việc này')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Tìm SKU “HOD2DT-DEMO1”' }))
    expect(onSearch).toHaveBeenCalledWith('HOD2DT-DEMO1')
  })

  it('offers the way back to the board, not a SKU search, for a refused link of a task name', async () => {
    state.error = { kind: 'permission', status: 403, title: 'Bạn không có quyền thực hiện việc này', detail: null }
    const { onSearch, onClose } = renderSheet(sheet({ task: fields({ name: 'duejbonb5v' }) }))
    expect(screen.getByText('Không tìm thấy task này')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Tìm SKU/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Về bảng' }))
    expect(onClose).toHaveBeenCalled()
    expect(onSearch).not.toHaveBeenCalled()
  })

  it('shows "Chưa giao", no deadline and late words on a task in hand', () => {
    renderSheet(sheet({ task: fields({ deadline: '2026-11-01 10:00:00', status: 'in_progress' }) }))
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    expect(within(brief).getByText('Chưa giao')).toBeTruthy()
    expect(within(brief).getByText(/Quá hạn \d+ ngày/)).toBeTruthy()
  })
})

describe('DesignTaskSheet pictures', () => {
  // The lightbox is a lazy chunk: its first import transforms the whole library, which on a loaded machine takes longer
  // than the one second `findBy*` waits. Importing it here keeps that cost out of the first test's wait for the dialog.
  beforeAll(async () => {
    await import('./design-lightbox')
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
    const props = renderSheet(twoRounds())
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(current()).toBe('Lần 1 · ảnh 1')
    expect(within(lightbox).getByRole('button', { name: 'Phóng to' })).toBeTruthy()
    // jsdom has no `inert`, so the sheet's focus trap takes focus back from the lightbox, which a browser cannot do:
    // the keys are pressed on the lightbox itself. The lightbox listens for them from an effect that a busy run may
    // not have run yet when it shows, so the first press is repeated until it lands; the last picture stops it.
    const keys = document.querySelector('.yarl__container') as HTMLElement
    await waitFor(() => {
      fireEvent.keyDown(keys, { key: 'ArrowRight' })
      expect(current()).toBe('Lần 1 · ảnh 2')
    })
    fireEvent.keyDown(keys, { key: 'ArrowRight' })
    expect(current()).toBe('Lần 1 · ảnh 2')
    // A render of the sheet under it (the board reloads) keeps the picture the person is on.
    props.rerender()
    expect(current()).toBe('Lần 1 · ảnh 2')
    expect(document.querySelector('img[alt="Lần 2 · ảnh 1"].yarl__slide_image')).toBeNull()
    // A busy run can drop a press made while the slide still moves, so it is repeated too; the first picture stops it.
    await waitFor(() => {
      const back = within(lightbox).queryByRole('button', { name: 'Ảnh trước' })
      if (back && current() !== 'Lần 1 · ảnh 1') fireEvent.click(back)
      expect(current()).toBe('Lần 1 · ảnh 1')
    })
    // Escape closes the lightbox and leaves the sheet open.
    fireEvent.keyDown(keys, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull())
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('lets a Creative Lead approve or send back the last round from its lightbox, through the decision of the sheet', async () => {
    runs.approve.mockResolvedValue('done')
    const waiting = submitted({
      task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 2 }),
      rounds: [round({ round_no: 1, result_files: '/private/files/r1.png', decision: 'returned' }), round({ round_no: 2, result_files: '/private/files/r2.png' })],
      actions: actions(['approve', 'return']),
    })
    const props = renderSheet(waiting, false, true)
    // An older round decides nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const older = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(within(older).queryByRole('button', { name: 'Duyệt' })).toBeNull()
    fireEvent.keyDown(document.querySelector('.yarl__container') as HTMLElement, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh lớn' })).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).getByRole('button', { name: 'Trả sửa' }))
    // "Trả sửa" opens the decision step, where the reason is asked for.
    expect(await screen.findByRole('region', { name: 'Duyệt kết quả' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(runs.approve).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 2, seen_edits: 0 }))
    expect(props.move.mock.calls.at(-1)?.slice(0, 2)).toEqual(['DT-0001', 'done'])
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã duyệt MUG-ABC61'))
  })

  it('offers no decision in the lightbox to a person who is not a Creative Lead', async () => {
    renderSheet(submitted({ rounds: [round({ result_files: '/private/files/r1.png' })], actions: actions(['approve', 'return']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' }))
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(within(lightbox).queryByRole('button', { name: 'Duyệt' })).toBeNull()
  })

  it('opens a brief image large, without arrows when it is the only one', async () => {
    renderSheet(sheet({ reference_files: ['/private/files/brief.png'] }))
    await userEvent.click(screen.getByRole('button', { name: 'Xem lớn: Ảnh tham khảo 1' }))
    const lightbox = await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })
    expect(current()).toBe('Ảnh tham khảo 1')
    expect(within(lightbox).queryByRole('button', { name: 'Ảnh sau' })).toBeNull()
  })

  it('compares two rounds side by side, the last two to start', async () => {
    renderSheet(sheet({ ...twoRounds(), rounds: [...twoRounds().rounds, round({ round_no: 3, result_files: '/private/files/r3-a.png' })] }))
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
    renderSheet(submitted())
    expect(screen.queryByRole('button', { name: 'So sánh các lần gửi' })).toBeNull()
  })
})
