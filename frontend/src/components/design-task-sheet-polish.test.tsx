// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, SELLER, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../types/design-board'
import { DesignTaskSheet } from './design-task-sheet'

const runs = { claim: vi.fn(), resume: vi.fn(), withdraw: vi.fn(), void: vi.fn(), pause: vi.fn() }
const state: { sheet: SheetData | null } = { sheet: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(),
  useWithdrawDesignTask: () => idle(runs.withdraw),
  useResumeDesignTask: () => idle(runs.resume),
  useCancelDesignFix: () => idle(),
  useLockDesignPoints: () => idle(),
  useApproveDesignTask: () => idle(),
  useReturnDesignTask: () => idle(),
  useAssignDesignTask: () => idle(),
  useSetDesignPriority: () => idle(),
  useUpdateDesignTask: () => idle(),
  useSubmitDesignTask: () => idle(),
  usePauseDesignTask: () => idle(runs.pause),
  useVoidDesignTask: () => idle(runs.void),
  useVoidDesignSku: () => idle(),
  useWithdrawDesignApproval: () => idle(),
  useReviseDesignTask: () => idle(),
  useAnnotateDesignTask: () => idle(),
  useChangeDesignCategory: () => idle(),
  useAddDesignPin: () => idle(),
  useAddDesignComment: () => idle(),
  useRemoveDesignPin: () => idle(),
  useSkuLookup: () => query(null),
}))

allowForLoadedMachine()

function renderSheet(data: SheetData, decide = false) {
  state.sheet = data
  const props = {
    onClose: vi.fn(),
    onOpenTask: vi.fn(),
    onCreateFrom: vi.fn(),
    onDone: vi.fn(),
    move: vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run()),
  }
  render(<DesignTaskSheet task={data.task.name} decide={decide} options={options()} {...props} move={props.move as never} />)
  return props
}

beforeEach(() => {
  mockViewport(1440)
  for (const run of Object.values(runs)) run.mockReset()
})
afterEach(cleanup)

const before = (first: HTMLElement, second: HTMLElement) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)

const returned = () =>
  sheet({
    task: fields({ status: 'returned', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 1 }),
    rounds: [round({ decision: 'returned', decided_by: SELLER, decided_by_name: 'Chị Lan', decided_at: '2026-12-03 11:30:00', return_reason: 'Sai màu nền\nThêm chữ' })],
    actions: actions(['submit'], {}, NOT_NOW),
  })

describe('DesignTaskSheet return banner', () => {
  it('tells the designer a returned task needs fixing, by whom, when and why, at the top', () => {
    renderSheet(returned())
    const banner = screen.getByRole('alert')
    expect(within(banner).getByText('Cần sửa')).toBeTruthy()
    expect(banner.textContent).toContain('Chị Lan')
    expect(banner.textContent).toContain('lần 1')
    expect(banner.textContent).toContain('03/12/2026 11:30')
    expect(banner.textContent).toContain('Sai màu nền')
    expect(banner.textContent).toContain('Thêm chữ')
    expect(before(banner, screen.getByRole('region', { name: 'Yêu cầu' }))).toBe(true)
  })

  it('shows no banner for a task that was never returned or is not waiting on a fix now', () => {
    for (const data of [
      sheet({ actions: actions(['claim']) }),
      sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()] }),
      sheet({ task: fields({ status: 'in_progress', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ decision: 'returned', return_reason: 'Sai màu nền' })] }),
    ]) {
      renderSheet(data)
      expect(screen.queryByText('Cần sửa')).toBeNull()
      cleanup()
    }
  })
})

describe('DesignTaskSheet body order', () => {
  it('puts the rounds before the brief, and the brief before the comments and the history, for a returned task', () => {
    renderSheet(returned())
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    const rounds = screen.getByRole('region', { name: 'Kết quả thiết kế' })
    // The comments and the history share one panel after the work: the comments open, the history behind its tab.
    const activity = screen.getByRole('tabpanel')
    expect(before(rounds, brief)).toBe(true)
    expect(before(brief, activity)).toBe(true)
    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent)
    expect(tabs[0]).toMatch(/^Bình luận/)
    expect(tabs[1]).toMatch(/^Lịch sử/)
  })
})

