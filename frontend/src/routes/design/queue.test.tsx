// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FrappeContext, FrappeProvider } from 'frappe-react-sdk'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { bootOf, bootState, mockViewport, settleThenCleanup } from '@vet/ui/test-support'
import { DESIGNER, fields, options, round, row, sheet } from '../../test-support/design-board-fixtures'
import type { DesignTaskRow, DesignTaskSheet } from '../../types/design-board'
import type { DesignPointsMonth } from '../../types/design-points'
import { DesignQueue } from './queue'

const live = vi.hoisted(() => ({ changed: undefined as (() => void) | undefined }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({
  useDesignTaskChanged: (onChange: () => void) => {
    live.changed = onChange
  },
}))

const NOW = '2026-12-24T10:20:00+07:00'
const mine = (extra: Partial<DesignTaskRow>) => row({ designer: DESIGNER, status: 'in_progress', ...extra })
const TASKS = [
  mine({ name: 'DT-1', sku: 'HOODIE-1', theme: 'Vòng hoa tên riêng', status: 'returned', returns: 2, rounds_count: 2, deadline: '2026-12-24 08:00:00', cover: '/private/files/v2-thumb.png', cover_full: '/private/files/v2.png' }),
  mine({ name: 'DT-2', sku: 'MUG-2', theme: 'Mug ngày cưới', work_type: 'order', order: 'VO-24811', deadline: '2026-12-24 17:30:00' }),
  mine({ name: 'DT-3', sku: 'TOTE-3', theme: 'Tote thú cưng', status: 'todo', deadline: '2026-12-25 09:00:00' }),
  // Its deadline has passed, but it waits for the Lead.
  mine({ name: 'DT-4', sku: 'CAP-4', theme: 'Mũ mùa hè', status: 'submitted', rounds_count: 2, deadline: '2026-12-23 09:00:00' }),
  mine({ name: 'DT-5', sku: 'BANNER-5', theme: 'Banner Tết', status: 'paused', deadline: '2026-12-28 17:00:00' }),
]
const BACK = sheet({
  task: fields({ name: 'DT-1', status: 'returned' }),
  rounds: [
    round({
      decision: 'returned',
      decided_by_name: 'Bưởi',
      return_reason: 'Còn tai phải và chỗ đặt tên.',
      pins: [
        { name: 'P1', file_url: '/private/files/v2.png', x: 0.2, y: 0.3, note: '', author: 'lead@example.test', creation: '2026-12-23 16:00:00', mine: 0 },
        { name: 'P2', file_url: '/private/files/other.png', x: 0.5, y: 0.5, note: '', author: 'lead@example.test', creation: '2026-12-23 16:00:00', mine: 0 },
      ],
    }),
  ],
})

const MONTH: DesignPointsMonth = {
  year_month: '2026-12',
  status: 'open',
  source: 'erp',
  closed_by: null,
  closed_at: null,
  rows: [{ designer: DESIGNER, workdays: 25, leave_days: 0, required_points: 175, points: 117.5, excess: 0, ratio: 0, tier: 'none', bonus_points: 0, bonus_amount: 0, outsourced: 0, override_workdays: 0, override_required: 0 }],
  can: { set_inputs: false, close: false, reopen: false, export: false },
  names: { [DESIGNER]: 'Designer One' },
}

/** The server: what it holds, and the methods that fail. */
const server: { tasks: DesignTaskRow[]; sheet: DesignTaskSheet; claimable: number; fails: Set<string>; pageFails: number | null; calls: { method: string; params: Record<string, unknown> }[] } = {
  tasks: [],
  sheet: BACK,
  claimable: 0,
  fails: new Set(),
  pageFails: null,
  calls: [],
}
const REFUSED = { httpStatus: 500, httpStatusText: 'Internal Server Error', message: 'There was an error.', exception: '' }

function answer(method: string, params: Record<string, unknown>): unknown {
  const last = method.split('.').at(-1) ?? ''
  if (server.fails.has(last)) throw REFUSED
  const open = server.tasks.filter((task) => ['todo', 'in_progress', 'returned'].includes(task.status))
  const count = (status: string) => server.tasks.filter((task) => task.status === status).length
  const now = '2026-12-24 10:20:00'
  switch (last) {
    case 'summary':
      return {
        counts: { all: server.tasks.length, active: 0, todo: count('todo'), returned: count('returned'), in_progress: count('in_progress'), submitted: count('submitted'), paused: count('paused') },
        overdue: open.filter((task) => task.deadline && task.deadline < now).length,
        due_today: open.filter((task) => task.deadline && task.deadline >= now && task.deadline < '2026-12-25').length,
        next: open.find((task) => task.status !== 'todo') ?? open[0] ?? null,
      }
    case 'rows': {
      const start = Number(params.start)
      if (start && server.pageFails === start) throw REFUSED
      return { rows: server.tasks.slice(start, start + Number(params.page_length)), total: server.tasks.length }
    }
    case 'options':
      return options()
    case 'task':
      return server.sheet
    case 'claimable_count':
      return server.claimable
    case 'designer_month':
      return { days: [{ day: '2026-12-01', points: 100 }, { day: '2026-12-02', points: 17.5 }], tasks: [], requests: [], quality: { first: 0, few: 0, many: 0 } }
    case 'month':
      return MONTH
    default:
      throw new Error(`No answer for ${method}`)
  }
}
const get = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
  server.calls.push({ method, params })
  return { message: answer(method, params) }
})

