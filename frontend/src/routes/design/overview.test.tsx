// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, type Query, todayInVietnam } from '@vet/ui'
import { bootOf, bootState, settleThenCleanup, mockViewport, query } from '@vet/ui/test-support'
import { choose } from '../../test-support/combobox'
import { DESIGNER, OTHER_DESIGNER, leadStats, options } from '../../test-support/design-board-fixtures'
import { pickMonth } from '../../test-support/pickers'
import type { DesignOverview as Overview, DesignOverviewCell, DesignOverviewQuery, DesignerStats, DesignerStatsRow, LeadStats, LeadStatsQuery } from '../../types/design-board'
import { DesignOverview } from './overview'

const state: { overview: Query<Overview>; asked: DesignOverviewQuery[]; askedOverview: boolean[]; stats: Query<DesignerStats>; askedStats: { params: DesignOverviewQuery; enabled: boolean }[]; lead: Query<LeadStats>; askedLead: { params: LeadStatsQuery; enabled: boolean }[] } = {
  overview: query<Overview>(null),
  asked: [],
  askedOverview: [],
  stats: query<DesignerStats>(null),
  askedStats: [],
  lead: query<LeadStats>(null),
  askedLead: [],
}

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignBoardOptions: () => query(options()),
  useDesignOverview: (params: DesignOverviewQuery, enabled = true) => {
    state.asked.push(params)
    state.askedOverview.push(enabled)
    return state.overview
  },
  useDesignerStats: (params: DesignOverviewQuery, enabled: boolean) => {
    state.askedStats.push({ params, enabled })
    return state.stats
  },
  useDesignLeadStats: (params: LeadStatsQuery, enabled: boolean) => {
    state.askedLead.push({ params, enabled })
    return state.lead
  },
}))

const ZERO = { todo: 0, in_progress: 0, submitted: 0, returned: 0, paused: 0, done: 0, overdue: 0 }
const cell = (extra: Partial<DesignOverviewCell>): DesignOverviewCell => ({ designer: DESIGNER, designer_name: 'Designer One', design_store: 'E2EDS', ...ZERO, ...extra })
const CELLS = [
  cell({ todo: 2, in_progress: 1, done: 3, overdue: 1 }),
  cell({ designer: OTHER_DESIGNER, designer_name: 'Designer Two', design_store: 'E2EOLD', todo: 1 }),
  cell({ designer: null, designer_name: null, todo: 4 }),
]

const stat = (extra: Partial<DesignerStatsRow>): DesignerStatsRow => ({
  designer: DESIGNER,
  designer_name: 'Designer One',
  done: 0,
  with_deadline: 0,
  on_time: 0,
  on_time_rate: null,
  avg_revisions: null,
  avg_lead_days: null,
  ...extra,
})
// One designer with every metric, one with no deadline on any task and no claim time, one with a name nobody gave.
const STATS = [
  stat({ done: 3, with_deadline: 2, on_time: 1, on_time_rate: 0.5, avg_revisions: 1, avg_lead_days: 1.9 }),
  stat({ designer: OTHER_DESIGNER, designer_name: 'Designer Two', done: 5, avg_revisions: 0.33 }),
  stat({ designer: 'third@example.test', designer_name: null, done: 1, with_deadline: 1, on_time: 1, on_time_rate: 1, avg_lead_days: 3 }),
]
const LEAD = ['design.board.read', 'design.points.read']

