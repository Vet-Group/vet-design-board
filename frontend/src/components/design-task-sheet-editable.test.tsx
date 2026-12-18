// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

const brief = () => screen.getByRole('region', { name: 'Yêu cầu' })

describe('DesignTaskSheet editable fields', () => {
  it('opens "Sửa yêu cầu" from a field of the brief and "Giao cho" from the designer, when the person may', async () => {
    renderSheet(sheet({ actions: actions(['update', 'assign', 'priority']) }))
    const theme = within(brief()).getByRole('button', { name: 'Sửa chủ đề' })
    // The value stays text beside its pencil, to select and copy.
    expect(theme.parentElement?.textContent).toBe('Cats')
    await userEvent.click(theme)
    expect(screen.getByRole('region', { name: 'Sửa yêu cầu' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
    // Closing the step gives the focus back to the pencil that opened it.
    await waitFor(() => expect(document.activeElement).toBe(within(brief()).getByRole('button', { name: 'Sửa chủ đề' })))
    await userEvent.click(within(brief()).getByRole('button', { name: 'Đổi designer' }))
    expect(screen.getByRole('region', { name: 'Giao cho' })).toBeTruthy()
  })

  it('stands a live field out as a field with its pencil, and leaves a locked value plain with the reason said once', () => {
    renderSheet(sheet({ actions: actions(['update', 'assign', 'priority']) }))
    const field = within(brief()).getByRole('button', { name: 'Sửa chủ đề' }).parentElement as HTMLElement
    for (const name of ['border', 'border-line-strong', 'bg-surface']) expect(field.className).toContain(name)
    expect(within(brief()).getByRole('button', { name: 'Đổi designer' }).parentElement?.className).toContain('bg-surface')
    cleanup()
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause'], {}, NOT_NOW) }))
    expect(within(brief()).getByText('Cats').closest('.border-line-strong')).toBeNull()
    // One lock in the block: the line that says why, none on a row.
    expect(brief().querySelectorAll('svg.lucide-lock')).toHaveLength(1)
  })

  it('offers an empty deadline to set while the brief may change', () => {
    renderSheet(sheet({ actions: actions(['update']) }))
    expect(within(brief()).getByRole('button', { name: 'Sửa hạn' }).parentElement?.textContent).toBe('Chưa có hạn')
  })

  it('changes the design type of a done task through its own move, not the locked brief', async () => {
    renderSheet(sheet({ task: fields({ status: 'done', designer: DESIGNER }), actions: actions(['change_category'], {}, NOT_NOW) }))
    expect(within(brief()).getByText('Task đã xong, không sửa yêu cầu được.')).toBeTruthy()
    await userEvent.click(within(brief()).getByRole('button', { name: 'Đổi loại thiết kế' }))
    expect(screen.getByRole('region', { name: 'Đổi loại thiết kế' })).toBeTruthy()
  })

  it('says in one line why the brief is locked once someone works on it, and dresses no field as a button', () => {
    renderSheet(sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['pause', 'priority'], {}, NOT_NOW) }))
    expect(within(brief()).getByText('Task đang Đang thiết kế: chỉ sửa yêu cầu khi Chờ làm hoặc Tạm ngưng. Tạm ngưng task để sửa.')).toBeTruthy()
    expect(within(brief()).queryByRole('button', { name: /Sửa / })).toBeNull()
    // The designer row says its own reason to a screen reader; the brief's fields rely on the line of the block.
    expect(within(brief()).getByText(`Không sửa được: ${NOT_NOW}`)).toBeTruthy()
  })

  it('shows the fields as plain text when the person has no right, with no lock and no reason', () => {
    renderSheet(sheet())
    expect(within(brief()).queryByText('Bạn không có quyền này.')).toBeNull()
    expect(within(brief()).queryByText(/Không sửa được/)).toBeNull()
    expect(within(brief()).queryByRole('button', { name: /Sửa |Đổi / })).toBeNull()
    expect(within(brief()).getByText('Cats')).toBeTruthy()
  })

  it('says why a done task keeps its design type by that move\'s own reason', () => {
    const refused = { allowed: false, reason: 'Tháng 2026-12 là tháng của Lark.' }
    renderSheet(sheet({ task: fields({ status: 'done', designer: DESIGNER }), actions: actions([], { change_category: refused }, NOT_NOW) }))
    expect(within(brief()).getByText('Task đã xong, không sửa yêu cầu được.')).toBeTruthy()
    expect(within(brief()).getByText('Không sửa được: Tháng 2026-12 là tháng của Lark.')).toBeTruthy()
  })
})