function TaskPage() {
  const { state } = useLocation() as { state: { from: string; back: string; names: string[] } }
  return <h1>{`task open, back to ${state.back}, ${state.names.join(' ')}`}</h1>
}

function renderQueue(url = '/design/queue', features = ['design.board.read', 'design.task.work']) {
  bootState.boot = bootOf(['VET Designer'], { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    // The provider gives each test a cache of its own; the context in it, the server above.
    <FrappeProvider enableSocket={false} swrConfig={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <FrappeContext.Provider value={{ call: { get, post: vi.fn() } } as never}>
        <BrowserRouter>
          <NuqsAdapter>
            <SessionProvider value={{ user: DESIGNER, full_name: 'Designer One', roles: ['VET Designer'] }}>
              <Routes>
                <Route path="/design/queue" element={<DesignQueue />} />
                <Route path="/design/task/:name" element={<TaskPage />} />
              </Routes>
            </SessionProvider>
          </NuqsAdapter>
        </BrowserRouter>
      </FrappeContext.Provider>
    </FrappeProvider>,
  )
}

const param = (key: string) => new URLSearchParams(window.location.search).get(key)
const group = (name: string) => screen.findByRole('region', { name })
const card = () => screen.findByRole('region', { name: 'Việc làm tiếp' })
const chip = (name: RegExp) => within(screen.getByRole('group', { name: 'Làm nổi nhóm việc' })).getByRole('button', { name })
const search = () => screen.getByRole('searchbox', { name: 'Tìm việc của bạn theo số đơn, SKU, tên' })
/** The tiles a filter leaves clear, by the title of their task. */
const clear = () => screen.queryAllByRole('listitem').map((item) => within(item).getByRole('link').getAttribute('title'))
const many = (count: number) => Array.from({ length: count }, (_, index) => mine({ name: `DT-${index}`, sku: `SKU-${index}`, theme: `Task ${index}`, deadline: index === count - 1 ? null : '2026-12-24 15:00:00' }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
  mockViewport(1440)
  Object.assign(server, { tasks: TASKS, sheet: BACK, claimable: 0, fails: new Set(), pageFails: null, calls: [] })
})
afterEach(async () => {
  await settleThenCleanup()
  vi.useRealTimers()
})

describe('DesignQueue: who sees it', () => {
  it('is not found, and reads nothing, for a person who takes no design work', () => {
    renderQueue('/design/queue', ['design.board.read'])
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    expect(server.calls).toEqual([])
  })

  it('asks for the tasks given to the person only', async () => {
    renderQueue()
    await group('Hôm nay')
    const asked = server.calls.find((call) => call.method.endsWith('.rows'))?.params
    expect(JSON.parse(String(asked?.filters))).toEqual({ assigned: 'me', open: 1, legacy: 0 })
    expect(asked?.order_by).toBe('due asc')
  })
})

describe('DesignQueue: the first sentence', () => {
  const sentence = (text: string) => screen.findByText((_text, element) => element?.tagName === 'P' && element.textContent === text)

  it('counts what waits for the designer, the late and what is due today, and not a late task already handed in', async () => {
    renderQueue()
    expect(await sentence('3 việc đến lượt bạn: 1 việc trễ, 1 việc phải xong hôm nay.')).toBeTruthy()
  })

  it.each([
    ['nothing waits', TASKS.slice(3), 'Không còn việc nào đến lượt bạn.'],
    ['one task waits, due another day', [TASKS[2]!], '1 việc đến lượt bạn.'],
    ['only today has work', [TASKS[1]!], '1 việc đến lượt bạn: 1 việc phải xong hôm nay.'],
  ])('when %s', async (_case, tasks, text) => {
    server.tasks = tasks
    renderQueue()
    expect(await sentence(text)).toBeTruthy()
  })

  it('says it could not count, tries again when asked, and leaves the axis standing', async () => {
    server.fails.add('summary')
    renderQueue()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Chưa đếm được việc của bạn.')
    expect((await group('Hôm nay')).textContent).toContain('Mug ngày cưới')
    server.fails.clear()
    await userEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }))
    expect(await sentence('3 việc đến lượt bạn: 1 việc trễ, 1 việc phải xong hôm nay.')).toBeTruthy()
  })
})