describe('DesignTaskSheet decision', () => {
  const inReview = () =>
    sheet({
      task: fields({ status: 'submitted', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 2 }),
      rounds: [round({ decision: 'returned', result_files: '/private/files/old.png' }), round({ round_no: 2, result_files: '/private/files/new-a.png\n/private/files/new-b.png' })],
      actions: actions(['approve', 'return'], {}, NOT_NOW),
    })

  it('shows the latest submitted image large above the buttons, and opens it in the lightbox', async () => {
    renderSheet(inReview(), true)
    const step = screen.getByRole('region', { name: 'Duyệt kết quả' })
    const image = within(step).getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' })
    expect(within(step).queryByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' })).toBeNull()
    expect(within(step).getByText('Còn 1 ảnh khác trong mục Kết quả thiết kế.')).toBeTruthy()
    expect(before(image, within(step).getByRole('button', { name: 'Duyệt' }))).toBe(true)
    expect(before(image, within(step).getByRole('button', { name: 'Trả sửa' }))).toBe(true)
    await userEvent.click(image)
    expect(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).toBeTruthy()
  })

  it('counts the returns in the head and lists the notes of the round sent back as fixed or not', () => {
    const data = inReview()
    const note = { file_url: '/private/files/old.png', x: 0.5, y: 0.5, author: SELLER, creation: '2026-12-02 10:00:00', mine: 0 as const }
    data.rounds[0]!.pins = [{ ...note, name: 'p1', note: 'Chữ lệch', resolved_at: '2026-12-03 09:00:00' }, { ...note, name: 'p2', note: 'Màu nhạt' }]
    renderSheet(data, true)
    expect(screen.getByText('Lần sửa 1')).toBeTruthy()
    const checklist = screen.getByRole('region', { name: 'Ý góp ý lần 1' })
    expect(within(checklist).getByRole('heading').textContent).toBe('Ý góp ý lần 1: đã sửa 1/2')
    expect(within(checklist).getByText('Chưa sửa')).toBeTruthy()
  })

  it('shows no image box for a round of links only', () => {
    renderSheet(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['approve', 'return'], {}, NOT_NOW) }), true)
    expect(within(screen.getByRole('region', { name: 'Duyệt kết quả' })).queryByRole('button', { name: /^Xem lớn/ })).toBeNull()
  })
})

