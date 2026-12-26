// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, type Query, type UiError } from '@vet/ui'
import { bootOf, bootState, mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import { DESIGNER, fields, options, row, sheet } from '../../test-support/design-board-fixtures'
import type { ListContext } from '../../lib/list-context'
import type { DesignBoardFilters, DesignTaskRow } from '../../types/design-board'
import { DesignLookup } from './lookup'

const reload = vi.fn()
const live = vi.hoisted(() => ({ changed: undefined as (() => void) | undefined }))
const state: {
  tasks: DesignTaskRow[]
  total: number | null
  rows: Query<{ rows: DesignTaskRow[]; total: number }> | null
  link: string | null
  views: { views: { name: string; title: string; query: string }[]; default: { name: string; title: string; query: string } | null }
  lists: string[]
  asked: { filters: DesignBoardFilters; page: number; sort: string }[]
} = { tasks: [], total: null, rows: null, link: null, views: { views: [], default: null }, lists: [], asked: [] }
const last = () => state.asked.at(-1)!

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('@vet/ui-src/lib/saved-views', async (original) => ({
  ...(await original<object>()),
  useSavedViews: (list: string) => {
    state.lists.push(list)
    return query({ ...state.views, can_share: false, params: ['view', 'lanes', 'store', 'due', 'legacy', 'mine', 'cond', 'status'] })
  },
  useSaveView: () => ({ run: vi.fn(), busy: false }),
  useSetDefaultView: () => ({ run: vi.fn(), busy: false }),
  useDeleteView: () => ({ run: vi.fn(), busy: false }),
}))
vi.mock('../../lib/design-board-realtime', () => ({
  useDesignTaskChanged: (onChange: () => void) => {
    live.changed = onChange
  },
}))
vi.mock('./board', () => ({ DesignBoard: ({ scope, gridOnly }: { scope?: string; gridOnly?: boolean }) => <h1>{`grid ${scope ?? 'all'} ${gridOnly}`}</h1> }))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignBoardOptions: () => query(options({ requesters: [{ name: 'seller@example.test', full_name: 'Khoa' }], products: [{ name: 'MUG', label: 'Mug gốm' }] })),
  useDesignRows: (filters: DesignBoardFilters, page: number, sort: string) => {
    state.asked.push({ filters, page, sort })
    return { ...(state.rows ?? query({ rows: state.tasks, total: state.total ?? state.tasks.length })), reload }
  },
  useDesignTask: (name: string | null) => query(name ? sheet({ task: fields({ name, is_legacy: 1, legacy_url: state.link }) }) : null),
  useCreateDesignTask: () => ({ run: vi.fn(), busy: false }),
  useSkuLookup: () => query(null),
  useDesignDuplicates: () => query([]),
}))

const TASKS = [
  row({ name: 'DT-1', sku: 'HOODIE-1', theme: 'Hoodie tên khách', status: 'returned', designer: DESIGNER, designer_name: 'Designer One', deadline: '2026-12-21 17:00:00', overdue: true, cover: 'https://img.example.test/1.webp' }),
  row({ name: 'DT-2', sku: 'MUG-2', theme: 'Mug ngày cưới', work_type: 'order' }),
  row({ name: 'LK-3', sku: 'CAP-3', theme: 'Mũ cũ', status: 'done', is_legacy: 1 }),
]
const READ = ['design.board.read']
const LEAD = [...READ, 'design.task.create', 'design.task.manage', 'design.points.manage']

function TaskPage() {
  const { state: sent } = useLocation()
  return <h1 data-sent={JSON.stringify(sent)}>task open</h1>
}
const sent = async () => JSON.parse((await screen.findByRole('heading', { name: 'task open' })).dataset.sent!) as ListContext