describe('DesignQueue: the points of the month', () => {
  it('leads to the points, with the sum out of what is asked', async () => {
    renderQueue()
    const link = await screen.findByRole('link', { name: 'Tháng 12: 117,5/175 điểm' })
    expect(link.getAttribute('href')).toBe('/design/points')
  })

  it('shows a dash when they cannot be read, and still leads there', async () => {
    server.fails.add('designer_month')
    renderQueue()
    await group('Hôm nay')
    expect(screen.getByRole('link', { name: 'Tháng 12: —' }).getAttribute('href')).toBe('/design/points')
  })
})

describe('DesignQueue: the task to do next', () => {
  it('says why a task came back, how many places are left, and pins those of the picture shown', async () => {
    renderQueue()
    const next = await card()
    expect(next.textContent).toContain('Bị trả sửa lần 2, trễ 2 giờ.')
    expect(await within(next).findByText('Bưởi dặn, còn 1 chỗ phải sửa')).toBeTruthy()
    expect(next.textContent).toContain('Còn tai phải và chỗ đặt tên.')
    expect(within(next).getByRole('link', { name: 'Mở để sửa' }).getAttribute('href')).toBe('/design/task/DT-1')
    // It is drawn once, in its place under "Trễ".
    expect(within(await group('Trễ')).queryAllByRole('listitem')).toHaveLength(0)
  })

  it.each([
    ['an order under way', TASKS[1]!, 'Làm tiếp việc này', 'Đơn VO-24811 đang chờ file này, hạn 24/12 17:30, còn 7 giờ.'],
    ['a new task', TASKS[2]!, 'Mở việc này', 'Việc mới giao cho bạn, hạn 25/12 09:00, còn 22 giờ.'],
  ])('%s', async (_case, task, button, why) => {
    server.tasks = [task]
    server.sheet = sheet({ task: fields({ name: task.name, status: task.status, requested_by_name: 'Nếp', request_text: '\nĐổi họ trên túi.\nHai mặt.' }) })
    renderQueue()
    const next = await card()
    expect(within(next).getByRole('link', { name: button })).toBeTruthy()
    expect(next.textContent).toContain(why)
    expect(await within(next).findByText('Nếp yêu cầu')).toBeTruthy()
    expect(within(next).getByText('Đổi họ trên túi.')).toBeTruthy()
  })

  it('stands without the last words when the task cannot be read', async () => {
    server.fails.add('task')
    renderQueue()
    const next = await card()
    await waitFor(() => expect(server.calls.some((call) => call.method.endsWith('.task'))).toBe(true))
    expect(next.querySelector('blockquote')).toBeNull()
    expect(within(next).getByRole('link', { name: 'Mở để sửa' })).toBeTruthy()
  })
})

