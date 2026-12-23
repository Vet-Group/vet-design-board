// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, todayInVietnam, type Query, type UiError } from '@vet/ui'
import { bootOf, bootState, mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { choose } from '../../test-support/combobox'
import { DESIGNER, options, row } from '../../test-support/design-board-fixtures'
import { claimEntry } from '../../lib/design-board-api'
import type { DesignBoardFilters, DesignBoardOptions, DesignOrderCategory, DesignQueueSummary, DesignTaskRow } from '../../types/design-board'
import type { DesignerMonth } from '../../types/design-points'
import { DesignQueue } from './queue'

const claimRun = vi.fn()
const unclaimRun = vi.fn()
const reloads = { summary: vi.fn(), rows: vi.fn() }
const live = vi.hoisted(() => ({ changed: undefined as (() => void) | undefined }))
const state: {
  tasks: DesignTaskRow[]
  options: Query<DesignBoardOptions>
  /** The whole answer of the summary, in place of the one worked out from `tasks`. */
  summary: Query<DesignQueueSummary> | null
  rows: Query<{ rows: DesignTaskRow[]; total: number }> | null
  total: number | null
  month: Query<DesignerMonth>
  asked: { filters: DesignBoardFilters; page: number; sort: string }[]
} = { tasks: [], options: query<DesignBoardOptions>(null), summary: null, rows: null, total: null, month: query<DesignerMonth>(null), asked: [] }

/** The server's part, as `design_board._where` narrows the queue. */
const found = (tasks: DesignTaskRow[], { status, find }: { status?: string; find?: string }) =>
  tasks.filter((task) => (!status || (status === 'active' ? ['returned', 'in_progress'].includes(task.status) : task.status === status)) && (!find || `${task.name} ${task.sku}`.toLowerCase().includes(find.toLowerCase())))

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({
  useDesignTaskChanged: (onChange: () => void) => {
    live.changed = onChange
  },
}))
vi.mock('../../lib/design-points-api', () => ({ useDesignerMonth: () => state.month }))
vi.mock('../../lib/design-queue-api', () => ({
  useQueueSummary: (find: string) => {
    if (state.summary) return { ...state.summary, reload: reloads.summary }
    const count = (status?: string) => found(state.tasks, { status, find }).length
    const next = found(state.tasks, { status: 'active' })[0] ?? found(state.tasks, { status: 'todo' })[0] ?? null
    return {
      ...query<DesignQueueSummary>({
        counts: { all: count(), active: count('active'), todo: count('todo'), returned: count('returned'), in_progress: count('in_progress'), submitted: count('submitted'), paused: count('paused') },
        overdue: state.tasks.filter((task) => task.overdue).length,
        due_today: 2,
        next,
      }),
      reload: reloads.summary,
    }
  },
}))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignBoardOptions: () => state.options,
  useDesignRows: (filters: DesignBoardFilters, page: number, sort: string) => {
    state.asked.push({ filters, page, sort })
    if (state.rows) return { ...state.rows, reload: reloads.rows }
    const rows = found(state.tasks, filters)
    return { ...query({ rows, total: state.total ?? rows.length }), reload: reloads.rows }
  },
  useOptimisticMove: () => (_task: string, _to: unknown, run: () => Promise<unknown>) => run(),
  useClaimDesignTask: () => ({ run: claimRun, busy: false }),
  useUnclaimDesignTask: () => ({ run: unclaimRun, busy: false }),
  useCreateDesignTask: () => ({ run: vi.fn(), busy: false }),
  useSkuLookup: () => query(null),
  useDesignDuplicates: () => query([]),
}))

const WORK = ['design.board.read', 'design.task.work', 'design.task.create']
const CATEGORIES: DesignOrderCategory[] = [
  { name: 'CAT-NAME', category_name: 'Đổi tên', points: 1, difficulty: null },
  { name: 'CAT-PHOTO', category_name: 'Vẽ lại ảnh', points: 2, difficulty: null },
]
const REFUSED: UiError = { kind: 'server', title: 'Không nhận được', detail: 'Task này đã có người nhận.', status: 417 } as UiError

