// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FrappeContext, FrappeProvider } from 'frappe-react-sdk'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { bootOf, bootState, mockViewport, settleThenCleanup } from '@vet/ui/test-support'
import { flushStep, LateSendNotice, undoStep } from '../../lib/late-send'
import type { ListContext } from '../../lib/list-context'
import { DESIGNER, options, OTHER_DESIGNER, row } from '../../test-support/design-board-fixtures'
import type { DesignTaskRow } from '../../types/design-board'
import { DesignTeam } from './team'

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))

const NOW = '2026-12-24T10:20:00+07:00'
const LATE = '2026-12-23 17:00:00'
const TODAY = '2026-12-24 17:00:00'
const held = (name: string, extra: Partial<DesignTaskRow> = {}) =>
  row({ name, sku: name, theme: `Việc ${name}`, designer: DESIGNER, designer_name: 'Designer One', status: 'in_progress', deadline: TODAY, ...extra })
const free = (name: string, extra: Partial<DesignTaskRow> = {}) => row({ name, sku: name, theme: `Việc ${name}`, designer: null, status: 'todo', deadline: TODAY, ...extra })
const many = (count: number, make: (name: string) => DesignTaskRow) => Array.from({ length: count }, (_, index) => make(`T-${index + 1}`))

/** The server: the tasks it holds, the page of a list it fails, and what it was asked. */
const server: { tasks: DesignTaskRow[]; fails: string | null; asked: Record<string, unknown>[] } = { tasks: [], fails: null, asked: [] }
const REFUSED = { httpStatus: 500, httpStatusText: 'Internal Server Error', message: 'There was an error.', exception: '' }

function answer(method: string, params: Record<string, unknown>): unknown {
  if (method.endsWith('.options')) return options()
  if (!method.endsWith('.rows')) throw new Error(`No answer for ${method}`)
  server.asked.push(params)
  const filters = (typeof params.filters === 'string' ? JSON.parse(params.filters) : (params.filters ?? params)) as Record<string, unknown>
  const kind = filters.unassigned ? 'free' : filters.status ? 'submitted' : 'open'
  const start = Number(params.start)
  if (server.fails === `${kind} ${start}`) throw REFUSED
  const rows = server.tasks.filter((task) => (kind === 'free' ? !task.designer : kind === 'submitted' ? task.status === 'submitted' : true))
  return { rows: rows.slice(start, start + Number(params.page_length)), total: rows.length }
}
const get = vi.fn(async (method: string, params: Record<string, unknown> = {}) => ({ message: answer(method, params) }))

/** The calls that change something, each answered by `status`. */
interface Sent {
  method: string
  args: Record<string, unknown>
}
const sent: Sent[] = []
let refuses: string | null = null
const post = vi.fn(async (url: string, init: RequestInit) => {
  const args = JSON.parse(String(init.body)) as Record<string, unknown>
  sent.push({ method: url.split('.').at(-1)!, args })
  return args.task === refuses
    ? new Response(JSON.stringify({ exc_type: 'ValidationError', _server_messages: JSON.stringify([JSON.stringify({ message: 'Task đã đổi trạng thái.' })]) }), { status: 417 })
    : new Response(JSON.stringify({ message: 'todo' }), { status: 200 })
})

const LEAD = ['design.board.read', 'design.task.manage', 'design.points.manage', 'design.points.read']

function TaskPage() {
  const { state } = useLocation()
  return <h1 data-sent={JSON.stringify(state)}>task open</h1>
}