function open(url = '/design/board', { features = READ, roles = ['VET Seller'] }: { features?: string[]; roles?: string[] } = {}) {
  bootState.boot = bootOf(roles, { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'reader@example.test', full_name: 'Reader', roles }}>
          <Routes>
            <Route path="/design/board" element={<DesignLookup />} />
            <Route path="/design/task/:name" element={<TaskPage />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}
const param = (key: string) => new URLSearchParams(window.location.search).get(key)
const table = () => screen.getByRole('table', { name: 'Bảng thiết kế' })
const tags = () => within(screen.getByRole('group', { name: 'Lọc đang bật' })).getAllByRole('button', { name: /^Bỏ lọc/ }).map((button) => button.getAttribute('aria-label')!.replace('Bỏ lọc ', ''))
const pick = (label: string, value: string) => userEvent.selectOptions(within(screen.getByRole('group', { name: 'Bộ lọc' })).getByRole('combobox', { name: label }), value)
const view = (name: string) => within(screen.getByRole('group', { name: 'Góc nhìn' })).getByRole('button', { name })

beforeEach(() => {
  mockViewport(1440)
  Object.assign(state, { tasks: TASKS, total: null, rows: null, link: null, views: { views: [], default: null }, lists: [], asked: [] })
  reload.mockReset()
  window.localStorage.clear()
})
afterEach(settleThenCleanup)

describe('the lookup list', () => {
  it('reads every task, the open ones first, and marks the column a person orders it by', async () => {
    open()
    expect(last()).toEqual({ filters: {}, page: 1, sort: 'open_first' })
    expect(within(table()).getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Task', 'Trạng thái', 'Loại', 'Store', 'Designer', 'Hạn'])
    const due = () => within(table()).getByRole('columnheader', { name: 'Hạn' })
    // Closed tasks follow the open ones: no column alone says that, so none is marked and the words do.
    const marked = () => within(table()).getAllByRole('columnheader').filter((head) => ['ascending', 'descending'].includes(head.getAttribute('aria-sort') ?? ''))
    expect(marked()).toEqual([])
    expect(screen.getByText('Việc đang mở trước, xếp theo hạn')).toBeTruthy()
    expect(screen.getByText('Chưa lọc gì')).toBeTruthy()

    await userEvent.click(within(due()).getByRole('button'))
    expect(last().sort).toBe('due asc')
    expect(due().getAttribute('aria-sort')).toBe('ascending')
    expect(marked()).toHaveLength(1)
    expect(screen.queryByText('Việc đang mở trước, xếp theo hạn')).toBeNull()
    await waitFor(() => expect(param('sort')).toBe('due asc'))
    await userEvent.click(within(due()).getByRole('button'))
    expect(last().sort).toBe('due desc')
    expect(due().getAttribute('aria-sort')).toBe('descending')
    for (const [name, sort] of [['Task', 'theme asc'], ['Trạng thái', 'work asc'], ['Designer', 'designer asc']] as const) {
      await userEvent.click(within(within(table()).getByRole('columnheader', { name })).getByRole('button'))
      expect(last().sort).toBe(sort)
      expect(within(table()).getByRole('columnheader', { name }).getAttribute('aria-sort')).toBe('ascending')
    }
    // Neither the kind nor the store can be ordered by at the database.
    for (const name of ['Loại', 'Store']) expect(within(within(table()).getByRole('columnheader', { name })).queryByRole('button')).toBeNull()
    for (const sort of ['due asc', 'due desc', 'open_first']) {
      await userEvent.click(within(due()).getByRole('button'))
      expect(last().sort).toBe(sort)
    }
    expect(marked()).toEqual([])
    // The address is written a moment after the list is read.
    await waitFor(() => expect(param('sort')).toBeNull())
  })

  it.each([
    ['sku desc', 'sku desc', null, 'Xếp theo SKU, giảm dần'],
    ['done_day desc', 'done_day desc', null, 'Xếp theo Ngày xong, giảm dần'],
    ['requested_at', 'requested_at asc', null, 'Xếp theo Ngày yêu cầu, tăng dần'],
    ['priority desc', 'priority desc', null, 'Xếp theo Ưu tiên, giảm dần'],
    ['deadline asc', 'due asc', 'Hạn', null],
    ['deadline desc', 'due desc', 'Hạn', null],
    ['due asc', 'due asc', 'Hạn', null],
    ['theme desc', 'theme desc', 'Task', null],
    ['queue&assigned=me', 'queue', null, 'Xếp theo hạn, việc chờ duyệt sau cùng'],
    // Not an order here: the server refuses the first two, and reads the queue of anyone else as none.
    ['points desc', 'open_first', null, 'Việc đang mở trước, xếp theo hạn'],
    ['sku down', 'open_first', null, 'Việc đang mở trước, xếp theo hạn'],
    ['queue', 'open_first', null, 'Việc đang mở trước, xếp theo hạn'],
    ['deadline', 'open_first', null, 'Việc đang mở trước, xếp theo hạn'],
  ])('orders by "%s" of a link or a saved view as %s, and says so', (sort, asked, column, text) => {
    open(`/design/board?sort=${sort}`)
    expect(last().sort).toBe(asked)
    const marked = within(table()).getAllByRole('columnheader').filter((head) => ['ascending', 'descending'].includes(head.getAttribute('aria-sort') ?? ''))
    expect(marked.map((head) => head.textContent)).toEqual(column ? [column] : [])
    if (text) expect(screen.getByText(text)).toBeTruthy()
    else expect(screen.queryByText(/^Xếp theo|^Việc đang mở/)).toBeNull()
  })

  it('takes a filter from each control, says it, and takes it off', async () => {
    open('/design/board?page=2', { features: READ })
    state.total = 60
    await pick('Store', 'E2EDS')
    await userEvent.click(view('Trả đơn khách'))
    await pick('Trạng thái', 'open')
    await pick('Designer', 'none')
    await pick('Hạn', 'today')
    await pick('Nguồn', '0')
    expect(last()).toMatchObject({ page: 1, filters: { design_store: 'E2EDS', scope: 'order', open: 1, unassigned: 1, due: 'today', legacy: 0 } })
    expect(tags()).toEqual(['Store: Demo design store', 'Trạng thái: Đang mở', 'Designer: Chưa giao', 'Hạn: Hôm nay', 'Nguồn: Task ERP'])
    await pick('Trạng thái', 'submitted')
    await pick('Designer', DESIGNER)
    expect(last().filters).toMatchObject({ status: 'submitted', designer: DESIGNER })
    expect(last().filters).not.toHaveProperty('open')
    expect(last().filters).not.toHaveProperty('unassigned')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ lọc Hạn: Hôm nay' }))
    expect(last().filters).not.toHaveProperty('due')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    expect(last().filters).toEqual({})
    await waitFor(() => expect(window.location.search).toBe(''))
  })

  it('keeps a filter picked while a search is still waiting', () => {
    vi.useFakeTimers()
    try {
      open()
      fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm số đơn, SKU, mã task' }), { target: { value: 'MUG' } })
      act(() => void vi.advanceTimersByTime(100))
      fireEvent.change(screen.getByRole('combobox', { name: 'Hạn' }), { target: { value: 'overdue' } })
      act(() => void vi.advanceTimersByTime(1000))
      expect(last().filters).toEqual({ find: 'MUG', due: 'overdue' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes from view to view, each filter of the person kept', async () => {
    open('/design/board?store=E2EDS&view=gallery&q=MUG&page=2')
    const own = { design_store: 'E2EDS', find: 'MUG' }
    for (const [name, filters] of [
      ['Trả đơn khách', { scope: 'order' }],
      ['Mẫu store', { scope: 'templates' }],
      ['Trễ, chưa giao', { due: 'overdue', unassigned: 1 }],
      ['Video', { scope: 'video' }],
      ['Thiết kế công ty', { scope: 'internal' }],
      ['Tất cả', {}],
    ] as const) {
      await userEvent.click(view(name))
      expect(last()).toMatchObject({ page: 1 })
      expect(last().filters).toEqual({ ...own, ...filters })
      expect(view(name).getAttribute('aria-pressed')).toBe('true')
      expect(screen.getAllByRole('button', { pressed: true }).map((button) => button.textContent)).toEqual(['Ảnh', name])
    }
    expect(param('view')).toBe('gallery')
  })

  it('keeps the filters of the view left behind gone when more views are chosen before the screen drew the address', async () => {
    open('/design/board?due=overdue&unassigned=1', { features: LEAD })
    const write = window.history.replaceState.bind(window.history)
    // React draws a new address in a transition. The two clicks here come before it did, as on a busy machine.
    const spy = vi.spyOn(window.history, 'replaceState').mockImplementationOnce((...args) => {
      write(...args)
      queueMicrotask(() => {
        view('Thiết kế công ty').click()
        queueMicrotask(() => view('Tất cả').click())
      })
    })
    const before = state.asked.length
    await userEvent.click(view('Video'))
    await waitFor(() => expect([view('Tất cả').getAttribute('aria-pressed'), param('kind')]).toEqual(['true', null]))
    spy.mockRestore()
    expect(state.asked.slice(before).map((asked) => asked.filters).filter((filters) => filters.due || filters.unassigned)).toEqual([])
  })

  it('keeps the filters of "Trễ, chưa giao" from the list to the pictures and the grid', async () => {
    open('/design/board?due=overdue&unassigned=1', { features: LEAD })
    await userEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
    expect(last().filters).toEqual({ due: 'overdue', unassigned: 1 })
    expect(view('Trễ, chưa giao').getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Lưới' }))
    await waitFor(() => expect([param('view'), param('due'), param('unassigned')]).toEqual(['grid', 'overdue', '1']))
  })

  it('says how many tasks there are, and that filters narrow them', async () => {
    state.total = 1204
    open()
    expect(screen.getByText('1.204 task.')).toBeTruthy()
    await userEvent.click(view('Video'))
    expect(screen.getByText('1.204 task khớp bộ lọc.')).toBeTruthy()
  })

  it('opens a task on its page with the list it came from', async () => {
    state.total = 60
    open('/design/board?due=overdue&page=2')
    await userEvent.click(within(table()).getByText('Trả đơn'))
    expect(window.location.pathname).toBe('/design/task/DT-2')
    expect(await sent()).toMatchObject({ from: 'board', back: '/design/board?due=overdue&page=2', names: ['DT-1', 'DT-2', 'LK-3'], params: { due: 'overdue' }, order: 'open_first', start: 25, total: 60 })
  })

  it('shows a task of Lark in a popup that only reads, with the way to Lark when there is one', async () => {
    state.link = 'https://lark.example.test/record/3'
    open()
    await userEvent.click(within(table()).getByText('Mũ cũ'))
    const popup = screen.getByRole('dialog', { name: 'Mũ cũ' })
    expect(popup.textContent).toContain('chỉ xem')
    expect(within(popup).getByRole('link', { name: 'Mở trên Lark' }).getAttribute('href')).toBe(state.link)
    expect(within(popup).queryByRole('link', { name: 'Mở trang task' })).toBeNull()
    await userEvent.click(within(popup).getAllByRole('button', { name: 'Đóng' })[0]!)
    state.link = null
    await userEvent.click(within(table()).getByText('Mũ cũ'))
    expect(screen.queryByRole('link', { name: 'Mở trên Lark' })).toBeNull()
  })

  it('shows a quick look for a press on the picture, and goes on from there', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Xem nhanh Hoodie tên khách' }))
    expect(window.location.pathname).toBe('/design/board')
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Hoodie tên khách' })).getByRole('link', { name: 'Mở trang task' }))
    expect((await sent()).from).toBe('board')
  })

  it('shows the same tasks and the same total as pictures', async () => {
    state.total = 60
    open('/design/board?kind=video')
    await userEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
    expect(last()).toMatchObject({ filters: { scope: 'video' }, sort: 'open_first' })
    const grid = screen.getByRole('list', { name: 'Ảnh task thiết kế' })
    expect(within(grid).getAllByRole('listitem')).toHaveLength(3)
    expect(within(grid).getByRole('button', { name: 'Xem nhanh Hoodie tên khách' }).className).toContain('aspect-[9/16]')
    expect(screen.getByText(/trong 60/)).toBeTruthy()
    await userEvent.click(within(grid).getByRole('link', { name: 'Mug ngày cưới' }))
    expect(window.location.pathname).toBe('/design/task/DT-2')
  })

  it('goes to the last page of an address past it, and to the default for an order that is none', async () => {
    state.total = 60
    open('/design/board?page=999&sort=x')
    await waitFor(() => expect(last()).toMatchObject({ page: 3, sort: 'open_first' }))
  })

  it('says what the server says of a kind that is none, with a way out', async () => {
    state.rows = { ...query<{ rows: DesignTaskRow[]; total: number }>(null), error: { kind: 'server', title: 'Không đọc được', detail: 'Bộ lọc không hợp lệ.', status: 417 } as UiError }
    open('/design/board?kind=zzz')
    expect(last().filters).toEqual({ scope: 'zzz' })
    expect(document.body.textContent).toContain('Bộ lọc không hợp lệ.')
    state.rows = null
    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá lọc' }).at(-1)!)
    expect(last().filters).toEqual({})
    expect(table()).toBeTruthy()
  })

  it('reads again when a task changes, and offers a way out of an empty list', async () => {
    state.tasks = []
    open('/design/board?due=today')
    live.changed?.()
    expect(reload).toHaveBeenCalled()
    expect(screen.getByText('Không có task nào khớp bộ lọc')).toBeTruthy()
    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá lọc' }).at(-1)!)
    expect(last().filters).toEqual({})
  })

  it('offers "Tạo task" to who may ask, but not among the tasks of orders', async () => {
    open('/design/board', { features: [...READ, 'design.task.create'] })
    expect(screen.getByRole('button', { name: 'Tạo task' })).toBeTruthy()
    await userEvent.click(view('Trả đơn khách'))
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
  })
})

describe('an address of before', () => {
  it.each([
    ['the reminder of late tasks', 'legacy=0&due=overdue', { legacy: 0, due: 'overdue' }, ['Hạn: Quá hạn', 'Nguồn: Task ERP']],
    ['the reminder of today', 'legacy=0&due=today', { legacy: 0, due: 'today' }, ['Hạn: Hôm nay', 'Nguồn: Task ERP']],
    ['the load of the team, of one person', `designer=${DESIGNER}&open=1&legacy=0`, { designer: DESIGNER, open: 1, legacy: 0 }, ['Trạng thái: Đang mở', 'Designer: Designer One', 'Nguồn: Task ERP']],
    ['the board of columns, by its lanes', 'view=board&lanes=designer&store=E2EDS', { design_store: 'E2EDS' }, ['Store: Demo design store']],
    ['the digest of a store', 'store=E2EDS&legacy=0', { design_store: 'E2EDS', legacy: 0 }, ['Store: Demo design store', 'Nguồn: Task ERP']],
    ['the overview, of a kind', 'view=list&kind=order&due=overdue&legacy=0', { scope: 'order', due: 'overdue', legacy: 0 }, ['Hạn: Quá hạn', 'Nguồn: Task ERP']],
    ['the overview, of a work type', 'view=list&status=returned&type=design&unassigned=1&legacy=0', { status: 'returned', work_type: 'design', unassigned: 1, legacy: 0 }, ['Trạng thái: Cần sửa', 'Designer: Chưa giao', 'Nguồn: Task ERP', 'Loại việc: Thiết kế']],
    [
      'filters with no control',
      'theme=Cat&category=CAT-WRAP&product=MUG&by=seller%40example.test&priority=2&from=2026-12-01&to=2026-12-05&done_from=2026-12-02&mine=1&asked=me&assigned=me&cover=1',
      { theme: 'Cat', category: 'CAT-WRAP', product: 'MUG', requested_by: 'seller@example.test', priority: 2, from: '2026-12-01', to: '2026-12-05', done_from: '2026-12-02', mine: 1, asked: 'me', assigned: 'me', cover: 1 },
      ['Giao cho tôi', 'Do tôi yêu cầu', 'Của tôi', 'Ưu tiên: Chỉ khẩn', 'Loại thiết kế: Mug wrap', 'Sản phẩm: Mug gốm', 'Người yêu cầu: Khoa', 'Chủ đề: Cat', 'Ngày tạo từ 01/12/2026 đến 05/12/2026', 'Ngày xong từ 02/12/2026', 'Có ảnh'],
    ],
  ])('of %s opens the list it names, with each filter as a tag', (_of, search, filters, said) => {
    open(`/design/board?${search}`)
    expect(last().filters).toEqual(filters)
    expect(tags()).toEqual(said)
    expect(table()).toBeTruthy()
  })

  it('takes off the filters with no control', async () => {
    open('/design/board?theme=Cat&priority=1&store=E2EDS')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ lọc Chủ đề: Cat' }))
    expect(last().filters).toEqual({ priority: 1, design_store: 'E2EDS' })
  })

  it('of a saved view of the board of columns applies as a list, its conditions kept', async () => {
    const cond = JSON.stringify(['all', ['quantity', 'gt', '2'], ['has_sales', 'yes']])
    state.views.views = [{ name: 'V1', title: 'Nhiều món', query: new URLSearchParams({ view: 'board', lanes: 'designer', cond }).toString() }]
    open('/design/board?due=today')
    await userEvent.click(screen.getByRole('button', { name: 'Bộ lọc đã lưu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Nhiều món/ }))
    await waitFor(() => expect(last().filters).toEqual({ cond: { match: 'all', rows: [{ field: 'quantity', op: 'gt', value: '2' }, { field: 'has_sales', op: 'yes' }] } }))
    await waitFor(() => expect(tags()).toEqual(['Số lượng lớn hơn 2', 'Có Sales: Có']))
    expect(table()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ lọc Có Sales: Có' }))
    expect(last().filters).toEqual({ cond: { match: 'all', rows: [{ field: 'quantity', op: 'gt', value: '2' }] } })
  })
})

describe('the saved views', () => {
  it.each([[null, 'design_board'], ['order', 'design_board_order'], ['templates', 'design_board_templates'], ['video', 'design_board_video'], ['internal', 'design_board_internal']])('of the kind %s are of their own list, and stay in it', async (kind, list) => {
    state.views.views = [{ name: 'V1', title: 'Gấp', query: 'due=today' }]
    open(`/design/board${kind ? `?kind=${kind}` : ''}`)
    expect(state.lists.at(-1)).toBe(list)
    await userEvent.click(screen.getByRole('button', { name: 'Bộ lọc đã lưu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Gấp/ }))
    await waitFor(() => expect(last().filters).toEqual({ due: 'today', ...(kind && { scope: kind }) }))
    expect(state.lists.at(-1)).toBe(list)
  })

  it('of the company start the kind the screen opened on, not one chosen after', async () => {
    state.views.default = { name: 'D', title: 'Chung', query: 'legacy=0' }
    open('/design/board?kind=video')
    await waitFor(() => expect(last().filters).toEqual({ legacy: 0, scope: 'video' }))
    // Its filter stays as any other of the person's, and once taken off it does not come back with a kind.
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ lọc Nguồn: Task ERP' }))
    await userEvent.click(view('Trả đơn khách'))
    expect(last().filters).toEqual({ scope: 'order' })
  })

  it('are not for a design partner, who still reads the list', () => {
    open('/design/board', { features: [...READ, 'design.task.manage'], roles: ['VET Design Partner'] })
    expect(table()).toBeTruthy()
    expect(state.lists).toEqual([])
    expect(screen.queryByRole('button', { name: /Bộ lọc đã lưu/ })).toBeNull()
  })
})

describe('the grid', () => {
  it('is for the Creative Lead alone, of the kind in view', async () => {
    open('/design/board?kind=order', { features: LEAD })
    await userEvent.click(screen.getByRole('button', { name: 'Lưới' }))
    expect(screen.getByRole('heading', { name: 'grid order true' })).toBeTruthy()
  })

  it.each([['a design partner', 'VET Design Partner'], ['Staff', 'VET Staff']])('reads as the list for %s with "design.task.manage"', (_who, role) => {
    open('/design/board?view=grid', { features: [...READ, 'design.task.manage'], roles: [role] })
    expect(table()).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Lưới' })).toBeNull()
  })

  it('and the list are for who reads the board', () => {
    open('/design/board', { features: ['catalog.read'] })
    expect(screen.queryByRole('table')).toBeNull()
    expect(state.asked).toEqual([])
  })
})

describe('on a phone', () => {
  beforeEach(() => mockViewport(390))

  it('picks the filters in a popup and applies them at once', async () => {
    open('/design/board?theme=Cat')
    expect(screen.queryByRole('combobox', { name: 'Hạn' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Bộ lọc (1)' }))
    const popup = screen.getByRole('dialog', { name: 'Bộ lọc' })
    await userEvent.selectOptions(within(popup).getByRole('combobox', { name: 'Hạn' }), 'overdue')
    await userEvent.selectOptions(within(popup).getByRole('combobox', { name: 'Designer' }), 'none')
    expect(last().filters).toEqual({ theme: 'Cat' })
    await userEvent.click(within(popup).getByRole('button', { name: 'Áp dụng' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(last().filters).toEqual({ theme: 'Cat', due: 'overdue', unassigned: 1 })
    expect(screen.getByRole('button', { name: 'Bộ lọc (3)' })).toBeTruthy()
  })

  it('opens a task by its card, and a task of Lark in the popup', async () => {
    open()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Xem nhanh/ })).toBeNull()
    await userEvent.click(screen.getByText('Mũ cũ'))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Mũ cũ' })).getAllByRole('button', { name: 'Đóng' })[0]!)
    await userEvent.click(screen.getByText('Mug ngày cưới'))
    expect(window.location.pathname).toBe('/design/task/DT-2')
  })
})