const order = (extra: Partial<DesignTaskRow> = {}) => row({ work_type: 'order', category: null, category_name: null, claimable: true, ...extra })

const TASKS = [
  row({ name: 'DT-1', sku: 'HOODIE-1', theme: 'Hoodie tên khách', status: 'returned', designer: DESIGNER, deadline: '2026-12-21 17:00:00', overdue: true }),
  order({ name: 'DT-2', sku: 'MUG-2', theme: 'Mug ngày cưới' }),
  row({ name: 'DT-3', sku: 'TOTE-3', theme: 'Tote thú cưng', status: 'in_progress', designer: DESIGNER, requested_by_name: 'Khoa' }),
  row({ name: 'DT-4', sku: 'CAP-4', theme: 'Mũ SUMMER', status: 'submitted', designer: DESIGNER, rounds_count: 2 }),
  row({ name: 'DT-5', sku: 'BANNER-5', theme: 'Banner Tết', status: 'paused', designer: DESIGNER }),
]

function renderQueue(url = '/design/queue', features = WORK) {
  bootState.boot = bootOf(['VET Designer'], { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  const tree = () => (
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: DESIGNER, full_name: 'Designer One', roles: ['VET Designer'] }}>
          <Routes>
            <Route path="/design/queue" element={<DesignQueue />} />
            <Route path="/design/task/:name" element={<h1>task open</h1>} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>
  )
  const view = render(tree())
  return { ...view, again: () => view.rerender(tree()) }
}

const param = (key: string) => new URLSearchParams(window.location.search).get(key)
const lines = () => within(screen.getByRole('table', { name: 'Việc thiết kế' })).getAllByRole('row').slice(1)
const tab = (name: RegExp) => within(screen.getByRole('group', { name: 'Nhóm việc' })).getByRole('button', { name })
const next = () => screen.getByRole('region', { name: 'Việc tiếp theo' })
const toast = () => screen.getByRole('status', { name: 'Kết quả thao tác' })
const claimOf = (name: string) => within(screen.getByText(name).closest('tr') as HTMLElement).getByRole('button', { name: 'Nhận việc' })

beforeEach(() => {
  mockViewport(1440)
  state.tasks = TASKS
  state.options = query(options({ order_categories: CATEGORIES }))
  state.summary = null
  state.rows = null
  state.total = null
  state.month = query<DesignerMonth>({ days: [{ day: '2026-12-01', points: 1.5 }, { day: '2026-12-02', points: 1.75 }], tasks: [], requests: [], quality: { first: 0, few: 0, many: 0 } })
  state.asked = []
  claimRun.mockReset().mockResolvedValue('in_progress')
  unclaimRun.mockReset().mockResolvedValue('todo')
  reloads.summary.mockReset()
  reloads.rows.mockReset()
})
afterEach(settleThenCleanup)

describe('claimEntry', () => {
  const chosen = options({ order_categories: CATEGORIES })
  it.each([
    ['the options are not read yet', order(), null, { way: 'wait' }],
    ['a video, whatever its category', row({ work_type: 'video', category: 'CAT-REEL' }), chosen, { way: 'direct' }],
    ['a category the Lead locked', order({ category: 'CAT-OLD', category_locked: true }), chosen, { way: 'direct', category: 'CAT-OLD' }],
    ['a category still offered', order({ category: 'CAT-NAME' }), chosen, { way: 'direct', category: 'CAT-NAME' }],
    ['no category, with some to pick', order(), chosen, { way: 'step' }],
    ['a category no longer offered, with others to pick', order({ category: 'CAT-OLD' }), chosen, { way: 'step' }],
    ['a category no longer offered, with none to pick', order({ category: 'CAT-OLD' }), options({ order_categories: [] }), { way: 'direct' }],
    ['no category, with none to pick', order(), options(), { way: 'direct' }],
  ] as const)('%s', (_case, task, given, entry) => {
    expect(claimEntry(task, given)).toEqual(entry)
  })
})