function renderOverview(url: string, features: string[] = ['design.board.read']) {
  bootState.boot = bootOf(['VET Seller'], { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'seller@example.test', full_name: 'Seller', roles: ['VET Seller'] }}>
          <Routes>
            <Route path="/design/overview" element={<DesignOverview />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}

const search = () => new URLSearchParams(window.location.search)
const rowNamed = (name: string) => screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement

beforeEach(() => {
  mockViewport(1440)
  bootState.offline = false
  state.overview = query({ month: '2026-12', cells: CELLS })
  state.asked = []
  state.askedOverview = []
  state.stats = query({ month: '2026-11', rows: STATS })
  state.askedStats = []
  state.lead = query(leadStats())
  state.askedLead = []
})
afterEach(settleThenCleanup)

describe('DesignOverview', () => {
  it('says there is no network when the boot cannot load offline', () => {
    bootState.offline = true
    renderOverview('/design/overview')
    expect(screen.getByText('Không có mạng')).toBeTruthy()
  })

  it('shows the not-found page to a person who does not read the board', () => {
    renderOverview('/design/overview', [])
    expect(screen.queryByRole('heading', { name: 'Tổng quan thiết kế' })).toBeNull()
    expect(state.asked).toEqual([])
  })

  it('counts each designer by store with the totals of rows and columns, and opens the board list from a count', () => {
    renderOverview('/design/overview')
    expect(state.asked.at(-1)).toEqual({ month: todayInVietnam().slice(0, 7) })
    const table = screen.getByRole('table', { name: 'Chờ làm theo designer và store' })
    expect(within(table).getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Designer', 'Demo design store', 'Old Lark store', 'Tổng'])
    expect(within(table).getAllByRole('rowheader').map((head) => head.textContent)).toEqual(['Designer One', 'Designer Two', 'Chưa giao', 'Tổng'])
    const one = rowNamed('Designer One')
    expect(within(one).getAllByRole('cell').map((td) => td.textContent)).toEqual(['2', '0', '2'])
    expect(within(one).getAllByRole('link')[0]?.getAttribute('href')).toBe(`/design/board?view=list&status=todo&store=E2EDS&designer=${encodeURIComponent(DESIGNER)}&legacy=0`)
    expect(within(one).getByRole('link', { name: '2 task chờ làm, Designer One, Demo design store' })).toBeTruthy()
    expect(within(table).getByRole('link', { name: '7 task chờ làm, mọi designer, mọi store' })).toBeTruthy()
    // The tasks nobody holds open the board on its unassigned filter.
    expect(within(rowNamed('Chưa giao')).getAllByRole('link').at(-1)?.getAttribute('href')).toBe('/design/board?view=list&status=todo&unassigned=1&legacy=0')
    const total = rowNamed('Tổng')
    expect(within(total).getAllByRole('cell').map((td) => td.textContent)).toEqual(['6', '1', '7'])
    expect(within(total).getAllByRole('link').at(-1)?.getAttribute('href')).toBe('/design/board?view=list&status=todo&legacy=0')
    expect(screen.getByRole('button', { name: 'Chờ làm 7' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Quá hạn 1' })).toBeTruthy()
  })

  it('counts under "Cần sửa" the done tasks with a fix asked too, as the list its link opens does', async () => {
    state.overview = query({
      month: '2026-12',
      cells: [cell({ returned: 2, fixing: 1, done: 5 }), cell({ designer: OTHER_DESIGNER, designer_name: 'Designer Two', design_store: 'E2EOLD', fixing: 1, done: 1 })],
    })
    renderOverview('/design/overview?count=returned')
    const cells = (name: string) => within(rowNamed(name)).getAllByRole('cell').map((td) => td.textContent)
    expect(cells('Designer One')).toEqual(['3', '0', '3'])
    // A fix is all this person has: the count still opens.
    expect(cells('Designer Two')).toEqual(['0', '1', '1'])
    expect(within(rowNamed('Designer Two')).getAllByRole('link')[0]?.getAttribute('href')).toBe(`/design/board?view=list&status=returned&store=E2EOLD&designer=${encodeURIComponent(OTHER_DESIGNER)}&legacy=0`)
    expect(cells('Tổng')).toEqual(['3', '1', '4'])
    expect(screen.getByRole('button', { name: 'Cần sửa 4' })).toBeTruthy()
    // The done ones of the month stay as they are.
    expect(screen.getByRole('button', { name: /^Xong .* 6$/ })).toBeTruthy()
  })

  it('heads the tasks of no store, and opens a store cell of the unassigned row on the unassigned filter', () => {
    state.overview = query({ month: '2026-12', cells: [...CELLS, cell({ designer: null, designer_name: null, design_store: '', todo: 2 })] })
    renderOverview('/design/overview')
    const table = screen.getByRole('table', { name: 'Chờ làm theo designer và store' })
    expect(within(table).getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Designer', 'Demo design store', 'Không có store', 'Old Lark store', 'Tổng'])
    const nobody = rowNamed('Chưa giao')
    expect(within(nobody).getByRole('link', { name: '4 task chờ làm, Chưa giao, Demo design store' }).getAttribute('href')).toBe('/design/board?view=list&status=todo&store=E2EDS&unassigned=1&legacy=0')
    // The board has no filter for the tasks of no store: that cell is a plain number.
    expect(within(nobody).queryByRole('link', { name: '2 task chờ làm, Chưa giao, Không có store' })).toBeNull()
  })

  it('sums the column of no store in the footer whether the server sends an empty or a missing store', () => {
    const none = null as unknown as string
    state.overview = query({ month: '2026-12', cells: [cell({ design_store: none, todo: 3 }), cell({ designer: null, designer_name: null, design_store: none, todo: 2 })] })
    renderOverview('/design/overview')
    expect(within(rowNamed('Tổng')).getAllByRole('cell').map((td) => td.textContent)).toEqual(['5', '5'])
  })

  it('keeps the filters and the status counted in the address and asks the server again', async () => {
    renderOverview('/design/overview?month=2026-11')
    expect(screen.getByRole('button', { name: 'Xong 11/2026 3' })).toBeTruthy()
    await choose(null, 'Loại việc', 'Video')
    await choose(null, 'Store', 'Demo design store')
    await choose(null, 'Nguồn', 'Lịch sử Lark')
    await pickMonth('Tháng tính task xong', '2026-10')
    await userEvent.click(screen.getByRole('button', { name: 'Quá hạn 1' }))
    await waitFor(() => expect(Object.fromEntries(search())).toEqual({ month: '2026-10', type: 'video', store: 'E2EDS', legacy: '1', count: 'overdue' }))
    expect(state.asked.at(-1)).toEqual({ month: '2026-10', work_type: 'video', design_store: 'E2EDS', legacy: 1 })
    const table = screen.getByRole('table', { name: 'Quá hạn theo designer và store' })
    expect(within(rowNamed('Designer One')).getAllByRole('link')[0]?.getAttribute('href')).toBe(
      `/design/board?view=list&due=overdue&store=E2EDS&designer=${encodeURIComponent(DESIGNER)}&type=video&legacy=1`,
    )
    expect(within(table).getAllByRole('link').at(-1)?.getAttribute('href')).toBe('/design/board?view=list&due=overdue&store=E2EDS&type=video&legacy=1')
  })

  it('counts both sources on "Mọi nguồn", and its links open the board on both', async () => {
    renderOverview('/design/overview')
    await choose(null, 'Nguồn', 'Mọi nguồn')
    await waitFor(() => expect(state.asked.at(-1)).toEqual({ month: expect.any(String), legacy: 'all' }))
    expect(within(rowNamed('Designer One')).getAllByRole('link')[0]?.getAttribute('href')).toBe(
      `/design/board?view=list&status=todo&store=E2EDS&designer=${encodeURIComponent(DESIGNER)}`,
    )
  })

  it('shows the done counts of the month without a link, since the board lists the done tasks of every month', () => {
    renderOverview('/design/overview?count=done')
    const table = screen.getByRole('table', { name: /^Xong .* theo designer và store$/ })
    expect(within(rowNamed('Designer One')).getAllByRole('cell').map((td) => td.textContent)).toEqual(['3', '0', '3'])
    expect(within(table).queryAllByRole('link')).toEqual([])
  })

  it('says when nothing matches and clears the filters', async () => {
    state.overview = query({ month: '2026-12', cells: [] })
    renderOverview('/design/overview?type=video&legacy=1')
    expect(screen.getByText('Không có task nào khớp bộ lọc.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(search().toString()).toBe(''))
  })

  it('shows a loading state, then offers to try again after an error', async () => {
    state.overview = query<Overview>(null, { loading: true })
    const view = renderOverview('/design/overview')
    expect(screen.getByRole('status', { name: 'Đang tải' })).toBeTruthy()
    view.unmount()
    const reload = vi.fn()
    state.overview = query<Overview>(null, { error: { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: null }, reload })
    renderOverview('/design/overview')
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reload).toHaveBeenCalled()
  })

  describe('performance of the designers', () => {
    const names = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((head) => head.textContent)

    it('offers it only to a person with the points right, and asks nothing for anyone else', () => {
      renderOverview('/design/overview?tab=performance')
      expect(screen.queryByRole('group', { name: 'Chế độ xem' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Hiệu suất designer' })).toBeNull()
      expect(screen.getByRole('table', { name: 'Chờ làm theo designer và store' })).toBeTruthy()
      expect(state.askedStats.every((call) => !call.enabled)).toBe(true)
    })

    it('keeps the view and the month in the address and asks the server for that month', async () => {
      renderOverview('/design/overview?month=2026-11', LEAD)
      expect(state.askedStats.every((call) => !call.enabled)).toBe(true)
      await userEvent.click(screen.getByRole('button', { name: 'Hiệu suất designer' }))
      await waitFor(() => expect(search().get('tab')).toBe('performance'))
      expect(state.askedStats.at(-1)).toEqual({ params: { month: '2026-11' }, enabled: true })
      expect(screen.getByRole('button', { name: 'Hiệu suất designer' }).getAttribute('aria-pressed')).toBe('true')
      // The status buttons belong to the counts only.
      expect(screen.queryByRole('group', { name: 'Đếm theo' })).toBeNull()
      await pickMonth('Tháng tính task xong', '2026-10')
      await waitFor(() => expect(Object.fromEntries(search())).toEqual({ month: '2026-10', tab: 'performance' }))
      expect(state.askedStats.at(-1)).toEqual({ params: { month: '2026-10' }, enabled: true })
      await userEvent.click(screen.getByRole('button', { name: 'Số task' }))
      await waitFor(() => expect(search().has('tab')).toBe(false))
      expect(screen.getByRole('table', { name: 'Chờ làm theo designer và store' })).toBeTruthy()
    })

    it('shows each designer with the metrics, and a dash where the tasks cannot give one', async () => {
      renderOverview('/design/overview?month=2026-11&tab=performance', LEAD)
      const table = screen.getByRole('table', { name: 'Hiệu suất designer 11/2026' })
      const heads = () => within(table).getAllByRole('columnheader').map((head) => head.textContent)
      // The returns are a detail: a column on request, and the sort by it goes with it.
      expect(heads()).toEqual(['Designer', 'Task xong', 'Đúng hạn', 'Ngày làm TB'])
      await userEvent.click(screen.getByRole('button', { name: 'Chi tiết vòng sửa' }))
      expect(heads()).toEqual(['Designer', 'Task xong', 'Đúng hạn', 'Vòng sửa TB', 'Ngày làm TB'])
      const cells = (name: string) => within(screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement).getAllByRole('cell').map((td) => td.textContent)
      expect(cells('Designer One')).toEqual(['3', '50% (1/2)', '1', '1,9'])
      expect(cells('Designer Two')).toEqual(['5', '—Chưa có dữ liệu', '0,33', '—Chưa có dữ liệu'])
      // A person with no name is told by the key the server gave.
      expect(cells('third@example.test')).toEqual(['1', '100% (1/1)', '—Chưa có dữ liệu', '3,0'])
      await userEvent.click(screen.getByRole('button', { name: 'Vòng sửa TB' }))
      expect(names()).toEqual(['Designer One', 'Designer Two', 'third@example.test'])
      await userEvent.click(screen.getByRole('button', { name: 'Chi tiết vòng sửa' }))
      expect(heads()).toEqual(['Designer', 'Task xong', 'Đúng hạn', 'Ngày làm TB'])
      expect(screen.getByRole('columnheader', { name: 'Task xong' }).getAttribute('aria-sort')).toBe('descending')
    })

    it('sorts by a column, again to reverse it, and keeps a designer with no value last', async () => {
      renderOverview('/design/overview?month=2026-11&tab=performance', LEAD)
      expect(names()).toEqual(['Designer Two', 'Designer One', 'third@example.test'])
      expect(screen.getByRole('columnheader', { name: 'Task xong' }).getAttribute('aria-sort')).toBe('descending')
      await userEvent.click(screen.getByRole('button', { name: 'Đúng hạn' }))
      expect(names()).toEqual(['third@example.test', 'Designer One', 'Designer Two'])
      expect(screen.getByRole('columnheader', { name: 'Đúng hạn' }).getAttribute('aria-sort')).toBe('descending')
      expect(screen.getByRole('columnheader', { name: 'Task xong' }).getAttribute('aria-sort')).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Đúng hạn' }))
      expect(names()).toEqual(['Designer One', 'third@example.test', 'Designer Two'])
      await userEvent.click(screen.getByRole('button', { name: 'Designer' }))
      expect(names()).toEqual(['Designer One', 'Designer Two', 'third@example.test'])
      expect(screen.getByRole('columnheader', { name: 'Designer' }).getAttribute('aria-sort')).toBe('ascending')
    })

    it('reverses the order of the designer column when it is clicked again', async () => {
      renderOverview('/design/overview?month=2026-11&tab=performance', LEAD)
      await userEvent.click(screen.getByRole('button', { name: 'Designer' }))
      expect(names()).toEqual(['Designer One', 'Designer Two', 'third@example.test'])
      await userEvent.click(screen.getByRole('button', { name: 'Designer' }))
      expect(names()).toEqual(['third@example.test', 'Designer Two', 'Designer One'])
      expect(screen.getByRole('columnheader', { name: 'Designer' }).getAttribute('aria-sort')).toBe('descending')
    })

    it('says when nobody finished a task and clears the filters', async () => {
      state.stats = query({ month: '2026-11', rows: [] })
      renderOverview('/design/overview?tab=performance&type=video', LEAD)
      expect(screen.getByText('Không có task nào xong trong tháng này theo bộ lọc.')).toBeTruthy()
      expect(screen.queryByRole('table')).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
      await waitFor(() => expect(search().toString()).toBe('tab=performance'))
    })

    it('gives HR, who reads the points without the board, only this view and never asks for the counts or the stores', () => {
      state.overview = query<Overview>(null)
      renderOverview('/design/overview?month=2026-11', ['design.points.read'])
      expect(screen.getByRole('heading', { name: 'Tổng quan thiết kế' })).toBeTruthy()
      expect(screen.getByRole('table', { name: 'Hiệu suất designer 11/2026' })).toBeTruthy()
      expect(state.askedOverview.every((enabled) => !enabled)).toBe(true)
      expect(state.askedStats.at(-1)).toEqual({ params: { month: '2026-11' }, enabled: true })
      // The view is a choice between the performance and the figures; the counts are the board's.
      expect(within(screen.getByRole('group', { name: 'Chế độ xem' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Hiệu suất designer', 'Chỉ số'])
      expect(screen.queryByRole('group', { name: 'Đếm theo' })).toBeNull()
      expect(screen.queryByRole('combobox', { name: 'Store' })).toBeNull()
      // The month and the work type still narrow it.
      expect(screen.getByLabelText('Tháng tính task xong')).toBeTruthy()
      expect(screen.getByRole('combobox', { name: 'Loại việc' })).toBeTruthy()
    })

    it('lets HR open the figures too, which then ask for no counts of the board', async () => {
      state.overview = query<Overview>(null)
      renderOverview('/design/overview?month=2026-11', ['design.points.read'])
      await userEvent.click(screen.getByRole('button', { name: 'Chỉ số' }))
      await waitFor(() => expect(search().get('tab')).toBe('lead'))
      expect(state.askedLead.at(-1)).toEqual({ params: { month: '2026-11' }, enabled: true })
      expect(state.askedOverview.every((enabled) => !enabled)).toBe(true)
      expect(screen.queryByRole('button', { name: /^Xem tải/ })).toBeNull()
      expect(screen.getByText('4 task chờ duyệt')).toBeTruthy()
      // The board is not for this person: nothing here links to it.
      expect(screen.queryAllByRole('link')).toEqual([])
    })

    it('shows a person who reads neither the board nor the points the not-found page', () => {
      renderOverview('/design/overview', ['design.catalog.manage'])
      expect(screen.queryByRole('heading', { name: 'Tổng quan thiết kế' })).toBeNull()
      expect(state.askedStats).toEqual([])
    })
  })

  describe('the Creative Lead figures', () => {
    it('is a view only for a person with the points right, and asks nothing for anyone else', () => {
      renderOverview('/design/overview?tab=lead')
      expect(screen.queryByRole('button', { name: 'Chỉ số' })).toBeNull()
      // The address cannot open it either: the counts show, and no figure is asked.
      expect(screen.getByRole('table', { name: 'Chờ làm theo designer và store' })).toBeTruthy()
      expect(state.askedLead.every((call) => !call.enabled)).toBe(true)
    })

    it('asks nothing while the counts or the performance show', async () => {
      renderOverview('/design/overview', LEAD)
      expect(state.askedLead.every((call) => !call.enabled)).toBe(true)
      await userEvent.click(screen.getByRole('button', { name: 'Hiệu suất designer' }))
      await waitFor(() => expect(search().get('tab')).toBe('performance'))
      expect(state.askedLead.every((call) => !call.enabled)).toBe(true)
    })

    it('opens from its button with the month and filters in the address and no source, and leads to the counts of the late tasks', async () => {
      renderOverview('/design/overview?month=2026-11&type=design&legacy=1', LEAD)
      expect(screen.getByRole('combobox', { name: 'Nguồn' })).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Chỉ số' }))
      await waitFor(() => expect(search().get('tab')).toBe('lead'))
      expect(screen.getByRole('button', { name: 'Chỉ số' }).getAttribute('aria-pressed')).toBe('true')
      expect(state.askedLead.at(-1)).toEqual({ params: { month: '2026-11', work_type: 'design' }, enabled: true })
      // The figures read the board's own tasks: the source is not a choice, and the counts are not read.
      expect(screen.queryByRole('combobox', { name: 'Nguồn' })).toBeNull()
      // The month input is named for the figures, which are not "the month done tasks count in".
      expect(screen.getByLabelText('Tháng')).toBeTruthy()
      expect(state.askedOverview.at(-1)).toBe(false)
      expect(state.askedStats.every((call) => !call.enabled)).toBe(true)
      expect(screen.queryByRole('group', { name: 'Đếm theo' })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Xem tải và task quá hạn theo designer' }))
      // The board's own tasks, as the figures count.
      await waitFor(() => expect(Object.fromEntries(search())).toEqual({ month: '2026-11', type: 'design', count: 'overdue' }))
      expect(screen.getByRole('table', { name: 'Quá hạn theo designer và store' })).toBeTruthy()
      expect(state.askedOverview.at(-1)).toBe(true)
    })

    it('opens the board lists on its own tasks under the filters, and clears them from an empty block', async () => {
      state.lead = query(leadStats({ review: { decided: 0, avg_hours: null, buckets: { le4h: 0, h4_24: 0, over24h: 0 } } }))
      renderOverview('/design/overview?tab=lead&type=video&store=E2EDS&legacy=1', LEAD)
      expect(within(screen.getByText(/^Chờ duyệt lâu nhất · bây giờ$/).parentElement as HTMLElement).getByRole('link', { name: /^Chờ duyệt lâu nhất: / }).getAttribute('href')).toBe(
        '/design/board?view=list&status=submitted&legacy=0&store=E2EDS&type=video',
      )
      expect(screen.getAllByText('Chưa có vòng nào được duyệt hay trả lại trong tháng này theo bộ lọc.')).toHaveLength(1)
      await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
      await waitFor(() => expect(Object.fromEntries(search())).toEqual({ tab: 'lead', legacy: '1' }))
    })
  })

  describe('by screen of the board', () => {
    it('offers every screen under the names of the sidebar and keeps the choice in the address', async () => {
      renderOverview('/design/overview?type=video', LEAD)
      await userEvent.click(screen.getByRole('combobox', { name: 'Màn' }))
      expect(within(await screen.findByRole('listbox')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Tất cả', 'Mẫu thiết kế store', 'Video', 'Trả đơn khách', 'Thiết kế công ty'])
      await userEvent.keyboard('{Escape}')
      await choose(null, 'Màn', 'Trả đơn khách')
      // A screen has decided the work type: the picker goes, and so does what the address said of it.
      await waitFor(() => expect(Object.fromEntries(search())).toEqual({ scope: 'order' }))
      expect(screen.queryByRole('combobox', { name: 'Loại việc' })).toBeNull()
      expect(state.asked.at(-1)).toEqual({ month: todayInVietnam().slice(0, 7), scope: 'order' })
      await choose(null, 'Màn', 'Tất cả')
      await waitFor(() => expect(search().has('scope')).toBe(false))
      expect(screen.getByRole('combobox', { name: 'Loại việc' })).toBeTruthy()
    })

    it('asks the counts, the performance and the figures of the Lead for the screen', async () => {
      renderOverview('/design/overview?scope=video&month=2026-11', LEAD)
      expect(state.asked.at(-1)).toEqual({ month: '2026-11', scope: 'video' })
      await userEvent.click(screen.getByRole('button', { name: 'Hiệu suất designer' }))
      await waitFor(() => expect(state.askedStats.at(-1)).toEqual({ params: { month: '2026-11', scope: 'video' }, enabled: true }))
      await userEvent.click(screen.getByRole('button', { name: 'Chỉ số' }))
      await waitFor(() => expect(state.askedLead.at(-1)).toEqual({ params: { month: '2026-11', scope: 'video' }, enabled: true }))
      expect(screen.getByRole('combobox', { name: 'Màn' }).textContent).toContain('Video')
    })

    it('does not ask for a work type beside a screen', () => {
      renderOverview('/design/overview?scope=templates&type=video&month=2026-11', LEAD)
      expect(state.asked.at(-1)).toEqual({ month: '2026-11', scope: 'templates' })
    })

    it('opens the list of that screen from a count, and from the figures of the Lead', async () => {
      renderOverview('/design/overview?scope=order&store=E2EDS&type=video', LEAD)
      expect(within(rowNamed('Designer One')).getAllByRole('link')[0]?.getAttribute('href')).toBe(`/design/board?view=list&kind=order&status=todo&store=E2EDS&designer=${encodeURIComponent(DESIGNER)}&legacy=0`)
      expect(within(rowNamed('Tổng')).getAllByRole('link').at(-1)?.getAttribute('href')).toBe('/design/board?view=list&kind=order&status=todo&store=E2EDS&legacy=0')
      await userEvent.click(screen.getByRole('button', { name: 'Chỉ số' }))
      const waiting = await screen.findByText(/^Chờ duyệt lâu nhất · bây giờ$/)
      expect(within(waiting.parentElement as HTMLElement).getByRole('link', { name: /^Chờ duyệt lâu nhất: / }).getAttribute('href')).toBe('/design/board?view=list&kind=order&status=submitted&legacy=0&store=E2EDS')
    })

    it.each(['templates', 'video', 'internal'])('opens the list of the kind %s on its counts', (scope) => {
      renderOverview(`/design/overview?scope=${scope}`)
      expect(within(rowNamed('Tổng')).getAllByRole('link').at(-1)?.getAttribute('href')).toBe(`/design/board?view=list&kind=${scope}&status=todo&legacy=0`)
    })

    it('clears the screen with the other filters of an empty answer', async () => {
      state.overview = query({ month: '2026-12', cells: [] })
      renderOverview('/design/overview?scope=video')
      await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
      await waitFor(() => expect(search().toString()).toBe(''))
    })

    it('is not offered to a person who does not read the board', () => {
      renderOverview('/design/overview?month=2026-11&scope=video', ['design.points.read'])
      expect(screen.queryByRole('combobox', { name: 'Màn' })).toBeNull()
      // A screen in the address is not a hidden filter for them: nothing asked carries it, and the work type stays.
      expect(state.askedStats.at(-1)).toEqual({ params: { month: '2026-11' }, enabled: true })
      expect(screen.getByRole('combobox', { name: 'Loại việc' })).toBeTruthy()
    })
  })
})
