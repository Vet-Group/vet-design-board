// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { bootOf, bootState, mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { DESIGNER, options, OTHER_DESIGNER, row } from '../../test-support/design-board-fixtures'
import type { ListContext } from '../../lib/list-context'
import type { DesignBoardFilters, DesignOverviewCell, DesignTaskRow } from '../../types/design-board'
import { DesignTeam } from './team'
import { teamLoad } from './team-load'

const reload = { overview: vi.fn(), rows: vi.fn() }
const calls = { assign: vi.fn(), priority: vi.fn(), comment: vi.fn() }
const state: { cells: DesignOverviewCell[]; free: DesignTaskRow[]; total: number | null; held: DesignTaskRow[]; heldTotal: number | null; asked: { filters: DesignBoardFilters; page: number; sort: string }[]; overview: unknown[]; points: boolean[] } = {
  cells: [],
  free: [],
  total: null,
  held: [],
  heldTotal: null,
  asked: [],
  overview: [],
  points: [],
}

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
vi.mock('../../lib/design-points-api', async (original) => ({
  ...(await original<object>()),
  useDesignPointsMonth: (_month: string, enabled: boolean) => {
    state.points.push(enabled)
    return query(enabled ? { rows: [{ designer: DESIGNER, points: 7.5 }] } : null)
  },
}))
vi.mock('../../lib/design-board-api', async (original) => ({
  ...(await original<object>()),
  useDesignBoardOptions: () => query(options()),
  useDesignOverview: (params: unknown) => {
    state.overview.push(params)
    return { ...query({ month: '2026-12', cells: state.cells }), reload: reload.overview }
  },
  useDesignRows: (filters: DesignBoardFilters, page: number, sort: string) => {
    state.asked.push({ filters, page, sort })
    return filters.designer ? query({ rows: state.held, total: state.heldTotal ?? state.held.length }) : { ...query({ rows: state.free, total: state.total ?? state.free.length }), reload: reload.rows }
  },
  useAssignDesignTask: () => ({ run: calls.assign, busy: false }),
  useSetDesignPriority: () => ({ run: calls.priority, busy: false }),
  useAddDesignComment: () => ({ run: calls.comment, busy: false }),
}))

const cell = (designer: string | null, store: string, counts: Partial<DesignOverviewCell>): DesignOverviewCell => ({
  designer,
  designer_name: null,
  design_store: store,
  todo: 0,
  in_progress: 0,
  submitted: 0,
  returned: 0,
  paused: 0,
  done: 0,
  overdue: 0,
  ...counts,
})
const refusal = (detail: string) => ({ kind: 'server', title: 'Không thực hiện được', detail, status: 417 })

const LEAD = ['design.board.read', 'design.task.manage', 'design.points.manage', 'design.points.read']

function TaskPage() {
  const { state: sent } = useLocation()
  return <h1 data-sent={JSON.stringify(sent)}>task open</h1>
}
const sent = async () => JSON.parse((await screen.findByRole('heading', { name: 'task open' })).dataset.sent!) as ListContext