describe('DesignQueue: groups and search', () => {
  it('counts on each chip, and only fades what a chip leaves out', async () => {
    renderQueue()
    await group('Hôm nay')
    expect(clear()).toEqual(['Mug ngày cưới', 'Tote thú cưng', 'Mũ mùa hè', 'Banner Tết'])
    expect(['Tất cả5', 'Cần sửa1', 'Đang làm1', 'Mới1', 'Chờ duyệt1', 'Tạm ngưng1']).toEqual(
      within(screen.getByRole('group', { name: 'Làm nổi nhóm việc' })).getAllByRole('button').map((button) => button.textContent),
    )
    await userEvent.click(chip(/^Đang làm/))
    expect(chip(/^Đang làm/).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(param('tab')).toBe('in_progress'))
    expect(clear()).toEqual(['Mug ngày cưới'])
    expect(screen.getAllByRole('listitem', { hidden: true })).toHaveLength(4)
    await userEvent.click(chip(/^Tất cả/))
    await waitFor(() => expect(param('tab')).toBeNull())
  })

  it.each([
    ['vo-24811', 'Mug ngày cưới'],
    ['TOTE-3', 'Tote thú cưng'],
    ['mu mua he', 'Mũ mùa hè'],
    ['banner tết', 'Banner Tết'],
  ])('finds "%s"', async (words, title) => {
    renderQueue()
    await group('Hôm nay')
    await userEvent.type(search(), `${words}{Enter}`)
    expect(await screen.findByText('1 việc khớp')).toBeTruthy()
    expect(clear()).toEqual([title])
    expect(param('q')).toBe(words)
  })

  it('says when nothing matches, and reads an unknown group as all of them', async () => {
    renderQueue('/design/queue?tab=abc&q=zzz')
    expect(await screen.findByText('Không có việc nào khớp')).toBeTruthy()
    expect(chip(/^Tất cả/).getAttribute('aria-pressed')).toBe('true')
    expect(clear()).toEqual([])
  })

  it('opens an address of the paged list of before on its group, whatever its page and order', async () => {
    renderQueue('/design/queue?tab=in_progress&page=3&sort=-deadline')
    await waitFor(() => expect(chip(/^Đang làm/).getAttribute('aria-pressed')).toBe('true'))
    expect(clear()).toEqual(['Mug ngày cưới'])
  })

  it('hands a task its way back and the order of the axis', async () => {
    renderQueue('/design/queue?tab=todo')
    await group('Mai')
    await userEvent.click(screen.getByRole('link', { name: /Tote thú cưng/ }))
    expect(await screen.findByRole('heading', { name: 'task open, back to /design/queue?tab=todo, DT-1 DT-2 DT-3 DT-4 DT-5' })).toBeTruthy()
  })
})

