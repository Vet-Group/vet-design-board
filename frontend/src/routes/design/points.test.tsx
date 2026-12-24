// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, formatNumber, todayInVietnam, type Query } from '@vet/ui'
import { shiftMonth } from '../../lib/design-points-api'
import { bootOf, bootState, settleThenCleanup, mockViewport, query } from '@vet/ui/test-support'
import { DESIGNER, OTHER_DESIGNER, options, row } from '../../test-support/design-board-fixtures'
import { pickMonth } from '../../test-support/pickers'
import type { DesignBoardFilters, DesignTaskRow } from '../../types/design-board'
import type { DesignerMonth, DesignPointsMonth, DesignPointsRow } from '../../types/design-points'
import { DesignPoints } from './points'
import { paceWords } from './points-designer'
import { daysOf, paceOf } from './points-month'

const state: { month: Query<DesignPointsMonth>; asked: string[]; detail: DesignerMonth | null; rows: DesignTaskRow[]; filters: DesignBoardFilters[] } = {
  month: query<DesignPointsMonth>(null),
  asked: [],
  detail: null,
  rows: [],
  filters: [],
}
const setInputs = vi.fn()
const closeMonth = vi.fn()
const reopenMonth = vi.fn()

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignBoardOptions: (enabled: boolean) => query(enabled ? options() : null),
  useDesignRows: (filters: DesignBoardFilters) => {
    state.filters.push(filters)
    return query({ rows: state.rows, total: state.rows.length })
  },
}))
vi.mock('../../lib/design-points-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-points-api')>()),
  useDesignPointsMonth: (month: string) => {
    state.asked.push(month)
    return state.month
  },
  useDesignerMonth: (_month: string, designer: string | null) => query(designer ? state.detail : null),
  useSetMonthInputs: () => ({ run: setInputs, busy: false }),
  useCloseMonth: () => ({ run: closeMonth, busy: false }),
  useReopenMonth: () => ({ run: reopenMonth, busy: false }),
}))

const LEAD = ['design.board.read', 'design.points.read', 'design.points.manage']
const HR = ['design.points.read']
const DESIGNER_KEYS = ['design.board.read', 'design.task.work']
const MONTH = '2026-11'

const pointsRow = (extra: Partial<DesignPointsRow> = {}): DesignPointsRow => ({
  designer: DESIGNER,
  workdays: 25,
  leave_days: 1,
  required_points: 168,
  points: 193.2,
  excess: 25.2,
  ratio: 0.15,
  tier: 'tier1',
  bonus_points: 25.2,
  bonus_amount: 1500000,
  outsourced: 0,
  override_workdays: 0,
  override_required: 0,
  ...extra,
})

const monthOf = (extra: Partial<DesignPointsMonth> = {}): DesignPointsMonth => ({
  year_month: MONTH,
  status: 'open',
  source: 'erp',
  closed_by: null,
  closed_at: null,
  rows: [pointsRow(), pointsRow({ designer: OTHER_DESIGNER, tier: 'none', bonus_amount: 0, override_workdays: 1, workdays: 20 })],
  can: { set_inputs: true, close: true, reopen: false, export: true },
  names: {},
  leader: { leader: DESIGNER, team_excess: 25.2, rate: 50000, bonus: 1260000 },
  unscored_requests: 2,
  unscored_rows: [
    { name: 'DRQ-00002', order: 'SO-0001', design: 'TEE-CAT', day: '2026-11-04', designer: DESIGNER, designer_name: 'Designer One' },
    { name: 'DRQ-00003', order: 'SO 0002', design: 'MUG-DOG', day: '2026-11-05', designer: null, designer_name: null },
  ],
  ...extra,
})

/** What closing a month answers: its numbers alone, not the month as the page reads it. */
const CLOSED = { year_month: MONTH, status: 'closed', source: 'erp', closed_by: null, closed_at: null, rows: monthOf().rows, team_excess: 25.2, leader: DESIGNER, leader_rate: 50000, leader_bonus: 1260000 }

