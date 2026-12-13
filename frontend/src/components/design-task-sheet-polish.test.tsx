// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiError } from '@vet/ui'
import { mockViewport, query, allowForLoadedMachine } from '@vet/ui/test-support'
import { DESIGNER, NOT_NOW, SELLER, actions, fields, options, round, sheet } from '../test-support/design-board-fixtures'
import type { DesignTaskSheet as SheetData } from '../types/design-board'
import { DesignTaskSheet } from './design-task-sheet'

const runs = { claim: vi.fn(), withdraw: vi.fn() }
const state: { sheet: SheetData | null } = { sheet: null }
const idle = (run: () => unknown = vi.fn()) => ({ run, busy: false })

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useDesignTask: () => query(state.sheet),
  useClaimDesignTask: () => idle(runs.claim),
  useUnclaimDesignTask: () => idle(),
  useWithdrawDesignTask: () => idle(runs.withdraw),
  useResumeDesignTask: () => idle(),
  useLockDesignPoints: () => idle(),
  useApproveDesignTask: () => idle(),
  useReturnDesignTask: () => idle(),
  useAssignDesignTask: () => idle(),
  useSetDesignPriority: () => idle(),
  useUpdateDesignTask: () => idle(),
  useSubmitDesignTask: () => idle(),
  usePauseDesignTask: () => idle(),
  useVoidDesignTask: () => idle(),
  useVoidDesignSku: () => idle(),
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
    expect(banner.textContent).toContain('03/12 11:30')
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
  it('puts the rounds before the brief, and the brief before the history and the comments, for a returned task', () => {
    renderSheet(returned())
    const brief = screen.getByRole('region', { name: 'Yêu cầu' })
    const rounds = screen.getByRole('region', { name: 'Bài nộp' })
    const history = screen.getByRole('region', { name: 'Lịch sử' })
    const comments = screen.getByRole('region', { name: 'Bình luận' })
    expect(before(rounds, brief)).toBe(true)
    expect(before(brief, history)).toBe(true)
    expect(before(history, comments)).toBe(true)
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
    const step = screen.getByRole('region', { name: 'Duyệt bài nộp' })
    const image = within(step).getByRole('button', { name: 'Xem lớn: Lần 2 · ảnh 1' })
    expect(within(step).queryByRole('button', { name: 'Xem lớn: Lần 1 · ảnh 1' })).toBeNull()
    expect(within(step).getByText('Còn 1 ảnh khác trong mục Bài nộp.')).toBeTruthy()
    expect(before(image, within(step).getByRole('button', { name: 'Duyệt' }))).toBe(true)
    expect(before(image, within(step).getByRole('button', { name: 'Trả sửa' }))).toBe(true)
    await userEvent.click(image)
    expect(await screen.findByRole('dialog', { name: 'Xem ảnh lớn' })).toBeTruthy()
  })

  it('shows no image box for a round of links only', () => {
    renderSheet(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['approve', 'return'], {}, NOT_NOW) }), true)
    expect(within(screen.getByRole('region', { name: 'Duyệt bài nộp' })).queryByRole('button', { name: /^Xem lớn/ })).toBeNull()
  })
})