describe('DesignQueue: a tile', () => {
  it('says in words what is late, which order it is for, and what it waits for', async () => {
    server.tasks = [TASKS[0]!, mine({ name: 'DT-9', theme: 'Trễ khác', deadline: '2026-12-24 09:30:00' }), ...TASKS.slice(1)]
    renderQueue()
    expect((await group('Trễ')).textContent).toContain('trễ 50 phút')
    expect((await group('Hôm nay')).textContent).toMatch(/Đang làm24\/12 17:30Đơn VO-24811, Demo design store/)
    const waiting = (await group('Chờ người khác')).textContent
    expect(waiting).toContain('đã gửi V2')
    expect(waiting).toContain('hạn 28/12')
  })

  it('has a place for a task without a picture, and keeps a long name to two lines', async () => {
    const theme = 'Rất dài '.repeat(18).trim()
    server.tasks = [TASKS[0]!, mine({ name: 'DT-9', theme, cover: null, deadline: '2026-12-24 15:00:00' })]
    renderQueue()
    const link = await screen.findByRole('link', { name: /Rất dài/ })
    expect(within(link).getByText('Chưa có ảnh')).toBeTruthy()
    expect(within(link).getByText(theme).className).toContain('line-clamp-2')
  })
})

describe('DesignQueue: nothing to do', () => {
  it('leads to the open requests when the rest waits for others', async () => {
    Object.assign(server, { tasks: TASKS.slice(3), claimable: 7 })
    renderQueue()
    const done = await group('Hết việc')
    expect(within(done).getByRole('heading', { name: 'Bạn đã làm hết việc' })).toBeTruthy()
    const link = await within(done).findByRole('link', { name: 'Xem yêu cầu đang chờ' })
    expect(link.getAttribute('href')).toBe('/design/requests')
    expect(done.textContent).toContain('2 việc còn lại đang chờ người khác. 7 yêu cầu đang chờ người nhận.')
    expect(await group('Chờ người khác')).toBeTruthy()
  })

  it('tells a person with no task at all, and leads nowhere without a request', async () => {
    server.tasks = []
    renderQueue()
    const none = await group('Hết việc')
    expect(within(none).getByRole('heading', { name: 'Chưa có việc nào giao cho bạn' })).toBeTruthy()
    await waitFor(() => expect(server.calls.some((call) => call.method.endsWith('claimable_count'))).toBe(true))
    expect(within(none).queryByRole('link')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Làm nổi nhóm việc' })).toBeNull()
  })
})

describe('DesignQueue: more than one page', () => {
  it('reads all 301 tasks, so the last one, with no deadline, shows and is found', async () => {
    server.tasks = many(301)
    renderQueue()
    expect((await group('Chưa có hạn')).textContent).toContain('Task 300')
    expect(server.calls.filter((call) => call.method.endsWith('.rows')).map((call) => call.params.start)).toEqual([0, 100, 200, 300])
    await userEvent.type(search(), 'sku-300{Enter}')
    expect(await screen.findByText('1 việc khớp')).toBeTruthy()
    expect(clear()).toEqual(['Task 300'])
  })

  it('keeps the tasks read when a later page fails, and goes on from there', async () => {
    Object.assign(server, { tasks: many(301), pageFails: 200 })
    renderQueue()
    const again = await screen.findByRole('button', { name: 'Tải nốt danh sách' })
    expect(screen.getByText('Chưa tải hết (200/301).')).toBeTruthy()
    server.pageFails = null
    server.calls = []
    await userEvent.click(again)
    expect((await group('Chưa có hạn')).textContent).toContain('Task 300')
    expect(server.calls.map((call) => call.params.start)).toEqual([200, 300])
  })

  it('offers to read again when the first page fails', async () => {
    server.fails.add('rows')
    renderQueue()
    const again = await screen.findByRole('button', { name: /Thử lại|Tải lại/ })
    server.fails.clear()
    await userEvent.click(again)
    expect(await group('Hôm nay')).toBeTruthy()
  })
})

describe('DesignQueue: a task changes elsewhere', () => {
  it('reads the sentence and the axis again', async () => {
    renderQueue()
    await group('Hôm nay')
    server.tasks = [...TASKS, mine({ name: 'DT-6', theme: 'Vừa được giao', status: 'todo', deadline: '2026-12-25 15:00:00' })]
    act(() => live.changed?.())
    expect(await screen.findByRole('link', { name: /Vừa được giao/ })).toBeTruthy()
    await waitFor(() => expect(chip(/^Tất cả/).textContent).toBe('Tất cả6'))
  })
})
