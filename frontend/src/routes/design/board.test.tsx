// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, SessionProvider, todayInVietnam, type UiError, type Query } from '@vet/ui'
import { bootOf, bootState, settleThenCleanup, mockViewport, query } from '@vet/ui/test-support'
import { mockListSizes } from '../../test-support/list-sizes'
import { choose, listed } from '../../test-support/combobox'
import { pickDayIn } from '../../test-support/pickers'
import { actions, board, card, fields, options, round, row, sheet, DESIGNER, NOT_NOW, NO_RIGHT, OTHER_DESIGNER } from '../../test-support/design-board-fixtures'
import type { DesignGrid } from '../../lib/design-board-api'
import type { DesignBoardColumns, DesignBoardFilters, DesignBoardScope, DesignFilterTotals, DesignTaskCard, DesignBoardOptions, DesignDuplicate, DesignSkuSuggestion, DesignTaskRow, DesignTaskRows, DesignTaskSheet, DesignThemeSuggestion } from '../../types/design-board'
import { countScope, DesignBoard, overviewLink } from './board'
import { CHECKING, NO_MOVE } from './board-drag'

/** The line of the totals of the filters, among the other live regions of the screen. */
const totalsLine = () => screen.queryAllByRole('status').find((entry) => / task · Điểm task /.test(entry.textContent ?? ''))

const state: {
  board: Query<DesignBoardColumns>
  rows: Query<DesignTaskRows>
  /** The rows of the Lark history, when a test tells them apart from the others. */
  larkRows: Query<DesignTaskRows> | null
  sheet: DesignTaskSheet | null
  /** What the duplicate notice of the create dialog is told. */
  duplicates: DesignDuplicate[]
  /** Whether the person sees any task at all, as the options say. */
  hasTasks: boolean
  boardAsked: DesignBoardFilters[]
  /** What the search boxes offer, and what they were asked with. */
  suggest: { theme: DesignThemeSuggestion[]; q: DesignSkuSuggestion[] }
  suggestAsked: { field: 'theme' | 'q'; filters: DesignBoardFilters }[]
  rowsAsked: { filters: DesignBoardFilters; page: number; sort: string }[]
  shownAsked: object[]
  /** What the toolbar's total is told, and what it was asked with. */
  totals: DesignFilterTotals | null
  totalsAsked: { filters: DesignBoardFilters; byColumn: boolean }[]
  /** Adds a store of the company's own work to the options. */
  internalStore: boolean
} = { board: query<DesignBoardColumns>(null), rows: query<DesignTaskRows>(null), larkRows: null, sheet: null, duplicates: [], hasTasks: true, boardAsked: [], suggest: { theme: [], q: [] }, suggestAsked: [], rowsAsked: [], shownAsked: [], totals: null, totalsAsked: [], internalStore: false }
const columnRun = vi.fn()
const totalsReload = vi.fn()
const patchRun = vi.fn()
const live = vi.hoisted(() => ({ moves: undefined as ((names: string[] | null) => void) | undefined, gap: 0 }))
const createRun = vi.fn()
const readRun = vi.fn()
const claimRun = vi.fn()
const unclaimRun = vi.fn()
const resumeRun = vi.fn()
const pauseRun = vi.fn()
/** The moves the board showed at once: the card and the column it was sent to. */
const moved: [string, unknown][] = []
const assignRun = vi.fn()
const priorityRun = vi.fn()
const optionQueries = new Map<string, Query<DesignBoardOptions>>()
const gridAnswers = new WeakMap<object, { group: string; answer: DesignGrid }>()
const updateRun = vi.fn()
const changeCategoryRun = vi.fn()

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
// The real auto-scroll, watched: which boxes were registered to scroll while a card is held.
vi.mock('@atlaskit/pragmatic-drag-and-drop-auto-scroll/element', async (original) => {
  const real = await original<typeof import('@atlaskit/pragmatic-drag-and-drop-auto-scroll/element')>()
  return { ...real, autoScrollForElements: vi.fn(real.autoScrollForElements) }
})
vi.mock('../../lib/design-board-realtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-realtime')>()),
  useDesignTaskMoves: (onMoves: (names: string[] | null) => void, gap: number) => {
    live.moves = onMoves
    live.gap = gap
  },
}))
// The saved views of the board are the Workspace's menu, checked in erp; here it reads nothing.
vi.mock('@vet/ui-src/components/saved-views-menu', () => ({ SavedViewsMenu: ({ list }: { list: string }) => <i data-testid="saved-views" data-list={list} /> }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  // A low cap, so a column reaches it with a few cards.
  DESIGN_SHOWN_MAX: 3,
  useDesignSuggest: (field: 'theme' | 'q', filters: DesignBoardFilters, enabled: boolean) => {
    if (!enabled || !filters[field]) return query(null)
    state.suggestAsked.push({ field, filters })
    return query(state.suggest[field])
  },
  // One answer per `hasTasks`, as the real hook gives one until the options change: a new object on each render would
  // make the board read the options again and redraw the grid under a click.
  useDesignBoardOptions: () => {
    const key = `${state.hasTasks}|${state.internalStore}`
    if (!optionQueries.has(key)) {
      const base = options()
      const stores = state.internalStore ? [...base.stores, { name: 'VET', label: 'VET company', status: 'live' as const, default_designer: null, may_ask: true, internal: 1 as const }] : base.stores
      optionQueries.set(key, query({ ...base, stores, has_tasks: state.hasTasks }))
    }
    return optionQueries.get(key) as Query<DesignBoardOptions>
  },
  useDesignFilterTotals: (filters: DesignBoardFilters, enabled = true, byColumn = false) => {
    if (enabled) state.totalsAsked.push({ filters, byColumn })
    return { ...query(enabled ? state.totals : null), reload: totalsReload }
  },
  useDesignBoard: (filters: DesignBoardFilters, enabled: boolean, shown?: object) => {
    if (enabled) state.boardAsked.push(filters)
    if (enabled) state.shownAsked.push(shown ?? {})
    return state.board
  },
  useDesignRows: (filters: DesignBoardFilters, page: number, sort: string, enabled: boolean) => {
    if (enabled) state.rowsAsked.push({ filters, page, sort })
    return (filters.legacy && state.larkRows) || state.rows
  },
  // The grid as the server would answer for the rows of `state.rows`, kept while those rows are, as the real hook keeps its answer.
  useDesignGrid: (filters: DesignBoardFilters, _sort: string, group: string, enabled: boolean) => {
    if (enabled) state.rowsAsked.push({ filters, page: 0, sort: 'grid' })
    const found = state.rows
    const cached = gridAnswers.get(found)
    if (cached?.group === group) return cached.answer
    const data = found.data
    const key = (one: DesignTaskRow) => (group ? String((one as unknown as Record<string, unknown>)[group] ?? '') : '')
    const keys = [...new Set((data?.rows ?? []).map(key))]
    const of = (name: string) => (data?.rows ?? []).filter((one) => key(one) === name)
    const answer = {
      totals: data && {
        total: data.total,
        sums: { rounds_count: data.rows.reduce((all, one) => all + one.rounds_count, 0), points: 0, ...(data.rows.some((one) => one.sales !== undefined) ? { sales: 0 } : {}) },
        groups: group ? keys.map((name) => ({ key: name, label: null, count: of(name).length, points: 0 })) : null,
      },
      rows: Object.fromEntries(keys.map((name) => [name, of(name)])),
      loading: new Set<string>(),
      failed: {},
      done: new Set<string>(),
      error: found.error,
      offline: found.offline,
      reload: found.reload,
      more: vi.fn(),
      asked: () => 0,
      fresh: 0,
    }
    gridAnswers.set(found, { group, answer })
    return answer
  },
  useDesignTaskRead: () => ({ run: readRun, busy: false }),
  useDesignColumnPage: () => ({ run: columnRun, busy: false }),
  useDesignTask: (name: string | null) => query(name && state.sheet?.task.name === name ? state.sheet : null),
  useBoardPatch: () => patchRun,
  useOptimisticMove: () => (task: string, to: unknown, run: () => Promise<unknown>) => {
    moved.push([task, to])
    return run()
  },
  useCreateDesignTask: () => ({ run: createRun, busy: false }),
  useSkuLookup: () => query(null),
  useDesignDuplicates: () => query(state.duplicates),
  ...Object.fromEntries(
    ['Claim', 'Resume', 'Approve', 'Return', 'Assign', 'Update', 'Submit', 'Pause', 'Void', 'Revise', 'Annotate']
      .map((move) => `use${move}DesignTask`)
      .concat(['useVoidDesignSku', 'useWithdrawDesignApproval', 'useLockDesignPoints', 'useChangeDesignCategory', 'useAddDesignPin', 'useAddDesignComment', 'useRemoveDesignPin', 'useSetDesignPriority'])
      .map((hook) => [hook, () => ({ run: vi.fn(), busy: false })]),
  ),
  useClaimDesignTask: () => ({ run: claimRun, busy: false }),
  useUnclaimDesignTask: () => ({ run: unclaimRun, busy: false }),
  useResumeDesignTask: () => ({ run: resumeRun, busy: false }),
  useCancelDesignFix: () => ({ run: vi.fn(), busy: false }),
  usePauseDesignTask: () => ({ run: pauseRun, busy: false }),
  usePrefetchDesignTask: () => vi.fn(),
  useAssignDesignTask: () => ({ run: assignRun, busy: false }),
  useSetDesignPriority: () => ({ run: priorityRun, busy: false }),
  useUpdateDesignTask: () => ({ run: updateRun, busy: false }),
  useChangeDesignCategory: () => ({ run: changeCategoryRun, busy: false }),
}))

const READ = 'design.board.read'
const SELLER = [READ, 'design.task.create', 'design.task.decide']

const USER = 'seller@example.test'
const PRESET_KEY = `vet.design.board.preset:${USER}`
/** Where the board remembers which Lark groups the person opened or folded. */
const LARK_KEY = `vet.design-lark-folded:${USER}`
/** Every Lark group open, as a person who opened them all has it. */
const openLark = () => window.localStorage.setItem(LARK_KEY, JSON.stringify({ todo: false, in_progress: false }))
/** What a designer's queue asks the server: their tasks that are not done or void. */
const QUEUE = { assigned: 'me', open: 1 } as const

/** Opens the panel "Lọc" (a popover on a computer, a sheet on a phone) unless it is open, and returns it. */
async function openFilter() {
  const open = screen.queryByRole('dialog', { name: 'Lọc' })
  if (open) return open
  await userEvent.click(await screen.findByRole('button', { name: /^Lọc( \(\d+\))?$/ }))
  return screen.findByRole('dialog', { name: 'Lọc' })
}

/** Presses the choice `label` of the group `group` of the panel. */
async function press(panel: HTMLElement, group: string, label: string) {
  await userEvent.click(within(within(panel).getByRole('group', { name: group })).getByRole('button', { name: label }))
}

/** Opens the menu "Hiển thị" of the board's view options. */
async function openDisplay() {
  await userEvent.click(await screen.findByRole('button', { name: 'Hiển thị' }))
  return screen.findByRole('menu', { name: 'Hiển thị' })
}

function renderBoard(url: string, features: string[] = SELLER, roles: string[] = ['VET Seller'], scope?: DesignBoardScope) {
  bootState.boot = bootOf(roles, { features })
  bootState.pending = false
  window.history.pushState({}, '', url)
  // A new tree each time: React re-renders nothing for the element it already has.
  const tree = () => (
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: 'seller@example.test', full_name: 'Seller', roles }}>
          <Routes>
            <Route path="/design/*" element={<DesignBoard scope={scope} />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>
  )
  const view = render(tree())
  return Object.assign(view, { again: () => view.rerender(tree()) })
}

const lastBoardFilters = () => state.boardAsked.at(-1)
// A phone shows each column as the panel of its tab.
const column = (name: RegExp) => screen.queryByRole('region', { name }) ?? screen.getByRole('tabpanel', { name })

beforeEach(() => {
  mockViewport(1440)
  bootState.offline = false
  // Most tests look at the board as it is asked for, not at the first view of a role.
  window.localStorage.clear()
  window.localStorage.setItem(PRESET_KEY, 'all')
  for (const scope of ['templates', 'video', 'order', 'internal']) window.localStorage.setItem(`${PRESET_KEY}:${scope}`, 'all')
  state.board = query(board())
  state.rows = query({ rows: [], total: 0 })
  state.larkRows = null
  state.sheet = null
  state.duplicates = []
  state.hasTasks = true
  optionQueries.clear()
  state.boardAsked = []
  state.suggest = { theme: [], q: [] }
  state.suggestAsked = []
  state.rowsAsked = []
  state.shownAsked = []
  state.totals = null
  state.totalsAsked = []
  state.internalStore = false
  totalsReload.mockReset()
  columnRun.mockReset()
  patchRun.mockReset().mockResolvedValue('patched')
  createRun.mockReset()
  readRun.mockReset()
  claimRun.mockReset()
  unclaimRun.mockReset()
  resumeRun.mockReset()
  pauseRun.mockReset()
  moved.length = 0
  assignRun.mockReset()
  priorityRun.mockReset()
  updateRun.mockReset()
  changeCategoryRun.mockReset()
})
afterEach(settleThenCleanup)