describe('DesignTaskSheet cancel', () => {
  const openMore = () => userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
  const cancelItem = () => screen.queryByRole('menuitem', { name: 'Huỷ task' })
  /** A lone allowed move stays a plain button; among others it waits in the "Thêm" menu. */
  const cancelButton = () => screen.queryByRole('button', { name: 'Huỷ task' })
  const offered = async () => {
    if (cancelButton()) return true
    if (!screen.queryByRole('button', { name: 'Thêm' })) return false
    await openMore()
    return cancelItem() !== null
  }
  const pickCancel = async () => {
    if (cancelButton()) return userEvent.click(cancelButton() as HTMLElement)
    await openMore()
    await userEvent.click(cancelItem() as HTMLElement)
  }
  const mayWithdraw = (status: 'todo' | 'in_progress' | 'paused', extra: Partial<SheetData> = {}) => sheet({ task: fields({ status }), actions: actions(['priority'], {}, NOT_NOW), ...extra })

  it('is offered to the people who may set the priority while no round was handed in', async () => {
    for (const status of ['todo', 'in_progress', 'paused'] as const) {
      renderSheet(mayWithdraw(status))
      expect(await offered()).toBe(true)
      cleanup()
    }
  })

  it('is not offered after a round, on a done or voided or Lark task, or to a person who may not set the priority', async () => {
    const cases: SheetData[] = [
      sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'returned', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ decision: 'returned' })], actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'done' }), actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'void' }), actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'todo' }), actions: actions([], {}, NOT_NOW) }),
    ]
    for (const data of cases) {
      renderSheet(data)
      expect(await offered()).toBe(false)
      cleanup()
    }
  })

  it('is one entry for the requester and for the person who voids: no separate "Rút yêu cầu"', async () => {
    renderSheet(sheet({ actions: actions(['priority', 'void', 'pause'], {}, NOT_NOW) }))
    await openMore()
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Tạm ngưng', 'Huỷ task', 'Chép link task'])
  })

  it('withdraws for the requester: asks for a reason first, then says so and hands focus back', async () => {
    runs.withdraw.mockResolvedValue('void')
    const props = renderSheet(mayWithdraw('todo'))
    await pickCancel()
    const step = screen.getByRole('region', { name: 'Huỷ task' })
    expect(within(step).getByText(/Task sẽ bị huỷ và không mở lại được/)).toBeTruthy()
    const reason = within(step).getByRole('textbox', { name: 'Lý do' })
    expect(reason).toBe(document.activeElement)
    const confirm = within(step).getByRole('button', { name: 'Huỷ task' }) as HTMLButtonElement
    await userEvent.click(confirm)
    expect(within(step).getByRole('alert').textContent).toBe('Cần ghi lý do.')
    expect(reason.getAttribute('aria-invalid')).toBe('true')
    expect(reason).toBe(document.activeElement)
    expect(runs.withdraw).not.toHaveBeenCalled()
    await userEvent.type(reason, '  Khách đổi ý ')
    await userEvent.click(confirm)
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã huỷ task MUG-ABC61'))
    expect(runs.withdraw).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', reason: 'Khách đổi ý' })
    expect(runs.void).not.toHaveBeenCalled()
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'void'])
  })

  it('voids for anyone who may not withdraw, with the offer of a new task', async () => {
    runs.void.mockResolvedValue('void')
    const props = renderSheet(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['void'], {}, NOT_NOW) }))
    await pickCancel()
    const step = screen.getByRole('region', { name: 'Huỷ task' })
    expect(within(step).getByRole('checkbox', { name: 'Tạo task mới với số mới' })).toBeTruthy()
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Sai store')
    await userEvent.click(within(step).getByRole('button', { name: 'Huỷ task' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã huỷ task MUG-ABC61'))
    expect(runs.void).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'submitted', reason: 'Sai store' })
    expect(runs.withdraw).not.toHaveBeenCalled()
  })

  it('voids, not withdraws, when the person may do both, so the new task stays on offer', async () => {
    runs.void.mockResolvedValue('void')
    renderSheet(sheet({ actions: actions(['priority', 'void'], {}, NOT_NOW) }))
    await pickCancel()
    expect(screen.getByRole('checkbox', { name: 'Tạo task mới với số mới' })).toBeTruthy()
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Khách đổi ý')
    await userEvent.click(within(screen.getByRole('region', { name: 'Huỷ task' })).getByRole('button', { name: 'Huỷ task' }))
    await waitFor(() => expect(runs.void).toHaveBeenCalledTimes(1))
    expect(runs.withdraw).not.toHaveBeenCalled()
  })

  it('goes back without writing and puts focus on the button that opened it', async () => {
    const props = renderSheet(mayWithdraw('todo'))
    await pickCancel()
    await userEvent.click(within(screen.getByRole('region', { name: 'Huỷ task' })).getByRole('button', { name: 'Quay lại' }))
    await waitFor(() => expect(cancelButton()).toBe(document.activeElement))
    expect(runs.withdraw).not.toHaveBeenCalled()
    expect(props.onDone).not.toHaveBeenCalled()
  })

  it('shows a refusal in the server words and keeps the reason that was typed', async () => {
    runs.withdraw.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã có kết quả gửi duyệt, không rút yêu cầu được.' } satisfies UiError)
    const props = renderSheet(mayWithdraw('in_progress'))
    await pickCancel()
    const step = screen.getByRole('region', { name: 'Huỷ task' })
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Khách đổi ý')
    await userEvent.click(within(step).getByRole('button', { name: 'Huỷ task' }))
    expect(await screen.findByText('Task đã có kết quả gửi duyệt, không rút yêu cầu được.')).toBeTruthy()
    expect((within(step).getByRole('textbox', { name: 'Lý do' }) as HTMLTextAreaElement).value).toBe('Khách đổi ý')
    expect((within(step).getByRole('button', { name: 'Huỷ task' }) as HTMLButtonElement).disabled).toBe(false)
    expect(props.onDone).not.toHaveBeenCalled()
  })

  it('says a withdrawn task was withdrawn, with the reason', async () => {
    renderSheet(
      sheet({
        task: fields({ status: 'void', void_reason: 'Khách đổi ý' }),
        events: [
          { idx: 1, event: 'created', by_user: SELLER, at: '2026-12-01 09:00:00', note: null },
          { idx: 2, event: 'withdrawn', by_user: SELLER, at: '2026-12-01 10:00:00', note: null },
        ],
      }),
    )
    expect(screen.getByText('Đã rút yêu cầu: Khách đổi ý')).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: /^Lịch sử/ }))
    expect(within(screen.getByRole('list', { name: 'Lịch sử' })).getByText(/^Rút yêu cầu/)).toBeTruthy()
  })
})

