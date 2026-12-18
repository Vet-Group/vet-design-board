// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatServerDatetime } from '@vet/ui'
import { mockViewport } from '@vet/ui/test-support'
import { choose, listed } from '../test-support/combobox'
import { DESIGNER, fields, options, round } from '../test-support/design-board-fixtures'
import { CategoryStep, DecisionStep, ReasonStep, ReviseStep } from './design-task-decide-dialogs'

const runs = { approve: vi.fn(), giveBack: vi.fn(), pause: vi.fn(), voidTask: vi.fn(), voidSku: vi.fn(), withdrawApproval: vi.fn(), revise: vi.fn(), change: vi.fn() }
vi.mock('../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/design-board-api')>()),
  useApproveDesignTask: () => ({ run: runs.approve, busy: false }),
  useReturnDesignTask: () => ({ run: runs.giveBack, busy: false }),
  usePauseDesignTask: () => ({ run: runs.pause, busy: false }),
  useVoidDesignTask: () => ({ run: runs.voidTask, busy: false }),
  useVoidDesignSku: () => ({ run: runs.voidSku, busy: false }),
  useWithdrawDesignApproval: () => ({ run: runs.withdrawApproval, busy: false }),
  useReviseDesignTask: () => ({ run: runs.revise, busy: false }),
  useChangeDesignCategory: () => ({ run: runs.change, busy: false }),
}))

const move = vi.fn((_task: string, _to: unknown, run: () => Promise<unknown>) => run())
const nameOf = (user: string | null | undefined) => (user === DESIGNER ? 'Designer One' : (user ?? '—'))
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

beforeEach(() => {
  mockViewport(1440)
  move.mockClear()
  for (const run of Object.values(runs)) run.mockReset()
})
afterEach(cleanup)