describe('DesignQueue: who sees it', () => {
  it('is not found for a person who reads the board and takes no design work', () => {
    renderQueue('/design/queue', ['design.board.read'])
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    expect(state.asked).toEqual([])
  })

  it('offers "Tạo task" only with the feature to create one', async () => {
    renderQueue('/design/queue', ['design.task.work'])
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
    await settleThenCleanup()
    renderQueue()
    await userEvent.click(screen.getByRole('button', { name: 'Tạo task' }))
    expect(await screen.findByRole('dialog', { name: 'Tạo task' })).toBeTruthy()
  })
})

describe('DesignQueue: tabs and search', () => {
  it('counts on each tab as many tasks as it lists, and moves neither the next task nor the three numbers', async () => {
    renderQueue()
    const above = next().textContent
    for (const [name, count, status] of [[/^Tất cả/, 5, undefined], [/^Cần tôi làm/, 2, 'active'], [/^Mới, chờ nhận/, 1, 'todo'], [/^Cần sửa/, 1, 'returned'], [/^Chờ duyệt/, 1, 'submitted'], [/^Tạm ngưng/, 1, 'paused']] as const) {
      await userEvent.click(tab(name))
      expect(tab(name).getAttribute('aria-pressed')).toBe('true')
      expect(tab(name).textContent).toMatch(new RegExp(`${count}$`))
      expect(lines()).toHaveLength(count)
      expect(state.asked.at(-1)?.filters).toEqual({ assigned: 'me_or_claimable', open: 1, legacy: 0, ...(status && { status }) })
      expect(next().textContent).toBe(above)
      // The list starts at the same place: it follows the bar of tabs, in a box of a least height.
      expect(screen.getByRole('region', { name: 'Bảng Việc thiết kế' }).closest('.min-h-\\[520px\\]')).toBeTruthy()
    }
    await waitFor(() => expect(param('tab')).toBe('paused'))
  })

  it('writes the search to the address, sends it as `find`, and counts the tabs under it', async () => {
    renderQueue()
    const above = next().textContent
    await userEvent.type(screen.getByRole('searchbox', { name: 'Tìm mã task, SKU, số đơn' }), 'mug{Enter}')
    await waitFor(() => expect(param('q')).toBe('mug'))
    expect(state.asked.at(-1)?.filters.find).toBe('mug')
    expect(lines()).toHaveLength(1)
    expect(tab(/^Tất cả/).textContent).toBe('Tất cả1')
    expect(tab(/^Cần tôi làm/).textContent).toBe('Cần tôi làm0')
    expect(next().textContent).toBe(above)
  })

  it('opens the list its address names, and falls back on what the address gets wrong', async () => {
    renderQueue('/design/queue?tab=todo&q=DT-2&sort=work%20desc')
    expect(lines()).toHaveLength(1)
    expect(state.asked.at(-1)).toMatchObject({ filters: { status: 'todo', find: 'DT-2' }, sort: 'work desc' })
    await settleThenCleanup()
    renderQueue('/design/queue?tab=abc&sort=x&page=999')
    await waitFor(() => expect(state.asked.at(-1)).toEqual({ filters: { assigned: 'me_or_claimable', open: 1, legacy: 0 }, page: 1, sort: 'due asc' }))
  })

  it('says an empty tab is empty and leads back to the whole queue', async () => {
    state.tasks = TASKS.filter((task) => task.status !== 'paused')
    renderQueue('/design/queue?tab=paused')
    expect(screen.getByText('Không có task nào trong nhóm này')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Xem cả hàng việc' }))
    expect(lines()).toHaveLength(4)
  })

  it('shows a pager only past one page, and keeps the page in the address', async () => {
    renderQueue()
    expect(screen.queryByRole('button', { name: 'Sau' })).toBeNull()
    await settleThenCleanup()
    state.total = 300
    renderQueue()
    await userEvent.click(screen.getByRole('button', { name: 'Sau' }))
    await waitFor(() => expect(param('page')).toBe('2'))
    expect(state.asked.at(-1)?.page).toBe(2)
    await userEvent.click(tab(/^Chờ duyệt/))
    expect(state.asked.at(-1)?.page).toBe(1)
  })
})

describe('DesignQueue: the table', () => {
  it('marks the column it is sorted by, the deadline first, and sorts by status', async () => {
    renderQueue()
    const head = (name: string) => screen.getByRole('columnheader', { name })
    expect(head('Hạn').getAttribute('aria-sort')).toBe('ascending')
    const frame = () => (screen.getByRole('region', { name: 'Bảng Việc thiết kế' }).parentElement as HTMLElement).className
    expect(frame()).toContain('[&_td:nth-child(5)]:bg-')
    await userEvent.click(within(head('Trạng thái')).getByRole('button'))
    expect(state.asked.at(-1)?.sort).toBe('work asc')
    expect(head('Trạng thái').getAttribute('aria-sort')).toBe('ascending')
    expect(head('Hạn').getAttribute('aria-sort')).toBeNull()
    expect(frame()).toContain('[&_td:nth-child(2)]:bg-')
    for (const name of ['Task', 'Loại', 'Từ']) expect(within(head(name)).queryByRole('button')).toBeNull()
  })

  it('shows no points of a task: the server has 0 on an open one, which would read as worth nothing', () => {
    state.tasks = [order({ name: 'DT-9', theme: 'Việc thử', points: 0 })]
    renderQueue()
    expect(screen.queryByRole('columnheader', { name: 'Điểm' })).toBeNull()
    expect(within(screen.getByText('Việc thử').closest('tr') as HTMLElement).queryByText('0')).toBeNull()
  })

  it('says where a task comes from', () => {
    renderQueue()
    expect(within(lines()[1] as HTMLElement).getByText('Fulfillment')).toBeTruthy()
    expect(within(lines()[2] as HTMLElement).getByText('Khoa')).toBeTruthy()
  })

  it('opens a task by its row, its title and "Mở"', async () => {
    renderQueue()
    expect(within(lines()[0] as HTMLElement).getByRole('link', { name: 'Mở Hoodie tên khách' }).getAttribute('href')).toBe('/design/task/DT-1')
    expect(screen.getByRole('link', { name: 'Hoodie tên khách' }).getAttribute('href')).toBe('/design/task/DT-1')
    await userEvent.click(within(lines()[0] as HTMLElement).getByText('Mẫu store'))
    expect(await screen.findByRole('heading', { name: 'task open' })).toBeTruthy()
    expect(window.location.pathname).toBe('/design/task/DT-1')
  })

  it('offers "Nhận việc" only on a task the person may claim', () => {
    state.tasks = [order({ name: 'DT-1' }), row({ name: 'DT-2', designer: DESIGNER, claimable: true }), order({ name: 'DT-3', claimable: false })]
    renderQueue()
    expect(lines().map((line) => within(line).queryByRole('button', { name: 'Nhận việc' }) !== null)).toEqual([true, true, false])
  })

  it('reads the numbers and the rows again when a task moved elsewhere', () => {
    renderQueue()
    live.changed?.()
    expect(reloads.summary).toHaveBeenCalledOnce()
    expect(reloads.rows).toHaveBeenCalledOnce()
  })
})

describe('DesignQueue: the next task', () => {
  it.each([
    ['its row', () => userEvent.click(within(lines()[0] as HTMLElement).getByText('Fulfillment'))],
    ['its title', () => userEvent.click(screen.getByRole('link', { name: 'Mug ngày cưới' }))],
    ['the task to do next', () => userEvent.click(within(next()).getByRole('link', { name: 'Mở việc này' }))],
  ])('sends the way back to this very list and the tasks around along, by %s', async (_way, press) => {
    state.total = 120
    renderQueue('/design/queue?q=mug&sort=due+desc&page=2')
    await press()
    const { usr } = window.history.state as { usr: { back: string; names: string[] } }
    expect(usr).toMatchObject({ from: 'queue', params: { assigned: 'me_or_claimable', open: 1, legacy: 0, find: 'mug' }, order: 'due desc', start: 25, total: 120 })
    expect(usr.names.length).toBeGreaterThan(0)
    expect(Object.fromEntries(new URLSearchParams(usr.back.split('?')[1]))).toEqual({ q: 'mug', sort: 'due desc', page: '2' })
  })

  it('leads to the task the server names, with the one red button of the screen', () => {
    renderQueue()
    expect(within(next()).getByRole('heading', { name: 'Làm tiếp: Hoodie tên khách' })).toBeTruthy()
    expect(within(next()).getByRole('link', { name: 'Mở việc này' }).getAttribute('href')).toBe('/design/task/DT-1')
    expect(document.querySelectorAll('.bg-accent')).toHaveLength(1)
  })

  it('is one waiting to be claimed when none is under way', () => {
    state.tasks = TASKS.filter((task) => !['returned', 'in_progress'].includes(task.status))
    renderQueue()
    expect(within(next()).getByRole('heading', { name: 'Làm tiếp: Mug ngày cưới' })).toBeTruthy()
    expect(screen.queryByText(/Hết việc/)).toBeNull()
  })

  it('says there is none left only once the queue holds nothing that waits either', async () => {
    state.tasks = []
    renderQueue()
    expect(within(next()).getByText('Hết việc cần làm. Việc mới sẽ hiện ở đây.')).toBeTruthy()
    await settleThenCleanup()
    state.tasks = TASKS.filter((task) => task.status === 'submitted')
    renderQueue()
    expect(within(next()).getByText('Không có việc cần làm ngay.')).toBeTruthy()
  })

  it('shows the late tasks in red, those due today and the points of the month', () => {
    renderQueue()
    const stat = (name: string) => within(next()).getByRole('group', { name })
    expect(stat('Quá hạn').textContent).toBe('Quá hạn1')
    expect(within(stat('Quá hạn')).getByText('1').className).toContain('text-danger-strong')
    expect(stat('Hạn hôm nay').textContent).toBe('Hạn hôm nay2')
    expect(stat(`Điểm tháng ${Number(todayInVietnam().slice(5, 7))}`).textContent).toMatch(/3,25$/)
  })

  it('keeps the table when the summary fails, with a way to try again, and a dash for points that cannot be read', async () => {
    state.month = query<DesignerMonth>(null, { error: REFUSED })
    renderQueue()
    expect(within(next()).getByRole('group', { name: /^Điểm tháng/ }).textContent).toMatch(/—$/)
    await settleThenCleanup()
    state.summary = query<DesignQueueSummary>(null, { error: REFUSED })
    renderQueue()
    expect(screen.getByText('Task này đã có người nhận.', { exact: false })).toBeTruthy()
    expect(lines()).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reloads.summary).toHaveBeenCalled()
  })

  it('says why the rows cannot be read, with a way to try again', async () => {
    state.rows = query<{ rows: DesignTaskRow[]; total: number }>(null, { error: REFUSED })
    renderQueue()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reloads.rows).toHaveBeenCalled()
  })
})