describe('DesignBoard access and states', () => {
  it('is the not-found page for a person without the board', () => {
    renderBoard('/design/board', [])
    expect(screen.getByText('Không tìm thấy màn này')).toBeTruthy()
  })

  it('shows only the sheet of the task in the address to a Fulfillment person without the board, and reads no board', async () => {
    state.sheet = sheet({ task: fields({ work_type: 'order', placement: 'front' }) })
    renderBoard('/design/board?task=DT-0001', ['fulfillment.design_task'], ['VET Coordinator'])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.queryByText('Không tìm thấy màn này')).toBeNull()
    expect(state.boardAsked).toEqual([])
  })

  it('has nothing to show a Fulfillment person without the board when no task is in the address', () => {
    renderBoard('/design/board', ['fulfillment.design_task'], ['VET Coordinator'])
    expect(screen.getByText('Không tìm thấy màn này')).toBeTruthy()
  })

  it('says there is no network instead of a skeleton that never ends, and tries again on request', async () => {
    state.board = query<DesignBoardColumns>(null, { offline: true })
    renderBoard('/design/board')
    expect(screen.getByText('Không có mạng')).toBeTruthy()
    expect(screen.queryByLabelText('Đang tải bảng')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(state.board.reload).toHaveBeenCalledTimes(1)
  })

  it('says there is no network when the boot itself cannot load offline', () => {
    bootState.offline = true
    renderBoard('/design/board')
    expect(screen.getByText('Không có mạng')).toBeTruthy()
    expect(screen.queryByLabelText('Đang tải bảng')).toBeNull()
  })

  it('shows a skeleton while the board loads', () => {
    state.board = query<DesignBoardColumns>(null, { loading: true })
    renderBoard('/design/board')
    expect(screen.getByRole('status', { name: 'Đang tải bảng' })).toBeTruthy()
  })

  it('keeps the cards of the last filter, dimmed and busy, while another filter loads', () => {
    state.board = query(board([card({ status: 'todo' })]), { loading: true })
    renderBoard('/design/board')
    const busy = column(/Chờ làm/).closest('[aria-busy]')
    expect(busy?.getAttribute('aria-busy')).toBe('true')
    expect(busy?.className).toContain('opacity-60')
  })

  it('glides a copy of a card that moved to another column from its old place, over the column that scrolls, and no card of the first board', () => {
    const glide = vi.fn<(frames: { transform?: string; visibility?: string }[]) => unknown>(() => ({ addEventListener: vi.fn() }))
    Element.prototype.animate = glide as unknown as Element['animate']
    document.getAnimations = () => []
    // jsdom lays nothing out: each column is a strip 200px wide, and a card's box is where its column is.
    const strip: Record<string, number> = { todo: 0, in_progress: 200 }
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { left: strip[this.closest<HTMLElement>('[data-column]')?.dataset.column ?? ''] ?? 0, top: 0, width: 100, height: 50 } as DOMRect
    })
    try {
      state.board = query(board([card({ name: 'a', status: 'todo' }), card({ name: 'b', status: 'todo' })]))
      const view = renderBoard('/design/board')
      expect(glide).not.toHaveBeenCalled()
      state.board = query(board([card({ name: 'a', status: 'in_progress' }), card({ name: 'b', status: 'todo' })]))
      view.again()
      // A copy flies free of the column's scrolling box (a fixed box on the page) while the real card waits hidden in its new column.
      expect(glide).toHaveBeenCalledTimes(2)
      const ghost = document.body.querySelector<HTMLElement>(':scope > [data-flip-ghost="a"]')
      expect(ghost?.style.position).toBe('fixed')
      expect(ghost?.hasAttribute('data-flip')).toBe(false)
      expect(glide.mock.instances[0]).toBe(ghost)
      expect(glide.mock.calls[0]![0][0]!.transform).toBe('translate(-200px, 0px)')
      expect(glide.mock.instances[1]).toBe(column(/Đang thiết kế/).querySelector('[data-flip="a"]'))
      expect(glide.mock.calls[1]![0][0]!.visibility).toBe('hidden')
      // A card the board did not hold before (a new page of a column) is not a move: nothing glides.
      state.board = query(board([card({ name: 'a', status: 'in_progress' }), card({ name: 'b', status: 'todo' }), card({ name: 'c', status: 'todo' })]))
      view.again()
      expect(glide).toHaveBeenCalledTimes(2)
    } finally {
      document.querySelectorAll('[data-flip-ghost]').forEach((ghost) => ghost.remove())
      box.mockRestore()
      Reflect.deleteProperty(Element.prototype, 'animate')
      Reflect.deleteProperty(document, 'getAnimations')
    }
  })

  it('draws an empty column as a narrow strip on a computer, and says it has no task yet on a phone', () => {
    state.board = query(board([card({ status: 'todo' })]))
    const wide = renderBoard('/design/board')
    const empty = column(/Chờ duyệt/)
    // The strip keeps its label and count, but has nothing to open: not a button that would fold what the person left open.
    expect(empty.hasAttribute('data-collapsed')).toBe(true)
    expect(within(empty).getByText('Chờ duyệt')).toBeTruthy()
    expect(within(empty).queryByRole('button')).toBeNull()
    expect(within(empty).queryByText('Chưa có task')).toBeNull()
    expect(window.localStorage.getItem('vet.design-collapsed:seller@example.test')).toBeNull()
    expect(column(/Chờ làm/).hasAttribute('data-collapsed')).toBe(false)
    wide.unmount()
    mockViewport(390)
    renderBoard('/design/board')
    fireEvent.click(screen.getByRole('tab', { name: /Chờ duyệt/ }))
    expect(within(column(/Chờ duyệt/)).getByText('Chưa có task')).toBeTruthy()
  })

  it('keeps the open columns at least 224px wide, the board scrolling sideways when they do not fit', () => {
    state.board = query(board([card({ status: 'todo' }), card({ name: 'DT-2', sku: 'MUG-ABC62', status: 'in_progress' }), card({ name: 'DT-3', sku: 'MUG-ABC63', status: 'done' })]))
    renderBoard('/design/board')
    const grid = column(/^Chờ làm/).parentElement as HTMLElement
    expect(grid.style.gridTemplateColumns).toBe('minmax(224px, 1fr) minmax(224px, 1fr) 2.75rem 2.75rem minmax(224px, 1fr) 2.75rem')
    expect((grid.parentElement as HTMLElement).className).toContain('overflow-x-auto')
  })

  it('opens an empty column to drop on while a card is dragged, and strips it again after', async () => {
    document.elementsFromPoint = () => []
    state.board = query(board([card({ status: 'todo' })]))
    renderBoard('/design/board')
    expect(column(/Chờ duyệt/).hasAttribute('data-collapsed')).toBe(true)
    readRun.mockReturnValue(new Promise(() => {}))
    fireEvent.dragStart(screen.getByRole('button', { name: /MUG-ABC61/ }).closest('li') as HTMLElement, {
      dataTransfer: { setData: vi.fn(), getData: () => '', clearData: vi.fn(), setDragImage: vi.fn(), types: [], items: [], files: [], dropEffect: 'none', effectAllowed: 'all' },
    })
    await waitFor(() => expect(column(/Chờ duyệt/).hasAttribute('data-collapsed')).toBe(false))
    expect(within(column(/Chờ duyệt/)).getByText('Chưa có task')).toBeTruthy()
    fireEvent.dragEnd(screen.getByRole('button', { name: /MUG-ABC61/ }).closest('li') as HTMLElement)
    await waitFor(() => expect(column(/Chờ duyệt/).hasAttribute('data-collapsed')).toBe(true))
  })

  it('is as high as the screen on a computer and lets each column scroll its cards under its own head, with "Xem thêm" in it', () => {
    state.board = query(board(Array.from({ length: 2 }, (_, index) => card({ name: `DT-${index}`, sku: `MUG-ABC${index}`, status: 'todo' })), { todo: 80 }))
    const wide = renderBoard('/design/board')
    const todo = column(/^Chờ làm/)
    const grid = todo.parentElement as HTMLElement
    const fit = grid.parentElement as HTMLElement
    expect(fit.style.height).toBe(`${Math.max(420, window.innerHeight)}px`)
    expect(grid.className).toContain('h-full')
    // The head is above the box that scrolls; the cards and the end of the column are in it.
    const scroll = todo.querySelector('[data-column-scroll]') as HTMLElement
    expect(scroll.className).toContain('overflow-y-auto')
    expect(scroll.className).toContain('overscroll-contain')
    expect(scroll.contains(within(todo).getByRole('heading', { level: 2 }))).toBe(false)
    expect(scroll.querySelectorAll('[data-task]')).toHaveLength(2)
    expect(scroll.querySelector('[data-more]')).toBeTruthy()
    wide.unmount()
    mockViewport(390)
    renderBoard('/design/board')
    // A phone scrolls the page: no height of its own, no scrolling column.
    const phoneGrid = column(/^Chờ làm/).parentElement as HTMLElement
    expect((phoneGrid.parentElement as HTMLElement).style.height).toBe('')
    expect(column(/^Chờ làm/).querySelector('[data-column-scroll]')).toBeNull()
  })

  it('is not busy once the board has loaded', () => {
    state.board = query(board([card({ status: 'todo' })]))
    renderBoard('/design/board')
    expect(column(/Chờ làm/).closest('[aria-busy]')).toBeNull()
  })

  it('says there is no task yet on an empty board', () => {
    renderBoard('/design/board')
    expect(screen.getByText('Chưa có task nào.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
  })

  it('invites a person who may create to make the first task when there is no task at all', async () => {
    state.hasTasks = false
    renderBoard('/design/board?store=E2EDS')
    const empty = screen.getByText('Chưa có task nào.')
    expect(within(empty).queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
    // One button makes a task: the header's stays away while the empty board offers it.
    expect(screen.getAllByRole('button', { name: 'Tạo task' })).toHaveLength(1)
    await userEvent.click(within(empty).getByRole('button', { name: 'Tạo task' }))
    expect(await screen.findByRole('dialog', { name: 'Tạo task' })).toBeTruthy()
  })

  it('keeps each column header above the box its cards scroll in, and names that box', () => {
    state.board = query(board([card({ name: 'DT-0001', status: 'in_progress' })]))
    renderBoard('/design/board')
    // The first column holds no task: it is a strip with no head to keep.
    const todo = column(/^Đang thiết kế/)
    const header = within(todo).getByRole('heading', { level: 2 })
    const scroll = within(todo).getByRole('group', { name: 'Task cột Đang thiết kế' })
    expect(scroll.hasAttribute('data-column-scroll')).toBe(true)
    expect(scroll.contains(header)).toBe(false)
    expect(header.compareDocumentPosition(scroll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('registers the box that holds the columns for auto-scroll beside each column, on a computer only', () => {
    const registered = () => vi.mocked(autoScrollForElements).mock.calls.map(([args]) => args.element)
    state.board = query(board([card({ name: 'DT-0001', status: 'in_progress' })]))
    vi.mocked(autoScrollForElements).mockClear()
    const wide = renderBoard('/design/board')
    const fit = document.querySelector('[data-board-fit]') as HTMLElement
    expect(registered()).toContain(fit)
    expect(registered()).toContain(column(/^Đang thiết kế/).querySelector('[data-column-scroll]'))
    wide.unmount()
    vi.mocked(autoScrollForElements).mockClear()
    mockViewport(390)
    renderBoard('/design/board')
    expect(document.querySelector('[data-board-fit]')).toBeNull()
    expect(registered()).toHaveLength(0)
  })

  it('gives the first-task button a phone-sized height', () => {
    state.hasTasks = false
    renderBoard('/design/board?store=E2EDS')
    // The one of the empty view alone: the header's comes back with the first task.
    expect(screen.getByRole('button', { name: 'Tạo task' }).className).toContain('mobile:h-11')
  })

  it('keeps the page title for screen readers and names the header "Tạo task" when a phone shows only its icon', () => {
    renderBoard('/design/board')
    const title = screen.getByRole('heading', { level: 1, name: 'Bảng thiết kế' })
    expect(title.closest('.contents')!.className).toContain('mobile:[&_h1]:sr-only')
    // Out of the row, so the actions start at the left edge instead of after an empty title.
    expect(title.closest('.contents')!.className).toContain('mobile:[&>div>div:first-child]:absolute')
    const create = screen.getAllByRole('button', { name: 'Tạo task' })[0]!
    expect(create.className).toContain('mobile:w-11')
    expect(within(create).getByText('Tạo task').className).toBe('mobile:sr-only')
  })

  it('only says there is no task to a person who may not create one', () => {
    state.hasTasks = false
    renderBoard('/design/board', [READ, 'design.task.work'])
    expect(screen.getByText('Chưa có task nào.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
  })

  it('says nothing matches the filters, clears them with one button, then offers every task of the role view', async () => {
    renderBoard('/design/board?store=E2EDS&mine=1')
    expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', mine: 1 })
    expect(screen.getByText('Không có task khớp bộ lọc.')).toBeTruthy()
    // The filters of the person go, the view of their role stays: as with "Xoá lọc" over a view that has tasks.
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ mine: 1 }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lọc' })))
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Xem tất cả task' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    await waitFor(() => expect(window.location.search).toBe(''))
    expect(screen.getByRole('button', { name: 'Tất cả' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the error of the read and reads again on "Thử lại"', async () => {
    const reload = vi.fn()
    state.board = query<DesignBoardColumns>(null, { error: { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi đọc bảng.' } satisfies UiError, reload })
    renderBoard('/design/board')
    expect(screen.getByText('Lỗi đọc bảng.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(reload).toHaveBeenCalled()
  })

  it('offers to clear the filters of a read that failed, so a refused filter of a link is no dead end', async () => {
    state.board = query<DesignBoardColumns>(null, { error: { kind: 'server', status: 417, title: 'Máy chủ báo lỗi', detail: 'Bộ lọc không hợp lệ.' } satisfies UiError })
    renderBoard('/design/board?from=bad')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('from')).toBeNull())
  })

  it('offers "Tạo task" only to people who ask for design', () => {
    renderBoard('/design/board', [READ, 'design.task.work'])
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
  })
})

describe('DesignBoard realtime', () => {
  it('reads only the cards of the tasks moved elsewhere, not the whole board', async () => {
    renderBoard('/design/board')
    await act(async () => live.moves?.(['DT-1', 'DT-2']))
    expect(patchRun).toHaveBeenCalledWith(['DT-1', 'DT-2'])
    expect(state.board.reload).not.toHaveBeenCalled()
    // As seldom as a full read: `changed` asks the same counts.
    expect(live.gap).toBe(30_000)
  })

  it('reads everything again once its last full read is five minutes old, for what changed without a move', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderBoard('/design/board')
      vi.advanceTimersByTime(5 * 60_000 + 1)
      await act(async () => live.moves?.(['DT-1']))
      expect(state.board.reload).toHaveBeenCalledTimes(1)
      expect(patchRun).not.toHaveBeenCalled()
      await act(async () => live.moves?.(['DT-1']))
      expect(patchRun).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the whole board when it cannot place a move, or heard of one without a name', async () => {
    patchRun.mockResolvedValue('fallback')
    renderBoard('/design/board')
    await act(async () => live.moves?.(['DT-1']))
    expect(state.board.reload).toHaveBeenCalledTimes(1)
    patchRun.mockRejectedValue(new Error('offline'))
    await act(async () => live.moves?.(['DT-1']))
    expect(state.board.reload).toHaveBeenCalledTimes(2)
    await act(async () => live.moves?.(null))
    expect(state.board.reload).toHaveBeenCalledTimes(3)
    expect(patchRun).toHaveBeenCalledTimes(2)
  })

  it('reads nothing more when a move of the person read the whole board meanwhile', async () => {
    patchRun.mockResolvedValue('skip')
    renderBoard('/design/board')
    await act(async () => live.moves?.(['DT-1']))
    expect(state.board.reload).not.toHaveBeenCalled()
  })

  it('reads the list again in the list view', async () => {
    renderBoard('/design/board?view=list')
    await act(async () => live.moves?.(['DT-1']))
    expect(state.rows.reload).toHaveBeenCalledTimes(1)
    expect(patchRun).not.toHaveBeenCalled()
  })
})

describe('DesignBoard columns and cards', () => {
  const cards = [
    card({ name: 'DT-1', sku: 'MUG-ABC61', deadline: '2026-11-01 10:00:00', overdue: true, rounds_count: 3, designer: DESIGNER, designer_name: 'Designer One' }),
    card({ name: 'DT-2', sku: 'MUG-ABC62-PERSONALIZED-EXTRA-LONG-SKU-0000000001', deadline: '2026-12-24 17:00:00', has_sales: 1 }),
    card({ name: 'DT-3', sku: 'MUG-ABC63', status: 'done', category_name: null }),
  ]

  it('shows each column with its count and each card with what the person looks for', () => {
    state.board = query(board(cards))
    renderBoard('/design/board')
    for (const name of [/^Chờ làm, 2$/, /^Đang thiết kế, 0$/, /^Chờ duyệt, 0$/, /^Cần sửa, 0$/, /^Xong, 1$/, /^Tạm ngưng, 0$/]) expect(column(name)).toBeTruthy()
    const todo = column(/^Chờ làm/)
    const late = within(todo).getByRole('button', { name: /MUG-ABC61/ })
    expect(late.textContent).toContain('Demo design store')
    expect(late.textContent).toContain('Designer One')
    expect(late.textContent).toMatch(/Quá hạn \d+ ngày/)
    expect(late.textContent).toContain('Lần 3')
    const due = within(todo).getByRole('button', { name: /MUG-ABC62/ })
    expect(due.textContent).toContain('Chưa giao')
    expect(due.textContent).toContain('Hạn 24/12')
    expect(due.textContent).toContain('Có Sales')
    expect(due.textContent).not.toContain('Lần')
  })

  it('says in each column header how many of its tasks are late, from the count of the server and not the cards loaded', () => {
    state.board = query(board(cards, { todo: 40 }, { todo: 12, in_progress: 0 }))
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).getByText('12 quá hạn')).toBeTruthy()
    for (const name of [/^Đang thiết kế/, /^Chờ duyệt/, /^Cần sửa/, /^Xong/, /^Tạm ngưng/]) expect(within(column(name)).queryByText(/quá hạn/)).toBeNull()
  })

  it('keeps the late count on a folded column and on the tab of a phone', async () => {
    state.board = query(board(cards, {}, { todo: 3 }))
    window.localStorage.setItem('vet.design-collapsed:seller@example.test', JSON.stringify(['todo']))
    const view = renderBoard('/design/board')
    expect(within(screen.getByRole('button', { name: 'Mở cột Chờ làm, 3 quá hạn' })).getByText('3 quá hạn')).toBeTruthy()
    view.unmount()
    mockViewport(400)
    renderBoard('/design/board')
    expect(within(screen.getByRole('tab', { name: /^Chờ làm/ })).getByText('· 3 quá hạn')).toBeTruthy()
    expect(screen.getByRole('tab', { name: /^Xong/ }).textContent).toBe('Xong1')
  })

  it('shows "Có sales" with the order count on a card whose SKU was ordered', () => {
    state.board = query(board([card({ name: 'DT-1', sales: 12 }), card({ name: 'DT-2', sku: 'MUG-ABC62', sales: 0 })]))
    renderBoard('/design/board')
    expect(screen.getAllByText(/^Có sales/).map((chip) => chip.textContent)).toEqual(['Có sales · 12'])
  })

  it('loads the next cards of a column on "Xem thêm", and reads the board with them from then on', async () => {
    state.board = query(board([cards[0]!], { todo: 31 }))
    const more = card({ name: 'DT-31', sku: 'MUG-ABC91' })
    columnRun.mockImplementation(async () => {
      // The server's answer to the board read with `shown`: the loaded card stays.
      state.board = query(board([cards[0]!, more], { todo: 31 }))
      return { count: 31, cards: [more] }
    })
    renderBoard('/design/board?store=E2EDS')
    expect(state.shownAsked.at(-1)).toEqual({})
    await userEvent.click(within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' }))
    expect(columnRun).toHaveBeenCalledWith({ status: 'todo', filters: JSON.stringify({ design_store: 'E2EDS' }), start: 1 })
    expect(await within(column(/^Chờ làm/)).findByRole('button', { name: /MUG-ABC91/ })).toBeTruthy()
    await waitFor(() => expect(state.shownAsked.at(-1)).toEqual({ todo: 2 }))
    // Other filters start again from the first page of each column.
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(state.shownAsked.at(-1)).toEqual({}))
  })

  it('loads one column at a time, so two pages never overwrite each other', async () => {
    state.board = query(board([cards[0]!, card({ name: 'DT-9', sku: 'MUG-ABC69', status: 'done' })], { todo: 31, done: 9 }))
    columnRun.mockReturnValue(new Promise(() => {}))
    renderBoard('/design/board')
    await userEvent.click(within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' }))
    const loading = within(column(/^Chờ làm/)).getByRole('button', { name: 'Đang tải…' })
    // Busy, yet never `disabled`: that would drop the keyboard's focus from the button just pressed.
    expect(loading.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(loading)
    const other = within(column(/^Xong/)).getByRole('button', { name: 'Xem thêm' })
    expect(other.getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(other)
    expect(columnRun).toHaveBeenCalledTimes(1)
  })

  it('says how many cards a column shows of all it holds', () => {
    state.board = query(board([cards[0]!], { todo: 1800 }))
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).getByText('Đang hiện 1/1.800')).toBeTruthy()
  })

  it('moves the focus to the first card a page brought when the button leaves with the last page', async () => {
    state.board = query(board([cards[0]!], { todo: 2 }))
    const last = card({ name: 'DT-31', sku: 'MUG-ABC91' })
    columnRun.mockImplementation(async () => {
      state.board = query(board([cards[0]!, last], { todo: 2 }))
      return { count: 2, cards: [last] }
    })
    renderBoard('/design/board')
    await userEvent.click(within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' }))
    await waitFor(() => expect(within(column(/^Chờ làm/)).queryByRole('button', { name: 'Xem thêm' })).toBeNull())
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.task).toBe('DT-31'))
  })

  describe('when the end of a column scrolls into view', () => {
    class Watcher {
      static all: Watcher[] = []
      live = true
      constructor(
        private callback: IntersectionObserverCallback,
        readonly options?: IntersectionObserverInit,
      ) {
        Watcher.all.push(this)
      }
      observe() {}
      unobserve() {}
      takeRecords() {
        return []
      }
      disconnect() {
        this.live = false
      }
      show() {
        this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
    }
    const watching = () => Watcher.all.filter((watcher) => watcher.live)
    const original = globalThis.IntersectionObserver
    beforeEach(() => {
      Watcher.all = []
      globalThis.IntersectionObserver = Watcher as unknown as typeof IntersectionObserver
    })
    afterEach(() => {
      globalThis.IntersectionObserver = original
    })

    it('loads the next page once, and watches the new end of the column when it has arrived', async () => {
      state.board = query(board([cards[0]!], { todo: 31 }))
      const more = card({ name: 'DT-31', sku: 'MUG-ABC91' })
      columnRun.mockImplementation(async () => {
        state.board = query(board([cards[0]!, more], { todo: 31 }))
        return { count: 31, cards: [more] }
      })
      renderBoard('/design/board')
      expect(watching()).toHaveLength(1)
      const [watcher] = watching()
      watcher!.show()
      expect(watching()).toHaveLength(0)
      expect(columnRun).toHaveBeenCalledTimes(1)
      expect(columnRun).toHaveBeenCalledWith({ status: 'todo', filters: JSON.stringify({}), start: 1 })
      await waitFor(() => expect(watching()).toHaveLength(1))
      expect(columnRun).toHaveBeenCalledTimes(1)
    })

    it('measures the end of a column against the box the column scrolls in, and against the screen on a phone', () => {
      state.board = query(board([cards[0]!], { todo: 31 }))
      const wide = renderBoard('/design/board')
      expect(watching()[0]!.options?.root).toBe(column(/^Chờ làm/).querySelector('[data-column-scroll]'))
      expect(watching()[0]!.options?.rootMargin).toBe('200px 0px')
      wide.unmount()
      Watcher.all = []
      mockViewport(390)
      renderBoard('/design/board')
      expect(watching()[0]!.options?.root).toBeNull()
    })

    it('loads two columns that reach their ends together one after the other, and keeps the cards of both', async () => {
      const first = [cards[0]!, card({ name: 'DT-9', sku: 'MUG-ABC69', status: 'done' })]
      let held = first
      state.board = query(board(held, { todo: 2, done: 2 }))
      columnRun.mockImplementation(async ({ status }: { status: string }) => {
        const extra = card({ name: `DT-${status}`, sku: `MUG-${status}`, status: status as 'todo' | 'done' })
        held = [...held, extra]
        state.board = query(board(held, { todo: 2, done: 2 }))
        return { count: 2, cards: [extra] }
      })
      renderBoard('/design/board')
      expect(watching()).toHaveLength(2)
      for (const watcher of watching()) watcher.show()
      // Both asked in the same moment: one goes, the other waits for it.
      expect(columnRun).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(watching()).toHaveLength(1))
      watching()[0]!.show()
      await waitFor(() => expect(columnRun).toHaveBeenCalledTimes(2))
      expect(columnRun.mock.calls.map(([call]) => call.status).sort()).toEqual(['done', 'todo'])
      await waitFor(() => expect(state.shownAsked.at(-1)).toEqual({ todo: 2, done: 2 }))
    })

    it('leaves two columns that failed to their buttons, each keeping its own error', async () => {
      state.board = query(board([cards[0]!, card({ name: 'DT-9', sku: 'MUG-ABC69', status: 'done' })], { todo: 31, done: 9 }))
      columnRun.mockRejectedValue({ title: 'Không tải được.' })
      renderBoard('/design/board')
      for (const watcher of watching()) watcher.show()
      await waitFor(() => expect(watching()).toHaveLength(1))
      watching()[0]!.show()
      await waitFor(() => expect(screen.getAllByText('Không tải được.')).toHaveLength(2))
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(columnRun).toHaveBeenCalledTimes(2)
      expect(watching()).toHaveLength(0)
    })

    it('stays busy until the board read with the new cards answers, so the end seen meanwhile asks for nothing', async () => {
      const old = board([cards[0]!], { todo: 31 })
      state.board = query(old)
      const more = card({ name: 'DT-31', sku: 'MUG-ABC91' })
      columnRun.mockImplementation(async () => {
        // The board is read again with the new counts; until it answers it shows the cards it had.
        state.board = query(old, { loading: true })
        return { count: 31, cards: [more] }
      })
      const view = renderBoard('/design/board')
      watching()[0]!.show()
      await waitFor(() => expect(within(column(/^Chờ làm/)).getByRole('button', { name: 'Đang tải…' })).toBeTruthy())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(watching()).toHaveLength(0)
      expect(columnRun).toHaveBeenCalledTimes(1)
      // A page of "Xem thêm" does not dim the cards already shown: its button says it is loading.
      expect(column(/^Chờ làm/).closest('[aria-busy]')?.className).not.toContain('opacity-60')
      state.board = query(board([cards[0]!, more], { todo: 31 }))
      view.again()
      expect(await within(column(/^Chờ làm/)).findByRole('button', { name: 'Xem thêm' })).toBeTruthy()
      await waitFor(() => expect(watching()).toHaveLength(1))
      expect(columnRun).toHaveBeenCalledTimes(1)
      // One line for a screen reader, said when the load ends; the counts under the columns are not live.
      const said = screen.getByText('Chờ làm: đang hiện 2/31')
      expect(said.getAttribute('aria-live')).toBe('polite')
      expect(within(column(/^Chờ làm/)).getByText('Đang hiện 2/31').closest('[aria-live]')).toBeNull()
    })

    it('does not ask again by itself for a page that brought no card the column did not show', async () => {
      state.board = query(board([cards[0]!], { todo: 31 }))
      columnRun.mockResolvedValue({ count: 31, cards: [cards[0]!] })
      renderBoard('/design/board')
      watching()[0]!.show()
      await waitFor(() => expect(columnRun).toHaveBeenCalledTimes(1))
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(watching()).toHaveLength(0)
      expect((within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' }) as HTMLButtonElement).disabled).toBe(false)
    })

    it('does not try a page again by itself after it failed, and keeps the button for it', async () => {
      state.board = query(board([cards[0]!], { todo: 31 }))
      columnRun.mockRejectedValue({ title: 'Không tải được.' })
      renderBoard('/design/board')
      watching()[0]!.show()
      expect(await screen.findByText('Không tải được.')).toBeTruthy()
      expect(watching()).toHaveLength(0)
      expect(columnRun).toHaveBeenCalledTimes(1)
      expect((within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' }) as HTMLButtonElement).disabled).toBe(false)
    })
  })

  it('stops "Xem thêm" at the most cards a read keeps, and says to filter for the rest', () => {
    state.board = query(board([1, 2, 3].map((at) => card({ name: `DT-${at}`, sku: `MUG-ABC7${at}` })), { todo: 40 }))
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).queryByRole('button', { name: 'Xem thêm' })).toBeNull()
    expect(within(column(/^Chờ làm/)).getByText('Đang hiện 3 task đầu. Lọc thêm để thấy các task còn lại.')).toBeTruthy()
  })

  it('tells a failed "Xem thêm" under the button of its column', async () => {
    state.board = query(board([cards[0]!], { todo: 31 }))
    columnRun.mockRejectedValue({ kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi đọc cột.' })
    renderBoard('/design/board')
    await userEvent.click(within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' }))
    expect(await within(column(/^Chờ làm/)).findByText('Lỗi đọc cột.')).toBeTruthy()
    expect(screen.getAllByText('Lỗi đọc cột.')).toHaveLength(1)
  })

  it('shows tasks from Lark with their origin by default, and narrows to one source under "Nguồn"', async () => {
    state.board = query(board([card({ is_legacy: 1, status: 'done' })]))
    renderBoard('/design/board')
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    expect(within(column(/^Xong/)).getByText(/· Lark$/)).toBeTruthy()
    // Old history few people ask for: in the panel "Lọc", not in the first row.
    expect(screen.queryByRole('group', { name: 'Nguồn' })).toBeNull()
    const panel = await openFilter()
    await press(panel, 'Nguồn', 'Lịch sử Lark')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ legacy: 1 }))
    expect(screen.getByRole('button', { name: 'Lọc (1)' })).toBeTruthy()
    await press(panel, 'Nguồn', 'Task ERP')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ legacy: 0 }))
    await press(panel, 'Nguồn', 'Mọi nguồn')
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    expect(screen.getByRole('button', { name: 'Lọc' })).toBeTruthy()
  })

  it('counts the late Lark rows of a column apart, muted, from the board\'s own late tasks', async () => {
    const yesterday = '2026-01-01 09:00:00'
    state.board = query(board([card({ name: 'DT-1', deadline: yesterday, overdue: true }), card({ name: 'DT-2', sku: 'MUG-ABC-L1', deadline: yesterday, overdue: true, is_legacy: 1 }), card({ name: 'DT-3', sku: 'MUG-ABC-L2', deadline: yesterday, overdue: true, is_legacy: 1 })]))
    renderBoard('/design/board')
    const todo = await screen.findByRole('region', { name: /^Chờ làm/ })
    expect(within(todo).getByText('1 quá hạn').className).toContain('text-danger')
    expect(within(todo).getByText('2 task Lark quá hạn').className).toContain('text-muted')
  })

  it('offers the themes the typed text finds under the theme box, and a pick filters on the whole theme', async () => {
    state.suggest.theme = [{ theme: 'Giáng sinh mèo', count: 12 }, { theme: 'Giáng sinh chó', count: 3 }]
    renderBoard('/design/board?store=E2EDS')
    await openFilter()
    const box = screen.getByRole('combobox', { name: 'Tìm chủ đề' })
    await userEvent.type(box, 'sinh')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', theme: 'sinh' }))
    // Read under the other filters, so a pick never empties the board.
    expect(state.suggestAsked.filter((asked) => asked.field === 'theme').at(-1)?.filters).toEqual({ design_store: 'E2EDS', theme: 'sinh' })
    const list = await screen.findByRole('listbox', { name: 'Tìm chủ đề' })
    expect(within(list).getByText('12 task')).toBeTruthy()
    // No row is chosen until an arrow key: the first goes to the top row, the second to the next.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', theme: 'Giáng sinh chó' }))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('keeps the typed theme on a plain Enter, and asks for suggestions only while the box has the focus', async () => {
    state.suggest.theme = [{ theme: 'Giáng sinh mèo', count: 12 }]
    renderBoard('/design/board?store=E2EDS&theme=sinh')
    await openFilter()
    expect(state.suggestAsked).toEqual([])
    const box = screen.getByRole('combobox', { name: 'Tìm chủ đề' })
    await userEvent.click(box)
    await screen.findByRole('listbox', { name: 'Tìm chủ đề' })
    expect(box.getAttribute('aria-activedescendant')).toBeNull()
    await userEvent.keyboard('{Enter}')
    expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', theme: 'sinh' })
  })

  it('offers the tasks whose SKU starts with the text, and a pick opens the task', async () => {
    state.suggest.q = [{ name: 'DT-0009', sku: 'MUG-ABC9', theme: 'Mèo', status: 'todo', is_legacy: 1 }]
    renderBoard('/design/board')
    await userEvent.type(screen.getByRole('combobox', { name: 'Tìm SKU' }), 'MUG-ABC9')
    const option = await screen.findByRole('option', { name: /MUG-ABC9/ })
    expect(within(option).getByText('Lark')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.click(await screen.findByRole('option', { name: /MUG-ABC9/ }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0009'))
  })

  it('draws compact cards by default, switches to wide with the "Gọn" toggle and remembers the choice of the person', async () => {
    window.localStorage.clear()
    state.board = query(board([card()]))
    const first = renderBoard('/design/board')
    await openDisplay()
    const opener = () => screen.getByRole('button', { name: /MUG-ABC61/, hidden: true })
    const toggle = () => screen.getByRole('menuitemcheckbox', { name: 'Gọn' })
    expect(screen.queryByRole('group', { name: 'Kiểu thẻ' })).toBeNull()
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    expect(opener().getAttribute('data-density')).toBe('compact')
    // The menu stays open while the options are tried.
    await userEvent.click(toggle())
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(opener().getAttribute('data-density')).toBe('wide')
    expect(window.localStorage.getItem('vet.design-card:seller@example.test')).toBe('wide')
    first.unmount()
    renderBoard('/design/board')
    await openDisplay()
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(opener().getAttribute('data-density')).toBe('wide')
    await userEvent.click(toggle())
    expect(window.localStorage.getItem('vet.design-card:seller@example.test')).toBe('compact')
  })

  it('draws compact cards when the browser keeps no preference, and offers the toggle on the board only', () => {
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    state.board = query(board([card()]))
    const view = renderBoard('/design/board')
    expect(screen.getByRole('button', { name: /MUG-ABC61/ }).getAttribute('data-density')).toBe('compact')
    blocked.mockRestore()
    view.unmount()
    renderBoard('/design/board?view=list')
    expect(screen.queryByRole('button', { name: 'Gọn' })).toBeNull()
  })

  it('shows how long a task in review has waited, and warns after a day', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T08:00:00+07:00').getTime() + 30 * 3_600_000)
    state.board = query(board([card({ status: 'submitted', last_submitted_at: '2026-12-06 08:00:00' })]))
    renderBoard('/design/board')
    expect(within(column(/^Chờ duyệt/)).getByText('chờ duyệt 1 ngày').className).toContain('text-warn')
    vi.useRealTimers()
  })

  it('gives a phone one tab per column, with its count', async () => {
    mockViewport(400)
    state.board = query(board(cards))
    renderBoard('/design/board')
    const tabs = within(screen.getByRole('tablist', { name: 'Cột trạng thái' })).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Chờ làm2· 1 quá hạn', 'Đang thiết kế0', 'Chờ duyệt0', 'Cần sửa0', 'Xong1', 'Tạm ngưng0'])
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    // Only the shown column is a panel to point at.
    expect(tabs.map((tab) => tab.getAttribute('aria-controls'))).toEqual(['design-column-todo', null, null, null, null, null])
    await userEvent.click(tabs[4]!)
    expect(tabs[4]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[4]?.getAttribute('aria-controls')).toBe('design-column-done')
    // Only the open tab's column is built: one column's cards, not the six.
    expect(column(/^Xong/)).toBeTruthy()
    expect(screen.queryByRole('region', { name: /^Chờ làm/ })).toBeNull()
    expect(screen.queryByRole('tabpanel', { name: /^Chờ làm/ })).toBeNull()
    expect(document.querySelectorAll('[data-column]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-task]')).toHaveLength(1)
    // The tabs are one stop in the Tab order, walked with the arrow keys; the shown column is their panel.
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, -1, -1, -1, 0, -1])
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(tabs[5])
    expect(tabs[5]?.getAttribute('aria-selected')).toBe('true')
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(tabs[0])
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(tabs[5])
    expect(column(/^Tạm ngưng/).getAttribute('role')).toBe('tabpanel')
  })
})

describe('DesignBoard collapsible columns', () => {
  const cards = [card({ name: 'DT-1', sku: 'MUG-ABC61' }), card({ name: 'DT-3', sku: 'MUG-ABC63', status: 'done' })]
  const COLLAPSED_KEY = 'vet.design-collapsed:seller@example.test'

  it('folds a column to a strip of its label and count, and opens it again', async () => {
    state.board = query(board(cards))
    renderBoard('/design/board')
    const fold = screen.getByRole('button', { name: 'Thu gọn cột Xong' })
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    expect(within(column(/^Xong/)).getByText('MUG-ABC63')).toBeTruthy()
    await userEvent.click(fold)
    const open = screen.getByRole('button', { name: 'Mở cột Xong' })
    expect(open.getAttribute('aria-expanded')).toBe('false')
    // The keyboard stays on the button that took the folded one's place.
    await waitFor(() => expect(document.activeElement).toBe(open))
    expect(within(open).getByText('Xong')).toBeTruthy()
    expect(within(open).getByText('1')).toBeTruthy()
    expect(screen.queryByText('MUG-ABC63')).toBeNull()
    expect(column(/^Xong, 1$/).getAttribute('data-column')).toBe('done')
    expect(column(/^Chờ làm/).parentElement?.style.gridTemplateColumns).toBe('minmax(224px, 1fr) 2.75rem 2.75rem 2.75rem 2.75rem 2.75rem')
    await userEvent.click(open)
    expect(screen.getByRole('button', { name: 'Thu gọn cột Xong' }).getAttribute('aria-expanded')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Thu gọn cột Xong' })))
    expect(screen.getByText('MUG-ABC63')).toBeTruthy()
  })

  it('opens every column on the first visit and remembers the folded ones for the person', async () => {
    state.board = query(board(cards))
    const first = renderBoard('/design/board')
    expect(screen.queryByRole('button', { name: /^Mở cột/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Thu gọn cột Xong' }))
    expect(JSON.parse(window.localStorage.getItem(COLLAPSED_KEY)!)).toEqual(['done'])
    first.unmount()
    renderBoard('/design/board')
    expect(screen.getByRole('button', { name: 'Mở cột Xong' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Thu gọn cột Chờ làm' })).toBeTruthy()
  })

  it('keeps every column open when the stored choice is not a list of columns', () => {
    window.localStorage.setItem(COLLAPSED_KEY, '{"done":true}')
    state.board = query(board(cards))
    renderBoard('/design/board')
    expect(screen.queryByRole('button', { name: /^Mở cột/ })).toBeNull()
  })

  it('folds nothing on a phone, whatever was folded on a computer', () => {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(['done']))
    mockViewport(400)
    state.board = query(board(cards))
    renderBoard('/design/board')
    expect(screen.queryByRole('button', { name: /^(Mở|Thu gọn) cột/ })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /^Xong/ }))
    expect((column(/^Xong/).parentElement as HTMLElement).style.gridTemplateColumns).toBe('')
    expect(within(column(/^Xong/)).getByText('MUG-ABC63')).toBeTruthy()
  })
})

describe('DesignBoard Lark group', () => {
  const lark = (name: string, status: DesignTaskCard['status']) => card({ name, sku: `LARK-${name}`, status, is_legacy: 1 })
  const own = (name: string, status: DesignTaskCard['status']) => card({ name, sku: `OWN-${name}`, status, is_legacy: 0 })
  const every = [
    own('T1', 'todo'), lark('T2', 'todo'), lark('T3', 'todo'),
    own('P1', 'in_progress'), lark('P2', 'in_progress'),
    lark('S1', 'submitted'), lark('R1', 'returned'), lark('D1', 'done'), lark('Z1', 'paused'),
  ]

  it('folds the Lark cards of "Chờ làm" and "Đang thiết kế" by default and opens them in the other columns', () => {
    state.board = query(board(every))
    renderBoard('/design/board')
    for (const [label, expanded] of [['Chờ làm', 'false'], ['Đang thiết kế', 'false'], ['Chờ duyệt', 'true'], ['Cần sửa', 'true'], ['Xong', 'true'], ['Tạm ngưng', 'true']] as const) {
      expect(within(column(new RegExp(`^${label}`))).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe(expanded)
    }
    expect(screen.queryByText('LARK-T2')).toBeNull()
    expect(screen.queryByText('LARK-P2')).toBeNull()
    expect(screen.getByText('LARK-S1')).toBeTruthy()
    expect(screen.getByText('LARK-D1')).toBeTruthy()
    // The board's own cards stay where they were, before the group.
    expect(screen.getByText('OWN-T1')).toBeTruthy()
  })

  it('counts the Lark cards of the column, with a plus while more can load, and leaves the column count alone', () => {
    state.board = query(board([own('T1', 'todo'), lark('T2', 'todo'), lark('T3', 'todo')], { todo: 31 }))
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).getByRole('button', { name: 'Lark · 2+' })).toBeTruthy()
    expect(within(column(/^Chờ làm/)).getByText('31')).toBeTruthy()
    cleanup()
    state.board = query(board([own('T1', 'todo'), lark('T2', 'todo'), lark('T3', 'todo')]))
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).getByRole('button', { name: 'Lark · 2' })).toBeTruthy()
  })

  it('shows as many cards as it counts when opened, and none while folded', async () => {
    state.board = query(board(every))
    renderBoard('/design/board')
    const group = () => within(column(/^Chờ làm/)).getByRole('button', { name: 'Lark · 2' })
    expect(group().getAttribute('aria-controls')).toBeNull()
    await userEvent.click(group())
    expect(group().getAttribute('aria-expanded')).toBe('true')
    const shown = document.getElementById(group().getAttribute('aria-controls')!)!
    expect(within(shown).getAllByText(/^LARK-/)).toHaveLength(2)
    await userEvent.click(group())
    expect(screen.queryByText('LARK-T2')).toBeNull()
  })

  it('is a real button the keyboard reaches, and a folded group leaves its cards out of the walk of J and K', async () => {
    state.board = query(board([own('T1', 'todo'), lark('T2', 'todo')]))
    renderBoard('/design/board')
    const group = within(column(/^Chờ làm/)).getByRole('button', { name: 'Lark · 1' })
    expect(group.tagName).toBe('BUTTON')
    expect(group.getAttribute('type')).toBe('button')
    await userEvent.keyboard('j')
    expect(document.activeElement?.textContent).toContain('OWN-T1')
    await userEvent.keyboard('j')
    expect(document.activeElement?.textContent ?? '').not.toContain('LARK-T2')
    group.focus()
    await userEvent.keyboard('{Enter}')
    expect(group.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('LARK-T2')).toBeTruthy()
  })

  it('remembers the choice of each column for the person, folded or open', async () => {
    state.board = query(board(every))
    const first = renderBoard('/design/board')
    await userEvent.click(within(column(/^Chờ làm/)).getByRole('button', { name: /^Lark · / }))
    await userEvent.click(within(column(/^Xong/)).getByRole('button', { name: /^Lark · / }))
    expect(JSON.parse(window.localStorage.getItem(LARK_KEY)!)).toEqual({ todo: false, done: true })
    first.unmount()
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe('true')
    expect(within(column(/^Đang thiết kế/)).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe('false')
    expect(within(column(/^Xong/)).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe('false')
    expect(within(column(/^Chờ duyệt/)).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe('true')
  })

  it('falls back to the defaults when the stored choice is not ours', () => {
    state.board = query(board(every))
    for (const stored of ['not json', '[1,2]', 'null', '{"todo":"no","bogus":true,"done":1}']) {
      window.localStorage.setItem(LARK_KEY, stored)
      const view = renderBoard('/design/board')
      expect(within(column(/^Chờ làm/)).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe('false')
      expect(within(column(/^Xong/)).getByRole('button', { name: /^Lark · / }).getAttribute('aria-expanded')).toBe('true')
      view.unmount()
    }
  })

  it('does not load more pages by itself while its group is folded, and does once it is open', async () => {
    const watchers: { live: boolean }[] = []
    const original = globalThis.IntersectionObserver
    class Watcher {
      live = true
      constructor() {
        watchers.push(this)
      }
      observe() {}
      unobserve() {}
      takeRecords() {
        return []
      }
      disconnect() {
        this.live = false
      }
    }
    globalThis.IntersectionObserver = Watcher as unknown as typeof IntersectionObserver
    try {
      state.board = query(board([own('T1', 'todo'), lark('T2', 'todo')], { todo: 31 }))
      renderBoard('/design/board')
      expect(watchers.filter((watcher) => watcher.live)).toHaveLength(0)
      // The button stays for whoever wants the rest.
      expect(within(column(/^Chờ làm/)).getByRole('button', { name: 'Xem thêm' })).toBeTruthy()
      await userEvent.click(within(column(/^Chờ làm/)).getByRole('button', { name: /^Lark · / }))
      await waitFor(() => expect(watchers.filter((watcher) => watcher.live)).toHaveLength(1))
    } finally {
      globalThis.IntersectionObserver = original
    }
  })

  it('draws no group for a column without Lark cards, and keeps the Lark cards unmovable', () => {
    state.board = query(board([own('T1', 'todo'), lark('D1', 'done')]))
    renderBoard('/design/board')
    expect(within(column(/^Chờ làm/)).queryByRole('button', { name: /^Lark · / })).toBeNull()
    expect(screen.getByText('OWN-T1').closest('li')?.getAttribute('draggable')).toBe('true')
    expect(screen.getByText('LARK-D1').closest('li')?.getAttribute('draggable')).not.toBe('true')
  })
})

describe('DesignBoard views of a computer and of a phone', () => {
  it('offers no "Danh sách" on a computer, where the grid is the table', () => {
    renderBoard('/design/board')
    expect(screen.queryByRole('button', { name: 'Danh sách' })).toBeNull()
    expect(['Bảng', 'Lưới', 'Ảnh'].every((label) => screen.getByRole('button', { name: label }))).toBe(true)
  })

  it('opens the grid for ?view=list on a computer, with the filters of the address', async () => {
    state.rows = query({ rows: [row()], total: 1 })
    renderBoard('/design/board?view=list&status=todo')
    expect(await screen.findByRole('grid', { name: 'Lưới task thiết kế' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lưới' }).getAttribute('aria-pressed')).toBe('true')
    expect(state.rowsAsked.at(-1)?.filters).toEqual({ status: 'todo' })
  })

  it('keeps the list of a phone, with its switcher as it was', () => {
    mockViewport(375)
    state.rows = query({ rows: [row()], total: 1 })
    renderBoard('/design/board?view=list')
    expect(screen.getByRole('button', { name: 'Danh sách' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('grid', { name: 'Lưới task thiết kế' })).toBeNull()
    expect(['Bảng', 'Lưới', 'Ảnh'].every((label) => screen.getByRole('button', { name: label }))).toBe(true)
  })
})

describe('DesignBoard on a phone', () => {
  it('folds the toolbar into a search row, the date under it and a "Lọc" sheet, with the touch size on the controls', async () => {
    mockViewport(375)
    renderBoard('/design/board?store=E2EDS')
    expect(screen.queryByRole('group', { name: 'Bộ lọc' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Store' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Tìm SKU' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Bảng' }).className).toContain('mobile:size-11')
    // The date is out of the sheet, as it drives the totals; the store is in it, and a chip says it is set.
    expect(screen.getByRole('button', { name: 'Ngày tạo' }).className).toContain('mobile:h-11')
    const chips = screen.getByRole('group', { name: 'Bộ lọc đang bật' })
    expect(within(chips).getByText('Store: Demo design store')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Lọc (1)' }))
    const sheet = await screen.findByRole('dialog', { name: 'Lọc' })
    expect(within(sheet).getByRole('combobox', { name: 'Store' }).textContent).toContain('Demo design store')
    await choose(sheet, 'Designer', 'Chưa giao')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', unassigned: 1 }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Xong' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Lọc' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Lọc (2)' })).toBeTruthy()
  })

  it('groups the sheet by what the filters say, one column, with the view options of the board last', async () => {
    mockViewport(375)
    renderBoard('/design/board')
    const sheet = await openFilter()
    const headings = within(sheet).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(headings).toEqual(['Chung', 'Việc', 'Mức độ', 'Kết quả', 'Điều kiện', 'Hiển thị'])
    expect(within(within(sheet).getByRole('group', { name: 'Hiển thị' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Ưu tiên trước', 'Gọn'])
    await userEvent.click(within(sheet).getByRole('button', { name: 'Ưu tiên trước' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ sort: 'priority' }))
    // A view option is no filter: the button counts none and no chip says it.
    expect(screen.getByRole('button', { name: 'Lọc', hidden: true })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật', hidden: true })).toBeNull()
  })

  it('clears the filters with the sheet\'s "Xoá lọc", and gives the focus to its "Xong"', async () => {
    mockViewport(375)
    renderBoard('/design/board?type=video&store=E2EDS')
    const sheet = await openFilter()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Xong' })))
  })

  it('puts "Tạo task" as the 44px plus beside the SKU search on a phone, and in the header on a computer', () => {
    mockViewport(375)
    const phone = renderBoard('/design/board')
    const create = screen.getByRole('button', { name: 'Tạo task' })
    expect(create.className).toContain('mobile:w-11')
    // The same row as the search and the filters sheet; the header's row of views holds no second one.
    expect(create.parentElement).toBe(screen.getByRole('combobox', { name: 'Tìm SKU' }).closest('div.flex.min-w-0.items-center.gap-2'))
    expect(screen.getAllByRole('button', { name: 'Tạo task' })).toHaveLength(1)
    phone.unmount()
    mockViewport(1440)
    renderBoard('/design/board')
    expect(screen.getByRole('button', { name: 'Tạo task' }).closest('div.flex.min-w-0')).toBeNull()
  })

  it('keeps "Tìm SKU" in the filter row of a computer, with no toggle of the board that would push it to a row of its own', () => {
    renderBoard('/design/board')
    const row = screen.getByRole('group', { name: 'Bộ lọc' })
    expect(within(row).getByRole('combobox', { name: 'Tìm SKU' })).toBeTruthy()
    expect(within(row).queryByRole('button', { name: 'Làn theo designer' })).toBeNull()
  })

  it('keeps the daily filters in one row and the rest in the panel "Lọc", which holds its sections', async () => {
    const first = renderBoard('/design/board')
    expect(screen.getByRole('combobox', { name: 'Store' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Designer' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ngày tạo' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Loại việc' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
    const more = screen.getByRole('button', { name: 'Lọc' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    const panel = await openFilter()
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['Việc', 'Mức độ', 'Kết quả', 'Điều kiện'])
    expect(within(panel).getByRole('group', { name: 'Loại việc' })).toBeTruthy()
    expect(within(panel).getByRole('combobox', { name: 'Loại thiết kế' })).toBeTruthy()
    expect(within(panel).getByRole('button', { name: 'Thêm điều kiện' })).toBeTruthy()
    first.unmount()
    renderBoard('/design/board?type=video&store=E2EDS')
    expect(screen.getByRole('button', { name: 'Lọc (1)' }).getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
  })

  it('opens the panel with F, from every view, and not while a key is typed into a field', async () => {
    renderBoard('/design/board')
    await userEvent.keyboard('f')
    expect(await screen.findByRole('dialog', { name: 'Lọc' })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Lọc' })).toBeNull())
    // Back on the button that opened it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lọc' }))
    await userEvent.type(screen.getByRole('combobox', { name: 'Tìm SKU' }), 'fd')
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    state.rows = query({ rows: [row()], total: 1 })
    renderBoard('/design/board?view=grid')
    await screen.findByRole('grid', { name: 'Lưới task thiết kế' })
    await userEvent.keyboard('f')
    expect(await screen.findByRole('dialog', { name: 'Lọc' })).toBeTruthy()
  })

  it('opens the date with D, landing on the preset the range is, and lists F and D in the shortcuts', async () => {
    renderBoard('/design/board?from=2026-03-01&to=2026-03-31')
    await userEvent.keyboard('d')
    const popover = await screen.findByRole('dialog', { name: 'Ngày tạo' })
    expect(within(popover).getByRole('button', { name: 'Tháng 3 năm 2026' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Phím tắt' }))
    const keys = within(await screen.findByRole('dialog', { name: 'Phím tắt của bảng' }))
    expect(keys.getByText('Lọc')).toBeTruthy()
    expect(keys.getByText('Ngày')).toBeTruthy()
  })

  it('keeps the focus order of the row: role views, store, designer, date, "Lọc", search, "Hiển thị"', () => {
    renderBoard('/design/board', [READ, 'design.task.work'], ['VET Designer'])
    const row = screen.getByRole('group', { name: 'Bộ lọc' })
    const order = Array.from(row.querySelectorAll<HTMLElement>('button, input')).filter((element) => element.tabIndex >= 0).map((element) => element.getAttribute('aria-label') ?? element.textContent)
    const at = (label: string | RegExp) => order.findIndex((entry) => (typeof label === 'string' ? entry === label : label.test(entry ?? '')))
    const sequence = [at('Tất cả'), at('Store'), at('Designer'), at(/^Ngày/), at('Lọc'), at('Tìm SKU'), at('Hiển thị')]
    expect(sequence.every((index) => index >= 0)).toBe(true)
    expect(sequence).toEqual([...sequence].sort((x, y) => x - y))
  })

  it('clears every filter but the role preset with "Xoá lọc", and gives the focus to "Lọc"', async () => {
    window.localStorage.removeItem(PRESET_KEY)
    renderBoard('/design/board', [READ, 'design.task.work'], ['VET Designer'])
    await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
    // The preset alone is the person's default view: nothing to clear.
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
    await choose(null, 'Store', 'Demo design store')
    await userEvent.click(await screen.findByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lọc' })))
  })

  it('keeps the toolbar of a computer on a wide screen', () => {
    renderBoard('/design/board')
    expect(screen.getByRole('group', { name: 'Bộ lọc' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Bộ lọc( \(\d+\))?$/ })).toBeNull()
  })
})

describe('DesignBoard views and filters in a view transition', () => {
  const start = vi.fn((update: () => void) => void update())
  beforeEach(() => {
    start.mockClear()
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start })
  })
  afterEach(() => void Reflect.deleteProperty(document, 'startViewTransition'))

  it('cross-fades a filter changed with the pointer', async () => {
    renderBoard('/design/board')
    const panel = await openFilter()
    await press(panel, 'Hạn', 'Quá hạn')
    expect(start).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Lưới' }))
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('applies a change made with the keyboard at once, with no animation', async () => {
    renderBoard('/design/board')
    const panel = await openFilter()
    within(within(panel).getByRole('group', { name: 'Hạn' })).getByRole('button', { name: 'Quá hạn' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ due: 'overdue' }))
    expect(start).not.toHaveBeenCalled()
  })

  it('does not animate the density option, which is neither a view nor a filter', async () => {
    renderBoard('/design/board')
    await openDisplay()
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Gọn' }))
    expect(start).not.toHaveBeenCalled()
  })
})

describe('DesignBoard address', () => {
  it('keeps the filters in the address', async () => {
    renderBoard('/design/board', SELLER, ['VET Operations Lead'])
    await choose(null, 'Store', 'Demo design store')
    await press(await openFilter(), 'Hạn', 'Quá hạn')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Của tôi' }))
    await press(await openFilter(), 'Mức ưu tiên', 'Chỉ khẩn')
    await userEvent.click(screen.getByRole('button', { name: 'Xong 30 ngày' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', due: 'overdue', mine: 1, priority: 2, all_done: 1 }))
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('store'), params.get('due'), params.get('mine'), params.get('priority'), params.get('done')]).toEqual(['E2EDS', 'overdue', '1', '2', 'all'])
    })
  })

  it('keeps "Chưa giao" in the address, asks the server for the tasks without a designer and drops a chosen designer', async () => {
    renderBoard('/design/board?designer=designer@example.test')
    expect(lastBoardFilters()).toEqual({ designer: 'designer@example.test' })
    expect(screen.getByRole('combobox', { name: 'Designer' }).textContent).toContain('Designer One')
    expect(await listed(null, 'Designer')).toEqual(['Mọi designer', 'Chưa giao', 'Designer One', 'Designer Two'])
    await choose(null, 'Designer', 'Chưa giao')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ unassigned: 1 }))
    expect(screen.getByRole('combobox', { name: 'Designer' }).textContent).toContain('Chưa giao')
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('unassigned'), params.get('designer')]).toEqual(['1', null])
    })
    await choose(null, 'Designer', 'Designer One')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ designer: 'designer@example.test' }))
    expect(screen.getByRole('combobox', { name: 'Designer' }).textContent).toContain('Designer One')
    await choose(null, 'Designer', 'Mọi designer')
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
  })

  it('keeps the priority filter and the priority-first sort in the address and asks the server for them', async () => {
    renderBoard('/design/board')
    await press(await openFilter(), 'Mức ưu tiên', 'Chỉ khẩn')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await screen.findByRole('button', { name: 'Hiển thị' }))
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Ưu tiên trước' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ priority: 2, sort: 'priority' }))
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('priority'), params.get('sort')]).toEqual(['2', 'priority desc'])
    })
  })

  it('asks the server for the days, category, product, requester and theme the address names', () => {
    renderBoard('/design/board?from=2026-12-01&to=2026-12-05&category=CAT-WRAP&product=MUG&by=seller@example.test&theme=Cats')
    expect(lastBoardFilters()).toEqual({ from: '2026-12-01', to: '2026-12-05', category: 'CAT-WRAP', product: 'MUG', requested_by: 'seller@example.test', theme: 'Cats' })
    // The date shows in its own button; each filter of the panel is a chip, and "Lọc" counts the chips.
    expect(screen.getByRole('button', { name: 'Ngày tạo: 01/12 – 05/12' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lọc (4)' })).toBeTruthy()
    const chips = screen.getByRole('group', { name: 'Bộ lọc đang bật' })
    expect(within(chips).getAllByRole('button', { name: /^Bỏ lọc:/ })).toHaveLength(4)
    expect(within(chips).getByText('Sản phẩm: MUG')).toBeTruthy()
    expect(within(chips).getByText('Chủ đề: Cats')).toBeTruthy()
    expect(within(chips).getByText('Loại thiết kế: Mug wrap')).toBeTruthy()
  })

  it('drops both days of the created range from the X of its button, and steps it with the arrows', async () => {
    renderBoard('/design/board?from=2026-12-01&to=2026-12-05')
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Kỳ trước' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ from: '2026-11-26', to: '2026-11-30' }))
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ lọc ngày tạo' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('from'), params.get('to')]).toEqual([null, null])
    })
  })

  it('keeps the filters few people reach for in the sheet of a phone, in sections, with the date out of it', async () => {
    mockViewport(390)
    renderBoard('/design/board')
    const sheet = await openFilter()
    expect(within(sheet).getByRole('group', { name: 'Hạn' })).toBeTruthy()
    expect(within(sheet).getByRole('group', { name: 'Mức ưu tiên' })).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: 'Thêm điều kiện' })).toBeTruthy()
    expect(within(sheet).queryByRole('button', { name: 'Ngày tạo' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Ngày tạo', hidden: true })).toBeTruthy()
  })

  it('keeps the filters few people reach for in "Lọc" and drops one from its chip', async () => {
    renderBoard('/design/board?due=overdue&store=E2EDS')
    expect(screen.queryByRole('group', { name: 'Hạn' })).toBeNull()
    const panel = await openFilter()
    expect(within(within(panel).getByRole('group', { name: 'Hạn' })).getByRole('button', { name: 'Quá hạn' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.keyboard('{Escape}')
    const chips = screen.getByRole('group', { name: 'Bộ lọc đang bật' })
    await userEvent.click(within(chips).getByRole('button', { name: 'Bỏ lọc: Hạn: Quá hạn' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS' }))
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
    // The chip left with the button that held the focus: it goes back to "Lọc".
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lọc' })))
  })

  it('keeps the focus in the chips: the next one takes it when one is dropped', async () => {
    renderBoard('/design/board?due=overdue&priority=2&product=MUG')
    const chips = () => within(screen.getByRole('group', { name: 'Bộ lọc đang bật' }))
    expect(chips().getAllByRole('button').map((button) => button.getAttribute('aria-label')).filter(Boolean)).toEqual(['Bỏ lọc: Sản phẩm: MUG', 'Bỏ lọc: Hạn: Quá hạn', 'Bỏ lọc: Mức ưu tiên: Chỉ khẩn'])
    await userEvent.click(chips().getByRole('button', { name: 'Bỏ lọc: Hạn: Quá hạn' }))
    await waitFor(() => expect(document.activeElement).toBe(chips().getByRole('button', { name: 'Bỏ lọc: Mức ưu tiên: Chỉ khẩn' })))
  })

  it('keeps the design category in the address and finds a theme by any part of it', async () => {
    renderBoard('/design/board')
    const panel = await openFilter()
    await choose(panel, 'Loại thiết kế', 'Mug wrap')
    await userEvent.type(screen.getByRole('combobox', { name: 'Tìm chủ đề' }), 'Cats')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ category: 'CAT-WRAP', theme: 'Cats' }))
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('category'), params.get('theme')]).toEqual(['CAT-WRAP', 'Cats'])
    })
    expect(screen.getByRole('button', { name: 'Lọc (2)' })).toBeTruthy()
  })

  it('asks the server for the free filter the address names, counts it, shows its chips, and "Xoá lọc" drops it', async () => {
    const cond = JSON.stringify(['any', ['theme', 'contains', 'Tết'], ['status', 'is', 'done']])
    renderBoard(`/design/board?cond=${encodeURIComponent(cond)}`)
    expect(lastBoardFilters()).toEqual({
      cond: {
        match: 'any',
        rows: [
          { field: 'theme', op: 'contains', value: 'Tết' },
          { field: 'status', op: 'is', value: 'done' },
        ],
      },
    })
    // Each condition is a chip, and the button counts the chips.
    expect(screen.getByRole('button', { name: 'Lọc (2)' })).toBeTruthy()
    const chips = screen.getByRole('group', { name: 'Bộ lọc đang bật' })
    expect(within(chips).getByText('Bất kỳ điều kiện:')).toBeTruthy()
    expect(within(chips).getByText('Chủ đề chứa Tết')).toBeTruthy()
    await userEvent.click(within(chips).getByRole('button', { name: 'Bỏ lọc: Chủ đề chứa Tết' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ cond: { match: 'any', rows: [{ field: 'status', op: 'is', value: 'done' }] } }))
    await userEvent.click(screen.getByRole('button', { name: 'Xoá lọc' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
    // The address is written after the state, on the router's own schedule.
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('cond')).toBeNull())
  })

  it('keeps the second of two conditions on screen and working when the first is dropped', async () => {
    // The browser's animations, which jsdom has not: a chip's exit is played (fill forwards) and ends when the test says so.
    const exits: Array<{ onfinish: (() => void) | null; cancel: () => void }> = []
    const animate = vi.fn((_keyframes: unknown, options: { fill?: string }) => {
      const animation = { onfinish: null as (() => void) | null, cancel: vi.fn() }
      if (options.fill === 'forwards') exits.push(animation)
      return animation
    })
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
    try {
      const cond = JSON.stringify(['all', ['theme', 'contains', 'Tết'], ['status', 'is', 'done']])
      renderBoard(`/design/board?cond=${encodeURIComponent(cond)}`)
      const chips = () => within(screen.getByRole('group', { name: 'Bộ lọc đang bật' }))
      await userEvent.click(chips().getByRole('button', { name: 'Bỏ lọc: Chủ đề chứa Tết' }))
      expect(exits).toHaveLength(1)
      act(() => exits[0]!.onfinish?.())
      await waitFor(() => expect(chips().queryByRole('button', { name: 'Bỏ lọc: Chủ đề chứa Tết' })).toBeNull())
      // The chip that is left is the second one, still its own: no fade is on it, and its button works.
      await userEvent.click(chips().getByRole('button', { name: /^Bỏ lọc: Trạng thái/ }))
      expect(exits).toHaveLength(2)
      act(() => exits[1]!.onfinish?.())
      await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    }
  })

  it('opens the builder of the panel with the conditions of the address, and shuts it when none is set', async () => {
    const cond = JSON.stringify(['all', ['theme', 'contains', 'Tết']])
    renderBoard(`/design/board?cond=${encodeURIComponent(cond)}`)
    const panel = await openFilter()
    expect(within(panel).getByRole('textbox', { name: 'Giá trị' })).toHaveProperty('value', 'Tết')
  })

  it('keeps the conditions built in the panel in the address, so a link and a saved view carry them', async () => {
    renderBoard('/design/board')
    const panel = await openFilter()
    await userEvent.click(within(panel).getByRole('button', { name: 'Thêm điều kiện' }))
    await userEvent.type(within(panel).getByRole('textbox', { name: 'Giá trị' }), 'Cats')
    await userEvent.click(within(panel).getByRole('button', { name: 'Áp dụng' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ cond: { match: 'all', rows: [{ field: 'theme', op: 'contains', value: 'Cats' }] } }))
    expect(JSON.parse(new URLSearchParams(window.location.search).get('cond') ?? 'null')).toEqual(['all', ['theme', 'contains', 'Cats']])
    // The panel has nothing more to ask once the conditions are applied.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Lọc' })).toBeNull())
  })
  it('reads a free filter in the address that it cannot read as none', () => {
    renderBoard('/design/board?cond=%5B%22all%22%2C%5B%22name%22%2C%22is%22%2C%22x%22%5D%5D')
    expect(lastBoardFilters()).toEqual({})
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
  })
  it('searches the start of a SKU', async () => {
    renderBoard('/design/board')
    await userEvent.type(screen.getByRole('combobox', { name: 'Tìm SKU' }), 'MUG-ABC')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ q: 'MUG-ABC' }))
  })

  it('opens the sheet of a card in the address and gives focus back to the card on close', async () => {
    state.board = query(board([card()]))
    state.sheet = sheet()
    renderBoard('/design/board')
    const opener = screen.getByRole('button', { name: /MUG-ABC61/ })
    await userEvent.click(opener)
    expect(await screen.findByRole('dialog', { name: 'MUG-ABC61' })).toBeTruthy()
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0001'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /MUG-ABC61/ })))
  })

  it('opens the next and the previous task of the column on J and K in the open sheet, and nothing past the end', async () => {
    state.board = query(board([card({ name: 'DT-0001' }), card({ name: 'DT-0002', sku: 'MUG-ABC62' }), card({ name: 'DT-0003', sku: 'MUG-ABC63', status: 'in_progress' })]))
    const asked = () => new URLSearchParams(window.location.search).get('task')
    state.sheet = sheet()
    renderBoard('/design/board?task=DT-0001')
    await screen.findByRole('dialog', { name: 'MUG-ABC61' })
    // The first task of the column has none before it.
    fireEvent.keyDown(document.body, { key: 'k' })
    expect(asked()).toBe('DT-0001')
    state.sheet = sheet({ task: fields({ name: 'DT-0002', sku: 'MUG-ABC62' }) })
    fireEvent.keyDown(document.body, { key: 'j' })
    await waitFor(() => expect(asked()).toBe('DT-0002'))
    await screen.findByRole('dialog', { name: 'MUG-ABC62' })
    // The last of "Chờ làm": the task of the next column is not its next.
    fireEvent.keyDown(document.body, { key: 'j' })
    expect(asked()).toBe('DT-0002')
    state.sheet = sheet()
    fireEvent.keyDown(document.body, { key: 'K' })
    await waitFor(() => expect(asked()).toBe('DT-0001'))
  })

  it('leaves J and K to a field, a comment being written and a key with a modifier in the open sheet', async () => {
    state.board = query(board([card({ name: 'DT-0001' }), card({ name: 'DT-0002', sku: 'MUG-ABC62' })]))
    state.sheet = sheet()
    renderBoard('/design/board?task=DT-0001')
    const dialog = await screen.findByRole('dialog', { name: 'MUG-ABC61' })
    const asked = () => new URLSearchParams(window.location.search).get('task')
    const box = within(dialog).getByRole('textbox', { name: 'Viết bình luận' })
    // Typed into the field, J is a letter.
    await userEvent.type(box, 'j')
    expect(asked()).toBe('DT-0001')
    // The words stay in the box: with the focus elsewhere, J still keeps the person on the task they are writing about.
    box.blur()
    fireEvent.keyDown(document.body, { key: 'j' })
    expect(asked()).toBe('DT-0001')
    await userEvent.clear(box)
    box.blur()
    fireEvent.keyDown(document.body, { key: 'j', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'j', shiftKey: true })
    expect(asked()).toBe('DT-0001')
    state.sheet = sheet({ task: fields({ name: 'DT-0002', sku: 'MUG-ABC62' }) })
    fireEvent.keyDown(document.body, { key: 'j' })
    await waitFor(() => expect(asked()).toBe('DT-0002'))
  })

  it('leaves J and K alone while a step of the sheet is open', async () => {
    state.board = query(board([card({ name: 'DT-0001' }), card({ name: 'DT-0002', sku: 'MUG-ABC62' })]))
    state.sheet = sheet({ actions: actions(['pause']) })
    renderBoard('/design/board?task=DT-0001')
    const dialog = await screen.findByRole('dialog', { name: 'MUG-ABC61' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tạm ngưng' }))
    await within(dialog).findByRole('button', { name: 'Quay lại' })
    fireEvent.keyDown(document.body, { key: 'j' })
    expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0001')
  })

  it('says what a step of the open sheet did once, in the sheet, with no toast of the board beside it', async () => {
    state.board = query(board([card()]))
    state.sheet = sheet({ actions: actions(['claim']) })
    claimRun.mockResolvedValue('in_progress')
    renderBoard('/design/board?task=DT-0001')
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'MUG-ABC61' })).getByRole('button', { name: 'Nhận việc' }))
    await waitFor(() => expect(claimRun).toHaveBeenCalled())
    expect(await screen.findByText('Đã nhận việc MUG-ABC61')).toBeTruthy()
    expect(screen.getAllByText('Đã nhận việc MUG-ABC61')).toHaveLength(1)
  })

  it('opens the decision from a link with decide=1 for a person who may approve', () => {
    state.board = query(board([card({ status: 'submitted' })]))
    state.sheet = sheet({ task: fields({ status: 'submitted', designer: DESIGNER }), rounds: [round()], actions: actions(['approve', 'return']) })
    renderBoard('/design/board?task=DT-0001&decide=1')
    expect(within(screen.getByRole('dialog', { name: 'MUG-ABC61' })).getByRole('region', { name: 'Duyệt kết quả' })).toBeTruthy()
  })

  describe('after a decision', () => {
    const waiting = [card({ name: 'DT-0001', status: 'submitted' }), card({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'submitted' }), card({ name: 'DT-0003', sku: 'MUG-ABC63', status: 'submitted' })]
    const decide = () => {
      state.sheet = sheet({ task: fields({ status: 'submitted', designer: DESIGNER }), rounds: [round()], actions: actions(['approve', 'return']) })
      renderBoard('/design/board?task=DT-0001&decide=1')
      return screen.findByRole('dialog', { name: 'MUG-ABC61' })
    }

    it('offers "Task tiếp" for the next submitted task of the board after "Duyệt", and opens it on a click', async () => {
      state.board = query(board(waiting))
      const dialog = await decide()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Duyệt' }))
      expect(await within(dialog).findByText('Đã duyệt MUG-ABC61')).toBeTruthy()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Task tiếp' }))
      await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0002'))
    })

    it('offers it after "Trả sửa" too, and skips the task just decided wherever it stands in the column', async () => {
      state.board = query(board([...waiting].reverse()))
      const dialog = await decide()
      await userEvent.type(within(dialog).getByRole('textbox', { name: /Lý do trả sửa/ }), 'Sửa màu nền.')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Trả sửa' }))
      expect(await within(dialog).findByText('Đã trả sửa MUG-ABC61')).toBeTruthy()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Task tiếp' }))
      await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0003'))
    })

    it('has no "Task tiếp" when no other task waits for a decision', async () => {
      state.board = query(board([waiting[0]!]))
      const dialog = await decide()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Duyệt' }))
      expect(await within(dialog).findByText('Đã duyệt MUG-ABC61')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Task tiếp' })).toBeNull()
    })

    it('does not offer it after a step that is no decision', async () => {
      state.board = query(board([card({ name: 'DT-0001', status: 'in_progress' }), card({ name: 'DT-0002', status: 'submitted' })]))
      state.sheet = sheet({ actions: actions(['claim']) })
      claimRun.mockResolvedValue('in_progress')
      renderBoard('/design/board?task=DT-0001')
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'MUG-ABC61' })).getByRole('button', { name: 'Nhận việc' }))
      expect(await screen.findByText('Đã nhận việc MUG-ABC61')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Task tiếp' })).toBeNull()
    })
  })
})

describe('DesignBoard list', () => {
  it('lists the tasks of a phone as cards and filters by status, "Đã huỷ" included', async () => {
    // The list is the phone's view: a computer opens the grid for it.
    mockViewport(375)
    state.rows = query({ rows: [row({ status: 'void' })], total: 1 })
    renderBoard('/design/board?view=list')
    const sheet = await openFilter()
    await choose(sheet, 'Trạng thái', 'Đã huỷ')
    await waitFor(() => expect(state.rowsAsked.at(-1)?.filters).toEqual({ status: 'void' }))
    expect(screen.queryByRole('button', { name: 'Xong 30 ngày' })).toBeNull()
  })
})

describe('DesignBoard list sales', () => {
  it('says how many sales a card has when the server sends the count, and says nothing without it', () => {
    mockViewport(375)
    state.rows = query({ rows: [row({ sales: 3 }), row({ name: 'DT-2', sku: 'MUG-ABC62', sales: 0 })], total: 2 })
    const sold = renderBoard('/design/board?view=list')
    expect(screen.getByText('Có sales · 3')).toBeTruthy()
    sold.unmount()
    state.rows = query({ rows: [row()], total: 1 })
    renderBoard('/design/board?view=list')
    expect(screen.queryByText(/Có sales/)).toBeNull()
  })

  it('goes to the last page there is when the page asked for is past it', async () => {
    // The list is the phone's view.
    mockViewport(375)
    state.rows = query({ rows: [], total: 51 })
    renderBoard('/design/board?view=list&page=3')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('page')).toBe('2'))
  })
})

describe('DesignBoard SKU wrapping and list pictures', () => {
  it('breaks a long SKU only after its separators in the list of a phone', () => {
    // The list is the phone's view.
    mockViewport(375)
    state.rows = query({ rows: [row({ sku: 'HANDBAG-AMZ-VETA-057-NG-#4264316307-LNN', cover: 'https://cdn.example.test/a.webp' })], total: 1 })
    renderBoard('/design/board?view=list')
    const sku = screen.getByRole('button', { name: /^HANDBAG/ }).querySelector<HTMLElement>('.font-mono')!
    expect(sku.textContent).toBe('HANDBAG-AMZ-VETA-057-NG-#4264316307-LNN')
    // One break point after each of the six hyphens, none inside a part.
    expect(sku.querySelectorAll('wbr')).toHaveLength(6)
    expect(sku.className).not.toContain('break-all')
  })

  it('draws one button for the SKU of a row, never a button inside a button', () => {
    state.rows = query({ rows: [row()], total: 1 })
    renderBoard('/design/board?view=list')
    expect(screen.getByRole('grid').querySelectorAll('button button')).toHaveLength(0)
  })
})

describe('DesignBoard grid', () => {
  it('leaves F and D to the cell of the grid that is focused: the key starts its editor, no panel opens', async () => {
    state.rows = query({ rows: [row({ name: 'DT-1', sku: 'MUG-A1', theme: 'Cats', status: 'todo', editable: { priority: true, assign: true, update: true, category: true, theme: true, quantity: true, deadline: true } })], total: 1 })
    renderBoard('/design/board?view=grid&cols=sku,theme')
    const cell = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-cell="theme"]')
      if (!found) throw new Error('no cell')
      return found
    })
    await userEvent.click(cell)
    await userEvent.keyboard('d')
    expect(screen.getByRole('textbox')).toMatchObject({ value: 'd' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.keyboard('f')
    expect(screen.getByRole('textbox')).toMatchObject({ value: 'f' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // jsdom lays nothing out, and the grid draws only the rows in its window.
  let restoreSizes = () => {}
  beforeEach(() => {
    restoreSizes = mockListSizes()
  })
  afterEach(() => {
    restoreSizes()
  })

  it('lays the rows of the list out as a grid that groups by the field the address names, and opens a task from its row', async () => {
    state.rows = query({ rows: [row({ status: 'submitted' }), row({ name: 'DT-2', sku: 'MUG-ABC62', status: 'done' })], total: 2 })
    renderBoard('/design/board')
    await userEvent.click(screen.getByRole('button', { name: 'Lưới' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('view')).toBe('grid'))
    expect(state.rowsAsked.at(-1)?.sort).toBe('grid')
    const grid = () => screen.getByRole('grid', { name: 'Lưới task thiết kế' })
    await userEvent.click(screen.getByRole('button', { name: /^Nhóm/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Trạng thái' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('group')).toBe('status'))
    expect(within(grid()).getByRole('button', { name: /Chờ duyệt/, expanded: true })).toBeTruthy()
    // Looked up again right before the click: the grid was drawn again for the group.
    await userEvent.click(within(grid()).getByRole('button', { name: 'MUG-ABC62' }))
    await waitFor(() => expect(window.location.search).toContain('task=DT-2'))
  })

  it('keeps the sort and the setup of the grid in the address, so a saved view holds them, and draws the ones an address names', async () => {
    state.rows = query({ rows: [row({ status: 'submitted', rounds_count: 1 }), row({ name: 'DT-2', sku: 'MUG-ABC62', status: 'done', rounds_count: 4 })], total: 2 })
    const { unmount } = renderBoard('/design/board?view=grid')
    const params = () => new URLSearchParams(window.location.search)
    // The setup the grid is drawn with is written at once, without a page of history of its own.
    await waitFor(() => expect(params().get('cols')).toContain('sku,theme,status'))
    expect(params().get('rowh')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Cao hàng/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'cao' }))
    await waitFor(() => expect(params().get('rowh')).toBe('tall'))
    await userEvent.click(within(screen.getByRole('grid', { name: 'Lưới task thiết kế' })).getByRole('button', { name: 'Lần gửi' }))
    await waitFor(() => expect(params().get('sort')).toBe('rounds_count desc'))
    unmount()
    window.localStorage.clear()
    renderBoard('/design/board?view=grid&sort=rounds_count%20desc&cols=sku,rounds_count&rowh=short&group=status')
    const grid = await screen.findByRole('grid', { name: 'Lưới task thiết kế' })
    expect(within(grid).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['#Số thứ tự', 'SKU', 'Lần gửi'])
    expect(within(grid).getByRole('columnheader', { name: /Lần gửi/ }).getAttribute('aria-sort')).toBe('descending')
    expect(screen.getByRole('button', { name: /^Cao hàng/ }).textContent).toBe('Cao hàng: thấp')
    expect(params().get('cols')).toBe('sku,rounds_count')
  })

  it('leaves a sort only the grid knows, and the grid\'s setup, in the grid when the view changes', async () => {
    // The list is the phone's view.
    mockViewport(375)
    state.rows = query({ rows: [row({ status: 'submitted' })], total: 1 })
    renderBoard('/design/board?view=grid&sort=points%20desc&cols=sku,points&csize=points:200&rowh=tall')
    const params = () => new URLSearchParams(window.location.search)
    await screen.findByRole('grid', { name: 'Lưới task thiết kế' })
    await userEvent.click(screen.getByRole('button', { name: 'Danh sách' }))
    await waitFor(() => expect(params().get('view')).toBe('list'))
    // The list's read does not sort by points: it asks for its own default order, and the address carries no setup of the grid.
    expect(state.rowsAsked.at(-1)?.sort).toBe('')
    expect(params().get('sort')).toBe('points desc')
    expect([params().get('cols'), params().get('csize'), params().get('rowh')]).toEqual([null, null, null])
    await userEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
    await waitFor(() => expect(params().get('view')).toBe('gallery'))
    expect(state.rowsAsked.at(-1)?.sort).toBe('requested_at desc')
  })

  describe('editing in place', () => {
    const MANAGER = [...SELLER, 'design.task.manage']
    const allowed = { priority: true, assign: true, update: true, category: true, theme: true, quantity: true, deadline: true }
    /** The cell of `col` in the row of `sku`. */
    const cell = async (sku: string, col: string) => ((await screen.findByRole('button', { name: sku })).closest('tr') as HTMLElement).querySelector(`[data-cell="${col}"]`) as HTMLElement
    const pick = async (sku: string, col: string, option: string | RegExp) => {
      await userEvent.click(await cell(sku, col))
      await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }))
    }
    beforeEach(() => {
      state.rows = query({ rows: [row({ name: 'DT-1', sku: 'MUG-ABC61', status: 'todo', priority: 0, designer: OTHER_DESIGNER, designer_name: 'Designer Two', deadline: '2099-03-04 09:00:00', editable: allowed })], total: 1 })
      priorityRun.mockResolvedValue('todo')
      assignRun.mockResolvedValue('todo')
      updateRun.mockResolvedValue('todo')
    })

    it('sends the priority, the designer with the status the row showed, and the deadline and the theme as brief changes of the sheet, then reads the rows again', async () => {
      renderBoard('/design/board?view=grid', MANAGER)
      await pick('MUG-ABC61', 'priority', 'Khẩn')
      await waitFor(() => expect(priorityRun).toHaveBeenCalledWith({ task: 'DT-1', priority: 2 }))
      await waitFor(() => expect(state.rows.reload).toHaveBeenCalledTimes(1))
      expect(await screen.findByText('Đã đổi mức ưu tiên MUG-ABC61: Khẩn')).toBeTruthy()
      await pick('MUG-ABC61', 'designer', 'Designer One')
      await waitFor(() => expect(assignRun).toHaveBeenCalledWith({ task: 'DT-1', designer: DESIGNER, seen_status: 'todo' }))
      await userEvent.click(await cell('MUG-ABC61', 'deadline'))
      const popup = screen.getByRole('dialog', { name: 'Sửa hạn của MUG-ABC61' })
      // The day comes from the calendar and the time from the box beside it, which keeps the 09:00 the row had.
      const day = addDays(todayInVietnam(), 5)
      pickDayIn(popup, day)
      await userEvent.click(within(popup).getByRole('button', { name: 'Lưu' }))
      await waitFor(() => expect(updateRun).toHaveBeenCalledWith({ task: 'DT-1', seen_status: 'todo', changes: JSON.stringify({ deadline: `${day} 09:00:00` }) }))
      ;(await cell('MUG-ABC61', 'theme')).focus()
      await userEvent.keyboard('{Enter}Dogs{Enter}')
      await waitFor(() => expect(updateRun).toHaveBeenLastCalledWith({ task: 'DT-1', seen_status: 'todo', changes: JSON.stringify({ theme: 'Dogs' }) }))
      expect(state.rows.reload).toHaveBeenCalledTimes(4)
      expect(new URLSearchParams(window.location.search).get('task')).toBeNull()
    })

    it('changes the category of a row the Creative Lead may rescore through the change of the category, and takes it back the same way', async () => {
      state.rows = query({ rows: [row({ name: 'DT-1', sku: 'MUG-ABC61', status: 'in_progress', category: 'CAT-WRAP', editable: { ...allowed, update: false, category: false, rescore: true } })], total: 1 })
      changeCategoryRun.mockResolvedValue({ status: 'in_progress', points: null, was_points: null })
      renderBoard('/design/board?view=grid', MANAGER)
      await pick('MUG-ABC61', 'category', /Mug full print/)
      await waitFor(() => expect(changeCategoryRun).toHaveBeenCalledWith({ task: 'DT-1', category: 'CAT-FULL', seen_status: 'in_progress' }))
      expect(updateRun).not.toHaveBeenCalled()
      await screen.findByText(/Đã đổi loại thiết kế MUG-ABC61/)
      await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(changeCategoryRun).toHaveBeenLastCalledWith({ task: 'DT-1', category: 'CAT-WRAP', seen_status: 'in_progress' }))
    })

    it('takes a change back from "Hoàn tác" with the old value', async () => {
      renderBoard('/design/board?view=grid', MANAGER)
      await pick('MUG-ABC61', 'designer', 'Designer One')
      await screen.findByText('Đã giao MUG-ABC61 cho Designer One')
      await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(assignRun).toHaveBeenLastCalledWith({ task: 'DT-1', designer: OTHER_DESIGNER, seen_status: 'todo' }))
      expect(await screen.findByText('Đã hoàn tác')).toBeTruthy()
      await userEvent.click(await cell('MUG-ABC61', 'deadline'))
      const popup = screen.getByRole('dialog', { name: 'Sửa hạn của MUG-ABC61' })
      await userEvent.click(within(popup).getByRole('button', { name: 'Bỏ hạn' }))
      await userEvent.click(within(popup).getByRole('button', { name: 'Lưu' }))
      await screen.findByText('Đã bỏ hạn MUG-ABC61')
      await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
      await waitFor(() => expect(updateRun).toHaveBeenLastCalledWith({ task: 'DT-1', seen_status: 'todo', changes: JSON.stringify({ deadline: '2099-03-04 09:00:00' }) }))
    })

    it('offers no undo for giving a task that had no designer', async () => {
      state.rows = query({ rows: [row({ name: 'DT-1', sku: 'MUG-ABC61', status: 'todo', designer: null, editable: allowed })], total: 1 })
      renderBoard('/design/board?view=grid', MANAGER)
      await pick('MUG-ABC61', 'designer', 'Designer One')
      await screen.findByText('Đã giao MUG-ABC61 cho Designer One')
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })

    it('says a refusal in the toast, puts the old value back and reads the rows again, and edits only what the server marked', async () => {
      assignRun.mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Không làm được', detail: NOT_NOW })
      const { unmount } = renderBoard('/design/board?view=grid', MANAGER)
      await pick('MUG-ABC61', 'designer', 'Designer One')
      expect(await screen.findByText(NOT_NOW)).toBeTruthy()
      await waitFor(() => expect(state.rows.reload).toHaveBeenCalledTimes(1))
      expect(within(await cell('MUG-ABC61', 'designer')).getByText('Designer Two')).toBeTruthy()
      unmount()
      // A seller who did not ask for the task changes its brief but does not rank it; the server says so in `editable`.
      state.rows = query({ rows: [row({ name: 'DT-1', sku: 'MUG-ABC61', status: 'todo', requested_by: 'someone@example.test', editable: { ...allowed, priority: false }, locked: { priority: 'role' } })], total: 1 })
      renderBoard('/design/board?view=grid', MANAGER)
      expect((await cell('MUG-ABC61', 'priority')).getAttribute('aria-readonly')).toBe('true')
      expect((await cell('MUG-ABC61', 'designer')).getAttribute('aria-readonly')).toBeNull()
    })

    it('edits the priority alone for a role the server lets rank tasks but not change them, whatever features the board holds', async () => {
      state.rows = query({ rows: [row({ name: 'DT-1', sku: 'MUG-ABC61', status: 'todo', editable: { ...Object.fromEntries(Object.keys(allowed).map((key) => [key, false])), priority: true } as typeof allowed })], total: 1 })
      renderBoard('/design/board?view=grid', SELLER, ['VET Operations Lead'])
      await screen.findByRole('grid', { name: 'Lưới task thiết kế' })
      const editable = Array.from(document.querySelectorAll<HTMLElement>('td[data-cell]')).filter((entry) => entry.getAttribute('aria-readonly') === null)
      expect(editable.map((entry) => entry.dataset.cell)).toEqual(['priority'])
    })
  })

  it('keeps the grid when the review preset is on', async () => {
    renderBoard('/design/board?view=grid', SELLER, ['VET Creative Lead'])
    const preset = await screen.findByRole('button', { name: 'Chờ duyệt' })
    await userEvent.click(preset)
    await waitFor(() => expect(window.location.search).toContain('status=submitted'))
    expect(window.location.search).toContain('view=grid')
    expect(preset.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('DesignBoard gallery', () => {
  it('shows the rows of the list as cards with their status, pages them and orders them', async () => {
    state.rows = query({ rows: [row({ status: 'submitted' }), row({ name: 'DT-2', sku: 'MUG-ABC62', status: 'done' })], total: 120 })
    renderBoard('/design/board?view=gallery')
    expect(screen.getByRole('button', { name: 'Ảnh' }).getAttribute('aria-pressed')).toBe('true')
    const gallery = screen.getByRole('region', { name: 'Ảnh task thiết kế' })
    expect(within(gallery).getByText('Chờ duyệt')).toBeTruthy()
    expect(within(gallery).getByText('Xong')).toBeTruthy()
    expect(screen.queryByRole('grid')).toBeNull()
    expect(within(gallery).getAllByText('Trang 1/3 · 120 task có ảnh')).toHaveLength(2)
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Lật trang ảnh' })).getByRole('button', { name: 'Trang sau' }))
    await waitFor(() => expect(state.rowsAsked.at(-1)?.page).toBe(2))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sắp xếp ảnh' }), 'deadline asc')
    await waitFor(() => expect(state.rowsAsked.at(-1)).toMatchObject({ page: 1, sort: 'deadline asc' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('sort')).toBe('deadline asc'))
    await userEvent.click(within(gallery).getByText('MUG-ABC62'))
    await waitFor(() => expect(window.location.search).toContain('task=DT-2'))
  })

  it('orders the gallery by the newest requests unless the address names an order, and the list by deadline', async () => {
    // The list is the phone's view.
    mockViewport(375)
    state.rows = query({ rows: [row()], total: 1 })
    renderBoard('/design/board?view=gallery')
    const order = screen.getByRole('combobox', { name: 'Sắp xếp ảnh' }) as HTMLSelectElement
    expect(order.value).toBe('requested_at desc')
    expect(state.rowsAsked.at(-1)?.sort).toBe('requested_at desc')
    await userEvent.selectOptions(order, 'done_day desc')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('sort')).toBe('done_day desc'))
    // Picking the default again leaves the address without an order, as it started.
    await userEvent.selectOptions(order, 'requested_at desc')
    await waitFor(() => expect(new URLSearchParams(window.location.search).has('sort')).toBe(false))
    expect(state.rowsAsked.at(-1)?.sort).toBe('requested_at desc')
    await userEvent.click(screen.getByRole('button', { name: 'Danh sách' }))
    await waitFor(() => expect(state.rowsAsked.at(-1)?.sort).toBe(''))
  })

  it('keeps the gallery when the review preset is on, and counts that preset as on there', async () => {
    renderBoard('/design/board?view=gallery', SELLER, ['VET Creative Lead'])
    const preset = await screen.findByRole('button', { name: 'Chờ duyệt' })
    expect(preset.getAttribute('aria-pressed')).toBe('false')
    await userEvent.click(preset)
    await waitFor(() => expect(window.location.search).toContain('status=submitted'))
    expect(window.location.search).toContain('view=gallery')
    expect(screen.getByRole('button', { name: 'Chờ duyệt' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('says the filters match nothing instead of an empty grid', () => {
    state.rows = query({ rows: [], total: 0 })
    renderBoard('/design/board?view=gallery&store=S1')
    expect(screen.getByText('Không có task khớp bộ lọc.')).toBeTruthy()
  })

  it('asks only for the tasks with a picture, and "Có ảnh" off in the address asks for every task', async () => {
    state.rows = query({ rows: [row({ cover: 'https://thumb.example.test/a.webp', cover_full: '/private/files/a.png' })], total: 1 })
    renderBoard('/design/board?view=gallery')
    expect(state.rowsAsked.at(-1)?.filters).toEqual({ cover: 1 })
    const toggle = screen.getByRole('button', { name: 'Có ảnh' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    // The total of the pager counts the tasks that have pictures.
    expect(screen.getAllByText('Trang 1/1 · 1 task có ảnh').length).toBeGreaterThan(0)
    await userEvent.click(toggle)
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('cover')).toBe('all'))
    await waitFor(() => expect(state.rowsAsked.at(-1)?.filters).toEqual({}))
    expect(screen.getByRole('button', { name: 'Có ảnh' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByText(/task có ảnh/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Có ảnh' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).has('cover')).toBe(false))
    await waitFor(() => expect(state.rowsAsked.at(-1)?.filters).toEqual({ cover: 1 }))
  })

  it('offers the way to every task when none has a picture, and asks for no picture in the list and the board', async () => {
    state.rows = query({ rows: [], total: 0 })
    renderBoard('/design/board?view=gallery')
    expect(screen.getByText('Chưa có task nào có ảnh.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Hiện cả task chưa có ảnh' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('cover')).toBe('all'))
    cleanup()
    window.history.replaceState(null, '', '/')
    renderBoard('/design/board?view=list')
    expect(state.rowsAsked.at(-1)?.filters).toEqual({})
    expect(screen.queryByRole('button', { name: 'Có ảnh' })).toBeNull()
  })
})

describe('DesignBoard create', () => {
  it('creates a task and says its SKU, for a few seconds', async () => {
    createRun.mockResolvedValue({ task: 'DT-0009', sku: 'MUG-ABC70' })
    const timeouts = vi.spyOn(window, 'setTimeout')
    renderBoard('/design/board')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo task' }))
    const dialog = screen.getByRole('dialog', { name: 'Tạo task' })
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tạo task' }))
    expect(await screen.findByText('Đã tạo task MUG-ABC70')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Tạo task' })).toBeNull()
    expect(timeouts).toHaveBeenCalledWith(expect.any(Function), 6000)
    timeouts.mockRestore()
  })

  it('says a created task the filters hide is hidden, and opens its sheet from the toast', async () => {
    createRun.mockResolvedValue({ task: 'DT-0009', sku: 'MUG-ABC70' })
    const timeouts = vi.spyOn(window, 'setTimeout')
    renderBoard('/design/board?type=video')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo task' }))
    const dialog = screen.getByRole('dialog', { name: 'Tạo task' })
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tạo task' }))
    expect(await screen.findByText('Đã tạo task MUG-ABC70. Bộ lọc đang ẩn task này.')).toBeTruthy()
    // A toast with a button is not taken away by the clock, as a plain one is (the next test).
    expect(timeouts).not.toHaveBeenCalledWith(expect.any(Function), 6000)
    await userEvent.click(screen.getByRole('button', { name: 'Mở task' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0009'))
    expect(screen.queryByText(/đang ẩn task này/)).toBeNull()
    timeouts.mockRestore()
  })

  it('takes away the hidden-task toast with its close button, and when the filters change', async () => {
    createRun.mockResolvedValue({ task: 'DT-0009', sku: 'MUG-ABC70' })
    renderBoard('/design/board?type=video')
    const create = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Tạo task' }))
      const dialog = screen.getByRole('dialog', { name: 'Tạo task' })
      await choose(dialog, 'Loại thiết kế', 'Mug wrap')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Tạo task' }))
      expect(await screen.findByText(/đang ẩn task này/)).toBeTruthy()
    }
    await create()
    await userEvent.click(screen.getByRole('button', { name: 'Đóng thông báo' }))
    expect(screen.queryByText(/đang ẩn task này/)).toBeNull()

    await create()
    await choose(null, 'Store', 'Demo design store')
    await waitFor(() => expect(window.location.search).toContain('store=E2EDS'))
    expect(screen.queryByText(/đang ẩn task này/)).toBeNull()
  })

  it('does not say the filters hide a created task they keep', async () => {
    createRun.mockResolvedValue({ task: 'DT-0009', sku: 'MUG-ABC70' })
    renderBoard('/design/board?type=design')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo task' }))
    const dialog = screen.getByRole('dialog', { name: 'Tạo task' })
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tạo task' }))
    expect(await screen.findByText('Đã tạo task MUG-ABC70')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Mở task' })).toBeNull()
  })

  it('closes the dialog and opens the sheet of a likely duplicate the notice links to', async () => {
    state.duplicates = [{ name: 'DT-0007', sku: 'MUG-ABC55', theme: 'Cats', status: 'todo', designer_name: null, creation: '2026-11-20 09:15:00' }]
    renderBoard('/design/board')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo task' }))
    const dialog = screen.getByRole('dialog', { name: 'Tạo task' })
    await choose(dialog, 'Loại thiết kế', 'Mug wrap')
    await userEvent.click(await within(dialog).findByRole('link', { name: 'MUG-ABC55' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0007'))
    expect(screen.queryByRole('dialog', { name: 'Tạo task' })).toBeNull()
    expect(createRun).not.toHaveBeenCalled()
  })
})

describe('DesignBoard drag and drop', () => {
  // The window auto-scroll reads elementsFromPoint on each frame of a drag; jsdom has none.
  const animate = vi.fn()
  beforeEach(() => {
    document.elementsFromPoint = () => []
    // jsdom has no Web Animations; a landed card rings through it.
    animate.mockReset()
    Element.prototype.animate = animate
  })
  afterEach(async () => {
    // A ring asked for by the last drop is drawn on the next frame, before the stub goes.
    await new Promise((resolve) => requestAnimationFrame(resolve))
    Reflect.deleteProperty(Element.prototype, 'animate')
    // What a test stubbed goes; the screens the cleanup after this one unmounts still read the computer viewport.
    vi.unstubAllGlobals()
    mockViewport(1440)
  })
  /** The data transfer of a browser drag, which jsdom does not have. */
  const transfer = () => ({ setData: vi.fn(), getData: () => '', clearData: vi.fn(), setDragImage: vi.fn(), types: [], items: [], files: [], dropEffect: 'none', effectAllowed: 'all' })
  const pick = async (sku: RegExp) => {
    fireEvent.dragStart(screen.getByRole('button', { name: sku }).closest('li') as HTMLElement, { dataTransfer: transfer() })
    await waitFor(() => expect(readRun).toHaveBeenCalled())
  }
  /** Drags over `target` and lets go; whether it took the drag over as a drop target (it cancels the event). */
  const dropOn = (target: HTMLElement): boolean => {
    fireEvent.dragEnter(target, { dataTransfer: transfer() })
    const taken = !fireEvent.dragOver(target, { dataTransfer: transfer() })
    fireEvent.drop(target, { dataTransfer: transfer() })
    return taken
  }
  const toast = () => screen.getByRole('status', { name: 'Kết quả thao tác' })

  it('claims a task dropped on "Đang thiết kế" through the call of the sheet', async () => {
    state.board = query(board([card()]))
    readRun.mockResolvedValue(sheet({ actions: actions(['claim'], { submit: { allowed: false, reason: 'Chỉ designer của task mới gửi kết quả được.' } }, NOT_NOW) }))
    claimRun.mockResolvedValue('in_progress')
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    expect(readRun).toHaveBeenCalledWith({ name: 'DT-0001' })
    // While the card moves, a column whose move is closed says why.
    expect(await within(column(/^Chờ duyệt/)).findByText('Chỉ designer của task mới gửi kết quả được.')).toBeTruthy()
    expect(dropOn(column(/^Đang thiết kế/))).toBe(true)
    await waitFor(() => expect(claimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
    expect(await within(toast()).findByText('Đã nhận việc MUG-ABC61')).toBeTruthy()
    expect(within(column(/^Chờ duyệt/)).queryByText('Chỉ designer của task mới gửi kết quả được.')).toBeNull()
    // The move reads the board again itself; the board is not read a second time on top of it.
    expect(state.board.reload).not.toHaveBeenCalled()
  })

  it('gives back a task its designer dropped on "Chờ làm"', async () => {
    state.board = query(board([card({ status: 'in_progress' })]))
    readRun.mockResolvedValue(sheet({ task: fields({ status: 'in_progress' }), actions: actions(['unclaim'], {}, NOT_NOW) }))
    unclaimRun.mockResolvedValue('todo')
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    await waitFor(() => expect(dropOn(column(/^Chờ làm/))).toBe(true))
    await waitFor(() => expect(unclaimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' }))
    expect(await within(toast()).findByText('Đã trả lại việc MUG-ABC61')).toBeTruthy()
  })

  describe('undo', () => {
    const back = () => screen.getByRole('button', { name: 'Hoàn tác' })
    const claimed = async () => {
      state.board = query(board([card()]))
      readRun.mockResolvedValue(sheet({ actions: actions(['claim'], { submit: { allowed: false, reason: 'Chỉ designer của task mới gửi kết quả được.' } }, NOT_NOW) }))
      claimRun.mockResolvedValue('in_progress')
      unclaimRun.mockResolvedValue('todo')
      renderBoard('/design/board')
      await pick(/MUG-ABC61/)
      expect(dropOn(column(/^Đang thiết kế/))).toBe(true)
      await within(toast()).findByText('Đã nhận việc MUG-ABC61')
    }

    it('takes back a claim through "Trả lại việc", and the card goes back at once', async () => {
      await claimed()
      moved.length = 0
      await userEvent.click(back())
      await waitFor(() => expect(unclaimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' }))
      expect(moved).toEqual([['DT-0001', 'todo']])
      expect(await within(toast()).findByText('Đã hoàn tác')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
      // The toast with the button is gone: the focus is on the card the undo moved, not lost.
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /MUG-ABC61/ }).closest('[data-task]'))
    })

    it('takes back a give-back by claiming again', async () => {
      state.board = query(board([card({ status: 'in_progress' })]))
      readRun.mockResolvedValue(sheet({ task: fields({ status: 'in_progress' }), actions: actions(['unclaim'], {}, NOT_NOW) }))
      unclaimRun.mockResolvedValue('todo')
      claimRun.mockResolvedValue('in_progress')
      renderBoard('/design/board')
      await pick(/MUG-ABC61/)
      await waitFor(() => expect(dropOn(column(/^Chờ làm/))).toBe(true))
      await within(toast()).findByText('Đã trả lại việc MUG-ABC61')
      moved.length = 0
      await userEvent.click(back())
      await waitFor(() => expect(claimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
      expect(moved).toEqual([['DT-0001', 'in_progress']])
    })

    it('takes back a resume by pausing again from the status the server resumed to, with the reason it had', async () => {
      state.board = query(board([card({ status: 'paused' })]))
      const events = [{ idx: 1, event: 'paused' as const, by_user: DESIGNER, at: '2026-12-02 09:00:00', note: 'Chờ khách' }]
      readRun.mockResolvedValue(sheet({ task: fields({ status: 'paused', paused_from: 'returned' }), events, actions: actions(['resume'], {}, NOT_NOW) }))
      // Not the column it was dropped on: the undo goes by what the server answered.
      resumeRun.mockResolvedValue('in_progress')
      pauseRun.mockResolvedValue('paused')
      renderBoard('/design/board')
      await pick(/MUG-ABC61/)
      expect(dropOn(column(/^Cần sửa/))).toBe(true)
      await within(toast()).findByText('Đã tiếp tục MUG-ABC61')
      moved.length = 0
      await userEvent.click(back())
      await waitFor(() => expect(pauseRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress', reason: 'Hoàn tác thao tác tiếp tục: Chờ khách' }))
      expect(moved).toEqual([['DT-0001', 'paused']])
    })

    it('says what the server answers when it refuses the undo', async () => {
      await claimed()
      unclaimRun.mockRejectedValue({ kind: 'server', status: 409, title: 'Không thực hiện được', detail: 'Task đã được chuyển sang cột khác.' } satisfies UiError)
      await userEvent.click(back())
      expect(await within(toast()).findByText('Task đã được chuyển sang cột khác.')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })

    it('keeps the undo until it is used or closed, and drops it for a newer toast', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        await claimed()
        // Past the time a plain toast stays.
        await act(() => vi.advanceTimersByTimeAsync(10_000))
        expect(back()).toBeTruthy()
        await pick(/MUG-ABC61/)
        expect(await within(column(/^Chờ duyệt/)).findByText('Chỉ designer của task mới gửi kết quả được.')).toBeTruthy()
        dropOn(column(/^Chờ duyệt/))
        expect(await within(toast()).findByText('Chỉ designer của task mới gửi kết quả được.')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
        expect(unclaimRun).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('drops the undo for good when the filters change, so it is not back when they are restored', async () => {
      await claimed()
      await choose(null, 'Store', 'Demo design store')
      await waitFor(() => expect(window.location.search).toContain('store=E2EDS'))
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
      await choose(null, 'Store', 'Mọi store')
      await waitFor(() => expect(window.location.search).not.toContain('store='))
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })

    it('drops the undo when the view changes', async () => {
      await claimed()
      await userEvent.click(screen.getByRole('button', { name: 'Lưới' }))
      await waitFor(() => expect(window.location.search).toContain('view=grid'))
      expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
    })
  })

  describe('landing flash', () => {
    const land = async () => {
      state.board = query(board([card()]))
      readRun.mockResolvedValue(sheet({ actions: actions(['claim'], {}, NOT_NOW) }))
      // The move shows on the board at once: the card is in its new column when the ring is drawn.
      claimRun.mockImplementation(async () => {
        state.board = query(board([card({ status: 'in_progress' })]))
        return 'in_progress'
      })
      renderBoard('/design/board')
      await pick(/MUG-ABC61/)
      await waitFor(() => expect(dropOn(column(/^Đang thiết kế/))).toBe(true))
      await waitFor(() => expect(claimRun).toHaveBeenCalled())
      await within(toast()).findByText('Đã nhận việc MUG-ABC61')
    }
    it('rings the card that landed once', async () => {
      await land()
      await waitFor(() => expect(animate).toHaveBeenCalledTimes(1))
      expect(animate.mock.instances[0]).toBe(column(/^Đang thiết kế/).querySelector('[data-task="DT-0001"]'))
    })

    it('rings the card even for a person who asked for less motion', async () => {
      const viewport = window.matchMedia
      vi.stubGlobal('matchMedia', (q: string) => ({ ...viewport(q), matches: q.includes('prefers-reduced-motion') || viewport(q).matches }))
      await land()
      await waitFor(() => expect(animate).toHaveBeenCalledTimes(1))
    })
  })

  it('still takes a drop on a folded column', async () => {
    window.localStorage.setItem('vet.design-collapsed:seller@example.test', JSON.stringify(['in_progress']))
    state.board = query(board([card()]))
    readRun.mockResolvedValue(sheet({ actions: actions(['claim'], {}, NOT_NOW) }))
    claimRun.mockResolvedValue('in_progress')
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    expect(dropOn(column(/^Đang thiết kế/))).toBe(true)
    await waitFor(() => expect(claimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
  })

  it('takes no drop on a column the server refuses, and says its reason', async () => {
    state.board = query(board([card()]))
    readRun.mockResolvedValue(sheet({ actions: actions([], { claim: { allowed: false, reason: 'Task đã giao cho người khác.' } }, NOT_NOW) }))
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    const target = column(/^Đang thiết kế/)
    expect(await within(target).findByText('Task đã giao cho người khác.')).toBeTruthy()
    expect(dropOn(target)).toBe(false)
    expect(await within(toast()).findByText('Task đã giao cho người khác.')).toBeTruthy()
    expect(claimRun).not.toHaveBeenCalled()
    expect(within(target).queryByText('Task đã giao cho người khác.')).toBeNull()
  })

  it('runs no move for a card let go before the server answered', async () => {
    state.board = query(board([card()]))
    readRun.mockReturnValue(new Promise(() => {}))
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    expect(dropOn(column(/^Đang thiết kế/))).toBe(false)
    expect(await within(toast()).findByText(CHECKING)).toBeTruthy()
    expect(claimRun).not.toHaveBeenCalled()
  })

  it('opens the sheet at "Gửi kết quả" for a card dropped on "Chờ duyệt", a move that asks for files', async () => {
    const inHand = sheet({ task: fields({ status: 'in_progress', designer: DESIGNER }), actions: actions(['submit']) })
    state.board = query(board([card({ status: 'in_progress', designer: DESIGNER })]))
    state.sheet = inHand
    readRun.mockResolvedValue(inHand)
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    expect(await within(column(/^Xong/)).findByText(NO_RIGHT)).toBeTruthy()
    expect(dropOn(column(/^Chờ duyệt/))).toBe(true)
    const dialog = await screen.findByRole('dialog', { name: 'MUG-ABC61' })
    expect(within(dialog).getByRole('region', { name: 'Gửi kết quả' })).toBeTruthy()
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('step')).toBe('submit'))
  })

  it('resumes a paused task dropped on the column it was paused from', async () => {
    state.board = query(board([card({ status: 'paused' })]))
    readRun.mockResolvedValue(sheet({ task: fields({ status: 'paused', paused_from: 'returned' }), actions: actions(['resume'], {}, NOT_NOW) }))
    resumeRun.mockResolvedValue('returned')
    renderBoard('/design/board')
    await pick(/MUG-ABC61/)
    expect(await within(column(/^Chờ làm/)).findByText(NO_MOVE)).toBeTruthy()
    expect(dropOn(column(/^Cần sửa/))).toBe(true)
    await waitFor(() => expect(resumeRun).toHaveBeenCalledWith({ task: 'DT-0001' }))
    expect(await within(toast()).findByText('Đã tiếp tục MUG-ABC61')).toBeTruthy()
  })

  it('lets a card be dragged, but not a task from Lark', () => {
    state.board = query(board([card(), card({ name: 'DT-0009', sku: 'MUG-OLD19', is_legacy: 1, status: 'done' })]))
    renderBoard('/design/board')
    expect(screen.getByRole('button', { name: /MUG-ABC61/ }).closest('li')?.getAttribute('draggable')).toBe('true')
    expect(screen.getByRole('button', { name: /MUG-OLD19/ }).closest('li')?.hasAttribute('draggable')).toBe(false)
  })
})

describe('DesignBoard first view by role', () => {
  beforeEach(() => window.localStorage.removeItem(PRESET_KEY))

  it('opens a Seller on the tasks they asked for, replacing the address so Back does not return to an empty board', async () => {
    state.board = query(board([card({})]))
    window.history.pushState({}, '', '/design/board')
    const before = window.history.length
    renderBoard('/design/board')
    await waitFor(() => expect(window.location.search).toBe('?mine=1'))
    expect(lastBoardFilters()).toEqual({ mine: 1 })
    expect(window.history.length).toBe(before + 1)
    expect(screen.getByRole('button', { name: 'Tôi yêu cầu' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Tất cả' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('opens Customer Support like a Seller and a Designer on their own work', () => {
    renderBoard('/design/board', SELLER, ['VET CS'])
    expect(lastBoardFilters()).toEqual({ mine: 1 })
    expect(screen.getByRole('button', { name: 'Tôi yêu cầu' })).toBeTruthy()
  })

  it('opens a Designer on their queue: the tasks given to them that are not finished, with no email in the address', async () => {
    renderBoard('/design/board', [READ, 'design.task.work'], ['VET Designer'])
    await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
    expect(window.location.search).not.toContain('@')
    expect(window.location.search).not.toContain('cond')
    expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-pressed')).toBe('true')
  })

  describe('a Designer\'s queue', () => {
    const DESIGNER_ROLES = [READ, 'design.task.work']
    const params = () => new URLSearchParams(window.location.search)

    it('is offered only to a Designer', () => {
      renderBoard('/design/board')
      expect(screen.queryByRole('button', { name: 'Việc của tôi' })).toBeNull()
      cleanup()
      renderBoard('/design/board', SELLER, ['VET Operations Lead'])
      expect(screen.queryByRole('button', { name: 'Việc của tôi' })).toBeNull()
      cleanup()
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      expect(screen.getByRole('button', { name: 'Việc của tôi' })).toBeTruthy()
    })

    it('sets the queue and its sort on one click, in any view, and takes them off with "Tất cả"', async () => {
      window.localStorage.setItem(PRESET_KEY, 'all')
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      expect(lastBoardFilters()).toEqual({})
      await userEvent.click(screen.getByRole('button', { name: 'Việc của tôi' }))
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      await waitFor(() => expect([params().get('assigned'), params().get('open'), params().get('sort')]).toEqual(['me', '1', 'queue']))
      // The queue is the person's view, not a filter to clear.
      expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
      // In the grid the server reads the queue's filters, and in the gallery the queue's order too.
      await userEvent.click(screen.getByRole('button', { name: 'Lưới' }))
      await waitFor(() => expect(state.rowsAsked.at(-1)).toEqual({ filters: QUEUE, page: 0, sort: 'grid' }))
      await userEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
      await waitFor(() => expect(state.rowsAsked.at(-1)).toEqual({ filters: { ...QUEUE, cover: 1 }, page: 1, sort: 'queue' }))
      // Nothing in the queue: the empty view offers every task, and the row above it does not a second time.
      expect(screen.queryByRole('button', { name: 'Tất cả' })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Xem tất cả task' }))
      // The gallery's own filter, the pictures, is not the queue's: it stays.
      await waitFor(() => expect(state.rowsAsked.at(-1)?.filters).toEqual({ cover: 1 }))
      // The address is written after the state, on the router's own schedule.
      await waitFor(() => expect([params().get('assigned'), params().get('open'), params().get('sort')]).toEqual([null, null, null]))
    })

    it('keeps the queue out of the advanced filter, and keeps it on when the person adds a condition there', async () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      const panel = await openFilter()
      // No condition is set, so the button counts none and no chip is drawn.
      expect(screen.getByRole('button', { name: 'Lọc' })).toBeTruthy()
      expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
      await userEvent.click(within(panel).getByRole('button', { name: 'Thêm điều kiện' }))
      expect(screen.queryByRole('textbox', { name: 'Giá trị' })?.getAttribute('value') ?? '').toBe('')
      await userEvent.type(screen.getByRole('textbox', { name: 'Giá trị' }), 'Cats')
      await userEvent.click(screen.getByRole('button', { name: 'Áp dụng' }))
      await waitFor(() => expect(lastBoardFilters()).toEqual({ ...QUEUE, cond: { match: 'all', rows: [{ field: 'theme', op: 'contains', value: 'Cats' }] } }))
      expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-pressed')).toBe('true')
    })

    it('"Xoá lọc" drops what the person added and keeps the queue', async () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      await choose(null, 'Store', 'Demo design store')
      await waitFor(() => expect(lastBoardFilters()).toEqual({ ...QUEUE, design_store: 'E2EDS' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Xoá lọc' }))
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-pressed')).toBe('true')
    })

    it('opens an old link with "mine" on the queue instead, as the first render does', async () => {
      renderBoard('/design/board?mine=1&store=E2EDS', DESIGNER_ROLES, ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual({ ...QUEUE, design_store: 'E2EDS' }))
      expect(params().get('mine')).toBeNull()
    })

    it('offers the tasks they asked for as a toggle of its own, only to a Designer who may create tasks', async () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      expect(screen.queryByRole('button', { name: 'Tôi yêu cầu' })).toBeNull()
      cleanup()
      renderBoard('/design/board', [...DESIGNER_ROLES, 'design.task.create'], ['VET Designer'])
      const asked = await screen.findByRole('button', { name: 'Tôi yêu cầu' })
      expect(asked.getAttribute('aria-pressed')).toBe('false')
      await userEvent.click(asked)
      // The tasks they asked for, as the server reads "asked", never `mine` (given or asked); the two do not hold together.
      await waitFor(() => expect(lastBoardFilters()).toEqual({ asked: 'me' }))
      expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-pressed')).toBe('false')
      // The address is written after the state, on the router's own schedule.
      await waitFor(() => expect(params().get('sort')).toBeNull())
      await userEvent.click(screen.getByRole('button', { name: 'Việc của tôi' }))
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      expect(screen.getByRole('button', { name: 'Tôi yêu cầu' }).getAttribute('aria-pressed')).toBe('false')
    })

    it('keeps the toggle of the tasks they asked for on after a reload, and does not read it as an old link', async () => {
      renderBoard('/design/board?asked=me', [...DESIGNER_ROLES, 'design.task.create'], ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual({ asked: 'me' }))
      expect(screen.getByRole('button', { name: 'Tôi yêu cầu' }).getAttribute('aria-pressed')).toBe('true')
      expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-pressed')).toBe('false')
      await Promise.resolve()
      expect(params().get('asked')).toBe('me')
      expect(params().get('assigned')).toBeNull()
    })

    it('shows a chip for a filter of the address that the queue button does not hold, and drops it', async () => {
      renderBoard('/design/board?assigned=me&store=E2EDS', DESIGNER_ROLES, ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS', assigned: 'me' }))
      const chips = screen.getByRole('group', { name: 'Bộ lọc đang bật' })
      await userEvent.click(within(chips).getByRole('button', { name: /Giao cho tôi/ }))
      await waitFor(() => expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS' }))
    })

    it('keeps the sort the person chose when "Xoá lọc" gives the queue back', async () => {
      state.rows = query({ rows: [row({ name: 'DT-0001', sku: 'MUG-ABC61' })], total: 1 })
      renderBoard('/design/board?view=grid', DESIGNER_ROLES, ['VET Designer'])
      await userEvent.click(screen.getByRole('button', { name: 'Việc của tôi' }))
      await waitFor(() => expect(params().get('sort')).toBe('queue'))
      await userEvent.click(await screen.findByRole('button', { name: /^Hạn/ }))
      await waitFor(() => expect(params().get('sort')).toMatch(/^deadline /))
      const chosen = params().get('sort')
      await choose(null, 'Store', 'Demo design store')
      await userEvent.click(await screen.findByRole('button', { name: 'Xoá lọc' }))
      await waitFor(() => expect(state.rowsAsked.at(-1)?.filters).toEqual(QUEUE))
      expect(params().get('sort')).toBe(chosen)
    })

    it('puts the queue sort back when "Ưu tiên trước" is turned off on the board', async () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      await openDisplay()
      await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Ưu tiên trước' }))
      await waitFor(() => expect(params().get('sort')).toBe('priority desc'))
      await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Ưu tiên trước' }))
      await waitFor(() => expect(params().get('sort')).toBe('queue'))
    })

    it('says in the list that the queue was ordered over the first rows only when the server says it was cut', async () => {
      // The list is the phone's view.
      mockViewport(375)
      state.rows = query({ rows: [row({ name: 'DT-0001', sku: 'MUG-ABC61' })], total: 9000, truncated: true })
      renderBoard('/design/board?view=list', DESIGNER_ROLES, ['VET Designer'])
      expect(await screen.findByText('Có quá nhiều task để xếp thứ tự hàng đợi')).toBeTruthy()
    })

    it('hides "Xong 30 ngày" on the board while the queue is on, as the done column is empty', async () => {
      state.board = query(board([card({})]))
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      await waitFor(() => expect(lastBoardFilters()).toEqual(QUEUE))
      const panel = await openFilter()
      expect(within(panel).queryByRole('button', { name: 'Xong 30 ngày' })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Tất cả' }))
      await waitFor(() => expect(within(panel).getByRole('button', { name: 'Xong 30 ngày' })).toBeTruthy())
    })

    it('is the one "mine" button of a Designer, with the Q key', () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-keyshortcuts')).toBe('Q')
      expect(screen.queryByRole('button', { name: 'Của tôi' })).toBeNull()
    })

    it('says in a short line that nothing is open, and offers every task', async () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      expect(await screen.findByText('Bạn không còn việc nào đang mở. Task mới giao cho bạn sẽ hiện ở đây.')).toBeTruthy()
      expect(screen.queryByText('Không có task khớp bộ lọc.')).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Xem tất cả task' }))
      await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    })

    it('keeps the plain "no match" line once the person adds a filter of their own', async () => {
      renderBoard('/design/board', DESIGNER_ROLES, ['VET Designer'])
      await screen.findByRole('combobox', { name: 'Store' })
      await choose(null, 'Store', 'Demo design store')
      expect(await screen.findByText('Không có task khớp bộ lọc.')).toBeTruthy()
    })
  })

  it('opens a Creative Lead on the list of tasks waiting for a decision', async () => {
    renderBoard('/design/board', SELLER, ['VET Creative Lead'])
    await waitFor(() => expect(window.location.search).toContain('view=list'))
    expect(window.location.search).toContain('status=submitted')
    expect(state.rowsAsked.at(-1)?.filters).toEqual({ status: 'submitted' })
    expect(screen.getByRole('button', { name: 'Chờ duyệt' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('stops showing the Creative Lead view as chosen once the person goes back to the board', async () => {
    renderBoard('/design/board', SELLER, ['VET Creative Lead'])
    await waitFor(() => expect(window.location.search).toContain('view=list'))
    await userEvent.click(screen.getByRole('button', { name: 'Bảng' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chờ duyệt' }).getAttribute('aria-pressed')).toBe('false'))
  })

  it('takes the first matching role when a person has several', () => {
    renderBoard('/design/board', SELLER, ['VET Seller', 'VET Designer'])
    expect(screen.getByRole('button', { name: 'Việc của tôi' })).toBeTruthy()
    renderBoard('/design/board', SELLER, ['VET Seller', 'VET Designer', 'VET Creative Lead'])
    expect(screen.getAllByRole('button', { name: 'Chờ duyệt' }).length).toBeGreaterThan(0)
  })

  it('lets a view named in the address win over the view of the role, and keeps it', async () => {
    renderBoard('/design/board?view=board', SELLER, ['VET Creative Lead'])
    expect(lastBoardFilters()).toEqual({})
    expect(window.location.search).toBe('?view=board')
    expect(screen.getByRole('button', { name: 'Bảng' }).getAttribute('aria-pressed')).toBe('true')
    cleanup()
    renderBoard('/design/board?view=list', SELLER, ['VET Creative Lead'])
    expect(state.rowsAsked.at(-1)?.filters).toEqual({})
    expect(window.location.search).toBe('?view=list')
    expect(screen.getByRole('button', { name: 'Chờ duyệt' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('goes by the address, then the remembered choice, then the view of the role', async () => {
    renderBoard('/design/board?view=board', SELLER, ['VET Creative Lead'])
    expect(window.location.search).toBe('?view=board')
    cleanup()
    window.localStorage.setItem(PRESET_KEY, 'all')
    renderBoard('/design/board', SELLER, ['VET Creative Lead'])
    expect(window.location.search).toBe('')
    cleanup()
    window.localStorage.removeItem(PRESET_KEY)
    renderBoard('/design/board', SELLER, ['VET Creative Lead'])
    await waitFor(() => expect(window.location.search).toContain('view=list'))
  })

  it('shows the filter of the role once, not again as "Của tôi"', () => {
    renderBoard('/design/board')
    expect(screen.getByRole('button', { name: 'Tôi yêu cầu' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Của tôi' })).toBeNull()
    cleanup()
    renderBoard('/design/board', SELLER, ['VET Creative Lead'])
    expect(screen.getByRole('button', { name: 'Của tôi' })).toBeTruthy()
  })

  it('lets an address that names a filter or a task win', () => {
    renderBoard('/design/board?store=E2EDS')
    expect(lastBoardFilters()).toEqual({ design_store: 'E2EDS' })
    expect(window.location.search).toBe('?store=E2EDS')
  })

  it('lets a task link open without the view of the role', () => {
    renderBoard('/design/board?task=DT-1')
    expect(lastBoardFilters()).toEqual({})
  })

  it('shows no choice to a person whose roles have no view', () => {
    renderBoard('/design/board', SELLER, ['VET Operations Lead'])
    expect(lastBoardFilters()).toEqual({})
    expect(screen.queryByRole('button', { name: 'Tất cả' })).toBeNull()
  })

  it('clears the view on "Tất cả" and opens on all the next time', async () => {
    state.board = query(board([card({})]))
    const view = renderBoard('/design/board')
    await userEvent.click(screen.getByRole('button', { name: 'Tất cả' }))
    await waitFor(() => expect(window.location.search).toBe(''))
    expect(lastBoardFilters()).toEqual({})
    expect(window.localStorage.getItem(PRESET_KEY)).toBe('all')
    view.unmount()
    renderBoard('/design/board')
    expect(lastBoardFilters()).toEqual({})
    expect(window.location.search).toBe('')
  })

  it('brings the view back when it is chosen again', async () => {
    state.board = query(board([card({})]))
    renderBoard('/design/board')
    await userEvent.click(screen.getByRole('button', { name: 'Tất cả' }))
    await waitFor(() => expect(window.location.search).toBe(''))
    await userEvent.click(screen.getByRole('button', { name: 'Tôi yêu cầu' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ mine: 1 }))
    expect(window.localStorage.getItem(PRESET_KEY)).toBeNull()
  })
})

describe('DesignBoard bulk actions', () => {
  const todo = card({ name: 'DT-0001', sku: 'MUG-ABC61', status: 'todo' })
  const working = card({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'in_progress' })
  const waiting = card({ name: 'DT-0003', sku: 'MUG-ABC63', status: 'submitted' })
  const finished = card({ name: 'DT-0004', sku: 'MUG-ABC64', status: 'done' })
  const paused = card({ name: 'DT-0005', sku: 'MUG-ABC65', status: 'paused' })
  const MANAGER = [...SELLER, 'design.task.manage']
  const cardButton = (sku: string) => screen.getByText(sku).closest<HTMLElement>('[data-task]')!
  const isPicked = (sku: string) => cardButton(sku).hasAttribute('data-selected')
  /** Ctrl+click on each card, in order. */
  const pick = (...skus: string[]) => skus.forEach((sku) => fireEvent.click(cardButton(sku), { ctrlKey: true }))
  const bar = () => screen.getByRole('region', { name: /đã chọn/ })
  const noBar = () => expect(screen.queryByRole('region', { name: /đã chọn/ })).toBeNull()
  const toastText = (text: string) => screen.findByText(text)
  const openedTask = () => new URLSearchParams(window.location.search).get('task')

  beforeEach(() => {
    state.board = query(board([todo, working, waiting, finished, paused]))
    assignRun.mockResolvedValue('todo')
    priorityRun.mockResolvedValue('todo')
  })

  it('selects a card on Ctrl+click or Cmd+click without opening its sheet, and a plain click still opens it', async () => {
    renderBoard('/design/board', MANAGER)
    noBar()
    fireEvent.click(cardButton('MUG-ABC61'), { ctrlKey: true })
    fireEvent.click(cardButton('MUG-ABC62'), { metaKey: true })
    expect([isPicked('MUG-ABC61'), isPicked('MUG-ABC62'), isPicked('MUG-ABC63')]).toEqual([true, true, false])
    // The state is in the card's name too, for a screen reader, and the count is told by a live region.
    expect(cardButton('MUG-ABC61').textContent).toContain('Đã chọn')
    expect(cardButton('MUG-ABC63').textContent).not.toContain('Đã chọn')
    expect(screen.getAllByRole('status').map((entry) => entry.textContent)).toContain('Đã chọn 2 task')
    expect(within(bar()).getByText('2 task đã chọn')).toBeTruthy()
    expect(openedTask()).toBeNull()
    fireEvent.click(cardButton('MUG-ABC62'), { ctrlKey: true })
    expect(within(bar()).getByText('1 task đã chọn')).toBeTruthy()
    fireEvent.click(cardButton('MUG-ABC63'))
    await waitFor(() => expect(openedTask()).toBe('DT-0003'))
  })

  it('opens the card on Ctrl+click and shows no bar for a person without the right to manage', async () => {
    renderBoard('/design/board')
    fireEvent.click(cardButton('MUG-ABC61'), { ctrlKey: true })
    await waitFor(() => expect(openedTask()).toBe('DT-0001'))
    noBar()
    expect(isPicked('MUG-ABC61')).toBe(false)
    expect(cardButton('MUG-ABC61').getAttribute('aria-keyshortcuts')).toBeNull()
  })

  it('assigns each task that can take it, skips the others and the Lark ones, and clears the selection', async () => {
    openLark()
    state.board = query(board([todo, working, waiting, finished, paused, card({ name: 'DT-0006', sku: 'MUG-ABC66', status: 'todo', is_legacy: 1 })]))
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61', 'MUG-ABC62', 'MUG-ABC63', 'MUG-ABC64', 'MUG-ABC65', 'MUG-ABC66')
    await choose(bar(), 'Giao cho…', 'Designer One')
    await toastText('Đã giao 3 task cho Designer One; bỏ qua 3 task không giao được ở trạng thái này')
    expect(assignRun.mock.calls).toEqual([
      [{ task: 'DT-0001', designer: DESIGNER, seen_status: 'todo' }],
      [{ task: 'DT-0002', designer: DESIGNER, seen_status: 'in_progress' }],
      [{ task: 'DT-0005', designer: DESIGNER, seen_status: 'paused' }],
    ])
    noBar()
    expect(state.board.reload).toHaveBeenCalled()
    // The first card that was picked has the focus back, as the bar's own button left with the selection.
    await waitFor(() => expect(document.activeElement).toBe(cardButton('MUG-ABC61')))
  })

  it('keeps only the failed tasks selected, tells the first failure, and focuses the first of them', async () => {
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61', 'MUG-ABC62', 'MUG-ABC65')
    assignRun.mockResolvedValueOnce('todo').mockRejectedValueOnce({ kind: 'server', status: 417, title: 'Không làm được', detail: NOT_NOW }).mockRejectedValueOnce({ kind: 'server', status: 403, title: NO_RIGHT, detail: null })
    await choose(bar(), 'Giao cho…', 'Designer Two')
    await toastText(`Đã giao 1/3 task; MUG-ABC62: ${NOT_NOW}`)
    expect(assignRun).toHaveBeenCalledTimes(3)
    expect(within(bar()).getByText('2 task đã chọn')).toBeTruthy()
    expect([isPicked('MUG-ABC61'), isPicked('MUG-ABC62'), isPicked('MUG-ABC65')]).toEqual([false, true, true])
    await waitFor(() => expect(document.activeElement).toBe(cardButton('MUG-ABC62')))
  })

  it('sets the priority of every task but the done ones, only once a choice is confirmed', async () => {
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61', 'MUG-ABC63', 'MUG-ABC64')
    // A key on the picker (as ArrowDown or a letter on a select would be) opens its list and picks nothing.
    within(bar()).getByRole('combobox', { name: 'Ưu tiên' }).focus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}k')
    expect(priorityRun).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(priorityRun).not.toHaveBeenCalled()
    expect(within(bar()).getByText('3 task đã chọn')).toBeTruthy()
    await choose(bar(), 'Ưu tiên', 'Khẩn')
    await toastText('Đã đổi ưu tiên của 2 task thành Khẩn; bỏ qua 1 task không đổi được ưu tiên ở trạng thái này')
    expect(priorityRun.mock.calls).toEqual([[{ task: 'DT-0001', priority: 2 }], [{ task: 'DT-0003', priority: 2 }]])
    expect(assignRun).not.toHaveBeenCalled()
    noBar()
  })

  it('skips the Lark tasks of a priority change too', async () => {
    openLark()
    state.board = query(board([todo, card({ name: 'DT-0006', sku: 'MUG-ABC66', status: 'in_progress', is_legacy: 1 })]))
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61', 'MUG-ABC66')
    await choose(bar(), 'Ưu tiên', 'Cao')
    await toastText('Đã đổi ưu tiên của 1 task thành Cao; bỏ qua 1 task không đổi được ưu tiên ở trạng thái này')
    expect(priorityRun.mock.calls).toEqual([[{ task: 'DT-0001', priority: 1 }]])
  })

  it('holds the controls and the keys while a run is on its way, and "Bỏ chọn" drops the selection', async () => {
    let finish: (value: string) => void = () => undefined
    assignRun.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61')
    await choose(bar(), 'Giao cho…', 'Designer One')
    await waitFor(() => expect(within(bar()).getByText('Đang giao 1/1…')).toBeTruthy())
    expect((within(bar()).getByRole('button', { name: 'Bỏ chọn' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(bar()).getByRole('combobox', { name: 'Giao cho…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(bar()).getByRole('combobox', { name: 'Ưu tiên' }) as HTMLButtonElement).disabled).toBe(true)
    // Escape and X are not taken from the page meanwhile.
    cardButton('MUG-ABC62').focus()
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Escape' })).toBe(true)
    expect(fireEvent.keyDown(document.activeElement!, { key: 'x' })).toBe(true)
    // A Ctrl+click opens the card, as a plain click does, and the selection the run reads stays as it was.
    state.sheet = sheet({ task: fields({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'in_progress' }), actions: actions([]) })
    fireEvent.click(cardButton('MUG-ABC62'), { ctrlKey: true })
    await waitFor(() => expect(openedTask()).toBe('DT-0002'))
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(openedTask()).toBeNull())
    expect(isPicked('MUG-ABC62')).toBe(false)
    expect(within(bar()).getByText('Đang giao 1/1…')).toBeTruthy()
    await act(async () => finish('todo'))
    await waitFor(() => noBar())
    pick('MUG-ABC62', 'MUG-ABC63')
    await userEvent.click(within(bar()).getByRole('button', { name: 'Bỏ chọn' }))
    noBar()
    expect(isPicked('MUG-ABC62')).toBe(false)
  })

  it('leaves the focus where the person moved it during a run', async () => {
    let finish: (value: string) => void = () => undefined
    assignRun.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61')
    await choose(bar(), 'Giao cho…', 'Designer One')
    const search = screen.getByRole('combobox', { name: 'Tìm SKU' })
    search.focus()
    await act(async () => finish('todo'))
    await toastText('Đã giao 1 task cho Designer One')
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(document.activeElement).toBe(search)
  })

  it('keeps the selection through a board that fails to read for a moment', () => {
    const view = renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61')
    state.board = query<DesignBoardColumns>(null, { error: { kind: 'server', status: 500, title: 'Máy chủ báo lỗi', detail: 'Lỗi đọc bảng.' } satisfies UiError })
    view.again()
    expect(screen.getByText('Lỗi đọc bảng.')).toBeTruthy()
    state.board = query(board([todo, working, waiting, finished, paused]))
    view.again()
    expect(isPicked('MUG-ABC61')).toBe(true)
    expect(within(bar()).getByText('1 task đã chọn')).toBeTruthy()
  })

  it('keeps the bar, with its progress, when the filters change during a run', async () => {
    let finish: (value: string) => void = () => undefined
    assignRun.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61')
    await choose(bar(), 'Giao cho…', 'Designer One')
    await choose(null, 'Designer', 'Designer One')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ designer: DESIGNER }))
    // The selection started again with the filters, yet the run is told of, and its controls stay held.
    expect(within(bar()).getByText('Đang giao 1/1…')).toBeTruthy()
    expect((within(bar()).getByRole('button', { name: 'Bỏ chọn' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => finish('todo'))
    await toastText('Đã giao 1 task cho Designer One')
    noBar()
    // Nothing is held any longer: a card can be picked again.
    pick('MUG-ABC62')
    expect(isPicked('MUG-ABC62')).toBe(true)
  })

  it('drops the selection when a filter changes, and the cards that left the board', async () => {
    const view = renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61', 'MUG-ABC62')
    state.board = query(board([working, waiting]))
    view.again()
    expect(within(bar()).getByText('1 task đã chọn')).toBeTruthy()
    // A card that left and came back is not selected again.
    state.board = query(board([todo, working, waiting]))
    view.again()
    expect(isPicked('MUG-ABC61')).toBe(false)
    await choose(null, 'Designer', 'Designer One')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ designer: DESIGNER }))
    noBar()
    expect(isPicked('MUG-ABC62')).toBe(false)
  })

  it('drops the selected cards of a column that is folded', async () => {
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61', 'MUG-ABC62')
    await userEvent.click(screen.getByRole('button', { name: 'Thu gọn cột Chờ làm' }))
    expect(within(bar()).getByText('1 task đã chọn')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /^Mở cột Chờ làm/ }))
    expect(isPicked('MUG-ABC61')).toBe(false)
    expect(isPicked('MUG-ABC62')).toBe(true)
  })

  it('leaves room under the board while the bar shows', () => {
    renderBoard('/design/board', MANAGER)
    expect(document.querySelector('[data-selecting]')).toBeNull()
    pick('MUG-ABC61')
    // The room is inside each column's box on a computer, so the board still fits the screen; the page pads itself on a phone.
    const marked = document.querySelector('[data-selecting]') as HTMLElement
    expect(marked.className).not.toContain('pb-')
    expect(marked.querySelector('[data-column-scroll]')?.className).toContain('[[data-selecting]_&]:pb-24')
    cleanup()
    mockViewport(390)
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61')
    expect((document.querySelector('[data-selecting]') as HTMLElement).className).toContain('pb-40')
  })

  it('keeps the selection when Escape closes the sheet that was open over the board', async () => {
    state.sheet = sheet({ task: fields({ name: 'DT-0003', sku: 'MUG-ABC63', status: 'submitted' }), actions: actions([]) })
    renderBoard('/design/board', MANAGER)
    pick('MUG-ABC61')
    fireEvent.click(cardButton('MUG-ABC63'))
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(openedTask()).toBeNull())
    expect(isPicked('MUG-ABC61')).toBe(true)
  })

  it('has no selection in the list, nor in the gallery, where Ctrl+click opens the task', async () => {
    state.rows = query({ rows: [row({ name: 'DT-0001', sku: 'MUG-ABC61' })], total: 1 })
    // The list is the phone's view.
    mockViewport(375)
    const list = renderBoard('/design/board?view=list', MANAGER)
    fireEvent.click(screen.getByRole('button', { name: /^MUG-ABC61/ }), { ctrlKey: true })
    await waitFor(() => expect(openedTask()).toBe('DT-0001'))
    noBar()
    list.unmount()
    mockViewport(1440)
    renderBoard('/design/board?view=gallery', MANAGER)
    fireEvent.click(document.querySelector<HTMLElement>('button[data-task="DT-0001"]')!, { ctrlKey: true })
    await waitFor(() => expect(openedTask()).toBe('DT-0001'))
    noBar()
    expect(document.querySelector('[data-selected]')).toBeNull()
  })
})

describe('DesignBoard lanes by designer', () => {
  const anna = 'anna@example.test'
  const some = [
    card({ name: 'DT-1', sku: 'MUG-ABC61', status: 'todo', designer: OTHER_DESIGNER, designer_name: 'Designer Two' }),
    card({ name: 'DT-2', sku: 'MUG-ABC62', status: 'in_progress', designer: DESIGNER, designer_name: 'Designer One' }),
    card({ name: 'DT-3', sku: 'MUG-ABC63', status: 'todo', designer: null }),
    card({ name: 'DT-4', sku: 'MUG-ABC64', status: 'in_progress', designer: OTHER_DESIGNER, designer_name: 'Designer Two' }),
    card({ name: 'DT-5', sku: 'MUG-ABC65', status: 'todo', designer: DESIGNER, designer_name: 'Designer One' }),
    // A Lark task goes by its designer field like any other; Anna is no designer of the options, so her lane takes the card's name.
    card({ name: 'DT-6', sku: 'MUG-ABC66', status: 'todo', designer: anna, designer_name: 'Anna', is_legacy: 1 }),
  ]
  const MANAGER = [...SELLER, 'design.task.manage']
  // The open menu hides the board from the tree, as a dialog does.
  const bars = (hidden = false) => screen.queryAllByRole('heading', { level: 3, hidden })
  const cardButton = (sku: string) => screen.getByText(sku).closest<HTMLElement>('[data-task]')!
  const params = () => new URLSearchParams(window.location.search)
  const toggle = () => screen.getByRole('menuitemcheckbox', { name: 'Làn theo designer' })

  beforeEach(() => {
    state.board = query(board(some))
  })

  it('writes lanes=designer to the address from its toggle, and takes it off again', async () => {
    renderBoard('/design/board')
    // In the menu "Hiển thị", so the first row keeps the SKU search beside the filters.
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Làn theo designer' })).toBeNull()
    await openDisplay()
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(bars()).toHaveLength(0)
    await userEvent.click(toggle())
    await waitFor(() => expect(params().get('lanes')).toBe('designer'))
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    expect(bars(true)).toHaveLength(4)
    await userEvent.click(toggle())
    await waitFor(() => expect(params().get('lanes')).toBeNull())
    expect(bars()).toHaveLength(0)
  })

  it('shows the lanes of an address that carries lanes=designer', async () => {
    renderBoard('/design/board?lanes=designer')
    await openDisplay()
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    expect(bars(true)).toHaveLength(4)
    expect(screen.getByText('Số trong làn tính trên các thẻ đang hiện')).toBeTruthy()
  })

  it('does not count the lanes as a filter', () => {
    renderBoard('/design/board?lanes=designer')
    // A layout is not a filter: no count on the button, no chip, nothing to clear.
    expect(screen.getByRole('button', { name: 'Lọc' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
  })

  it('orders the lanes by the designer name, with "Chưa giao" last', () => {
    renderBoard('/design/board?lanes=designer')
    expect(bars().map((bar) => bar.querySelector('button')!.textContent)).toEqual(['Anna', 'Designer One', 'Designer Two', 'Chưa giao'])
  })

  it('tells in each lane header how many cards it holds and how many are being designed', () => {
    renderBoard('/design/board?lanes=designer')
    expect(bars().map((bar) => bar.textContent)).toEqual(['Anna1 taskĐang thiết kế: 0', 'Designer One2 taskĐang thiết kế: 1', 'Designer Two2 taskĐang thiết kế: 1', 'Chưa giao1 taskĐang thiết kế: 0'])
  })

  it('puts each card in the cell of its column and its designer, and names the cell', () => {
    renderBoard('/design/board?lanes=designer')
    expect(within(screen.getByRole('group', { name: 'Designer One · Chờ làm' })).getByText('MUG-ABC65')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Designer Two · Đang thiết kế' })).getByText('MUG-ABC64')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Chưa giao · Chờ làm' })).getByText('MUG-ABC63')).toBeTruthy()
    // Each column head stays once, on top, with the count of the whole column.
    expect(screen.getAllByRole('heading', { level: 2 }).map((head) => head.textContent)).toHaveLength(6)
    expect(screen.getByRole('button', { name: 'Thu gọn cột Chờ làm' })).toBeTruthy()
  })

  it('hides the cards of a lane that is collapsed and brings them back when it is expanded', async () => {
    renderBoard('/design/board?lanes=designer')
    const button = screen.getByRole('button', { name: 'Designer One', expanded: true })
    await userEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('MUG-ABC62')).toBeNull()
    expect(screen.queryByText('MUG-ABC65')).toBeNull()
    expect(screen.getByText('MUG-ABC61')).toBeTruthy()
    // The lane's own counts stay, and the address is not touched.
    expect(button.closest('h3')!.textContent).toContain('2 task')
    expect(params().get('lanes')).toBe('designer')
    await userEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('MUG-ABC62')).toBeTruthy()
  })

  it('keeps a folded column folded in every lane', () => {
    window.localStorage.setItem('vet.design-collapsed:seller@example.test', JSON.stringify(['done']))
    renderBoard('/design/board?lanes=designer')
    const cells = Array.from(document.querySelectorAll('[data-column="done"]'))
    expect(cells).toHaveLength(4)
    expect(cells.every((cell) => cell.hasAttribute('data-collapsed'))).toBe(true)
    expect(screen.getAllByRole('button', { name: 'Mở cột Xong' })).toHaveLength(1)
  })

  it('ignores lanes on a phone, in the list and in the gallery', () => {
    mockViewport(390)
    const phone = renderBoard('/design/board?lanes=designer')
    expect(bars()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Làn theo designer' })).toBeNull()
    expect(screen.queryByText('Số trong làn tính trên các thẻ đang hiện')).toBeNull()
    phone.unmount()
    mockViewport(1440)
    state.rows = query({ rows: [row()], total: 1 })
    const listed = renderBoard('/design/board?view=list&lanes=designer')
    expect(bars()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Làn theo designer' })).toBeNull()
    listed.unmount()
    renderBoard('/design/board?view=gallery&lanes=designer')
    expect(bars()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Làn theo designer' })).toBeNull()
  })

  it('keeps "Xem thêm" under the last lane of its column, asking for the next page of the whole column', async () => {
    // A column shows no "Xem thêm" once it holds the most cards a read keeps (3 here).
    const loaded = some.slice(0, 4)
    state.board = query(board(loaded, { todo: 31 }))
    const more = card({ name: 'DT-31', sku: 'MUG-ABC91', designer: DESIGNER, designer_name: 'Designer One' })
    columnRun.mockImplementation(async () => {
      state.board = query(board([...loaded, more], { todo: 31 }))
      return { count: 31, cards: [more] }
    })
    renderBoard('/design/board?lanes=designer')
    const button = screen.getByRole('button', { name: 'Xem thêm' })
    expect(button.closest('[data-column]')).toBeNull()
    const lastCard = cardButton('MUG-ABC63')
    expect(lastCard.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(button)
    expect(columnRun).toHaveBeenCalledWith({ status: 'todo', filters: JSON.stringify({}), start: 2 })
    expect(await within(screen.getByRole('group', { name: /^Designer One · Chờ làm/ })).findByText('MUG-ABC91')).toBeTruthy()
    await waitFor(() => expect(state.shownAsked.at(-1)).toEqual({ todo: 3 }))
  })

  it('walks the cards with J and K column by column, lane by lane inside a column', async () => {
    openLark()
    renderBoard('/design/board?lanes=designer')
    const order = ['MUG-ABC66', 'MUG-ABC65', 'MUG-ABC61', 'MUG-ABC63', 'MUG-ABC62', 'MUG-ABC64']
    for (const sku of order) {
      await userEvent.keyboard('j')
      expect(document.activeElement).toBe(cardButton(sku))
    }
    await userEvent.keyboard('k')
    expect(document.activeElement).toBe(cardButton('MUG-ABC62'))
  })

  it('selects cards of different lanes, and a collapsed lane leaves the selection', async () => {
    renderBoard('/design/board?lanes=designer', MANAGER)
    fireEvent.click(cardButton('MUG-ABC65'), { ctrlKey: true })
    cardButton('MUG-ABC64').focus()
    await userEvent.keyboard('x')
    const bar = () => screen.getByRole('region', { name: /đã chọn/ })
    expect(within(bar()).getByText('2 task đã chọn')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Designer One', expanded: true }))
    expect(within(bar()).getByText('1 task đã chọn')).toBeTruthy()
  })

  it('names a cell as a group, not a landmark, and points each lane bar at its cells', async () => {
    renderBoard('/design/board?lanes=designer')
    // Only the cells of a lane are groups; the board has no region per cell.
    expect(screen.queryByRole('region', { name: /Designer One/ })).toBeNull()
    const button = screen.getByRole('button', { name: 'Designer One', expanded: true })
    const ids = button.getAttribute('aria-controls')!.split(' ')
    expect(ids).toHaveLength(6)
    expect(ids.every((id) => document.getElementById(id)?.getAttribute('role') === 'group')).toBe(true)
    await userEvent.click(button)
    expect(button.getAttribute('aria-controls')).toBeNull()
  })

  it('puts "Xem thêm" on the row after the last lane, and a collapsed lane leaves no empty row', async () => {
    state.board = query(board(some.slice(0, 4), { todo: 31 }))
    renderBoard('/design/board?lanes=designer')
    const footRow = () => screen.getByRole('button', { name: 'Xem thêm' }).closest<HTMLElement>('[style*="grid-row"]')!.style.gridRow
    // Heads on row 1, then a bar and a row of cells for each of the three lanes: the foot is the row after them.
    expect(footRow()).toBe('8')
    await userEvent.click(screen.getByRole('button', { name: 'Designer One', expanded: true }))
    expect(footRow()).toBe('7')
  })

  it('says an empty column has no task once, over the lanes, and keeps an empty cell quiet', () => {
    renderBoard('/design/board?lanes=designer')
    expect(screen.getAllByText('Chưa có task')).toHaveLength(4)
    const empty = screen.getByRole('group', { name: 'Anna · Đang thiết kế' })
    expect(empty.className).toContain('border-transparent')
    expect(empty.className).toContain('bg-transparent')
    expect(screen.getByRole('group', { name: 'Anna · Chờ làm' }).className).toContain('border-divider')
  })

  it('keeps the head of a folded column short: its count and the button that opens it, no vertical label', () => {
    window.localStorage.setItem('vet.design-collapsed:seller@example.test', JSON.stringify(['done']))
    renderBoard('/design/board?lanes=designer')
    const head = screen.getByRole('button', { name: 'Mở cột Xong' }).closest('h2')!
    expect(head.querySelector('[class*="writing-mode"]')).toBeNull()
    expect(head.textContent).toBe('0')
    expect(head.parentElement!.className).toContain('self-start')
  })

  it('keeps ?lanes=designer instead of the first view of the role', async () => {
    window.localStorage.removeItem(PRESET_KEY)
    renderBoard('/design/board?lanes=designer', SELLER, ['VET Designer'])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(params().get('lanes')).toBe('designer')
    expect(params().get('mine')).toBeNull()
    expect(bars()).toHaveLength(4)
  })
})

describe('the claim button on a card', () => {
  const WORKER = [READ, 'design.task.work']
  const button = () => screen.queryByRole('button', { name: 'Nhận việc MUG-ABC61' })
  const toast = () => screen.getByRole('status', { name: 'Kết quả thao tác' })

  it('is offered only to a person who takes work, on a card the server says they may claim', () => {
    state.board = query(board([card({ claimable: true })]))
    renderBoard('/design/board')
    expect(button()).toBeNull()
    cleanup()
    renderBoard('/design/board', WORKER)
    expect(button()).toBeTruthy()
    cleanup()
    // A general design task nobody was given waits for the Creative Lead.
    state.board = query(board([card({ claimable: false })]))
    renderBoard('/design/board', WORKER)
    expect(button()).toBeNull()
  })

  it('claims the card through the call of the sheet without opening it, and offers the way back', async () => {
    state.board = query(board([card({ claimable: true })]))
    claimRun.mockResolvedValue('in_progress')
    unclaimRun.mockResolvedValue('todo')
    renderBoard('/design/board', WORKER)
    await userEvent.click(button() as HTMLElement)
    await waitFor(() => expect(claimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
    expect(moved).toEqual([['DT-0001', 'in_progress']])
    expect(await within(toast()).findByText('Đã nhận việc MUG-ABC61')).toBeTruthy()
    expect(new URLSearchParams(window.location.search).get('task')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(unclaimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' }))
  })

  it("says the server's refusal in the toast of the board and lets the person try again", async () => {
    state.board = query(board([card({ claimable: true })]))
    claimRun.mockRejectedValue({ kind: 'server', status: 403, title: 'Không thực hiện được', detail: 'Task đã giao cho người khác.' } satisfies UiError)
    renderBoard('/design/board', WORKER)
    await userEvent.click(button() as HTMLElement)
    expect(await within(toast()).findByText('Task đã giao cho người khác.')).toBeTruthy()
    await waitFor(() => expect(button()?.getAttribute('aria-disabled')).toBeNull())
  })

  it('gives the focus back to the card a refused claim left, and to the next card after a claim', async () => {
    state.board = query(board([card({ claimable: true }), card({ name: 'DT-0002', sku: 'MUG-ABC62', claimable: true })]))
    // The card the person acted on leaves the focus behind, as the board does when it moves a card.
    const dropFocus = () => (document.activeElement as HTMLElement).blur()
    claimRun.mockImplementationOnce(async () => {
      dropFocus()
      throw { kind: 'server', status: 403, title: 'Không thực hiện được', detail: 'Task đã giao cho người khác.' } satisfies UiError
    })
    renderBoard('/design/board', WORKER)
    await userEvent.click(button() as HTMLElement)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^MUG-ABC61/ })))
    claimRun.mockImplementationOnce(async () => {
      dropFocus()
      return 'in_progress'
    })
    await userEvent.click(button() as HTMLElement)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^MUG-ABC62/ })))
  })

  it('leaves the focus where the person put it while a claim is on its way', async () => {
    state.board = query(board([card({ claimable: true }), card({ name: 'DT-0002', sku: 'MUG-ABC62', claimable: true })]))
    claimRun.mockResolvedValue('in_progress')
    renderBoard('/design/board', WORKER)
    await userEvent.click(button() as HTMLElement)
    const search = screen.getByRole('combobox', { name: 'Tìm SKU' })
    search.focus()
    await within(toast()).findByText('Đã nhận việc MUG-ABC61')
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
    expect(document.activeElement).toBe(search)
  })
})

describe('the screens of the board, each locked to a scope by its route', () => {
  const storeNames = () => listed(null, 'Store')
  const SCREENS = [
    ['templates', '/design/templates', 'Mẫu thiết kế store'],
    ['video', '/design/video', 'Video'],
    ['order', '/design/orders', 'Trả đơn khách'],
    ['internal', '/design/internal', 'Thiết kế công ty'],
  ] as const

  it.each(SCREENS)('asks every read with the scope %s and says its screen in the title', (scope, path, title) => {
    renderBoard(path, SELLER, ['VET Seller'], scope)
    expect(lastBoardFilters()).toEqual({ scope })
    expect(state.totalsAsked.at(-1)?.filters).toEqual({ scope })
    expect(screen.getByRole('heading', { name: title })).toBeTruthy()
  })

  it.each(SCREENS)('links the %s screen to the overview of that screen only, and the board of every task to none', (scope, path) => {
    renderBoard(path, SELLER, ['VET Seller'], scope)
    expect(screen.getByRole('link', { name: 'Tổng quan màn này' }).getAttribute('href')).toBe(`/design/overview?scope=${scope}&legacy=all`)
    cleanup()
    renderBoard('/design/board')
    expect(screen.queryByRole('link', { name: 'Tổng quan màn này' })).toBeNull()
    cleanup()
    // Whoever may not read the board reads no screen of it, and so is offered no way to its overview.
    renderBoard(path, [], ['VET Seller'], scope)
    expect(screen.queryByRole('link', { name: 'Tổng quan màn này' })).toBeNull()
  })

  it.each([
    ['templates', '/design/templates', 'Không có task mẫu thiết kế store.'],
    ['video', '/design/video', 'Không có task video.'],
    ['order', '/design/orders', 'Không có task trả đơn khách.'],
    ['internal', '/design/internal', 'Không có task thiết kế công ty.'],
  ] as const)('says what the %s screen has none of when it has no task', (scope, path, text) => {
    renderBoard(path, SELLER, ['VET Seller'], scope)
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByText('Chưa có task nào.')).toBeNull()
  })

  it('still says no task matches, with the button to clear, on a scoped screen with a real filter', () => {
    renderBoard('/design/video?q=MUG', SELLER, ['VET Seller'], 'video')
    expect(screen.getByText('Không có task khớp bộ lọc.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Xoá lọc' })).toBeTruthy()
  })

  it('keeps the scope in the reads of the list, the grid, the pictures and the search boxes too', () => {
    renderBoard('/design/video?view=list&q=MUG&theme=Cats', SELLER, ['VET Seller'], 'video')
    expect(state.rowsAsked.every((asked) => asked.filters.scope === 'video')).toBe(true)
    expect(state.totalsAsked.at(-1)?.filters).toMatchObject({ scope: 'video', q: 'MUG' })
  })

  it('has no scope on the board of every task, which keeps its title and its work type', () => {
    renderBoard('/design/board')
    expect(lastBoardFilters()).toEqual({})
    expect(screen.getByRole('heading', { name: 'Bảng thiết kế' })).toBeTruthy()
  })

  it('has no work type to choose, and ignores one in the address', async () => {
    renderBoard('/design/orders?type=video', SELLER, ['VET Seller'], 'order')
    expect(lastBoardFilters()).toEqual({ scope: 'order' })
    expect(within(await openFilter()).queryByRole('group', { name: 'Loại việc' })).toBeNull()
    cleanup()
    renderBoard('/design/board')
    expect(within(await openFilter()).getByRole('group', { name: 'Loại việc' })).toBeTruthy()
  })

  it('offers the stores its tasks sit in, and every store on the other screens', async () => {
    state.internalStore = true
    renderBoard('/design/templates', SELLER, ['VET Seller'], 'templates')
    expect(await storeNames()).toEqual(['Mọi store', 'Demo design store', 'Old Lark store'])
    cleanup()
    renderBoard('/design/internal', SELLER, ['VET Seller'], 'internal')
    expect(await storeNames()).toEqual(['Mọi store', 'VET company'])
    cleanup()
    renderBoard('/design/video', SELLER, ['VET Seller'], 'video')
    expect(await storeNames()).toEqual(['Mọi store', 'Demo design store', 'Old Lark store', 'VET company'])
  })

  it('folds the review column of the order screen until the person opens it, keeps "Cần sửa" open for the fixes Fulfillment asked, and folds nothing on another screen', async () => {
    state.board = query(board([card({ status: 'todo' }), card({ name: 'DT-2', sku: 'MUG-ABC62', status: 'submitted' }), card({ name: 'DT-3', sku: 'MUG-ABC63', status: 'returned' })]))
    // What the screen remembered before "Cần sửa" held fixes (it folded it) is not carried over.
    window.localStorage.setItem('vet.design-collapsed:seller@example.test:order', JSON.stringify(['returned']))
    renderBoard('/design/orders', SELLER, ['VET Seller'], 'order')
    expect(screen.getByRole('button', { name: /^Mở cột Chờ duyệt/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Mở cột Cần sửa/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Mở cột Chờ làm/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Mở cột Chờ duyệt/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Mở cột Chờ duyệt/ })).toBeNull())
    // The choice is kept for this screen alone.
    expect(JSON.parse(window.localStorage.getItem('vet.design-collapsed:seller@example.test:order:v2') ?? '[]')).toEqual([])
    expect(window.localStorage.getItem('vet.design-collapsed:seller@example.test')).toBeNull()
    cleanup()
    renderBoard('/design/video', SELLER, ['VET Seller'], 'video')
    expect(screen.queryByRole('button', { name: /^Mở cột/ })).toBeNull()
  })

  it('keeps the store the person narrowed to when the screen offers it, and drops one it does not', () => {
    state.internalStore = true
    renderBoard('/design/templates?store=E2EDS', SELLER, ['VET Seller'], 'templates')
    expect(lastBoardFilters()).toEqual({ scope: 'templates', design_store: 'E2EDS' })
    cleanup()
    // The company's own store is not a store of the templates screen: a link or a view of another screen names it.
    renderBoard('/design/templates?store=VET', SELLER, ['VET Seller'], 'templates')
    expect(lastBoardFilters()).toEqual({ scope: 'templates' })
    expect((screen.getByRole('combobox', { name: 'Store' }) as HTMLSelectElement).value).toBe('')
  })

  it('keeps a list of saved views for each screen, and the list of the board of every task apart', () => {
    renderBoard('/design/video', SELLER, ['VET Seller'], 'video')
    expect(screen.getByTestId('saved-views').dataset.list).toBe('design_board_video')
    cleanup()
    renderBoard('/design/orders', SELLER, ['VET Seller'], 'order')
    expect(screen.getByTestId('saved-views').dataset.list).toBe('design_board_order')
    cleanup()
    renderBoard('/design/board')
    expect(screen.getByTestId('saved-views').dataset.list).toBe('design_board')
  })

  it('starts a new task of the video screen as a video, and of the other screens as the form does', async () => {
    renderBoard('/design/video', SELLER, ['VET Seller'], 'video')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo task' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tạo task' })
    expect((within(dialog).getByRole('radio', { name: 'Video' }) as HTMLInputElement).checked).toBe(true)
    cleanup()
    renderBoard('/design/templates', SELLER, ['VET Seller'], 'templates')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo task' }))
    expect((within(await screen.findByRole('dialog', { name: 'Tạo task' })).getByRole('radio', { name: 'Thiết kế' }) as HTMLInputElement).checked).toBe(true)
  })
})

describe('the first view of each screen, by role', () => {
  const LEAD_ROLES = ['VET Creative Lead']
  const DESIGNER_ROLES = ['VET Designer']
  const DESIGNER_FEATURES = [READ, 'design.task.work']
  const OPEN = { assigned: 'me_or_none', open: 1 } as const
  const keyOf = (scope: string) => `${PRESET_KEY}:${scope}`
  beforeEach(() => {
    window.localStorage.removeItem(PRESET_KEY)
    for (const scope of ['templates', 'video', 'order', 'internal']) window.localStorage.removeItem(keyOf(scope))
  })

  it('opens a screen with the board\'s earlier choice of "Tất cả", once, and then on its own', async () => {
    window.localStorage.setItem(PRESET_KEY, 'all')
    renderBoard('/design/video', DESIGNER_FEATURES, DESIGNER_ROLES, 'video')
    expect(lastBoardFilters()).toEqual({ scope: 'video' })
    expect(window.localStorage.getItem(keyOf('video'))).toBe('all')
    await userEvent.click(screen.getByRole('button', { name: 'Việc cần làm' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video', ...OPEN }))
    cleanup()
    renderBoard('/design/video', DESIGNER_FEATURES, DESIGNER_ROLES, 'video')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video', ...OPEN }))
  })

  it('opens the Creative Lead on the tasks waiting for review everywhere but on the order screen, where nothing is reviewed', async () => {
    for (const [scope, path] of [['templates', '/design/templates'], ['video', '/design/video'], ['internal', '/design/internal']] as const) {
      renderBoard(path, SELLER, LEAD_ROLES, scope)
      await waitFor(() => expect(new URLSearchParams(window.location.search).get('status')).toBe('submitted'))
      expect(screen.getByRole('button', { name: 'Chờ duyệt' }).getAttribute('aria-pressed')).toBe('true')
      cleanup()
    }
    renderBoard('/design/orders', SELLER, LEAD_ROLES, 'order')
    expect(lastBoardFilters()).toEqual({ scope: 'order' })
    expect(window.location.search).toBe('')
    expect(screen.queryByRole('button', { name: 'Chờ duyệt' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tất cả' })).toBeNull()
  })

  it('opens a Designer on the open queue of the order and video screens: their tasks and those nobody holds', async () => {
    for (const [scope, path] of [['order', '/design/orders'], ['video', '/design/video']] as const) {
      renderBoard(path, DESIGNER_FEATURES, DESIGNER_ROLES, scope)
      await waitFor(() => expect(lastBoardFilters()).toEqual({ scope, ...OPEN }))
      expect(new URLSearchParams(window.location.search).get('sort')).toBeNull()
      expect(screen.getByRole('button', { name: 'Việc cần làm' }).getAttribute('aria-pressed')).toBe('true')
      expect(screen.queryByRole('button', { name: 'Việc của tôi' })).toBeNull()
      // The open queue is a view, not a filter to clear, and its toggle is the Q key as on the board.
      expect(screen.queryByRole('button', { name: 'Của tôi' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Xoá lọc' })).toBeNull()
      cleanup()
    }
  })

  it('turns the open queue off and on with the Q key', async () => {
    renderBoard('/design/video', DESIGNER_FEATURES, DESIGNER_ROLES, 'video')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video', ...OPEN }))
    await userEvent.keyboard('q')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video' }))
    await userEvent.keyboard('q')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video', ...OPEN }))
  })

  it('starts a requester on the order screen with every task, and on the video screen with the tasks they asked for', async () => {
    renderBoard('/design/orders', SELLER, ['VET Seller'], 'order')
    expect(lastBoardFilters()).toEqual({ scope: 'order' })
    expect(screen.queryByRole('button', { name: 'Tôi yêu cầu' })).toBeNull()
    cleanup()
    renderBoard('/design/video', SELLER, ['VET Seller'], 'video')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video', mine: 1 }))
  })

  it('starts a Lead who is also a Designer on the open queue of the order screen', async () => {
    renderBoard('/design/orders', [...SELLER, 'design.task.work'], [...LEAD_ROLES, ...DESIGNER_ROLES], 'order')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'order', ...OPEN }))
  })

  it('keeps a Designer\'s own queue on the board and on the screens of design tasks', async () => {
    for (const [scope, path] of [[undefined, '/design/board'], ['templates', '/design/templates'], ['internal', '/design/internal']] as const) {
      renderBoard(path, DESIGNER_FEATURES, DESIGNER_ROLES, scope)
      await waitFor(() => expect(lastBoardFilters()).toEqual({ ...(scope ? { scope } : {}), ...QUEUE }))
      expect(screen.getByRole('button', { name: 'Việc của tôi' }).getAttribute('aria-pressed')).toBe('true')
      cleanup()
    }
  })

  it('says the open queue is empty in its own words, with a way to see every task', async () => {
    renderBoard('/design/orders', DESIGNER_FEATURES, DESIGNER_ROLES, 'order')
    expect(await screen.findAllByText('Không có task nào đang mở.')).toBeTruthy()
    expect(screen.queryByText(/Bạn không còn việc nào đang mở/)).toBeNull()
  })

  it('remembers the choice of "Tất cả" for the screen alone', async () => {
    state.board = query(board([card({})]))
    renderBoard('/design/orders', DESIGNER_FEATURES, DESIGNER_ROLES, 'order')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'order', ...OPEN }))
    await userEvent.click(screen.getByRole('button', { name: 'Tất cả' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'order' }))
    expect(window.localStorage.getItem(keyOf('order'))).toBe('all')
    expect(window.localStorage.getItem(keyOf('video'))).toBeNull()
    expect(window.localStorage.getItem(PRESET_KEY)).toBeNull()
    cleanup()
    // The same person opens the order screen with every task, and the video screen with their view.
    renderBoard('/design/orders', DESIGNER_FEATURES, DESIGNER_ROLES, 'order')
    expect(lastBoardFilters()).toEqual({ scope: 'order' })
    cleanup()
    renderBoard('/design/video', DESIGNER_FEATURES, DESIGNER_ROLES, 'video')
    await waitFor(() => expect(lastBoardFilters()).toEqual({ scope: 'video', ...OPEN }))
  })

  it('reads the open queue from an address, whatever the person chose before', () => {
    window.localStorage.setItem(keyOf('video'), 'all')
    renderBoard('/design/video?assigned=me_or_none&open=1', DESIGNER_FEATURES, DESIGNER_ROLES, 'video')
    expect(screen.getByRole('button', { name: 'Việc cần làm' }).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('"Tạo task" on the screens of the board', () => {
  it('is not offered on the order screen, whose tasks come from orders, in the head, the keys or the first-run notice', () => {
    renderBoard('/design/orders', SELLER, ['VET Seller'], 'order')
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
    cleanup()
    state.hasTasks = false
    renderBoard('/design/orders', SELLER, ['VET Seller'], 'order')
    expect(screen.queryByRole('button', { name: 'Tạo task' })).toBeNull()
    cleanup()
    state.hasTasks = true
    renderBoard('/design/video', SELLER, ['VET Seller'], 'video')
    expect(screen.getByRole('button', { name: 'Tạo task' })).toBeTruthy()
  })

  it('offers the stores of the screen alone, the company\'s own on the internal one and the others on the templates one', async () => {
    state.internalStore = true
    renderBoard('/design/templates', SELLER, ['VET Seller'], 'templates')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo task' }))
    const stores = async () => (await listed(screen.getByRole('dialog', { name: 'Tạo task' }), 'Store')).join('|')
    const templates = await stores()
    expect(templates).toContain('Demo design store')
    expect(templates).not.toContain('VET company')
    cleanup()
    renderBoard('/design/internal', SELLER, ['VET Seller'], 'internal')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo task' }))
    const internal = await stores()
    expect(internal).toContain('VET company')
    expect(internal).not.toContain('Demo design store')
    cleanup()
    renderBoard('/design/board')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo task' }))
    const every = await stores()
    expect(every).toContain('Demo design store')
    expect(every).toContain('VET company')
  })
})

describe('the date filter of the order screen', () => {
  it('calls the day an order task is done "Ngày xong", since it is never approved, and keeps "Ngày duyệt" elsewhere', () => {
    renderBoard('/design/orders?done_from=2026-12-01&done_to=2026-12-05', SELLER, ['VET Seller'], 'order')
    expect(screen.getByRole('button', { name: 'Ngày xong: 01/12 – 05/12' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Ngày duyệt/ })).toBeNull()
    cleanup()
    renderBoard('/design/video?done_from=2026-12-01&done_to=2026-12-05', SELLER, ['VET Seller'], 'video')
    expect(screen.getByRole('button', { name: 'Ngày duyệt: 01/12 – 05/12' })).toBeTruthy()
  })
})

describe('the approval day filter and the total of the filters', () => {
  it('asks the server for the days the task was approved', () => {
    renderBoard('/design/board?done_from=2026-12-01&done_to=2026-12-05')
    expect(lastBoardFilters()).toEqual({ done_from: '2026-12-01', done_to: '2026-12-05' })
    // The date shows in its own button and is no chip: the panel has nothing set.
    expect(screen.getByRole('button', { name: 'Ngày duyệt: 01/12 – 05/12' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Lọc' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Bộ lọc đang bật' })).toBeNull()
  })

  it('has no "Xong 30 ngày" cut while a range of approval days says how far back to look', async () => {
    renderBoard('/design/board?done_from=2026-12-01')
    expect(within(await openFilter()).queryByRole('button', { name: 'Xong 30 ngày' })).toBeNull()
    cleanup()
    renderBoard('/design/board')
    expect(within(await openFilter()).getByRole('button', { name: 'Xong 30 ngày' })).toBeTruthy()
  })

  it('folds the empty columns a range of approval days leaves, keeps the saved fold as it was and offers the grid', async () => {
    window.localStorage.setItem('vet.design-collapsed:seller@example.test', JSON.stringify(['paused']))
    // A fix waiting on a done order task keeps its day of approval: "Cần sửa" holds it and stays open. Lanes keep the empty columns as cells.
    state.board = query(board([card({ name: 'DT-2', sku: 'MUG-ABC62', status: 'done' }), card({ name: 'DT-3', sku: 'MUG-ABC63', status: 'returned' })]))
    renderBoard('/design/board?done_from=2026-12-01&lanes=designer')
    const cells = (status: string) => Array.from(document.querySelectorAll(`[data-column="${status}"]`))
    expect(cells('todo').every((cell) => cell.hasAttribute('data-collapsed'))).toBe(true)
    expect(cells('submitted').every((cell) => cell.hasAttribute('data-collapsed'))).toBe(true)
    expect(cells('returned').some((cell) => cell.hasAttribute('data-collapsed'))).toBe(false)
    expect(cells('done').some((cell) => cell.hasAttribute('data-collapsed'))).toBe(false)
    // Folded by the filter: nothing to open, and the person's own choice is not written over.
    expect(screen.queryByRole('button', { name: /^Mở cột Chờ làm/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Thu gọn cột Xong' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Thu gọn cột Cần sửa' })).toBeTruthy()
    expect(window.localStorage.getItem('vet.design-collapsed:seller@example.test')).toBe(JSON.stringify(['paused']))
    await userEvent.click(screen.getByRole('button', { name: 'Xem dạng lưới' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('view')).toBe('grid'))
    expect(new URLSearchParams(window.location.search).get('done_from')).toBe('2026-12-01')
    expect(screen.queryByRole('button', { name: 'Xem dạng lưới' })).toBeNull()
    expect(window.localStorage.getItem('vet.design-collapsed:seller@example.test')).toBe(JSON.stringify(['paused']))
  })

  it('offers no grid without a range of approval days, and the list for it on a phone', async () => {
    state.board = query(board([card({ status: 'todo' })]))
    renderBoard('/design/board?from=2026-12-01')
    expect(screen.queryByRole('button', { name: 'Xem dạng lưới' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Thu gọn cột Chờ làm' })).toBeTruthy()
    cleanup()
    mockViewport(375)
    renderBoard('/design/board?done_from=2026-12-01')
    expect(screen.queryByRole('button', { name: 'Xem dạng lưới' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Xem dạng danh sách' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('view')).toBe('list'))
  })

  it('drops both days of the approval range from the X of its button', async () => {
    renderBoard('/design/board?done_from=2026-12-01&done_to=2026-12-05')
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ lọc ngày duyệt' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({}))
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('done_from'), params.get('done_to')]).toEqual([null, null])
    })
  })

  it('moves the range to the other day when the switch of the date filter is pressed, one range at a time', async () => {
    renderBoard('/design/board?from=2026-12-01&to=2026-12-05')
    await userEvent.click(screen.getByRole('button', { name: /^Ngày tạo/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Ngày duyệt' }))
    await waitFor(() => expect(lastBoardFilters()).toEqual({ done_from: '2026-12-01', done_to: '2026-12-05' }))
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search)
      expect([params.get('from'), params.get('to'), params.get('done_from'), params.get('done_to')]).toEqual([null, null, '2026-12-01', '2026-12-05'])
    })
  })

  it('says the tasks and the points of the filters apart for the board and for Lark, in every view', () => {
    state.totals = { erp: { tasks: 12, points: 30.5 }, lark: { tasks: 80, points: 160 } }
    renderBoard('/design/board')
    expect(totalsLine()?.textContent).toContain('ERP 12 task · Điểm task 30,5; Lark 80 task · Điểm task 160')
    cleanup()
    renderBoard('/design/board?view=gallery')
    expect(totalsLine()?.textContent).toContain('ERP 12 task')
  })

  it('leaves a single source to the bar of the grid, and never adds the points of two sources up there', () => {
    const pointsBar = () => {
      const grid = screen.getByRole('grid', { name: 'Lưới task thiết kế' })
      const at = within(grid).getAllByRole('columnheader').map((cell) => cell.textContent).indexOf('Điểm')
      return (within(grid).getAllByRole('row').at(-1) as HTMLElement).querySelectorAll('td')[at]?.textContent
    }
    // What the line draws, beside what it says to a screen reader.
    const drawn = () => totalsLine()?.querySelectorAll('span[aria-hidden]').length
    state.rows = query({ rows: [row({ status: 'done', points: 4 })], total: 1 })
    state.totals = { erp: { tasks: 1, points: 4 }, lark: { tasks: 0, points: 0 } }
    renderBoard('/design/board?view=grid')
    expect(drawn()).toBe(0)
    expect(totalsLine()?.textContent).toContain('ERP 1 task · Điểm task 4')
    expect(pointsBar()).toMatch(/^Tổng /)
    cleanup()
    // Both sources: the line tells them apart, and the bar shows no sum of the two.
    state.totals = { erp: { tasks: 12, points: 30.5 }, lark: { tasks: 80, points: 160 } }
    renderBoard('/design/board?view=grid')
    expect(drawn()).toBe(2)
    expect(pointsBar()).toBe('— (Điểm ERP và điểm Lark tính riêng, xem ở dòng trên lưới)')
    cleanup()
    // The answer of the filters before, which named one source, says nothing of these.
    state.totals = { erp: { tasks: 1, points: 4 }, lark: null }
    renderBoard('/design/board?view=grid')
    expect(pointsBar()).toMatch(/^—/)
    cleanup()
    // Not known yet: no sum either, unless the filters name one source.
    state.totals = null
    renderBoard('/design/board?view=grid')
    expect(pointsBar()).toMatch(/^—/)
    cleanup()
    renderBoard('/design/board?view=grid&legacy=0')
    expect(pointsBar()).toMatch(/^Tổng /)
    cleanup()
    // Lark alone: the bar does not say the rows with no designer, so the line still does.
    state.totals = { erp: null, lark: { tasks: 80, points: 160 }, lark_unmapped: { tasks: 5, points: 9 } }
    renderBoard('/design/board?view=grid&legacy=1')
    expect(drawn()).toBe(1)
  })

  it('says the Lark rows with no ERP designer apart, on the same line, only when the server sends them', () => {
    state.totals = { erp: { tasks: 12, points: 30.5 }, lark: { tasks: 80, points: 160 }, lark_unmapped: { tasks: 5, points: 9 } }
    renderBoard('/design/board')
    expect(totalsLine()?.textContent).toContain('Lark 80 task · Điểm task 160; Lark chưa gắn designer 5 task · Điểm task 9')
    cleanup()
    state.totals = { erp: { tasks: 12, points: 30.5 }, lark: { tasks: 80, points: 160 } }
    renderBoard('/design/board')
    expect(totalsLine()?.textContent).not.toContain('chưa gắn')
  })

  it('asks the total of the board by its columns, and of the list, grid and pictures by every task', () => {
    renderBoard('/design/board?done=all')
    expect(state.totalsAsked.at(-1)).toEqual({ filters: { all_done: 1 }, byColumn: true })
    cleanup()
    renderBoard('/design/board?view=gallery')
    expect(state.totalsAsked.at(-1)).toEqual({ filters: { cover: 1 }, byColumn: false })
  })

  it('reads the total again when a move elsewhere is heard, as it reads the board', async () => {
    renderBoard('/design/board')
    totalsReload.mockClear()
    await act(async () => live.moves?.(['DT-0001']))
    expect(totalsReload).toHaveBeenCalled()
  })

  it('reads no total for a design partner, whose account the server lets read no such total', () => {
    state.totals = { erp: { tasks: 3, points: 4 }, lark: null }
    renderBoard('/design/board', SELLER, ['VET Design Partner'])
    expect(state.totalsAsked).toEqual([])
    expect(totalsLine()).toBeUndefined()
  })

  it('says only the source the filters leave in, and nothing before the total is read', () => {
    state.totals = { erp: { tasks: 3, points: 4 }, lark: null }
    renderBoard('/design/board?legacy=0')
    // One source: no name before the numbers.
    expect(totalsLine()?.textContent).toContain('3 task · Điểm task 4')
    expect(totalsLine()?.textContent).not.toContain('ERP')
    cleanup()
    state.totals = null
    renderBoard('/design/board')
    expect(totalsLine()).toBeUndefined()
  })
})

describe('overviewLink', () => {
  it('opens the overview of a screen on the source the board shows', () => {
    expect(overviewLink('templates', null)).toBe('/design/overview?scope=templates&legacy=all')
    expect(overviewLink('templates', 0)).toBe('/design/overview?scope=templates')
    expect(overviewLink('order', 1)).toBe('/design/overview?scope=order&legacy=1')
  })
})

describe('countScope', () => {
  it('says what the count of a list view covers and no chip says', () => {
    expect(countScope({}, null)).toBe('mọi trạng thái, gồm Xong cũ · gồm lịch sử Lark')
    expect(countScope({ legacy: 0 }, null)).toBe('mọi trạng thái, gồm Xong cũ')
    expect(countScope({ status: 'submitted' }, null)).toBe('gồm lịch sử Lark')
    expect(countScope({ status: 'submitted', legacy: 1 }, null)).toBeNull()
    expect(countScope({ open: 1, legacy: null }, null)).toBe('gồm lịch sử Lark')
  })

  it('says the status of the role view, which has no chip', () => {
    expect(countScope({ status: 'submitted' }, null, true)).toBe('chỉ Chờ duyệt · gồm lịch sử Lark')
    expect(countScope({ open: 1, legacy: 0 }, null, true)).toBe('chưa xong')
  })

  it('says "Quá hạn" keeps only the open tasks, and leaves a status of the free filter to its chip', () => {
    expect(countScope({ due: 'overdue' }, null)).toBe('chỉ task chưa xong · gồm lịch sử Lark')
    expect(countScope({ due: 'overdue', status: 'in_progress', legacy: 0 }, null)).toBeNull()
    const byStatus = { match: 'all' as const, rows: [{ field: 'status', op: 'is', value: 'done' }] }
    expect(countScope({ legacy: 0 }, byStatus)).toBeNull()
    expect(countScope({}, { match: 'all', rows: [{ field: 'theme', op: 'has', value: 'Cats' }] })).toBe('mọi trạng thái, gồm Xong cũ · gồm lịch sử Lark')
  })
})