describe('DecisionStep', () => {
  const task = fields({ status: 'submitted', designer: DESIGNER })
  const show = () => {
    const onDone = vi.fn()
    render(<DecisionStep task={task} round={round({ round_no: 2, edits: 2 })} nameOf={nameOf} move={move as never} onBack={vi.fn()} onDone={onDone} />)
    return onDone
  }

  it('reads in the order of a decision box: the change, who handed in what, then the note and the buttons', () => {
    show()
    const step = screen.getByRole('region', { name: 'Duyệt kết quả' })
    const change = within(step).getByRole('region', { name: 'Thay đổi' })
    expect(change.textContent).toContain('Trạng thái')
    expect(change.textContent).toContain('Chờ duyệt')
    expect(change.textContent).toContain('Xong')
    expect(within(step).getByText(/Designer One/)).toBeTruthy()
    const text = step.textContent ?? ''
    expect(text.indexOf('Thay đổi')).toBeLessThan(text.indexOf('Kết quả'))
    expect(text.indexOf('Kết quả')).toBeLessThan(text.indexOf('Lý do trả sửa'))
  })

  describe('the line of an edited round', () => {
    const edited = round({ edits: 2, edited_at: '2026-12-03 14:05:00', result_files: '/private/files/a.png\n/private/files/c.png', previous_files: '/private/files/a.png\n/private/files/b.png', previous_links: 'https://example.test/result-1' })
    const showRound = (shown: typeof edited) => render(<DecisionStep task={task} round={shown} nameOf={nameOf} move={move as never} onBack={vi.fn()} onDone={vi.fn()} />)
    afterEach(() => vi.useRealTimers())

    it('gives the time alone for an edit made today', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      // 18:00 on Thursday 3 December 2026 in Vietnam, the day of the edit.
      vi.setSystemTime(new Date('2026-12-03T11:00:00Z'))
      showRound(edited)
      expect(screen.getByText('Designer đã sửa 2 lần · lần cuối 14:05 · thêm 1 ảnh, gỡ 1 ảnh')).toBeTruthy()
    })

    it('gives the day too for an edit made on another day, and nothing for a round never edited', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      // 10:00 on Friday 4 December 2026 in Vietnam, the day after the edit.
      vi.setSystemTime(new Date('2026-12-04T03:00:00Z'))
      showRound(edited)
      expect(screen.getByText(`Designer đã sửa 2 lần · lần cuối ${formatServerDatetime('2026-12-03 14:05:00')} · thêm 1 ảnh, gỡ 1 ảnh`)).toBeTruthy()
      cleanup()
      showRound(round())
      expect(screen.queryByText(/Designer đã sửa/)).toBeNull()
    })
  })

  it('needs a note only to send the work back', async () => {
    runs.giveBack.mockResolvedValue('returned')
    const onDone = show()
    expect(button('Duyệt').disabled).toBe(false)
    expect(button('Trả sửa').disabled).toBe(true)
    expect(screen.getByText('Gõ lý do để trả sửa.')).toBeTruthy()
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do trả sửa' }), 'Màu chưa đúng')
    expect(screen.queryByText('Gõ lý do để trả sửa.')).toBeNull()
    await userEvent.click(button('Trả sửa'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã trả sửa MUG-ABC61'))
    expect(move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'returned'])
    expect(runs.giveBack).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 2, seen_edits: 2, reason: 'Màu chưa đúng' })
  })

  it("shows the server's refusal when the designer changed the round after it was opened", async () => {
    runs.approve.mockRejectedValue({ kind: 'server', status: 417, title: 'Không lưu được', detail: 'Designer vừa sửa kết quả. Xem lại rồi duyệt.' })
    const onDone = show()
    await userEvent.click(button('Duyệt'))
    expect(await screen.findByText('Designer vừa sửa kết quả. Xem lại rồi duyệt.')).toBeTruthy()
    expect(runs.approve).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 2, seen_edits: 2 })
    expect(onDone).not.toHaveBeenCalled()
  })

  it('says how many pins the round has on the images it still holds', () => {
    const pin = { file_url: '/private/files/a.png', x: 0.5, y: 0.5, note: 'x', author: DESIGNER, creation: '2026-12-02 10:00:00', mine: 0 as const }
    render(
      <DecisionStep
        task={task}
        // p3 was on an image the designer took out of the round ("Sửa kết quả").
        round={round({ round_no: 2, result_files: '/private/files/a.png', pins: [{ ...pin, name: 'p1' }, { ...pin, name: 'p2' }, { ...pin, name: 'p3', file_url: '/private/files/gone.png' }] })}
        nameOf={nameOf}
        move={move as never}
        onBack={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    expect(screen.getByRole('region', { name: 'Duyệt kết quả' }).textContent).toContain('Ghim trên ảnh2')
  })

  it('shows the check of the round images before the decision', () => {
    render(
      <DecisionStep
        task={task}
        round={round({ round_no: 2, file_check: [{ file: 'shirt.jpg', width: 800, height: 600, dpi: 72, warnings: ['low_dpi', 'small'] }] })}
        nameOf={nameOf}
        move={move as never}
        onBack={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    const check = within(screen.getByRole('region', { name: 'Duyệt kết quả' })).getByRole('list', { name: 'Kiểm tra ảnh lần 2' })
    expect(within(check).getByText('DPI thấp (72)')).toBeTruthy()
    expect(within(check).getByText('Ảnh nhỏ (600 px)')).toBeTruthy()
  })

  it('keeps a refused decision in the step, in the server words', async () => {
    runs.approve.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Đã có lần gửi mới hơn.' })
    const onDone = show()
    await userEvent.click(button('Duyệt'))
    expect(await screen.findByText('Đã có lần gửi mới hơn.')).toBeTruthy()
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('ReasonStep', () => {
  it('pauses a task only with a reason', async () => {
    runs.pause.mockResolvedValue('paused')
    const onDone = vi.fn()
    render(<ReasonStep action="pause" task={fields({ status: 'in_progress' })} move={move as never} onBack={vi.fn()} onDone={onDone} onReplace={vi.fn()} />)
    const reason = screen.getByRole('textbox', { name: 'Lý do' })
    expect(reason.getAttribute('aria-invalid')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    await userEvent.type(reason, '   ')
    await userEvent.click(button('Tạm ngưng'))
    expect(screen.getByRole('alert').textContent).toBe('Cần ghi lý do.')
    expect(reason.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(reason)
    expect(runs.pause).not.toHaveBeenCalled()
    await userEvent.clear(reason)
    await userEvent.type(reason, 'Chờ khách')
    expect(reason.getAttribute('aria-invalid')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    await userEvent.click(button('Tạm ngưng'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã tạm ngưng MUG-ABC61'))
    expect(runs.pause).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress', reason: 'Chờ khách' })
  })

  it('voids the number and starts a task with a new number for the same brief when asked', async () => {
    runs.voidTask.mockResolvedValue('void')
    const onReplace = vi.fn()
    const onDone = vi.fn()
    render(<ReasonStep action="void" task={fields()} move={move as never} onBack={vi.fn()} onDone={onDone} onReplace={onReplace} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Sai store')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tạo task mới với số mới' }))
    await userEvent.click(button('Huỷ task'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã huỷ task MUG-ABC61'))
    expect(move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'void'])
    expect(onReplace).toHaveBeenCalledWith(expect.objectContaining({ replaces: 'DT-0001', design_store: 'E2EDS', category: 'CAT-WRAP', theme: 'Cats' }))
  })

  it('voids the SKU of a task with a reason, without a new task', async () => {
    runs.voidSku.mockResolvedValue('done')
    const onReplace = vi.fn()
    render(<ReasonStep action="void_sku" task={fields({ status: 'done' })} move={move as never} onBack={vi.fn()} onDone={vi.fn()} onReplace={onReplace} />)
    expect(screen.queryByRole('checkbox', { name: 'Tạo task mới với số mới' })).toBeNull()
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Không bán nữa')
    await userEvent.click(button('Huỷ SKU'))
    await waitFor(() => expect(runs.voidSku).toHaveBeenCalledWith({ task: 'DT-0001', reason: 'Không bán nữa' }))
    expect(onReplace).not.toHaveBeenCalled()
  })
})

describe('ReasonStep withdraw_approval', () => {
  it('names the round the person saw, says what happens and needs a reason', async () => {
    runs.withdrawApproval.mockResolvedValue('returned')
    const onDone = vi.fn()
    render(<ReasonStep action="withdraw_approval" task={fields({ status: 'done', rounds_count: 2 })} move={move as never} onBack={vi.fn()} onDone={onDone} onReplace={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Rút duyệt' }).textContent).toContain('Task về Cần sửa, điểm lần duyệt này bị gỡ cho tới khi duyệt lại.')
    await userEvent.click(button('Rút duyệt'))
    expect(screen.getByRole('alert').textContent).toBe('Cần ghi lý do.')
    expect(runs.withdrawApproval).not.toHaveBeenCalled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Sai file')
    await userEvent.click(button('Rút duyệt'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã rút duyệt MUG-ABC61'))
    expect(runs.withdrawApproval).toHaveBeenCalledWith({ task: 'DT-0001', seen_round: 2, reason: 'Sai file' })
    expect(move.mock.calls[0]?.slice(0, 2)).toEqual(['DT-0001', 'returned'])
  })
})

describe('ReviseStep', () => {
  it('asks what to change and names the new task', async () => {
    runs.revise.mockResolvedValue({ task: 'DT-0010', sku: 'MUG-ABC61' })
    const onDone = vi.fn()
    render(<ReviseStep task={fields({ status: 'done', designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={onDone} />)
    expect(button('Tạo task sửa').disabled).toBe(true)
    await userEvent.type(screen.getByRole('textbox', { name: 'Yêu cầu sửa' }), 'Đổi chữ')
    await userEvent.click(button('Tạo task sửa'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã tạo task sửa MUG-ABC61'))
    expect(runs.revise).toHaveBeenCalledWith({
      task: 'DT-0001',
      request_text: 'Đổi chữ',
      category: 'CAT-WRAP',
      deadline: undefined,
      designer: DESIGNER,
      request_key: expect.stringMatching(/^[A-Za-z0-9-]{16,64}$/),
    })
  })
  it('sends a revision again with the same key, so a lost answer makes no second task', async () => {
    runs.revise.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ task: 'DT-0010', sku: 'MUG-ABC61' })
    render(<ReviseStep task={fields({ status: 'done', designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Yêu cầu sửa' }), 'Đổi chữ')
    await userEvent.click(button('Tạo task sửa'))
    await waitFor(() => expect(runs.revise).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(button('Tạo task sửa').disabled).toBe(false))
    await userEvent.click(button('Tạo task sửa'))
    await waitFor(() => expect(runs.revise).toHaveBeenCalledTimes(2))
    const [first, second] = runs.revise.mock.calls.map(([args]) => args.request_key)
    expect(first).toBeTruthy()
    expect(second).toBe(first)
  })
  it('refuses a deadline that has passed before it asks for the changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 10:00 on Monday 7 December 2026 in Vietnam.
    vi.setSystemTime(new Date('2026-12-07T03:00:00Z'))
    try {
      render(<ReviseStep task={fields({ status: 'done', designer: DESIGNER })} options={options()} onBack={vi.fn()} onDone={vi.fn()} />)
      await userEvent.type(screen.getByRole('textbox', { name: 'Yêu cầu sửa' }), 'Đổi chữ')
      await userEvent.click(screen.getByRole('button', { name: /^Hạn/ }))
      fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '09:00' } })
      await userEvent.click(screen.getByRole('button', { name: 'Ngày 7 tháng 12 năm 2026' }))
      expect(screen.getByText('Hạn đã qua. Chọn một thời điểm sau bây giờ, hoặc để trống.')).toBeTruthy()
      expect(button('Tạo task sửa').disabled).toBe(true)
      expect(runs.revise).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CategoryStep', () => {
  it('shows the category and points before and after, and needs a reason', async () => {
    runs.change.mockResolvedValue({ status: 'done', points: 3.5, was_points: 2 })
    const onDone = vi.fn()
    render(<CategoryStep task={fields({ status: 'done', points: 2 })} options={options()} onBack={vi.fn()} onDone={onDone} />)
    // Only the categories of the task's product.
    expect(await listed(null, 'Loại thiết kế')).toEqual(['Mug wrapMUG · 2 điểm', 'Mug full printMUG · 3,5 điểm'])
    await choose(null, 'Loại thiết kế', 'Mug full print')
    const change = screen.getByRole('region', { name: 'Thay đổi' })
    expect(change.textContent).toContain('Mug wrap')
    expect(change.textContent).toContain('Mug full print')
    expect(change.textContent).toContain('tăng 1,5')
    expect(button('Đổi loại thiết kế').disabled).toBe(true)
    await userEvent.type(screen.getByRole('textbox', { name: 'Lý do' }), 'Khó hơn')
    await userEvent.click(button('Đổi loại thiết kế'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã đổi loại thiết kế MUG-ABC61, điểm tăng 1,5'))
    expect(runs.change).toHaveBeenCalledWith({ task: 'DT-0001', category: 'CAT-FULL', reason: 'Khó hơn' })
  })

  it('asks no reason and shows no points before the approval', async () => {
    runs.change.mockResolvedValue({ status: 'in_progress', points: null, was_points: null })
    const onDone = vi.fn()
    render(<CategoryStep task={fields({ status: 'in_progress' })} options={options()} onBack={vi.fn()} onDone={onDone} />)
    await choose(null, 'Loại thiết kế', 'Mug full print')
    expect(screen.queryByRole('textbox', { name: 'Lý do' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Thay đổi' }).textContent).not.toContain('Điểm')
    await userEvent.click(button('Đổi loại thiết kế'))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Đã đổi loại thiết kế MUG-ABC61'))
    expect(runs.change).toHaveBeenLastCalledWith({ task: 'DT-0001', category: 'CAT-FULL', reason: '' })
  })

  it('offers an order task only the categories of the order kind', async () => {
    const order = [{ name: 'CAT-FULL', category_name: 'Mug full print', points: 3.5, difficulty: null }]
    render(<CategoryStep task={fields({ status: 'in_progress', work_type: 'order', product: null })} options={options({ order_categories: order })} onBack={vi.fn()} onDone={vi.fn()} />)
    expect(await listed(null, 'Loại thiết kế')).toEqual(['Mug full printMUG · 3,5 điểm'])
  })
})