describe('DesignTaskSheet on a phone', () => {
  const todo = () => sheet({ actions: actions(['claim', 'assign']) })

  it('fills the screen, with its head and its main action kept in sight and every button at least 44px high', () => {
    mockViewport(375)
    renderSheet(todo())
    const dialog = screen.getByRole('dialog', { name: 'MUG-ABC61' })
    for (const name of ['mobile:h-dvh', 'mobile:w-screen', 'mobile:rounded-none', 'mobile:overflow-x-hidden']) expect(dialog.className).toContain(name)
    const head = screen.getByText('MUG-ABC61').closest('div.sticky')
    expect(head?.className).toContain('top-0')
    const main = screen.getByRole('group', { name: 'Thao tác chính' })
    expect(main.className).toContain('sticky')
    expect(main.className).toContain('bottom-0')
    expect(within(main).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc'])
    const others = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(others).getAllByRole('button').map((button) => button.textContent)).toEqual(['Thêm'])
    for (const button of screen.getAllByRole('button', { name: /^(Nhận việc|Thêm)$/ })) expect(button.className).toContain('mobile:min-h-11')
    expect(screen.getByRole('button', { name: 'Đóng' }).className).toContain('mobile:size-11')
  })

  it('keeps the main action last in the sheet, so that it can stick to the bottom', () => {
    mockViewport(375)
    renderSheet(todo())
    const main = screen.getByRole('group', { name: 'Thao tác chính' })
    expect(before(screen.getByRole('region', { name: 'Yêu cầu' }), main)).toBe(true)
    expect(before(screen.getByRole('tabpanel'), main)).toBe(true)
  })

  it('still claims from the bottom bar', async () => {
    mockViewport(375)
    runs.claim.mockResolvedValue('in_progress')
    const props = renderSheet(todo())
    await userEvent.click(within(screen.getByRole('group', { name: 'Thao tác chính' })).getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã nhận việc MUG-ABC61'))
  })

  it('keeps two moves as buttons and folds the others in a "Thêm" menu, with those a field opens, the ones that end the task last', async () => {
    mockViewport(375)
    renderSheet(sheet({ actions: actions(['assign', 'update', 'pause', 'sibling', 'void', 'priority']) }))
    const others = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(others).getAllByRole('button').map((button) => button.textContent)).toEqual(['Tạm ngưng', 'Thêm SKU khác', 'Thêm'])
    await userEvent.click(within(others).getByRole('button', { name: 'Thêm' }))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Giao cho', 'Sửa yêu cầu', 'Huỷ task', 'Chép link task'])
    expect(items[2]!.className).toContain('text-danger-strong')
    // One before the moves that end the task, one before the link.
    expect(screen.getAllByRole('separator')).toHaveLength(2)
    await userEvent.click(items[2]!)
    expect(screen.queryByRole('group', { name: 'Thao tác' })).toBeNull()
  })

  it('copies the link of the task from the "Thêm" menu and says so, or says it could not', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderSheet(sheet({ actions: actions(['assign', 'update', 'pause', 'sibling', 'void', 'priority']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chép link task' }))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/workspace/design/board?task=${encodeURIComponent(sheet().task.name)}`)
    expect((await screen.findByRole('status', { name: 'Kết quả thao tác' })).textContent).toBe('Đã chép link task.')
    // A browser that refuses the write, or has no clipboard at all (a page that is not secure).
    writeText.mockRejectedValueOnce(new Error('denied'))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chép link task' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toContain('Không chép được link'))
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chép link task' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toContain('Không chép được link'))
  })

  it('gives the focus back to the "Thêm" button after a step opened from its menu', async () => {
    mockViewport(375)
    renderSheet(sheet({ actions: actions(['claim', 'assign', 'update', 'pause', 'void']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sửa yêu cầu' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Thêm' })))
  })

  it('folds nothing for a single move left over', () => {
    mockViewport(375)
    renderSheet(sheet({ actions: actions(['pause', 'sibling', 'void']) }))
    expect(within(screen.getByRole('group', { name: 'Thao tác' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Tạm ngưng', 'Thêm SKU khác', 'Huỷ task'])
  })

  it('keeps the main moves in one bar on a wide screen', () => {
    renderSheet(todo())
    expect(screen.queryByRole('group', { name: 'Thao tác chính' })).toBeNull()
    expect(within(screen.getByRole('group', { name: 'Thao tác' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc', 'Thêm'])
  })

  it('keeps only the main moves as buttons on a wide screen and folds the rest in the menu, a refused one with its reason', async () => {
    renderSheet(
      sheet({
        actions: actions(['claim', 'assign', 'sibling', 'void', 'priority'], { update: { allowed: false, reason: 'Task đã đổi.' } }),
      }),
    )
    const bar = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc', 'Thêm'])
    const more = within(bar).getByRole('button', { name: 'Thêm' })
    expect(more.getAttribute('aria-haspopup')).toBe('menu')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Giao cho', 'Sửa yêu cầuTask đã đổi.', 'Thêm SKU khác', 'Huỷ task', 'Chép link task'])
    expect(items[1]!.getAttribute('aria-disabled')).toBe('true')
    // The brief says why it is locked too, in sight without the menu.
    expect(within(screen.getByRole('region', { name: 'Yêu cầu', hidden: true })).getByText('Task đã đổi.')).toBeTruthy()
    expect(items[3]!.className).toContain('text-danger-strong')
    expect(screen.getAllByRole('separator')).toHaveLength(2)
  })

  it('keeps a refused move of the menu in the keyboard order, reads its reason, and does nothing when it is chosen', async () => {
    const props = renderSheet(
      sheet({ actions: actions(['assign', 'sibling'], { pause: { allowed: false, reason: 'Task đang tạm ngưng.' } }) }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    const refused = await screen.findByRole('menuitem', { name: /^Tạm ngưng/ })
    // Not a disabled item, which the arrow keys of the menu skip: it stays in the order the keyboard walks, with its reason in its name.
    expect(refused.getAttribute('aria-disabled')).toBe('true')
    expect(refused.hasAttribute('data-disabled')).toBe(false)
    expect(refused.getAttribute('tabindex')).toBe('-1')
    expect(refused.hasAttribute('data-radix-collection-item')).toBe(true)
    expect(within(refused).getByText('Task đang tạm ngưng.')).toBeTruthy()
    // Muted, not faded: the reason has to stay readable.
    expect(refused.className).toContain('text-muted')
    expect(refused.className).not.toContain('aria-disabled:opacity')
    // Chosen: nothing happens.
    await userEvent.click(refused)
    // The menu stays open and no step opened.
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Tạm ngưng' })).toBeNull()
    expect(props.onCreateFrom).not.toHaveBeenCalled()
  })

  it('keeps a refused main move as a disabled button with its reason beside it', () => {
    renderSheet(sheet({ actions: actions(['assign'], { claim: { allowed: false, reason: 'Task đã giao cho người khác.' } }) }))
    const bar = screen.getByRole('group', { name: 'Thao tác' })
    const claim = within(bar).getByRole('button', { name: 'Nhận việc' }) as HTMLButtonElement
    expect(claim.disabled).toBe(true)
    expect(within(bar).getByText('Task đã giao cho người khác.')).toBeTruthy()
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc', 'Thêm'])
  })

  it('fills the main slots with the allowed moves before the refused ones', () => {
    renderSheet(
      sheet({
        task: fields({ status: 'in_progress', designer: DESIGNER }),
        actions: actions(['submit', 'unclaim', 'assign', 'pause'], { claim: { allowed: false, reason: 'Task đã giao cho người khác.' }, update: { allowed: false, reason: 'Task đã đổi.' } }, NOT_NOW),
      }),
    )
    const bar = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc', 'Gửi kết quả', 'Trả lại việc', 'Thêm'])
    expect(within(bar).getByText('Task đã giao cho người khác.')).toBeTruthy()
    expect(within(bar).queryByText('Task đã đổi.')).toBeNull()
  })

  it('keeps the moves a field opens in the menu, however few the buttons are', async () => {
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['submit', 'unclaim', 'assign', 'update', 'pause'], {}, NOT_NOW) }))
    const bar = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Gửi kết quả', 'Trả lại việc', 'Thêm'])
    await userEvent.click(within(bar).getByRole('button', { name: 'Thêm' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Giao cho', 'Sửa yêu cầu', 'Tạm ngưng', 'Chép link task'])
  })

  it('shows a single allowed move that would be alone in the menu as a plain button', () => {
    renderSheet(sheet({ actions: actions(['claim', 'pause']) }))
    const bar = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc', 'Tạm ngưng'])
  })

  it('opens the menu from the keyboard and gives the focus back to its button after a step', async () => {
    renderSheet(sheet({ actions: actions(['assign', 'pause', 'sibling']) }))
    const more = screen.getByRole('button', { name: 'Thêm' })
    more.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tạm ngưng' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm' })).toBe(document.activeElement))
  })
})

describe('DesignTaskSheet message', () => {
  const resumed = async () => {
    runs.resume.mockResolvedValue('in_progress')
    renderSheet(sheet({ task: fields({ status: 'paused', designer: DESIGNER }), actions: actions(['resume'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
    return screen.findByText('Đã tiếp tục MUG-ABC61')
  }

  it('floats over the foot of the dialog and takes no room in the content', async () => {
    const message = await resumed()
    // A zero-height sticky row after the content, the message laid over it: the content below the head does not move.
    const row = message.parentElement?.parentElement as HTMLElement
    expect(row.className).toContain('sticky')
    expect(row.className).toContain('h-0')
    expect(message.parentElement?.className).toContain('absolute')
    expect(row.previousElementSibling?.contains(message)).toBe(false)
    // A live region of the dialog, so a screen reader announces it.
    expect(message.getAttribute('role')).toBe('status')
    expect(screen.getByRole('dialog').contains(message)).toBe(true)
  })

  it('goes when it is closed', async () => {
    const message = await resumed()
    await userEvent.click(screen.getByRole('button', { name: 'Đóng thông báo' }))
    expect(message.textContent).toBe('')
    expect(screen.queryByRole('button', { name: 'Đóng thông báo' })).toBeNull()
  })

  it('stays while the pointer or the focus is on it, and goes after they leave', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const message = await resumed()
      const toast = message.parentElement as HTMLElement
      fireEvent.mouseEnter(toast)
      act(() => void vi.advanceTimersByTime(7000))
      expect(message.textContent).toBe('Đã tiếp tục MUG-ABC61')
      fireEvent.mouseLeave(toast)
      fireEvent.focus(screen.getByRole('button', { name: 'Đóng thông báo' }))
      act(() => void vi.advanceTimersByTime(7000))
      expect(message.textContent).toBe('Đã tiếp tục MUG-ABC61')
      fireEvent.blur(screen.getByRole('button', { name: 'Đóng thông báo' }))
      act(() => void vi.advanceTimersByTime(6100))
      expect(message.textContent).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('restarts the time for the same words said again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      runs.resume.mockResolvedValue('in_progress')
      renderSheet(sheet({ task: fields({ status: 'paused', designer: DESIGNER }), actions: actions(['resume'], {}, NOT_NOW) }))
      await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
      const message = await screen.findByText('Đã tiếp tục MUG-ABC61')
      act(() => void vi.advanceTimersByTime(4000))
      await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
      await waitFor(() => expect(runs.resume).toHaveBeenCalledTimes(2))
      act(() => void vi.advanceTimersByTime(4000))
      expect(message.textContent).toBe('Đã tiếp tục MUG-ABC61')
      act(() => void vi.advanceTimersByTime(2500))
      expect(message.textContent).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a message with the "Hoàn tác" button until it is used or closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      runs.pause.mockResolvedValue('paused')
      renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
      await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
      await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
      await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
      await screen.findByRole('button', { name: 'Hoàn tác' })
      act(() => void vi.advanceTimersByTime(20000))
      expect(screen.getByRole('button', { name: 'Hoàn tác' })).toBeTruthy()
      expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toBe('Đã tạm ngưng MUG-ABC61')
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes by itself when it has no button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const message = await resumed()
      act(() => void vi.advanceTimersByTime(6100))
      expect(message.textContent).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })
})