describe('DesignTaskSheet withdraw', () => {
  const withdrawButton = () => screen.queryByRole('button', { name: 'Rút yêu cầu' })
  const mayWithdraw = (status: 'todo' | 'in_progress' | 'paused', extra: Partial<SheetData> = {}) => sheet({ task: fields({ status }), actions: actions(['priority'], {}, NOT_NOW), ...extra })

  it('is offered to the people who may set the priority while no round was handed in', () => {
    for (const status of ['todo', 'in_progress', 'paused'] as const) {
      renderSheet(mayWithdraw(status))
      expect(withdrawButton()).toBeTruthy()
      cleanup()
    }
  })

  it('is not offered after a round, on a done or voided or Lark task, or to a person who may not set the priority', () => {
    const cases: SheetData[] = [
      sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'returned', designer: DESIGNER, rounds_count: 1 }), rounds: [round({ decision: 'returned' })], actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'done' }), actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'void' }), actions: actions(['priority'], {}, NOT_NOW) }),
      sheet({ task: fields({ status: 'todo' }), actions: actions([], {}, NOT_NOW) }),
    ]
    for (const data of cases) {
      renderSheet(data)
      expect(withdrawButton()).toBeNull()
      cleanup()
    }
  })

  it('asks for a reason first, then withdraws, says so and hands focus back', async () => {
    runs.withdraw.mockResolvedValue('void')
    const props = renderSheet(mayWithdraw('todo'))
    await userEvent.click(withdrawButton() as HTMLElement)
    const step = screen.getByRole('region', { name: 'Rút yêu cầu' })
    const reason = within(step).getByRole('textbox', { name: 'Lý do' })
    expect(reason).toBe(document.activeElement)
    const confirm = within(step).getByRole('button', { name: 'Rút yêu cầu' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    await userEvent.type(reason, '  Khách đổi ý ')
    await userEvent.click(confirm)
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã rút yêu cầu MUG-ABC61'))
    expect(runs.withdraw).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', reason: 'Khách đổi ý' })
    expect(props.move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'void'])
  })

  it('goes back without writing and puts focus on the button that opened it', async () => {
    const props = renderSheet(mayWithdraw('todo'))
    await userEvent.click(withdrawButton() as HTMLElement)
    await userEvent.click(within(screen.getByRole('region', { name: 'Rút yêu cầu' })).getByRole('button', { name: 'Quay lại' }))
    await waitFor(() => expect(withdrawButton()).toBe(document.activeElement))
    expect(runs.withdraw).not.toHaveBeenCalled()
    expect(props.onDone).not.toHaveBeenCalled()
  })

  it('shows a refusal in the server words and keeps the reason that was typed', async () => {
    runs.withdraw.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Task đã có bài nộp, không rút yêu cầu được.' } satisfies UiError)
    const props = renderSheet(mayWithdraw('in_progress'))
    await userEvent.click(withdrawButton() as HTMLElement)
    const step = screen.getByRole('region', { name: 'Rút yêu cầu' })
    await userEvent.type(within(step).getByRole('textbox', { name: 'Lý do' }), 'Khách đổi ý')
    await userEvent.click(within(step).getByRole('button', { name: 'Rút yêu cầu' }))
    expect(await screen.findByText('Task đã có bài nộp, không rút yêu cầu được.')).toBeTruthy()
    expect((within(step).getByRole('textbox', { name: 'Lý do' }) as HTMLTextAreaElement).value).toBe('Khách đổi ý')
    expect((within(step).getByRole('button', { name: 'Rút yêu cầu' }) as HTMLButtonElement).disabled).toBe(false)
    expect(props.onDone).not.toHaveBeenCalled()
  })

  it('says a withdrawn task was withdrawn, with the reason', () => {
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
    expect(within(screen.getByRole('region', { name: 'Lịch sử' })).getByText(/^Rút yêu cầu/)).toBeTruthy()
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
    expect(within(others).getAllByRole('button').map((button) => button.textContent)).toEqual(['Giao cho'])
    for (const button of screen.getAllByRole('button', { name: /^(Nhận việc|Giao cho)$/ })) expect(button.className).toContain('mobile:min-h-11')
    expect(screen.getByRole('button', { name: 'Đóng' }).className).toContain('mobile:size-11')
  })

  it('keeps the main action last in the sheet, so that it can stick to the bottom', () => {
    mockViewport(375)
    renderSheet(todo())
    const main = screen.getByRole('group', { name: 'Thao tác chính' })
    expect(before(screen.getByRole('region', { name: 'Yêu cầu' }), main)).toBe(true)
    expect(before(screen.getByRole('region', { name: 'Bình luận' }), main)).toBe(true)
  })

  it('still claims from the bottom bar', async () => {
    mockViewport(375)
    runs.claim.mockResolvedValue('in_progress')
    const props = renderSheet(todo())
    await userEvent.click(within(screen.getByRole('group', { name: 'Thao tác chính' })).getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('Đã nhận việc MUG-ABC61'))
  })

  it('keeps two moves as buttons and folds the others in a "Thêm" menu, the ones that end the task last', async () => {
    mockViewport(375)
    renderSheet(sheet({ actions: actions(['assign', 'update', 'pause', 'sibling', 'void', 'priority']) }))
    const others = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(others).getAllByRole('button').map((button) => button.textContent)).toEqual(['Giao cho', 'Sửa yêu cầu', 'Thêm'])
    await userEvent.click(within(others).getByRole('button', { name: 'Thêm' }))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Tạm ngưng', 'Thêm SKU sản phẩm khác', 'Rút yêu cầu', 'Huỷ task'])
    expect(items[3]!.className).toContain('text-danger-strong')
    expect(screen.getAllByRole('separator')).toHaveLength(1)
    await userEvent.click(items[3]!)
    expect(screen.queryByRole('group', { name: 'Thao tác' })).toBeNull()
  })

  it('gives the focus back to the "Thêm" button after a step opened from its menu', async () => {
    mockViewport(375)
    renderSheet(sheet({ actions: actions(['claim', 'assign', 'update', 'pause', 'void']) }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Tạm ngưng' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Thêm' })))
  })

  it('folds nothing for a single move left over, nor on a wide screen', () => {
    mockViewport(375)
    renderSheet(sheet({ actions: actions(['assign', 'update', 'void']) }))
    expect(within(screen.getByRole('group', { name: 'Thao tác' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Giao cho', 'Sửa yêu cầu', 'Huỷ task'])
    cleanup()
    mockViewport(1440)
    renderSheet(sheet({ actions: actions(['assign', 'update', 'pause', 'void']) }))
    expect(within(screen.getByRole('group', { name: 'Thao tác' })).queryByRole('button', { name: 'Thêm' })).toBeNull()
  })

  it('keeps every button in one bar on a wide screen', () => {
    renderSheet(todo())
    expect(screen.queryByRole('group', { name: 'Thao tác chính' })).toBeNull()
    expect(within(screen.getByRole('group', { name: 'Thao tác' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Nhận việc', 'Giao cho'])
  })
})
