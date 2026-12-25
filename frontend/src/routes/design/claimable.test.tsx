// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FrappeContext, FrappeProvider } from 'frappe-react-sdk'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { bootOf, bootState, mockViewport, settleThenCleanup } from '@vet/ui/test-support'
import { DESIGNER, fields, options, OTHER_DESIGNER, row, sheet } from '../../test-support/design-board-fixtures'
import type { DesignOrderCategory, DesignTaskRow, DesignTaskSheet } from '../../types/design-board'
import type { DesignRequestCard } from '../../types/design-request'
import { DesignClaimable } from './claimable'

const live = vi.hoisted(() => ({ changed: undefined as (() => void) | undefined }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-realtime', () => ({
  useDesignTaskChanged: (onChange: () => void) => {
    live.changed = onChange
  },
}))

const CATEGORIES: DesignOrderCategory[] = [
  { name: 'CAT-NAME', category_name: 'Đổi tên', points: 1, difficulty: null },
  { name: 'CAT-PHOTO', category_name: 'Vẽ lại ảnh', points: 2, difficulty: null },
]
const free = (extra: Partial<DesignTaskRow>) => row({ designer: null, status: 'todo', claimable: true, category: null, category_name: null, ...extra })
const ORDER = free({ name: 'DT-1', sku: 'HOODIE-1', theme: 'Vòng hoa tên riêng', work_type: 'order', order: 'VO-24811', deadline: '2026-12-24 13:30:00', brief_shape: { fields: 2, photos: 1, personalized: true } })
const VIDEO = free({ name: 'DT-2', sku: 'MUG-2', theme: 'Mèo trong cốc', work_type: 'video', deadline: '2026-12-25 09:00:00' })
const UNNUMBERED = free({ name: 'DT-3', sku: 'TOTE-3', theme: 'Tote thú cưng', work_type: 'order', order: null, category: 'CAT-NAME', deadline: null })
const TASKS = [ORDER, VIDEO, UNNUMBERED]

const oldRequest = (name: string): DesignRequestCard => ({
  name, design: 'TEE-CAT', placement: 'front', reason: 'Missing file', status: 'Open', sku: 'TEE-CAT-BLK-M', variant: 'Black / M', store: 'E2EDS', picture: null, designer: null, requested_at: '2026-12-20 09:00:00',
})

interface Server {
  tasks: DesignTaskRow[]
  sheet: DesignTaskSheet
  categories: DesignOrderCategory[]
  old: number
  fails: Set<string>
  /** What `claim` answers in place of taking the task. */
  refusal: object | null
  pageFails: number | null
  calls: { method: string; params: Record<string, unknown> }[]
}
const server: Server = { tasks: [], sheet: sheet(), categories: [], old: 0, fails: new Set(), refusal: null, pageFails: null, calls: [] }
const FAILED = { httpStatus: 500, httpStatusText: 'Internal Server Error', message: 'There was an error.', exception: '' }
const refused = (message: string) => ({ httpStatus: 417, httpStatusText: '', message: '', exception: '', _server_messages: JSON.stringify([JSON.stringify({ message })]) })

function answer(method: string, params: Record<string, unknown>): unknown {
  const last = method.split('.').at(-1) ?? ''
  if (server.fails.has(last)) throw FAILED
  switch (last) {
    case 'summary':
      return { counts: { all: 4, active: 3, todo: 0, returned: 1, in_progress: 2, submitted: 1, paused: 0 }, overdue: 1, due_today: 0, next: null }
    case 'rows': {
      const start = Number(params.start)
      if (start && server.pageFails === start) throw FAILED
      return { rows: server.tasks.slice(start, start + Number(params.page_length)), total: server.tasks.length }
    }
    case 'options':
      return options({ order_categories: server.categories })
    case 'task':
      return server.sheet
    case 'work':
      return { to_design: Array.from({ length: server.old }, (_, index) => oldRequest(`DRQ-${index}`)), mine: [] }
    default:
      throw new Error(`No answer for ${method}`)
  }
}
const get = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
  server.calls.push({ method, params })
  return { message: answer(method, params) }
})
const given: DesignTaskRow[] = []
const post = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
  const last = method.split('.').at(-1)
  server.calls.push({ method, params })
  if (last === 'claim') {
    if (server.refusal) throw server.refusal
    given.push(...server.tasks.filter((task) => task.name === params.task))
    server.tasks = server.tasks.filter((task) => task.name !== params.task)
    return { message: 'in_progress' }
  }
  if (last === 'unclaim') {
    server.tasks = [...given.splice(0), ...server.tasks]
    return { message: 'todo' }
  }
  throw new Error(`No answer for ${method}`)
})