function open(features = LEAD, roles = ['VET Creative Lead']) {
  bootState.boot = bootOf(roles, { features })
  bootState.pending = false
  window.history.pushState({}, '', '/design/team')
  return render(
    <FrappeProvider enableSocket={false} swrConfig={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <FrappeContext.Provider value={{ call: { get, post: vi.fn() } } as never}>
        <BrowserRouter>
          <NuqsAdapter>
            <SessionProvider value={{ user: 'lead@example.test', full_name: 'Lead', roles }}>
              <Link to="/elsewhere">Màn khác</Link>
              <Routes>
                <Route path="/design/team" element={<DesignTeam />} />
                <Route path="/design/task/:name" element={<TaskPage />} />
                <Route path="*" element={<h1>elsewhere</h1>} />
              </Routes>
              <LateSendNotice />
            </SessionProvider>
          </NuqsAdapter>
        </BrowserRouter>
      </FrappeContext.Provider>
    </FrappeProvider>,
  )
}

const team = () => screen.findByRole('table', { name: 'Tải việc của nhóm' })
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>('button', { name })
const dialog = () => screen.getByRole('dialog')
const inDialog = (name: string | RegExp) => within(dialog()).getByRole<HTMLButtonElement>('button', { name })
/** The people a popup offers, with the words on each. */
const people = () => within(dialog()).getAllByRole('radio').map((radio) => radio.closest('label')!.textContent)
const notice = () => screen.getByRole('status', { name: 'Bước vừa bấm' })
const time = () => act(async () => flushStep())

/** Opens "Chuyển bớt" of Designer One, picks the first `count` tasks and Designer Two. */
async function pick(count: number) {
  await userEvent.click(await button('Chuyển bớt việc của Designer One'))
  for (const box of within(dialog()).getAllByRole('checkbox').slice(1, count + 1)) await userEvent.click(box)
  await userEvent.click(within(dialog()).getByRole('radio', { name: /Designer Two/ }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
  vi.stubGlobal('fetch', post)
  mockViewport(1440)
  get.mockClear()
  sent.length = 0
  refuses = null
  Object.assign(server, {
    tasks: [
      held('A-1', { deadline: LATE, rounds_count: 1, status: 'returned' }),
      held('A-2', { rounds_count: 2 }),
      held('A-3', { deadline: '2026-12-25 09:00:00' }),
      held('A-4', { status: 'submitted', rounds_count: 3, requested_by_name: 'Khoa' }),
      held('B-1', { designer: OTHER_DESIGNER, designer_name: 'Designer Two', deadline: '2026-12-29 09:00:00' }),
      free('F-1', { priority: 0 }),
    ],
    fails: null,
    asked: [],
  })
})
afterEach(async () => {
  // Nothing of one test is left in the page's memory for the next.
  act(() => undoStep())
  await settleThenCleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('who holds what', () => {
  it('stands by person and deadline, the most pressed first, and says who has too much', async () => {
    open()
    const lines = within(await team()).getAllByRole('row').slice(1)
    expect(lines.map((line) => within(line).getByRole('rowheader').textContent)).toEqual([expect.stringMatching(/^Designer One3 việc phải làmQuá tải/), expect.stringMatching(/^Designer Two1 việc phải làm$/)])
    const [late, today, tomorrow, later, waiting] = within(lines[0]!).getAllByRole('cell')
    expect(within(late!).getByRole('button', { name: /^Đổi người làm Việc A-1, hạn 23\/12/ })).toBeTruthy()
    expect(within(today!).getByRole('button', { name: /Việc A-2/ })).toBeTruthy()
    expect(within(tomorrow!).getByRole('button', { name: /Việc A-3/ })).toBeTruthy()
    expect(later!.textContent).toBe('')
    // A task handed in is not given on from here; a press opens it.
    expect(within(waiting!).getByRole('link', { name: /^Mở Việc A-4/ }).getAttribute('href')).toBe('/design/task/A-4')
    const hot = screen.getByText('Designer One đang quá tải so với nhóm')
    expect(hot.className).toContain('text-danger-strong')
    expect(hot.closest('p')!.textContent).toBe('Designer One đang quá tải so với nhóm: 1 việc trễ, 1 việc phải xong hôm nay. 1 task chờ duyệt, 1 việc chưa có người làm.')
  })

  it('leads from a name to that person\'s open tasks on the Board', async () => {
    open()
    const link = within(await team()).getByRole('link', { name: 'Designer One' })
    expect(link.getAttribute('href')).toBe(`/design/board?designer=${encodeURIComponent(DESIGNER)}&open=1&legacy=0`)
  })

  it('is read to the last task, page after page', async () => {
    server.tasks = many(250, (name) => held(name))
    open()
    expect(await screen.findByText('250 việc phải làm')).toBeTruthy()
    const starts = server.asked.filter((params) => !JSON.stringify(params).includes('unassigned') && !JSON.stringify(params).includes('submitted')).map((params) => params.start)
    expect(starts).toEqual([0, 100, 200])
    expect(within(await team()).getByRole('link', { name: 'Xem thêm 244 việc của Designer One' }).textContent).toBe('+244')
  })

  it('calls nobody the most or the least loaded while a page is missing, and goes on from there', async () => {
    server.tasks = many(150, (name) => held(name)).concat(free('F-1'))
    server.fails = 'open 100'
    open()
    expect((await screen.findByRole('alert')).textContent).toContain('chưa so được ai nặng ai nhẹ')
    expect(document.body.textContent).not.toMatch(/quá tải/i)
    await userEvent.click(await button('Giao Việc F-1'))
    expect(dialog().textContent).not.toContain('nhẹ nhất lúc này')
    await userEvent.keyboard('{Escape}')
    server.fails = null
    await userEvent.click(await button('Thử lại'))
    expect(await screen.findByText('150 việc phải làm')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Quá tải')).toBeTruthy()
  })

  it('keeps who left in a group of their own while they hold work, and offers them no more', async () => {
    server.tasks.push(held('G-1', { designer: 'gone@example.test', designer_name: 'Designer Gone' }))
    open()
    const rows = within(await team()).getAllByRole('row').map((line) => line.textContent)
    expect(rows.findIndex((text) => text === 'Người đã nghỉ')).toBe(rows.length - 2)
    expect(rows.at(-1)).toContain('Designer Gone')
    await userEvent.click(await button('Giao lại việc của Designer Gone'))
    expect(people()).toEqual([expect.stringContaining('Designer Two'), expect.stringContaining('Designer One')])
  })

  it.each([
    ['a design partner', 'VET Design Partner'],
    ['Staff', 'VET Staff'],
  ])('is no page for %s, who may manage a task', (_who, role) => {
    open(['design.board.read', 'design.task.manage'], [role])
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    expect(get).not.toHaveBeenCalled()
  })

  it('has "Tạo task" only for who may create one', async () => {
    const { unmount } = open()
    await team()
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
    unmount()
    open([...LEAD, 'design.task.create'])
    expect(await button('Tạo task')).toBeTruthy()
  })
})

describe('giving one task', () => {
  it('offers the least pressed first, and nobody is picked beforehand', async () => {
    open()
    await userEvent.click(await button('Giao Việc F-1'))
    expect(people()).toEqual(['Designer Twonhẹ nhất lúc này1 việc: 0 trễ, 0 xong hôm nay', 'Designer One3 việc: 1 trễ, 1 xong hôm nay'])
    expect(inDialog('Giao').disabled).toBe(true)
  })

  it('is one call with the priority, the note and what was seen, made once the time is up', async () => {
    server.tasks[1] = held('A-2', { rounds_count: 2, priority: 0 })
    open()
    await userEvent.click(await button(/Đổi người làm Việc A-2/))
    expect(within(dialog()).getByRole<HTMLInputElement>('radio', { name: /Designer One/ }).disabled).toBe(true)
    await userEvent.click(within(dialog()).getByRole('radio', { name: /Designer Two/ }))
    await userEvent.selectOptions(within(dialog()).getByRole('combobox', { name: 'Ưu tiên' }), '2')
    await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Ghi chú' }), ' Gấp cho khách ')
    await userEvent.click(inDialog('Giao'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(notice().textContent).toContain('Đang giao A-2 cho Designer Two')
    // On its way, it is not given a second time.
    expect(screen.queryByRole('button', { name: /Đổi người làm Việc A-2/ })).toBeNull()
    expect(sent).toEqual([])
    const reads = server.asked.length
    await time()
    expect(sent).toEqual([{ method: 'assign', args: { task: 'A-2', designer: OTHER_DESIGNER, seen_status: 'in_progress', seen_round: 2, priority: 2, note: 'Gấp cho khách' } }])
    await waitFor(() => expect(server.asked.length).toBeGreaterThan(reads))
  })

  it('sends no priority that was left as it was and no empty note', async () => {
    open()
    await userEvent.click(await button('Giao Việc F-1'))
    await userEvent.click(within(dialog()).getByRole('radio', { name: /Designer Two/ }))
    await userEvent.click(inDialog('Giao'))
    await time()
    expect(sent[0]!.args).toEqual({ task: 'F-1', designer: OTHER_DESIGNER, seen_status: 'todo', seen_round: server.tasks.at(-1)!.rounds_count })
  })

  it('taken back, sends nothing', async () => {
    open()
    await userEvent.click(await button('Giao Việc F-1'))
    await userEvent.click(within(dialog()).getByRole('radio', { name: /Designer Two/ }))
    await userEvent.click(inDialog('Giao'))
    await userEvent.click(within(notice()).getByRole('button', { name: /Hoàn tác/ }))
    await time()
    expect(sent).toEqual([])
    expect((await button('Giao Việc F-1')).disabled).toBe(false)
  })
})

describe('moving several tasks', () => {
  beforeEach(() => {
    server.tasks = [held('A-1', { deadline: LATE, status: 'returned', rounds_count: 1 }), held('A-2', { rounds_count: 2 }), held('A-3', { rounds_count: 0 }), held('A-4', { status: 'submitted' })]
  })

  it('offers no task that was handed in, and sends one call for each, with what was seen of it', async () => {
    open()
    await pick(3)
    expect(within(dialog()).queryByRole('checkbox', { name: /A-4/ })).toBeNull()
    await userEvent.click(inDialog('Chuyển 3 việc'))
    expect(sent).toEqual([])
    await time()
    expect(sent.map(({ method, args }) => [method, args.task, args.designer, args.seen_status, args.seen_round])).toEqual([
      ['assign', 'A-1', OTHER_DESIGNER, 'returned', 1],
      ['assign', 'A-2', OTHER_DESIGNER, 'in_progress', 2],
      ['assign', 'A-3', OTHER_DESIGNER, 'in_progress', 0],
    ])
    await waitFor(() => expect(notice().textContent).toContain('Đã chuyển 3 việc cho Designer Two'))
  })

  it('taken back, sends nothing', async () => {
    open()
    await pick(3)
    await userEvent.click(inDialog('Chuyển 3 việc'))
    await userEvent.click(within(notice()).getByRole('button', { name: /Hoàn tác/ }))
    await time()
    expect(sent).toEqual([])
  })

  it('says how many went when one was refused, and why', async () => {
    refuses = 'A-2'
    open()
    await pick(3)
    await userEvent.click(inDialog('Chuyển 3 việc'))
    await time()
    await waitFor(() => expect(notice().textContent).toContain('Đã chuyển 2/3 việc cho Designer Two'))
    expect(notice().textContent).toContain('A-2: Task đã đổi trạng thái.')
  })

  it('goes out whole when the screen is left before the time is up', async () => {
    open()
    await pick(3)
    await userEvent.click(inDialog('Chuyển 3 việc'))
    await userEvent.click(screen.getByRole('link', { name: 'Màn khác' }))
    await waitFor(() => expect(sent.map(({ args }) => args.task)).toEqual(['A-1', 'A-2', 'A-3']))
  })

  it('takes fifty at the most', async () => {
    server.tasks = many(51, (name) => held(name))
    open()
    await userEvent.click(await button('Chuyển bớt việc của Designer One'))
    await userEvent.click(within(dialog()).getByRole('radio', { name: /Designer Two/ }))
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: 'Chọn cả 51 việc' }))
    expect(inDialog('Chuyển 51 việc').disabled).toBe(true)
    expect(within(dialog()).getByRole('alert').textContent).toBe('Chuyển tối đa 50 việc một lần.')
    await userEvent.click(within(dialog()).getAllByRole('checkbox')[1]!)
    expect(inDialog('Chuyển 50 việc').disabled).toBe(false)
  })
})

describe('the tasks nobody holds, and those that wait for a decision', () => {
  it('are all there, the hundred and first too', async () => {
    server.tasks = many(101, (name) => free(name))
    open()
    await userEvent.click(await button('Xem cả 101 việc'))
    expect(await button('Giao Việc T-101')).toBeTruthy()
  })

  it('open on their page with the list around them', async () => {
    open()
    await userEvent.click(await screen.findByRole('link', { name: 'Mở Việc A-4 để duyệt' }))
    const heading = await screen.findByRole('heading', { name: 'task open' })
    expect(window.location.pathname + window.location.search).toBe('/design/task/A-4?decide=1')
    expect(JSON.parse(heading.dataset.sent!) as ListContext).toMatchObject({ from: 'team', back: '/design/team', names: ['A-4'], params: { status: 'submitted', legacy: 0 }, total: 1 })
  })

  it('say when there is none', async () => {
    server.tasks = []
    open()
    expect(await screen.findByText('Mọi việc đã có người làm.')).toBeTruthy()
    expect(await screen.findByText('Không có task nào chờ duyệt.')).toBeTruthy()
  })
})

describe('on a phone', () => {
  it('has a block for each designer, with only the days that hold something', async () => {
    mockViewport(390)
    open()
    const list = await screen.findByRole('list', { name: 'Tải việc của nhóm' })
    expect(screen.queryByRole('table')).toBeNull()
    const blocks = [...list.children].map((block) => block.textContent)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatch(/Trễ.*Hôm nay.*Mai.*Chờ người khác/)
    expect(blocks[1]).not.toMatch(/Trễ|Hôm nay|Mai/)
    await userEvent.click(await button(/Đổi người làm Việc A-1/))
    expect(dialog()).toBeTruthy()
  })
})
