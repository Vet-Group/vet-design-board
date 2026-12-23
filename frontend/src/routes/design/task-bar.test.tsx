// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, SELLER, actions, fields, options, round, sheet } from '../../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../../types/design-board'
import { renderTaskPage } from '../../test-support/task-page'

const runs = { claim: vi.fn(), resume: vi.fn(), withdraw: vi.fn(), void: vi.fn(), pause: vi.fn() }
const state: { sheet: SheetData | null } = { sheet: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  useDesignBoardOptions: () => query(options()),
  useCreateDesignTask: () => idle(),
  useDesignDuplicates: () => query([]),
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

const said = () => screen.getByRole('status', { name: 'Kết quả thao tác' }).querySelector('p')?.textContent ?? ''

function renderPage(data: SheetData, decide = false, reviewer = false) {
  state.sheet = data
  return renderTaskPage(data.task.name, { search: decide ? '?decide=1' : '', features: ['design.board.read', 'design.task.work', ...(reviewer ? ['design.task.decide'] : [])] })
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

describe('the page of a task: return banner', () => {
  it('tells the designer a returned task needs fixing, by whom, when and why, at the top', () => {
    renderPage(returned())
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
      renderPage(data)
      expect(screen.queryByText('Cần sửa')).toBeNull()
      cleanup()
    }
  })
})

describe('the page of a task: decision', () => {
  const inReview = () =>
    sheet({
      task: fields({ status: 'submitted', designer: DESIGNER, first_designer: DESIGNER, rounds_count: 2 }),
      rounds: [round({ decision: 'returned', result_files: '/private/files/old.png' }), round({ round_no: 2, result_files: '/private/files/new-a.png\n/private/files/new-b.png' })],
      actions: actions(['approve', 'return'], {}, NOT_NOW),
    })

  it('shows the latest submitted image large above the buttons, and opens it in the lightbox', async () => {
    renderPage(inReview(), true)
    const step = screen.getByRole('dialog', { name: 'Duyệt kết quả' })
    const image = within(step).getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' })
    expect(within(step).queryByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' })).toBeNull()
    expect(within(step).getByText('Còn 1 ảnh khác trong mục Kết quả thiết kế.')).toBeTruthy()
    expect(before(image, within(step).getByRole('button', { name: 'Duyệt' }))).toBe(true)
    expect(before(image, within(step).getByRole('button', { name: 'Trả sửa' }))).toBe(true)
    await userEvent.click(image)
    expect(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).toBeTruthy()
  })

  it('lists the notes of the round sent back as fixed or not', () => {
    const data = inReview()
    const note = { file_url: '/private/files/old.png', x: 0.5, y: 0.5, author: SELLER, creation: '2026-12-02 10:00:00', mine: 0 as const }
    data.rounds[0]!.pins = [{ ...note, name: 'p1', note: 'Chữ lệch', resolved_at: '2026-12-03 09:00:00' }, { ...note, name: 'p2', note: 'Màu nhạt' }]
    renderPage(data)
    const checklist = screen.getByRole('region', { name: 'Ý góp ý lần 1' })
    expect(within(checklist).getByRole('heading').textContent).toBe('Ý góp ý lần 1: đã sửa 1/2')
    expect(within(checklist).getByText('Chưa sửa')).toBeTruthy()
  })

  it('lists them in the decision too, to read only: the step covers the page', () => {
    const data = inReview()
    const note = { file_url: '/private/files/old.png', x: 0.5, y: 0.5, author: SELLER, creation: '2026-12-02 10:00:00', mine: 0 as const }
    data.rounds[0]!.pins = [{ ...note, name: 'p1', note: 'Chữ lệch', resolved_at: '2026-12-03 09:00:00' }, { ...note, name: 'p2', note: 'Màu nhạt' }]
    renderPage(data, true)
    const checklist = within(screen.getByRole('dialog', { name: 'Duyệt kết quả' })).getByRole('region', { name: 'Ý góp ý lần 1' })
    expect(within(checklist).getAllByRole('listitem').map((item) => /(Đã|Chưa) sửa$/.exec(item.textContent ?? '')?.[0])).toEqual(['Đã sửa', 'Chưa sửa'])
    expect(within(checklist).queryAllByRole('button')).toEqual([])
    expect(within(checklist).queryAllByRole('checkbox')).toEqual([])
  })

  it('shows no image box for a round of links only', () => {
    renderPage(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['approve', 'return'], {}, NOT_NOW) }), true)
    expect(within(screen.getByRole('dialog', { name: 'Duyệt kết quả' })).queryByRole('button', { name: /^Xem lớn/ })).toBeNull()
  })
})