function At({ name }: { name: string }) {
  const { pathname, search, state } = useLocation() as { pathname: string; search: string; state: { from?: string; back?: string; names?: string[] } | null }
  return <h1>{[name, pathname + search, state?.from, state?.back, state?.names?.join(' ')].filter(Boolean).join(', ')}</h1>
}

function renderScreen(url = '/design/requests', features = ['design.board.read', 'design.task.work']) {
  bootState.boot = bootOf(['VET Designer'], { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    // The provider gives each test a cache of its own; the context in it, the server above.
    <FrappeProvider enableSocket={false} swrConfig={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <FrappeContext.Provider value={{ call: { get, post } } as never}>
        <BrowserRouter>
          <NuqsAdapter>
            <SessionProvider value={{ user: DESIGNER, full_name: 'Designer One', roles: ['VET Designer'] }}>
              <Routes>
                <Route path="/design/requests" element={<DesignClaimable />} />
                <Route path="/design/requests/old" element={<At name="old" />} />
                <Route path="/design/task/:name" element={<At name="task" />} />
              </Routes>
            </SessionProvider>
          </NuqsAdapter>
        </BrowserRouter>
      </FrappeContext.Provider>
    </FrappeProvider>,
  )
}

const claims = () => server.calls.filter((call) => call.method.endsWith('.claim')).map((call) => call.params)
const card = async (title: string) => (await screen.findByRole('heading', { level: 3, name: title })).closest('article') as HTMLElement
/** "Nhận việc" of a card, once the categories are read. */
const claimButton = async (title: string) => {
  const button = await screen.findByRole('button', { name: `Nhận việc ${title}` })
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
  return button
}
const clear = () => screen.queryAllByRole('listitem').map((item) => within(item).getByRole('heading', { level: 3 }).textContent)
const chips = () => within(screen.getByRole('group', { name: 'Làm nổi loại việc' })).getAllByRole('button')
const search = () => screen.getByRole('searchbox', { name: 'Tìm việc chờ nhận theo số đơn, SKU, tên' })
const said = () => screen.getByRole('status', { name: 'Kết quả thao tác' })
const sentence = (text: string) => screen.findByText((_text, element) => element?.tagName === 'P' && element.textContent === text)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:20:00+07:00') })
  mockViewport(1440)
  given.length = 0
  Object.assign(server, { tasks: TASKS, sheet: sheet({ task: fields({ name: 'DT-2', designer: OTHER_DESIGNER, designer_name: 'Bưởi' }) }), categories: CATEGORIES, old: 0, fails: new Set(), refusal: null, pageFails: null, calls: [] })
})
afterEach(async () => {
  await settleThenCleanup()
  vi.useRealTimers()
})