describe('DesignTaskSheet Lark task', () => {
  const lark = () =>
    sheet({
      task: fields({ status: 'done', is_legacy: 1, legacy_url: 'https://lark.example.test/row' }),
      events: [{ idx: 1, event: 'imported', by_user: SELLER, at: '2026-12-01 09:00:00', note: 'legacy_data, request_text' }],
      actions: actions(['annotate'], {}, 'Task nhập từ Lark chỉ để xem.'),
    })

  it('says only the review still changes, opens it from its fields, and never shows a field key in the history', async () => {
    renderSheet(lark())
    expect(screen.getByText('Task nhập từ Lark, chỉ xem. Riêng phần đánh giá vẫn cập nhật được.')).toBeTruthy()
    // The notice says the brief only reads: no second line in the block.
    expect(within(brief()).queryByText('Task nhập từ Lark chỉ để xem.')).toBeNull()
    expect(within(brief()).queryByRole('button', { name: /Sửa / })).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: /^Lịch sử/ }))
    const history = screen.getByRole('list', { name: 'Lịch sử' })
    expect(within(history).getByText('Yêu cầu thiết kế')).toBeTruthy()
    expect(within(history).queryByText(/request_text|legacy_data/)).toBeNull()
    await userEvent.click(within(screen.getByRole('region', { name: 'Đánh giá' })).getByRole('button', { name: 'Sửa Có Sales' }))
    expect(screen.getByRole('region', { name: 'Cập nhật đánh giá' })).toBeTruthy()
  })

  it('says only that it reads when nothing is left to change', () => {
    renderSheet(sheet({ task: fields({ status: 'in_progress', is_legacy: 1 }), actions: actions([], {}, 'Task nhập từ Lark chỉ để xem.') }))
    expect(screen.getByText('Task nhập từ Lark, chỉ xem.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Thao tác' })).toBeNull()
  })
})

describe('DesignTaskSheet refused moves', () => {
  const done = () => {
    const refused = { allowed: false, reason: 'Tháng 2026-12 là tháng của Lark.' }
    return sheet({
      task: fields({ status: 'done', designer: DESIGNER, rounds_count: 1 }),
      rounds: [round({ decision: 'approved' })],
      actions: actions(['annotate', 'withdraw_approval'], { change_category: refused, lock_points: refused }, NOT_NOW),
    })
  }

  it('looks refused in both themes: no fill, a dashed edge, muted words and a lock', () => {
    const refused = { allowed: false, reason: 'Không tự duyệt kết quả mình gửi.' }
    renderSheet(sheet({ task: fields({ status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], actions: actions([], { approve: refused, return: refused }, NOT_NOW) }))
    const decide = within(screen.getByRole('group', { name: 'Thao tác' })).getByRole('button', { name: 'Duyệt kết quả' }) as HTMLButtonElement
    expect(decide.disabled).toBe(true)
    for (const name of ['disabled:border-dashed', 'disabled:bg-transparent', 'disabled:text-muted']) expect(decide.className).toContain(name)
    expect(decide.querySelector('svg')).not.toBeNull()
    expect(screen.getByText(refused.reason)).toBeTruthy()
  })

  it('on a phone keeps the open moves as buttons and puts the refused ones in "Thêm", their shared reason said once', async () => {
    mockViewport(375)
    renderSheet(done())
    const others = screen.getByRole('group', { name: 'Thao tác' })
    expect(within(others).getAllByRole('button').map((button) => button.textContent)).toEqual(['Cập nhật đánh giá', 'Rút duyệt', 'Thêm'])
    expect(within(others).queryByText('Tháng 2026-12 là tháng của Lark.')).toBeNull()
    await userEvent.click(within(others).getByRole('button', { name: 'Thêm' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.getAttribute('aria-disabled'))).toEqual(['true', 'true', null])
    // Shown once, under the last; the first keeps it for a screen reader, which reads each item alone.
    const reasons = within(screen.getByRole('menu')).getAllByText('Tháng 2026-12 là tháng của Lark.')
    expect(reasons.map((reason) => reason.className.includes('sr-only'))).toEqual([true, false])
  })
})