function renderPoints(url: string, features: string[], roles: string[] = ['VET Creative Lead']) {
  bootState.boot = bootOf(roles, { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'lead@example.test', full_name: 'Lead', roles }}>
          <Routes>
            <Route path="/design/points" element={<DesignPoints />} />
            <Route path="/design/board" element={<p>board</p>} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}

const button = (name: string) => screen.queryByRole('button', { name })

beforeEach(() => {
  mockViewport(1440)
  bootState.offline = false
  state.month = query(monthOf())
  state.asked = []
  state.detail = null
  state.rows = []
  state.filters = []
  for (const fn of [setInputs, closeMonth, reopenMonth]) fn.mockReset()
})
afterEach(settleThenCleanup)

describe('DesignPoints', () => {
  it('says there is no network when the boot cannot load offline', () => {
    bootState.offline = true
    renderPoints('/design/points', ['design.points.read'])
    expect(screen.getByText('Không có mạng')).toBeTruthy()
  })

  it('shows the not-found page to a person with no design points', () => {
    renderPoints('/design/points', ['design.board.read'], ['VET Seller'])
    expect(screen.queryByRole('heading', { name: 'Điểm thiết kế' })).toBeNull()
    expect(state.asked).toEqual([])
  })

  it('opens on the month that just ended for a Creative Lead and on this month for a designer', () => {
    const thisMonth = todayInVietnam().slice(0, 7)
    const first = renderPoints('/design/points', LEAD)
    expect(state.asked.at(-1)).toBe(shiftMonth(thisMonth, -1))
    first.unmount()
    renderPoints('/design/points', DESIGNER_KEYS, ['VET Designer'])
    expect(state.asked.at(-1)).toBe(thisMonth)
  })

  it('takes the month from the month picker, in the address and in what is asked, with no designer open', async () => {
    renderPoints(`/design/points?month=${MONTH}&designer=${encodeURIComponent(DESIGNER)}`, LEAD)
    expect(document.querySelector('input[type="month"]')).toBeNull()
    await pickMonth('Tháng', '2026-03')
    await waitFor(() => expect(state.asked.at(-1)).toBe('2026-03'))
    expect(window.location.search).toContain('month=2026-03')
    expect(window.location.search).not.toContain('designer=')
  })

  it('shows a loading state, then the words of an empty month', () => {
    state.month = query<DesignPointsMonth>(null, { loading: true })
    const view = renderPoints(`/design/points?month=${MONTH}`, LEAD)
    expect(screen.getByRole('status', { name: 'Đang tải' })).toBeTruthy()
    view.unmount()
    state.month = query(monthOf({ rows: [] }))
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    expect(screen.getByText('Chưa có điểm trong tháng này.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Trưởng nhóm' })).toBeNull()
  })

  it('lets a Creative Lead edit and close an open month, with the table, its hand-typed values and money in đồng', () => {
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    expect(screen.getByText('2 trong 2 người đủ điểm. Tháng 11 chưa chốt.')).toBeTruthy()
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Designer',
      'Điểm đạt',
      'So với điểm yêu cầu',
      'Ngày công',
      'Ngày nghỉ',
      'Điểm dư',
      '% vượt',
      'Bậc thưởng',
      'Thưởng (đ)',
      'Thao tác',
    ])
    const [, one, two] = within(table).getAllByRole('row')
    expect(one?.textContent).toContain('Designer One')
    expect(one?.textContent).toContain('1.500.000')
    expect(one?.textContent).toContain('Bậc 1')
    expect(one?.textContent).toContain('15%')
    expect(within(one!).queryByText('nhập tay')).toBeNull()
    expect(two?.textContent).toContain('Không thưởng')
    expect(within(two!).getByText('nhập tay')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Sửa' })).toHaveLength(2)
    expect(button('Chốt tháng')).toBeTruthy()
    expect(button('Mở lại tháng')).toBeNull()
    const leader = screen.getByRole('region', { name: 'Trưởng nhóm' })
    expect(leader.textContent).toContain('Designer One')
    expect(leader.textContent).toContain('1.260.000')
  })

  it('saves the hand inputs of a designer from the Sửa dialog', async () => {
    setInputs.mockResolvedValue(null)
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    await userEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0]!)
    const dialog = screen.getByRole('dialog', { name: 'Nhập tay 11/2026, Designer One' })
    await userEvent.clear(within(dialog).getByRole('spinbutton', { name: 'Ngày nghỉ' }))
    await userEvent.type(within(dialog).getByRole('spinbutton', { name: 'Ngày nghỉ' }), '2')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Dùng điểm yêu cầu nhập tay' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(setInputs).toHaveBeenCalledWith({
      year_month: MONTH,
      designer: DESIGNER,
      override_workdays: 0,
      workdays: 25,
      leave_days: 2,
      override_required: 1,
      required_points: 168,
    })
    expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toContain('Đã lưu Designer One')
  })

  it('keeps a refused save in the dialog, in the server words', async () => {
    setInputs.mockRejectedValue({ kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Số ngày công đặt tay không được nhỏ hơn số ngày nghỉ.' })
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    await userEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0]!)
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(await screen.findByText('Số ngày công đặt tay không được nhỏ hơn số ngày nghỉ.')).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('asks before closing the month', async () => {
    closeMonth.mockResolvedValue(CLOSED)
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    await userEvent.click(button('Chốt tháng')!)
    const dialog = screen.getByRole('dialog', { name: 'Chốt tháng 11/2026?' })
    expect(within(dialog).getByRole('button', { name: 'Huỷ' })).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Chốt tháng' }))
    await waitFor(() => expect(closeMonth).toHaveBeenCalledWith({ year_month: MONTH }))
    expect(await screen.findByText('Đã chốt tháng 11/2026')).toBeTruthy()
  })

  it('shows a closed month as read only, with who closed it and when', () => {
    state.month = query(
      monthOf({
        status: 'closed',
        closed_by: DESIGNER,
        closed_at: '2026-12-01 09:30:00',
        can: { set_inputs: false, close: false, reopen: false, export: true },
      }),
    )
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    expect(screen.getByText(/^Đã chốt 01\/12.*09:30.*, Designer One\.$/)).toBeTruthy()
    expect(button('Sửa')).toBeNull()
    expect(button('Chốt tháng')).toBeNull()
  })

  it('lets HR read every row and export, and change nothing', () => {
    state.month = query(monthOf({ can: { set_inputs: false, close: false, reopen: false, export: true }, names: { [DESIGNER]: 'Lan Designer' } }))
    renderPoints(`/design/points?month=${MONTH}`, HR, ['VET HR'])
    const csv = screen.getByRole('link', { name: 'Xuất CSV' })
    expect(csv.getAttribute('href')).toBe('/api/method/vet_design_board.screens.design_points.export_month?year_month=2026-11')
    expect(screen.getAllByRole('row')).toHaveLength(3)
    expect(button('Sửa')).toBeNull()
    expect(button('Chốt tháng')).toBeNull()
    expect(screen.getByRole('region', { name: 'Trưởng nhóm' })).toBeTruthy()
    // HR does not read the board: the month itself names its people.
    expect(screen.getAllByText('Lan Designer').length).toBeGreaterThan(0)
    expect(screen.queryByText(DESIGNER)).toBeNull()
  })

  it('sets every row against what its month asks for, the most points first', () => {
    state.month = query(monthOf({ rows: [pointsRow({ points: 90, required_points: 100 }), pointsRow({ designer: OTHER_DESIGNER, points: 120, required_points: 100 })] }))
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    const meters = screen.getAllByRole('meter')
    expect(meters.map((meter) => meter.getAttribute('aria-valuetext'))).toEqual(['120 trên 100 điểm', '90 trên 100 điểm'])
    expect(screen.getByText('1 trong 2 người đủ điểm. Tháng 11 chưa chốt.')).toBeTruthy()
    // A month that is over has no pace left to keep.
    expect(screen.getByText('Vạch đậm: đủ điểm tháng.')).toBeTruthy()
  })

  it('lets a System Manager reopen a closed month only with a reason', async () => {
    reopenMonth.mockResolvedValue(null)
    state.month = query(monthOf({ status: 'closed', closed_by: DESIGNER, closed_at: '2026-12-01 09:30:00', can: { set_inputs: false, close: false, reopen: true, export: true } }))
    renderPoints(`/design/points?month=${MONTH}`, LEAD, ['System Manager'])
    await userEvent.click(button('Mở lại tháng')!)
    const dialog = screen.getByRole('dialog', { name: 'Mở lại tháng 11/2026' })
    const confirm = within(dialog).getByRole('button', { name: 'Mở lại tháng' }) as HTMLButtonElement
    // A confirm with no reason is refused in the dialog: the field says a reason is needed.
    fireEvent.click(confirm)
    expect(screen.getByText('Cần ghi lý do.')).toBeTruthy()
    await userEvent.type(within(dialog).getByLabelText('Lý do'), 'Sai ngày nghỉ')
    await userEvent.click(confirm)
    await waitFor(() => expect(reopenMonth).toHaveBeenCalledWith({ year_month: MONTH, reason: 'Sai ngày nghỉ' }))
  })

  it('offers to try again after an error', async () => {
    const reload = vi.fn()
    state.month = query<DesignPointsMonth>(null, { error: { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: null }, reload })
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    expect(screen.getByText('Máy chủ báo lỗi')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reload).toHaveBeenCalled()
  })

  it('opens a designer in the side panel: the work counted, with the points per day and how it passed folded', async () => {
    state.detail = {
      days: [{ day: '2026-11-03', points: 2 }],
      tasks: [{ name: 'DT-0001', sku: 'MUG-ABC61', work_type: 'design', category: 'CAT-WRAP', category_name: 'Mug wrap', points: 2, day: '2026-11-03', rounds: 2, is_legacy: 0 }],
      requests: [{ name: 'DRQ-00001', design: 'TEE-CAT', category: 'CAT-TEE', category_name: 'Tee front', points: 1, day: '2026-11-04' }],
      quality: { first: 3, few: 1, many: 0 },
    }
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    await userEvent.click(screen.getAllByRole('row')[1]!)
    const panel = screen.getByRole('complementary', { name: 'Designer One' })
    const fold = (title: string) => within(panel).getByText(title).closest('details') as HTMLDetailsElement
    expect(fold('Điểm theo ngày').open).toBe(false)
    expect(fold('Điểm theo ngày').textContent).toContain('03/11/2026')
    const work = within(panel).getByRole('region', { name: 'Task thiết kế' })
    expect(within(work).getByRole('link', { name: 'MUG-ABC61' }).getAttribute('href')).toBe('/design/task/DT-0001')
    expect(work.textContent).not.toContain('TEE-CAT')
    const bound = within(panel).getByRole('region', { name: 'Yêu cầu theo đơn' })
    expect(within(bound).queryByRole('link')).toBeNull()
    expect(within(bound).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Mã thiết kế', 'Loại thiết kế', 'Điểm', 'Ngày xong'])
    expect(within(work).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['SKU', 'Loại thiết kế', 'Điểm', 'Ngày xong', 'Lần gửi'])
    expect(bound.textContent).toContain('TEE-CAT')
    expect(bound.textContent).toContain('Tee front')
    const quality = fold('Chất lượng duyệt')
    expect(quality.open).toBe(false)
    expect(quality.textContent).toContain('Duyệt lần đầu3')
    expect(quality.textContent).toContain('Duyệt 2-3 lần1')
    expect(within(panel).queryByText(/chưa có loại thiết kế/)).toBeNull()
    expect(new URLSearchParams(window.location.search).get('designer')).toBe(DESIGNER)
  })

  it('lists the requests with no design type once, above the table, for who the server sends them to', async () => {
    const { unmount } = renderPoints('/design/points?month=2026-11', LEAD)
    const title = screen.getByText('Yêu cầu theo đơn chưa có loại thiết kế (2)')
    await userEvent.click(title)
    const unscored = title.closest('details') as HTMLDetailsElement
    expect(within(unscored).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['TEE-CAT04/11/2026Designer One', 'MUG-DOG05/11/2026—'])
    expect(within(unscored).getByRole('link', { name: 'TEE-CAT' }).getAttribute('href')).toBe('/fulfillment/orders/SO-0001?design_request=DRQ-00002')
    expect(within(unscored).getByRole('link', { name: 'MUG-DOG' }).getAttribute('href')).toBe('/fulfillment/orders/SO%200002?design_request=DRQ-00003')
    unmount()
    const own = monthOf()
    delete own.unscored_requests
    delete own.unscored_rows
    state.month = query(own)
    renderPoints('/design/points?month=2026-11', LEAD)
    expect(screen.queryByText(/chưa có loại thiết kế/)).toBeNull()
  })

  it('lists the order-bound requests apart from the tasks, each list with its own points subtotal', async () => {
    state.detail = {
      days: [{ day: '2026-11-03', points: 6.5 }],
      tasks: [
        { name: 'DT-0001', sku: 'MUG-ABC61', work_type: 'design', category: 'CAT-WRAP', category_name: 'Mug wrap', points: 2, day: '2026-11-03', rounds: 1, is_legacy: 0 },
        { name: 'DT-0002', sku: 'MUG-ABC62', work_type: 'design', category: 'CAT-WRAP', category_name: 'Mug wrap', points: 3, day: '2026-11-03', rounds: 2, is_legacy: 0 },
      ],
      requests: [
        { name: 'DRQ-00001', design: 'TEE-CAT', category: 'CAT-TEE', category_name: 'Tee front', points: 1, day: '2026-11-04' },
        { name: 'DRQ-00004', design: 'TEE-DOG', category: 'CAT-TEE', category_name: 'Tee front', points: 0.5, day: '2026-11-05' },
      ],
      quality: { first: 1, few: 1, many: 0 },
    }
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    await userEvent.click(screen.getAllByRole('row')[1]!)
    const panel = screen.getByRole('complementary', { name: 'Designer One' })
    const tasks = within(panel).getByRole('region', { name: 'Task thiết kế' })
    expect(within(tasks).getAllByRole('link').map((link) => link.textContent)).toEqual(['MUG-ABC61', 'MUG-ABC62'])
    expect(within(tasks).getByText('Tổng điểm').parentElement?.textContent).toBe('Tổng điểm5')
    const bound = within(panel).getByRole('region', { name: 'Yêu cầu theo đơn' })
    expect(bound.textContent).toContain('TEE-CAT')
    expect(bound.textContent).toContain('TEE-DOG')
    expect(bound.textContent).not.toContain('MUG-ABC')
    expect(within(bound).getByText('Tổng điểm').parentElement?.textContent).toBe(`Tổng điểm${formatNumber(1.5)}`)
  })

  it('shows an empty line for a list with no rows', async () => {
    state.detail = {
      days: [{ day: '2026-11-03', points: 2 }],
      tasks: [{ name: 'DT-0001', sku: 'MUG-ABC61', work_type: 'design', category: 'CAT-WRAP', category_name: 'Mug wrap', points: 2, day: '2026-11-03', rounds: 1, is_legacy: 0 }],
      requests: [],
      quality: { first: 1, few: 0, many: 0 },
    }
    renderPoints(`/design/points?month=${MONTH}`, LEAD)
    await userEvent.click(screen.getAllByRole('row')[1]!)
    const panel = screen.getByRole('complementary', { name: 'Designer One' })
    expect(within(panel).getByRole('region', { name: 'Yêu cầu theo đơn' }).textContent).toBe('Yêu cầu theo đơn—')
    expect(within(within(panel).getByRole('region', { name: 'Task thiết kế' })).getByText('Tổng điểm').parentElement?.textContent).toBe('Tổng điểm2')
  })
})

const count = (name: string, day: string, extra = {}) => ({ name, sku: `SKU-${name}`, work_type: 'design', category: 'C', category_name: 'Vẽ mới', points: 2, day, rounds: 1, is_legacy: 0, ...extra })
const NOTHING: DesignerMonth = { days: [], tasks: [], requests: [], quality: { first: 0, few: 0, many: 0 } }

describe('the page of a designer', () => {
  const own = (row: Partial<DesignPointsRow> = {}, extra: Partial<DesignPointsMonth> = {}) => {
    const page = monthOf({ rows: [pointsRow(row)], can: { set_inputs: false, close: false, reopen: false, export: false }, ...extra })
    delete page.leader
    delete page.unscored_requests
    delete page.unscored_rows
    state.month = query(page)
  }
  const show = (month = MONTH) => renderPoints(`/design/points?month=${month}`, DESIGNER_KEYS, ['VET Designer'])

  it('shows their points against the month, their tier and bonus in words, and nobody else', () => {
    own({ points: 117.5, required_points: 161, tier: 'none', bonus_amount: 0 })
    state.detail = NOTHING
    show()
    const month = screen.getByRole('region', { name: 'Điểm của tháng' })
    expect(month.textContent).toContain('117,5 / 161 điểm tháng 11')
    expect(month.textContent).toContain('Thiếu 43,5 điểm so với điểm cần.')
    expect(month.textContent).toContain('Chưa tới bậc thưởng.')
    expect(within(month).getByRole('meter', { name: 'Điểm tháng 11' }).getAttribute('aria-valuetext')).toBe('117,5 trên 161 điểm')
    expect(screen.queryByRole('region', { name: 'Trưởng nhóm' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Xuất CSV' })).toBeNull()
    expect(screen.queryByRole('table', { name: /^Điểm thiết kế/ })).toBeNull()
  })

  it('says what a full month earned, and that it is closed', () => {
    own({ points: 193.2, required_points: 168, tier: 'tier1', bonus_amount: 1500000 }, { status: 'closed', closed_by: DESIGNER, closed_at: '2026-12-01 09:30:00' })
    state.detail = NOTHING
    show()
    const month = screen.getByRole('region', { name: 'Điểm của tháng' })
    expect(month.textContent).toContain('Đã đủ điểm tháng, dư 25,2 điểm.')
    expect(month.textContent).toContain('Bậc 1, thưởng 1.500.000 đ.')
    expect(screen.getByText(/^Đã chốt 01\/12/)).toBeTruthy()
  })

  it('draws no bar for a month that asks for nothing', () => {
    own({ required_points: 0, workdays: 0, points: 2 })
    state.detail = { ...NOTHING, days: [{ day: '2026-11-03', points: 2 }], tasks: [count('A', '2026-11-03')] }
    show()
    expect(screen.queryByRole('meter')).toBeNull()
    expect(screen.getByText('Tháng này không có mức điểm phải đạt.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
    expect(screen.queryByText(/điểm cần mỗi ngày công/)).toBeNull()
  })

  it('says what an empty month needs', () => {
    own({ points: 0, required_points: 161, workdays: 23 })
    state.detail = NOTHING
    show()
    expect(screen.getByText('Chưa có điểm nào trong tháng này')).toBeTruthy()
    expect(screen.getByText('Điểm vào ngày thiết kế xong. Tháng 11 cần 161 điểm cho 23 ngày công.')).toBeTruthy()
  })

  it('stacks a day from tasks and requests, whose parts make up the total of the server', () => {
    own()
    state.detail = {
      ...NOTHING,
      days: [{ day: '2026-11-03', points: 7.5 }, { day: '2026-11-04', points: 1 }],
      tasks: [count('A', '2026-11-03', { work_type: 'order', points: 0.5 }), count('B', '2026-11-03', { work_type: 'video', points: 4 }), count('C', '2026-11-03')],
      requests: [
        { name: 'Q1', design: 'TEE-CAT', category: 'C', category_name: 'Vẽ mới', points: 1, day: '2026-11-03' },
        { name: 'Q2', design: 'TEE-DOG', category: 'C', category_name: 'Vẽ mới', points: 1, day: '2026-11-04' },
      ],
    }
    show()
    const table = screen.getByRole('table', { name: 'Điểm từng ngày' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Ngày', 'Trả đơn', 'Mẫu store, công ty', 'Video', 'Yêu cầu theo đơn', 'Điểm đạt', 'Điểm cần'])
    for (const [, ...cells] of within(table).getAllByRole('row').slice(1).map((row) => [...row.children].map((cell) => Number(cell.textContent?.replace(',', '.'))))) {
      expect(cells.slice(0, 4).reduce((sum, value) => sum + value, 0)).toBe(cells[4])
    }
    expect(screen.getByRole('region', { name: 'Điểm đến từ đâu' }).textContent).toContain('Vẽ mới8,5')
  })

  it('opens a day, with the pictures of its tasks, and goes back to the month', async () => {
    own()
    state.detail = { ...NOTHING, days: [{ day: '2026-11-03', points: 2 }, { day: '2026-11-04', points: 3 }], tasks: [count('A', '2026-11-03'), count('B', '2026-11-04', { points: 3 })], requests: [], quality: { first: 1, few: 1, many: 0 } }
    state.rows = [row({ name: 'A', theme: 'Mèo đeo nơ', status: 'done', done_day: '2026-11-03', points: 2 })]
    show()
    expect(within(screen.getByRole('region', { name: 'Mới xong gần đây' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('SKU-B'),
      expect.stringContaining('Mèo đeo nơ'),
    ])
    expect(screen.getByText('1 trong 2 task xong ngay lần gửi đầu')).toBeTruthy()
    const day = screen.getByRole('button', { name: 'Ngày 03/11, 1 thiết kế, 2 điểm' })
    await userEvent.click(day)
    expect(day.getAttribute('aria-pressed')).toBe('true')
    expect(state.filters.at(-1)).toEqual({ designer: DESIGNER, status: 'done', done_from: '2026-11-03', done_to: '2026-11-03' })
    const picked = screen.getByRole('region', { name: 'Ngày 03/11' })
    expect(within(picked).getAllByRole('listitem')).toHaveLength(1)
    expect(within(picked).getByRole('link', { name: 'Mèo đeo nơ' }).getAttribute('href')).toBe('/design/task/A')
    await userEvent.click(within(picked).getByRole('button', { name: 'Xem cả tháng' }))
    expect(screen.getByRole('region', { name: 'Mới xong gần đây' })).toBeTruthy()
  })

  it('keeps the two lists the month is counted from', () => {
    own()
    state.detail = { ...NOTHING, days: [{ day: '2026-11-03', points: 2 }], tasks: [count('A', '2026-11-03')] }
    show()
    expect(screen.getByRole('region', { name: 'Task thiết kế', hidden: true }).textContent).toContain('SKU-A')
    expect(screen.getByRole('region', { name: 'Yêu cầu theo đơn', hidden: true })).toBeTruthy()
  })
})

describe('paceWords', () => {
  const now = new Date('2026-12-24T03:00:00Z')
  const words = (points: number) => {
    const row = pointsRow({ points, required_points: 175, workdays: 25 })
    return paceWords(row, paceOf('2026-12', row, now))
  }
  it('says how far ahead, or what each day left still needs', () => {
    expect(daysOf('2026-12')).toHaveLength(31)
    expect(words(141.5)).toBe('Đang nhanh hơn nhịp cần 12 điểm. Còn 33,5 điểm cho 6,5 ngày công, tính cả hôm nay.')
    expect(words(129.5)).toBe('Đang đúng nhịp cần. Còn 45,5 điểm cho 6,5 ngày công, tính cả hôm nay.')
    expect(words(117.5)).toBe('Cần thêm 8,85 điểm mỗi ngày công còn lại. Còn 57,5 điểm cho 6,5 ngày công, tính cả hôm nay.')
    expect(words(175)).toBe('Đã đủ điểm tháng.')
  })
})