function open(url = '/design/team', features = LEAD, roles = ['VET Creative Lead']) {
  bootState.boot = bootOf(roles, { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'lead@example.test', full_name: 'Lead', roles }}>
          <Routes>
            <Route path="/design/team" element={<DesignTeam />} />
            <Route path="/design/task/:name" element={<TaskPage />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}
const team = () => screen.getByRole('table', { name: 'Tải việc của nhóm' })
const texts = () => within(team()).getAllByRole('row').slice(1).map((line) => within(line).getAllByRole('cell').map((entry) => entry.textContent))
const popup = () => screen.getByRole('dialog', { name: 'Giao việc' })
async function give({ priority, note }: { priority?: string; note?: string } = {}) {
  await userEvent.click(screen.getByRole('button', { name: 'Giao việc Mug ngày cưới' }))
  await userEvent.selectOptions(within(popup()).getByRole('combobox', { name: 'Giao cho' }), OTHER_DESIGNER)
  if (priority) await userEvent.selectOptions(within(popup()).getByRole('combobox', { name: 'Ưu tiên' }), priority)
  if (note) await userEvent.type(within(popup()).getByRole('textbox', { name: 'Ghi chú' }), note)
  await userEvent.click(within(popup()).getByRole('button', { name: 'Giao việc' }))
}

beforeEach(() => {
  mockViewport(1440)
  Object.values(reload).forEach((spy) => spy.mockReset())
  Object.values(calls).forEach((spy) => spy.mockReset().mockResolvedValue('todo'))
  Object.assign(state, {
    cells: [
      cell(DESIGNER, 'E2EDS', { in_progress: 2, returned: 1, overdue: 1, submitted: 1, todo: 1, done: 4 }),
      cell(DESIGNER, 'E2EB', { in_progress: 1, fixing: 1, overdue: 1, submitted: 2 }),
      cell(null, 'E2EDS', { todo: 2 }),
    ],
    free: [row({ name: 'DT-1', theme: 'Mug ngày cưới', work_type: 'order', deadline: '2026-12-21 17:00:00' }), row({ name: 'DT-2', theme: 'Mũ', requested_by_name: 'Khoa' })],
    total: null,
    held: [row({ name: 'DT-7', theme: 'Áo len', status: 'in_progress', designer: DESIGNER })],
    heldTotal: null,
    asked: [],
    overview: [],
    points: [],
  })
})
afterEach(settleThenCleanup)

describe('the load of the team', () => {
  it('adds up the stores of each designer, a done task with a fix asked among "Cần sửa", and shows who has nothing', () => {
    open()
    expect(state.overview.at(-1)).toEqual({ month: expect.stringMatching(/^\d{4}-\d\d$/) })
    expect(texts()).toEqual([
      ['DODesigner One', '3chờ nhận 1', '2', '2', '3', '7,5', 'Xem việc'],
      ['DTDesigner Two', '0', '0', '0', '0', '0', 'Xem việc'],
    ])
    // The bar is against who works on the most, and nothing says a limit.
    expect(within(team()).getByRole('meter', { name: 'Designer One, đang làm' }).getAttribute('aria-valuemax')).toBe('3')
    expect(document.body.textContent).not.toMatch(/tối đa|quá tải|đầy/)
  })

  it('keeps a row for someone who is no designer any more only while they hold work', () => {
    const cells = [cell('gone@example.test', 'A', { done: 3 }), cell('left@example.test', 'A', { submitted: 1, designer_name: 'Left' })]
    expect(teamLoad(cells, options().designers).map((entry) => entry.name)).toEqual(['Designer One', 'Designer Two', 'Left'])
  })

  it('is ordered by the tasks in progress, either way, in the address', async () => {
    open()
    const head = within(team()).getByRole('columnheader', { name: 'Đang làm' })
    expect(head.getAttribute('aria-sort')).toBe('descending')
    await userEvent.click(within(head).getByRole('button'))
    await waitFor(() => expect(texts()[0]![0]).toBe('DTDesigner Two'))
    await waitFor(() => expect(window.location.search).toBe('?load=load+asc'))
  })

  it('has no points for a person who may not read them, and does not ask', () => {
    open('/design/team', LEAD.filter((key) => key !== 'design.points.read'))
    expect(within(team()).queryByRole('columnheader', { name: /Điểm/ })).toBeNull()
    expect(state.points).not.toContain(true)
  })

  it.each([
    ['a design partner', 'VET Design Partner'],
    ['Staff', 'VET Staff'],
  ])('is no page for %s, who may manage a task', (_who, role) => {
    open('/design/team', ['design.board.read', 'design.task.manage'], [role])
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    expect(state.asked).toEqual([])
  })
})

describe('the tasks of one designer', () => {
  it('open in a popup, each leading to its page and back to the popup', async () => {
    state.heldTotal = 30
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Xem việc của Designer One' }))
    const dialog = screen.getByRole('dialog', { name: 'Designer One' })
    expect(state.asked.at(-1)).toEqual({ filters: { designer: DESIGNER, open: 1, legacy: 0 }, page: 1, sort: 'due asc' })
    expect(within(dialog).getByRole('link', { name: 'Xem cả 30 task' }).getAttribute('href')).toBe(`/design/board?open=1&designer=${encodeURIComponent(DESIGNER)}&legacy=0`)
    await userEvent.click(within(dialog).getByRole('link', { name: 'Áo len' }))
    expect(window.location.pathname).toBe('/design/task/DT-7')
    expect(await sent()).toMatchObject({ from: 'team', back: `/design/team?person=${DESIGNER}`, names: ['DT-7'], params: { designer: DESIGNER, open: 1, legacy: 0 }, order: 'due asc', total: 30 })
  })
})

describe('the tasks nobody holds', () => {
  it('are the open ones of the board, by deadline, as many as the heading says', () => {
    open()
    expect(state.asked[0]).toEqual({ filters: { unassigned: 1, open: 1, legacy: 0 }, page: 1, sort: 'due asc' })
    expect(screen.getByRole('heading', { name: 'Chưa có người nhận 2' })).toBeTruthy()
    const table = screen.getByRole('table', { name: 'Chưa có người nhận' })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(table.textContent).toContain('Fulfillment')
    expect(table.textContent).toContain('Khoa')
  })

  it('open on their page with the list around them', async () => {
    open('/design/team?sort=due+desc')
    await userEvent.click(within(screen.getByRole('table', { name: 'Chưa có người nhận' })).getByText('Fulfillment'))
    expect(await sent()).toMatchObject({ from: 'team', back: '/design/team?sort=due+desc', names: ['DT-1', 'DT-2'], params: { unassigned: 1, open: 1, legacy: 0 }, order: 'due desc' })
  })

  it('go to a designer, with the priority and the note after it, then all is read again', async () => {
    const order: string[] = []
    calls.assign.mockImplementation(async () => void order.push('assign'))
    calls.priority.mockImplementation(async () => void order.push('priority'))
    calls.comment.mockImplementation(async () => void order.push('comment'))
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Giao việc Mug ngày cưới' }))
    // Nobody is picked for the Lead; who has the least comes first.
    expect((within(popup()).getByRole('button', { name: 'Giao việc' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(within(popup()).getByRole('combobox', { name: 'Giao cho' })).getAllByRole('option').map((entry) => entry.textContent)).toEqual(['Chọn designer', 'Designer Two, đang làm 0', 'Designer One, đang làm 3, chờ nhận 1'])
    await userEvent.click(within(popup()).getByRole('button', { name: 'Huỷ' }))
    await give({ priority: '2', note: ' Gấp cho khách ' })
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kết quả thao tác' }).textContent).toContain('Đã giao DT-1 cho Designer Two'))
    expect(order).toEqual(['assign', 'priority', 'comment'])
    expect(calls.assign).toHaveBeenCalledWith({ task: 'DT-1', designer: OTHER_DESIGNER, seen_status: 'todo' })
    expect(calls.priority).toHaveBeenCalledWith({ task: 'DT-1', priority: 2 })
    expect(calls.comment).toHaveBeenCalledWith({ name: 'DT-1', body: 'Gấp cho khách' })
    expect(reload.rows).toHaveBeenCalled()
    expect(reload.overview).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('set no priority left as it was and write no empty note', async () => {
    open()
    await give()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.priority).not.toHaveBeenCalled()
    expect(calls.comment).not.toHaveBeenCalled()
  })

  it('say what the server says of a refusal, do nothing after it, and are read again', async () => {
    calls.assign.mockRejectedValue(refusal('Task đã đổi trạng thái.'))
    open()
    await give({ priority: '2', note: 'x' })
    await waitFor(() => expect(popup().textContent).toContain('Task đã đổi trạng thái.'))
    expect(calls.priority).not.toHaveBeenCalled()
    expect(calls.comment).not.toHaveBeenCalled()
    expect(reload.rows).toHaveBeenCalled()
  })

  it('say which later part failed, and try only that part again', async () => {
    calls.priority.mockRejectedValueOnce(refusal('Mạng bận.'))
    open()
    await give({ priority: '1', note: 'Gấp' })
    const said = await within(popup()).findByRole('alert')
    expect(said.textContent).toContain('Đã giao cho Designer Two')
    expect(said.textContent).toContain('Chưa đặt được ưu tiên: Mạng bận.')
    expect(said.textContent).not.toContain('ghi chú')
    expect((within(popup()).getByRole('combobox', { name: 'Giao cho' }) as HTMLSelectElement).disabled).toBe(true)
    await userEvent.click(within(popup()).getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.assign).toHaveBeenCalledTimes(1)
    expect(calls.priority).toHaveBeenCalledTimes(2)
    expect(calls.comment).toHaveBeenCalledTimes(1)
  })

  it('keep the note that was not sent', async () => {
    calls.comment.mockRejectedValueOnce(refusal('Bạn bình luận quá nhanh.'))
    open()
    await give({ note: 'Gấp' })
    expect((await within(popup()).findByRole('alert')).textContent).toContain('Chưa gửi được ghi chú: Bạn bình luận quá nhanh.')
    expect((within(popup()).getByRole('textbox', { name: 'Ghi chú' }) as HTMLTextAreaElement).value).toBe('Gấp')
  })

  it('say when there is none', () => {
    state.free = []
    open()
    expect(screen.getByText('Mọi việc đã có người nhận')).toBeTruthy()
  })
})

describe('on a phone', () => {
  it('has a block for each designer and a card for each task', async () => {
    mockViewport(390)
    open()
    expect(screen.queryByRole('table')).toBeNull()
    const blocks = within(screen.getByRole('list', { name: 'Tải việc của nhóm' })).getAllByRole('listitem')
    expect(blocks).toHaveLength(2)
    expect(blocks[0]!.textContent).toContain('Cần sửa 2')
    expect(within(screen.getByRole('region', { name: 'Chưa có người nhận' })).getAllByRole('listitem')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Giao việc Mug ngày cưới' }))
    expect(popup()).toBeTruthy()
  })
})