describe('DesignQueue: "Nhận việc"', () => {
  it.each([
    ['a video', row({ name: 'DT-9', work_type: 'video', category: 'CAT-REEL', theme: 'Việc thử', claimable: true }), CATEGORIES, undefined],
    ['a category the Lead locked', order({ name: 'DT-9', theme: 'Việc thử', category: 'CAT-OLD', category_locked: true }), CATEGORIES, 'CAT-OLD'],
    ['a category still offered', order({ name: 'DT-9', theme: 'Việc thử', category: 'CAT-NAME' }), CATEGORIES, 'CAT-NAME'],
    ['a category no longer offered, with none to pick', order({ name: 'DT-9', theme: 'Việc thử', category: 'CAT-OLD' }), [], undefined],
  ])('takes in one press a task with %s', async (_case, task, categories, category) => {
    state.tasks = [task]
    state.options = query(options({ order_categories: categories }))
    renderQueue()
    await userEvent.click(claimOf('Việc thử'))
    expect(claimRun).toHaveBeenCalledExactlyOnceWith({ task: 'DT-9', seen_status: 'todo', ...(category && { category }) })
    expect(within(toast()).getByText('Đã nhận việc MUG-ABC61')).toBeTruthy()
    expect(reloads.rows).toHaveBeenCalledOnce()
    await userEvent.click(within(toast()).getByRole('button', { name: 'Hoàn tác' }))
    expect(unclaimRun).toHaveBeenCalledExactlyOnceWith({ task: 'DT-9', seen_status: 'in_progress' })
    expect(within(toast()).getByText('Đã hoàn tác')).toBeTruthy()
  })

  it.each([
    ['no category', null],
    ['a category no longer offered', 'CAT-OLD'],
  ])('asks for a category for a task with %s, starting from none, and takes it back the same way', async (_case, category) => {
    state.tasks = [order({ name: 'DT-9', theme: 'Việc thử', category })]
    renderQueue()
    await userEvent.click(claimOf('Việc thử'))
    const step = within(await screen.findByRole('dialog', { name: 'Nhận việc', description: 'Việc thử' }))
    expect(step.getAllByRole('heading')).toHaveLength(1)
    expect(claimRun).not.toHaveBeenCalled()
    expect(step.getByRole('combobox', { name: /Loại thiết kế/ }).textContent).not.toMatch(/Đổi tên|CAT-OLD/)
    expect(step.getByRole('button', { name: 'Nhận việc' }).hasAttribute('disabled')).toBe(true)
    await choose(null, 'Loại thiết kế', /Vẽ lại ảnh/)
    await userEvent.click(step.getByRole('button', { name: 'Nhận việc' }))
    expect(claimRun).toHaveBeenCalledExactlyOnceWith({ task: 'DT-9', seen_status: 'todo', category: 'CAT-PHOTO' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(within(toast()).getByRole('button', { name: 'Hoàn tác' }))
    expect(unclaimRun).toHaveBeenCalledExactlyOnceWith({ task: 'DT-9', seen_status: 'in_progress' })
  })

  it('closes the popup on "Huỷ" and claims nothing', async () => {
    state.tasks = [order({ name: 'DT-9', theme: 'Việc thử', category: null })]
    renderQueue()
    await userEvent.click(claimOf('Việc thử'))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Nhận việc' })).getByRole('button', { name: 'Huỷ' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(claimRun).not.toHaveBeenCalled()
  })

  it('waits for the options before it offers the press', () => {
    state.options = query<DesignBoardOptions>(null, { loading: true })
    renderQueue()
    expect(claimOf('Mug ngày cưới').hasAttribute('disabled')).toBe(true)
  })

  it('says a refusal in the words of the server and reads the queue again', async () => {
    claimRun.mockRejectedValue(REFUSED)
    state.tasks = [row({ name: 'DT-9', theme: 'Việc thử', claimable: true })]
    renderQueue()
    await userEvent.click(claimOf('Việc thử'))
    expect(await within(toast()).findByText('Task này đã có người nhận.')).toBeTruthy()
    expect(within(toast()).queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    expect(reloads.rows).toHaveBeenCalledOnce()
    expect(reloads.summary).toHaveBeenCalledOnce()
  })

  it('opens the claimed task from the message', async () => {
    state.tasks = [row({ name: 'DT-9', theme: 'Việc thử', claimable: true })]
    renderQueue()
    await userEvent.click(claimOf('Việc thử'))
    await userEvent.click(await within(toast()).findByRole('button', { name: 'Mở task' }))
    expect(window.location.pathname).toBe('/design/task/DT-9')
  })
})

describe('DesignQueue on a phone', () => {
  it('shows cards instead of the table, with the button in the card, which does not open the task', async () => {
    mockViewport(390)
    state.tasks = [row({ name: 'DT-9', theme: 'Việc thử', claimable: true }), ...TASKS]
    renderQueue()
    expect(screen.queryByRole('table')).toBeNull()
    const cards = within(screen.getByRole('region', { name: 'Việc thiết kế' })).getAllByRole('listitem')
    expect(cards).toHaveLength(6)
    await userEvent.click(within(cards[0] as HTMLElement).getByRole('button', { name: 'Nhận việc' }))
    expect(claimRun).toHaveBeenCalledOnce()
    expect(screen.queryByRole('heading', { name: 'board open' })).toBeNull()
  })
})