describe('DesignClaimable: what waits', () => {
  it('is not found, and reads nothing, for a person who takes no design work', () => {
    renderScreen('/design/requests', ['design.board.read'])
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    expect(server.calls).toEqual([])
  })

  it('asks for the tasks the person may claim, the earliest deadline first', async () => {
    renderScreen()
    await card('Mèo trong cốc')
    const asked = server.calls.find((call) => call.method.endsWith('.rows'))?.params
    expect(JSON.parse(String(asked?.filters))).toEqual({ assigned: 'claimable', legacy: 0 })
    expect(asked?.order_by).toBe('due asc')
  })

  it('says how many wait and what the person already holds', async () => {
    renderScreen()
    expect(await sentence('3 yêu cầu chờ người nhận. Bạn đang giữ 3 việc, 1 việc trễ.')).toBeTruthy()
  })

  it('shows of a task its order only when that is known, the shape of the brief and the deadline', async () => {
    renderScreen()
    const known = (await card('Vòng hoa tên riêng')).textContent
    expect(known).toContain('Đơn VO-24811, Demo design store')
    expect(known).toContain('2 thông tin của khách, 1 ảnh khách')
    expect(known).toContain('24/12 13:30, còn 3 giờ')
    expect(known).toContain('Chưa có ảnh')
    const other = await card('Tote thú cưng')
    expect(other.textContent).not.toContain('Đơn')
    expect(within(screen.getByRole('region', { name: 'Chưa có hạn' })).getByRole('heading', { level: 3 }).textContent).toBe('Tote thú cưng')
  })

  it('fades what a chip or a search leaves out', async () => {
    renderScreen()
    await card('Mèo trong cốc')
    expect(chips().map((chip) => chip.textContent)).toEqual(['Tất cả3', 'Trả đơn2', 'Video1'])
    await userEvent.click(chips()[2]!)
    expect(clear()).toEqual(['Mèo trong cốc'])
    expect(screen.getAllByRole('listitem', { hidden: true })).toHaveLength(3)
    await userEvent.click(chips()[0]!)
    await userEvent.type(search(), 'vong hoa{Enter}')
    expect(await screen.findByText('1 việc khớp')).toBeTruthy()
    expect(clear()).toEqual(['Vòng hoa tên riêng'])
  })

  it('hands a task its way back and its neighbours', async () => {
    renderScreen('/design/requests?kind=video')
    await userEvent.click(within(await card('Mèo trong cốc')).getByRole('link', { name: 'Mèo trong cốc' }))
    expect(await screen.findByRole('heading', { name: 'task, /design/task/DT-2, requests, /design/requests?kind=video, DT-1 DT-2 DT-3' })).toBeTruthy()
  })

  it('says so when nothing waits, also to a person with no store', async () => {
    server.tasks = []
    renderScreen()
    expect(await screen.findByText('Không còn việc nào chờ nhận.')).toBeTruthy()
    expect(await sentence('Bạn đang giữ 3 việc, 1 việc trễ.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reads all 301 tasks, and claims the last one', async () => {
    server.tasks = Array.from({ length: 301 }, (_, index) => free({ name: `DT-${index}`, theme: `Task ${index}`, work_type: 'video', deadline: index === 300 ? null : '2026-12-24 15:00:00' }))
    renderScreen()
    await userEvent.click(await claimButton('Task 300'))
    await waitFor(() => expect(claims()).toEqual([{ task: 'DT-300', seen_status: 'todo' }]))
  })

  it('keeps the tasks read when a later page fails, and goes on from there', async () => {
    Object.assign(server, { tasks: Array.from({ length: 150 }, (_, index) => free({ name: `DT-${index}`, theme: `Task ${index}`, work_type: 'video', deadline: index === 149 ? null : '2026-12-24 15:00:00' })), pageFails: 100 })
    renderScreen()
    const again = await screen.findByRole('button', { name: 'Tải nốt danh sách' })
    expect(screen.getByText('Chưa tải hết (100/150).')).toBeTruthy()
    server.pageFails = null
    await userEvent.click(again)
    expect(await card('Task 149')).toBeTruthy()
  })
})

describe('DesignClaimable: taking a task', () => {
  it.each([
    ['a video', VIDEO, undefined],
    ['a category the Lead locked', { ...ORDER, category: 'CAT-OLD', category_locked: true }, 'CAT-OLD'],
    ['a category still offered', { ...ORDER, category: 'CAT-NAME' }, 'CAT-NAME'],
  ])('takes %s in one press, and leaves its card in place with the way in', async (_case, task, category) => {
    server.tasks = [task]
    renderScreen()
    const title = task.theme ?? ''
    await userEvent.click(await claimButton(title))
    await waitFor(() => expect(claims()).toEqual([{ task: task.name, seen_status: 'todo', ...(category && { category }) }]))
    const taken = await card(title)
    expect(await within(taken).findByText('Bạn đã nhận')).toBeTruthy()
    expect(within(taken).getByRole('link', { name: `Mở việc ${title}` }).getAttribute('href')).toBe(`/design/task/${task.name}`)
    expect(said().textContent).toContain(`Bạn đã nhận “${title}”. Hạn `)
    // Still there once the list was read without it, and not counted as waiting.
    await waitFor(() => expect(chips()[0]?.textContent).toBe('Tất cả0'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['no category', null],
    ['a category no longer offered', 'CAT-OLD'],
  ])('asks for a category for an order with %s, starting from none', async (_case, category) => {
    server.tasks = [{ ...ORDER, category }]
    renderScreen()
    await userEvent.click(await claimButton('Vòng hoa tên riêng'))
    const step = await screen.findByRole('dialog', { name: 'Nhận việc' })
    const confirm = within(step).getByRole<HTMLButtonElement>('button', { name: 'Nhận việc' })
    expect(confirm.disabled).toBe(true)
    expect(claims()).toEqual([])
    await userEvent.click(within(step).getByRole('combobox'))
    await userEvent.click(await screen.findByRole('option', { name: /Vẽ lại ảnh/ }))
    await userEvent.click(confirm)
    await waitFor(() => expect(claims()).toEqual([{ task: 'DT-1', seen_status: 'todo', category: 'CAT-PHOTO' }]))
    expect(await screen.findByText('Bạn đã nhận')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('claims once for two presses at once', async () => {
    renderScreen()
    const button = await claimButton('Mèo trong cốc')
    act(() => {
      button.click()
      button.click()
    })
    expect(await screen.findByText('Bạn đã nhận')).toBeTruthy()
    expect(claims()).toHaveLength(1)
  })

  it('gives the task back with "Hoàn tác", and offers it again', async () => {
    renderScreen()
    await userEvent.click(await claimButton('Mèo trong cốc'))
    await userEvent.click(await within(said()).findByRole('button', { name: 'Hoàn tác' }))
    expect(await claimButton('Mèo trong cốc')).toBeTruthy()
    expect(server.calls.find((call) => call.method.endsWith('.unclaim'))?.params).toEqual({ task: 'DT-2', seen_status: 'in_progress' })
    expect(said().textContent).toContain('Đã trả lại “Mèo trong cốc”.')
    await waitFor(() => expect(chips()[0]?.textContent).toBe('Tất cả3'))
  })

  it('opens the task from what it says', async () => {
    renderScreen()
    await userEvent.click(await claimButton('Mèo trong cốc'))
    await userEvent.click(await within(said()).findByRole('button', { name: 'Mở việc' }))
    expect(await screen.findByRole('heading', { name: /^task, \/design\/task\/DT-2/ })).toBeTruthy()
  })
})

describe('DesignClaimable: someone else was first', () => {
  /** The task is another's by the time the claim comes. */
  const lose = () => {
    server.refusal = refused('Task đã giao cho người khác.')
    server.tasks = server.tasks.filter((task) => task.name !== 'DT-2')
  }

  it('says who, proposes the most urgent left, and the card goes', async () => {
    renderScreen()
    const button = await claimButton('Mèo trong cốc')
    lose()
    await userEvent.click(button)
    expect(await screen.findByText('Bưởi đã nhận trước bạn')).toBeTruthy()
    expect(said().textContent).toContain('Bưởi đã nhận “Mèo trong cốc” trước bạn. Gấp nhất còn lại: Vòng hoa tên riêng, hạn 24/12 13:30.')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Mèo trong cốc' })).toBeNull(), { timeout: 6000 })
    server.refusal = null
    await userEvent.click(within(said()).getByRole('button', { name: 'Nhận việc này' }))
    expect(await screen.findByRole('dialog', { name: 'Nhận việc' })).toBeTruthy()
  })

  it('says someone else when the task cannot be read any more', async () => {
    renderScreen()
    const button = await claimButton('Mèo trong cốc')
    lose()
    server.fails.add('task')
    await userEvent.click(button)
    expect(await screen.findByText('Người khác đã nhận trước bạn')).toBeTruthy()
  })

  it('closes the step that asked for a category', async () => {
    server.sheet = sheet({ task: fields({ name: 'DT-1', designer: OTHER_DESIGNER, designer_name: 'Bưởi' }) })
    renderScreen()
    await userEvent.click(await claimButton('Vòng hoa tên riêng'))
    const step = await screen.findByRole('dialog', { name: 'Nhận việc' })
    server.refusal = refused('Task đã giao cho người khác.')
    await userEvent.click(within(step).getByRole('combobox'))
    await userEvent.click(await screen.findByRole('option', { name: /Đổi tên/ }))
    await userEvent.click(within(step).getByRole('button', { name: 'Nhận việc' }))
    expect(await screen.findByText('Bưởi đã nhận trước bạn')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says the words of the server when the task is still free', async () => {
    server.sheet = sheet({ task: fields({ name: 'DT-2', designer: null, designer_name: null }) })
    renderScreen()
    const button = await claimButton('Mèo trong cốc')
    server.refusal = refused('Task đã đổi trạng thái, tải lại để xem.')
    await userEvent.click(button)
    await waitFor(() => expect(said().textContent).toContain('Task đã đổi trạng thái, tải lại để xem.'))
    expect(screen.queryByText(/đã nhận trước bạn/)).toBeNull()
  })
})

describe('DesignClaimable: the design requests of before', () => {
  it.each([
    ['how many there are', 3, false, 'Yêu cầu kiểu cũ 3'],
    ['that there are none', 0, false, 'Yêu cầu kiểu cũ 0'],
    ['no number when they cannot be read', 3, true, 'Yêu cầu kiểu cũ'],
  ])('leads there, saying %s', async (_case, old, fails, name) => {
    server.old = old
    if (fails) server.fails.add('work')
    renderScreen()
    await card('Mèo trong cốc')
    expect((await screen.findByRole('link', { name })).getAttribute('href')).toBe('/design/requests/old')
  })

  it('sends the link of one on, with all it says', async () => {
    renderScreen('/design/requests?design_request=DRQ-1&x=2')
    expect(await screen.findByRole('heading', { name: 'old, /design/requests/old?design_request=DRQ-1&x=2' })).toBeTruthy()
    expect(server.calls).toEqual([])
  })
})

describe('DesignClaimable: a task changes elsewhere', () => {
  it('reads the list again', async () => {
    renderScreen()
    await card('Mèo trong cốc')
    server.tasks = [ORDER]
    act(() => live.changed?.())
    await waitFor(() => expect(clear()).toEqual(['Vòng hoa tên riêng']))
  })
})
