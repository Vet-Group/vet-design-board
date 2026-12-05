// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@/layout/session-context'
import type { Query } from '@/lib/frappe'
import { todayInVietnam } from '@/lib/format'
import { bootOf, bootState } from '@/test-support/boot-support'
import { DESIGNER, OTHER_DESIGNER, options } from '@/test-support/design-board-fixtures'
import { settleThenCleanup } from '@/test-support/nuqs-support'
import { mockViewport, query } from '@/test-support/screen-support'
import type { DesignOverview as Overview, DesignOverviewCell, DesignOverviewQuery } from '@/types/design-board'
import { DesignOverview } from './overview'

const state: { overview: Query<Overview>; asked: DesignOverviewQuery[] } = { overview: query<Overview>(null), asked: [] }

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('@/lib/frappe', async (original) => (await import('@/test-support/boot-support')).withBoot(await original<typeof import('@/lib/frappe')>()))
vi.mock('@/lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/design-board-api')>()),
  useDesignBoardOptions: () => query(options()),
  useDesignOverview: (params: DesignOverviewQuery) => {
    state.asked.push(params)
    return state.overview
  },
}))

const ZERO = { todo: 0, in_progress: 0, submitted: 0, returned: 0, paused: 0, done: 0, overdue: 0 }
const cell = (extra: Partial<DesignOverviewCell>): DesignOverviewCell => ({ designer: DESIGNER, designer_name: 'Designer One', design_store: 'E2EDS', ...ZERO, ...extra })
const CELLS = [
  cell({ todo: 2, in_progress: 1, done: 3, overdue: 1 }),
  cell({ designer: OTHER_DESIGNER, designer_name: 'Designer Two', design_store: 'E2EOLD', todo: 1 }),
  cell({ designer: null, designer_name: null, todo: 4 }),
]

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
  state.overview = query({ month: '2026-12', cells: CELLS })
  state.asked = []
})
afterEach(settleThenCleanup)

describe('DesignOverview', () => {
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
    expect(within(one).getAllByRole('link')[0]?.getAttribute('href')).toBe(`/design/board?view=list&status=todo&store=E2EDS&designer=${encodeURIComponent(DESIGNER)}`)
    expect(within(one).getByRole('link', { name: '2 task chờ làm, Designer One, Demo design store' })).toBeTruthy()
    expect(within(table).getByRole('link', { name: '7 task chờ làm, mọi designer, mọi store' })).toBeTruthy()
    // The tasks nobody holds have no filter of their own on the board: their counts open nothing.
    expect(within(rowNamed('Chưa giao')).queryAllByRole('link')).toEqual([])
    const total = rowNamed('Tổng')
    expect(within(total).getAllByRole('cell').map((td) => td.textContent)).toEqual(['6', '1', '7'])
    expect(within(total).getAllByRole('link').at(-1)?.getAttribute('href')).toBe('/design/board?view=list&status=todo')
    expect(screen.getByRole('button', { name: 'Chờ làm 7' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Quá hạn 1' })).toBeTruthy()
  })

  it('keeps the filters and the status counted in the address and asks the server again', async () => {
    renderOverview('/design/overview?month=2026-11')
    expect(screen.getByRole('button', { name: 'Xong 11/2026 3' })).toBeTruthy()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Loại việc' }), 'video')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Store' }), 'E2EDS')
    await userEvent.click(screen.getByRole('button', { name: 'Lịch sử Lark' }))
    fireEvent.change(screen.getByLabelText('Tháng tính task xong'), { target: { value: '2026-10' } })
    await userEvent.click(screen.getByRole('button', { name: 'Quá hạn 1' }))
    await waitFor(() => expect(Object.fromEntries(search())).toEqual({ month: '2026-10', type: 'video', store: 'E2EDS', legacy: '1', count: 'overdue' }))
    expect(state.asked.at(-1)).toEqual({ month: '2026-10', work_type: 'video', design_store: 'E2EDS', legacy: 1 })
    const table = screen.getByRole('table', { name: 'Quá hạn theo designer và store' })
    expect(within(rowNamed('Designer One')).getAllByRole('link')[0]?.getAttribute('href')).toBe(
      `/design/board?view=list&due=overdue&store=E2EDS&designer=${encodeURIComponent(DESIGNER)}&type=video&legacy=1`,
    )
    expect(within(table).getAllByRole('link').at(-1)?.getAttribute('href')).toBe('/design/board?view=list&due=overdue&store=E2EDS&type=video&legacy=1')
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
    await userEvent.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }))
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
})