describe('the page of a task: cancel', () => {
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
      renderPage(mayWithdraw(status))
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
      renderPage(data)
      expect(await offered()).toBe(false)
      cleanup()
    }
  })

  it('is one entry for the requester and for the person who voids: no separate "Rút yêu cầu"', async () => {
    renderPage(sheet({ actions: actions(['priority', 'void', 'pause'], {}, NOT_NOW) }))
    await openMore()
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Huỷ task', 'Chép link task'])
  })

  it('withdraws for the requester: asks for a reason first, then says so and hands focus back', async () => {
    runs.withdraw.mockResolvedValue('void')
    renderPage(mayWithdraw('todo'))
    await pickCancel()
    const step = screen.getByRole('dialog', { name: 'Huỷ task' })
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
    await waitFor(() => expect(said()).toBe('Đã huỷ task MUG-ABC61'))
    expect(runs.withdraw).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', reason: 'Khách đổi ý' })
    expect(runs.void).not.toHaveBeenCalled()
  })

  it('voids for anyone who may not withdraw, with the offer of a new task', async () => {
    runs.void.mockResolvedValue('void')
    renderPage(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['void'], {}, NOT_NOW) }))
    await pickCancel()
    const step = screen.getByRole('dialog', { name: 'Huỷ task' })
    expect(within(step).getByRole('checkbox', { name: 'Tạo task mới với số mới' })).toBeTruthy()
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Sai store')
    await userEvent.click(within(step).getByRole('button', { name: 'Huỷ task' }))
    await waitFor(() => expect(said()).toBe('Đã huỷ task MUG-ABC61'))
    expect(runs.void).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'submitted', reason: 'Sai store' })
    expect(runs.withdraw).not.toHaveBeenCalled()
  })

  it('voids, not withdraws, when the person may do both, so the new task stays on offer', async () => {
    runs.void.mockResolvedValue('void')
    renderPage(sheet({ actions: actions(['priority', 'void'], {}, NOT_NOW) }))
    await pickCancel()
    expect(screen.getByRole('checkbox', { name: 'Tạo task mới với số mới' })).toBeTruthy()
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Khách đổi ý')
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Huỷ task' })).getByRole('button', { name: 'Huỷ task' }))
    await waitFor(() => expect(runs.void).toHaveBeenCalledTimes(1))
    expect(runs.withdraw).not.toHaveBeenCalled()
  })

  it('goes back without writing and puts focus on the button that opened it', async () => {
    renderPage(mayWithdraw('todo'))
    await pickCancel()
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Huỷ task' })).getAllByRole('button', { name: 'Đóng' }).at(-1)!)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm' })).toBe(document.activeElement))
    expect(runs.withdraw).not.toHaveBeenCalled()
    expect(said()).toBe('')
  })

  it('shows a refusal in the server words and keeps the reason that was typed', async () => {
    runs.withdraw.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã có kết quả gửi duyệt, không rút yêu cầu được.' } satisfies UiError)
    renderPage(mayWithdraw('in_progress'))
    await pickCancel()
    const step = screen.getByRole('dialog', { name: 'Huỷ task' })
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Khách đổi ý')
    await userEvent.click(within(step).getByRole('button', { name: 'Huỷ task' }))
    expect(await screen.findByText('Task đã có kết quả gửi duyệt, không rút yêu cầu được.')).toBeTruthy()
    expect((within(step).getByRole('textbox', { name: 'Lý do' }) as HTMLTextAreaElement).value).toBe('Khách đổi ý')
    expect((within(step).getByRole('button', { name: 'Huỷ task' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('says a withdrawn task was withdrawn, with the reason', async () => {
    renderPage(
      sheet({
        task: fields({ status: 'void', void_reason: 'Khách đổi ý' }),
        events: [
          { idx: 1, event: 'created', by_user: SELLER, at: '2026-12-01 09:00:00', note: null },
          { idx: 2, event: 'withdrawn', by_user: SELLER, at: '2026-12-01 10:00:00', note: null },
        ],
      }),
    )
    expect(screen.getByText('Đã rút yêu cầu: Khách đổi ý')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Góp ý và lịch sử' })).getByText(/^Rút yêu cầu/)).toBeTruthy()
  })
})

describe('the page of a task: the moves at its foot', () => {
  const todo = () => sheet({ actions: actions(['claim', 'assign']) })

  it('claims from the foot on a phone, every button there at least 44px high', async () => {
    mockViewport(375)
    runs.claim.mockResolvedValue('in_progress')
    renderPage(todo())
    const foot = within(screen.getByRole('region', { name: 'Thao tác với task' }))
    for (const button of foot.getAllByRole('button')) expect(button.className).toContain('mobile:min-h-11')
    await userEvent.click(foot.getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(said()).toBe('Đã nhận việc MUG-ABC61'))
  })

  it('folds the moves past the first two in "Thêm", the ones that end the task last and apart, then the link', async () => {
    renderPage(sheet({ actions: actions(['assign', 'update', 'pause', 'sibling', 'void', 'priority']) }))
    const foot = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(foot).getAllByRole('button').map((button) => button.textContent)).toEqual(['Thêm', 'Giao cho', 'Sửa yêu cầu'])
    const more = within(foot).getByRole('button', { name: 'Thêm' })
    expect([more.getAttribute('aria-haspopup'), more.getAttribute('aria-expanded')]).toEqual(['menu', 'false'])
    await userEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Tạm ngưng', 'Thêm SKU khác', 'Huỷ task', 'Chép link task'])
    expect(items[2]!.className).toContain('text-danger-strong')
    expect(screen.getAllByRole('separator')).toHaveLength(2)
    await userEvent.click(items[2]!)
    expect(await screen.findByRole('dialog', { name: 'Huỷ task' })).toBeTruthy()
  })

  it('copies the link of the task from the "Thêm" menu and says so, or says it could not', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderPage(sheet({ actions: actions(['assign', 'update', 'pause', 'sibling', 'void', 'priority']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chép link task' }))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/workspace/design/board?task=${encodeURIComponent(sheet().task.name)}`)
    expect(said()).toBe('Đã chép link task.')
    // A browser that refuses the write, or has no clipboard at all (a page that is not secure).
    writeText.mockRejectedValueOnce(new Error('denied'))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chép link task' }))
    await waitFor(() => expect(said()).toContain('Không chép được link'))
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chép link task' }))
    await waitFor(() => expect(said()).toContain('Không chép được link'))
  })

  it('gives the focus back to the "Thêm" button after a step opened from its menu', async () => {
    mockViewport(375)
    renderPage(sheet({ actions: actions(['claim', 'assign', 'update', 'pause', 'void']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Tạm ngưng' }))
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Thêm' })))
  })

  it('opens the menu from the keyboard and gives the focus back to its button after a step', async () => {
    renderPage(sheet({ actions: actions(['assign', 'update', 'pause', 'sibling']) }))
    const more = screen.getByRole('button', { name: 'Thêm' })
    more.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tạm ngưng' }))
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm' })).toBe(document.activeElement))
  })
})

describe('the page of a task: message', () => {
  const resumed = async () => {
    runs.resume.mockResolvedValue('in_progress')
    renderPage(sheet({ task: fields({ status: 'paused', designer: DESIGNER }), actions: actions(['resume'], {}, NOT_NOW) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
    return screen.findByText('Đã tiếp tục MUG-ABC61')
  }

  it('goes when it is closed', async () => {
    await resumed()
    await userEvent.click(screen.getByRole('button', { name: 'Đóng thông báo' }))
    expect(said()).toBe('')
    expect(screen.queryByRole('button', { name: 'Đóng thông báo' })).toBeNull()
  })

  it('stays while the pointer or the focus is on it, and goes after they leave', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const message = await resumed()
      const toast = message.parentElement as HTMLElement
      fireEvent.mouseEnter(toast)
      act(() => void vi.advanceTimersByTime(7000))
      expect(said()).toBe('Đã tiếp tục MUG-ABC61')
      fireEvent.mouseLeave(toast)
      fireEvent.focus(screen.getByRole('button', { name: 'Đóng thông báo' }))
      act(() => void vi.advanceTimersByTime(7000))
      expect(said()).toBe('Đã tiếp tục MUG-ABC61')
      fireEvent.blur(screen.getByRole('button', { name: 'Đóng thông báo' }))
      act(() => void vi.advanceTimersByTime(6100))
      expect(said()).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('restarts the time for the same words said again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      runs.resume.mockResolvedValue('in_progress')
      renderPage(sheet({ task: fields({ status: 'paused', designer: DESIGNER }), actions: actions(['resume'], {}, NOT_NOW) }))
      await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
      await screen.findByText('Đã tiếp tục MUG-ABC61')
      act(() => void vi.advanceTimersByTime(4000))
      await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
      await waitFor(() => expect(runs.resume).toHaveBeenCalledTimes(2))
      act(() => void vi.advanceTimersByTime(4000))
      expect(said()).toBe('Đã tiếp tục MUG-ABC61')
      act(() => void vi.advanceTimersByTime(2500))
      expect(said()).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a message with the "Hoàn tác" button until it is used or closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      runs.pause.mockResolvedValue('paused')
      renderPage(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
      await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
      await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Chờ khách')
      await userEvent.click(screen.getByRole('button', { name: 'Tạm ngưng' }))
      await screen.findByRole('button', { name: 'Hoàn tác' })
      act(() => void vi.advanceTimersByTime(20000))
      expect(screen.getByRole('button', { name: 'Hoàn tác' })).toBeTruthy()
      expect(said()).toBe('Đã tạm ngưng MUG-ABC61')
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes by itself when it has no button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      await resumed()
      act(() => void vi.advanceTimersByTime(6100))
      expect(said()).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })
})
