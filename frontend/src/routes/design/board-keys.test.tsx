// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, type Query } from '@vet/ui'
import { bootOf, bootState, settleThenCleanup, mockViewport, query } from '@vet/ui/test-support'
import { actions, board, card, fields, options, round, sheet } from '../../test-support/design-board-fixtures'
import type { DesignBoardColumns, DesignBoardOptions, DesignTaskCard } from '../../types/design-board'
import { DesignBoard } from './board'
import { boardKey, EDITED_ROUND, NEWER_ROUND, NO_PICTURE } from './board-keys'

const state: { board: Query<DesignBoardColumns>; options: Query<DesignBoardOptions> } = { board: query<DesignBoardColumns>(null), options: query<DesignBoardOptions>(null) }
const readRun = vi.fn()
const approveRun = vi.fn()
const claimRun = vi.fn()
const unclaimRun = vi.fn()

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
// The saved views of the board are the Workspace's menu, checked in erp; here it reads nothing.
vi.mock('@vet/ui-src/components/saved-views-menu', () => ({ SavedViewsMenu: () => null }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignSuggest: () => query([]),
  useDesignBoardOptions: () => state.options,
  useDesignBoard: () => state.board,
  useDesignRows: () => query({ rows: [], total: 0 }),
  useDesignFilterTotals: () => query(null),
  useDesignGrid: () => ({ totals: null, rows: {}, loading: new Set(), failed: {}, done: new Set(), error: null, offline: false, reload: () => undefined, more: () => undefined, asked: () => 0, fresh: 0 }),
  useDesignTaskRead: () => ({ run: readRun, busy: false }),
  useDesignColumnPage: () => ({ run: vi.fn(), busy: false }),
  useDesignTask: () => query(null),
  usePrefetchDesignTask: () => vi.fn(),
  useBoardPatch: () => async () => 'patched',
  useOptimisticMove: () => (_task: string, _to: unknown, run: () => Promise<unknown>) => run(),
  useApproveDesignTask: () => ({ run: approveRun, busy: false }),
  useClaimDesignTask: () => ({ run: claimRun, busy: false }),
  useUnclaimDesignTask: () => ({ run: unclaimRun, busy: false }),
  useResumeDesignTask: () => ({ run: vi.fn(), busy: false }),
  usePauseDesignTask: () => ({ run: vi.fn(), busy: false }),
  useAssignDesignTask: () => ({ run: vi.fn(), busy: false }),
  useSetDesignPriority: () => ({ run: vi.fn(), busy: false }),
  useUpdateDesignTask: () => ({ run: vi.fn(), busy: false }),
  useChangeDesignCategory: () => ({ run: vi.fn(), busy: false }),
  useCreateDesignTask: () => ({ run: vi.fn(), busy: false }),
  useSkuLookup: () => query([]),
}))

const LEAD = ['VET Creative Lead']
const USER = 'lead@example.test'
/** Who may select cards for a bulk action. */
const MANAGE = ['design.task.manage']

/** The decision is a feature of the person, not of a role: `decide` false renders a board whose person lacks it. */
/** The address the person is at. */
const opened = () => window.location.pathname + window.location.search

function renderBoard(roles: string[] = LEAD, features: string[] = [], search = '', decide = true) {
  bootState.boot = bootOf(roles, { features: ['design.board.read', ...(decide ? ['design.task.decide'] : []), ...features] })
  bootState.pending = false
  window.history.pushState({}, '', `/design/board${search}`)
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider value={{ user: USER, full_name: 'Lead', roles }}>
          <Routes>
            <Route path="/design/board" element={<DesignBoard />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  )
}

const waiting = card({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'submitted', rounds_count: 2, last_edits: 1 })
const cards = [card({ name: 'DT-0001', sku: 'MUG-ABC61' }), waiting, card({ name: 'DT-0003', sku: 'MUG-ABC63', status: 'done' })]
const cardButton = (sku: string) => screen.getByText(sku).closest<HTMLElement>('[data-task]')!
const press = (key: string, target: Element = document.activeElement ?? document.body, extra: KeyboardEventInit = {}) => fireEvent.keyDown(target, { key, ...extra })
const reviewSheet = (extra = {}) =>
  sheet({
    task: fields({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'submitted' }),
    rounds: [round({ round_no: 1 }), round({ round_no: 2, result_files: '/private/files/r2-a.png\n/private/files/r2-b.png', edits: 1 })],
    actions: actions(['approve', 'return']),
    ...extra,
  })

beforeEach(() => {
  mockViewport(1440)
  window.localStorage.clear()
  window.localStorage.setItem(`vet.design.board.preset:${USER}`, 'all')
  state.board = query(board(cards))
  state.options = query<DesignBoardOptions>(null)
  readRun.mockReset()
  approveRun.mockReset()
  claimRun.mockReset()
  unclaimRun.mockReset()
})
afterEach(settleThenCleanup)

describe('boardKey', () => {
  const on = (key: string, extra: Partial<KeyboardEvent> = {}, target: EventTarget = document.body) =>
    ({ key, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target, ...extra }) as KeyboardEvent
  const focused: DesignTaskCard = waiting

  afterEach(() => document.body.replaceChildren())

  it('reads J, K, Space and ? as the moves of the board', () => {
    expect(['j', 'K', ' ', '?'].map((key) => boardKey(on(key), focused, false))).toEqual(['next', 'prev', 'look', 'help'])
    expect(boardKey(on(' '), null, false)).toBeNull()
  })

  it('reads X as the selection of the focused card, Shift+X as the filters to clear, and Escape as the selection to drop', () => {
    expect(boardKey(on('x'), focused, false)).toBe('select')
    expect(boardKey(on('x'), null, false)).toBeNull()
    expect(boardKey(on('X', { shiftKey: true }), focused, false)).toBe('clear')
    expect(boardKey(on('x', { ctrlKey: true }), focused, false)).toBeNull()
    expect(boardKey(on('Escape'), null, false)).toBe('deselect')
    expect(boardKey(on('Escape', {}, document.body.appendChild(document.createElement('input'))), null, false)).toBeNull()
  })

  it('gives A and R only to who may decide, on a card waiting for a decision', () => {
    expect([boardKey(on('a'), focused, true), boardKey(on('R'), focused, true)]).toEqual(['approve', 'return'])
    expect([boardKey(on('a'), focused, false), boardKey(on('r'), focused, false)]).toEqual([null, null])
    expect(boardKey(on('a'), { ...focused, status: 'in_progress' }, true)).toBeNull()
    expect(boardKey(on('a'), { ...focused, is_legacy: 1 }, true)).toBeNull()
    expect(boardKey(on('a'), null, true)).toBeNull()
  })

  it('gives T only to a task of the board waiting in "Chờ làm"', () => {
    const todo = card()
    expect(boardKey(on('t'), todo, false)).toBe('claim')
    expect(boardKey(on('t'), { ...todo, status: 'in_progress' }, false)).toBeNull()
    expect(boardKey(on('t'), { ...todo, is_legacy: 1 }, false)).toBeNull()
    expect(boardKey(on('t'), null, false)).toBeNull()
  })

  it('reads Q and / as the keys of the head, N only for who may create, and Shift+X for the filters', () => {
    expect([boardKey(on('q'), null, false), boardKey(on('/'), null, false)]).toEqual(['mine', 'search'])
    expect([boardKey(on('f'), null, false), boardKey(on('d'), null, false)]).toEqual(['filter', 'date'])
    expect(boardKey(on('f', { metaKey: true }), null, false)).toBeNull()
    // A cell of the grid starts its editor with the key: F and D are text there, the other keys are as they were.
    const cell = document.createElement('td')
    cell.dataset.cell = 'theme'
    const inCell = (key: string) => ({ ...on(key), target: cell })
    expect([boardKey(inCell('f'), null, false), boardKey(inCell('d'), null, false)]).toEqual([null, null])
    expect(boardKey(inCell('q'), null, false)).toBe('mine')
    expect([boardKey(on('n'), null, false), boardKey(on('n'), null, false, document, true)]).toEqual([null, 'create'])
    expect([boardKey(on('x'), null, false), boardKey(on('X', { shiftKey: true }), null, false)]).toEqual([null, 'clear'])
    expect(boardKey(on('q', { ctrlKey: true }), null, false)).toBeNull()
  })

  it('takes AltGr, which a layout types / or ? with, for no modifier, and Ctrl or Alt alone for one', () => {
    const altGr = { ctrlKey: true, altKey: true, getModifierState: (key: string) => key === 'AltGraph' }
    expect(boardKey(on('/', altGr), null, false)).toBe('search')
    expect(boardKey(on('/', { ctrlKey: true, altKey: true, getModifierState: () => false }), null, false)).toBeNull()
    expect(boardKey(on('/', { altKey: true }), null, false)).toBeNull()
    expect(boardKey(on('q', altGr), null, false)).toBeNull()
  })

  it('leaves a key typed into a field, a key with a modifier (Ctrl+K) and a handled key alone', () => {
    const input = document.body.appendChild(document.createElement('input'))
    const area = document.body.appendChild(document.createElement('textarea'))
    const editable = document.body.appendChild(document.createElement('div'))
    editable.contentEditable = 'true'
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    for (const target of [input, area, editable]) expect(boardKey(on('j', {}, target), focused, true)).toBeNull()
    expect(boardKey(on('k', { ctrlKey: true }), focused, true)).toBeNull()
    expect(boardKey(on('k', { metaKey: true }), focused, true)).toBeNull()
    expect(boardKey(on('a', { defaultPrevented: true }), focused, true)).toBeNull()
  })

  it('keeps quiet while a dialog, the palette, a menu or list, the lightbox or a pin is open', () => {
    const open = ['<div role="dialog"></div>', '<div role="alertdialog"></div>', '<div role="menu"></div>', '<div role="listbox"></div>', '<div class="yarl__portal"></div>', '<div data-pin-composer></div>']
    for (const html of open) {
      document.body.innerHTML = html
      expect(boardKey(on('j'), focused, true)).toBeNull()
      expect(boardKey(on('a'), focused, true)).toBeNull()
    }
  })
})

describe('the keys of the board', () => {
  it('moves the focus through the cards with J and K', () => {
    renderBoard()
    press('j')
    expect(document.activeElement).toBe(cardButton('MUG-ABC61'))
    press('j')
    expect(document.activeElement).toBe(cardButton('MUG-ABC62'))
    press('J')
    press('j')
    expect(document.activeElement).toBe(cardButton('MUG-ABC63'))
    press('k')
    expect(document.activeElement).toBe(cardButton('MUG-ABC62'))
  })

  it('skips the cards of a folded column with J and K', () => {
    window.localStorage.setItem(`vet.design-collapsed:${USER}`, JSON.stringify(['submitted']))
    renderBoard()
    press('j')
    press('j')
    expect(document.activeElement).toBe(cardButton('MUG-ABC63'))
    press('k')
    expect(document.activeElement).toBe(cardButton('MUG-ABC61'))
  })

  it('opens the quick look of the focused card on Space, with the pictures of its last round', async () => {
    readRun.mockResolvedValue(reviewSheet())
    renderBoard()
    cardButton('MUG-ABC62').focus()
    await userEvent.keyboard(' ')
    expect(readRun).toHaveBeenCalledWith({ name: 'DT-0002' })
    expect(await screen.findByRole('img', { name: 'Lần 2 · ảnh 1' })).toBeTruthy()
    // Space looked, it did not press the card: no sheet.
    expect(new URLSearchParams(window.location.search).get('task')).toBeNull()
  })

  it('shows the small picture of the brief a card has, named as a reference and not as a design', async () => {
    const small = '/api/method/picture?task=DT-0001'
    state.board = query(board([card({ name: 'DT-0001', sku: 'MUG-ABC61', cover: small, cover_full: null })]))
    readRun.mockResolvedValue(sheet({ reference_files: ['/private/files/a.png'], rounds: [] }))
    renderBoard()
    cardButton('MUG-ABC61').focus()
    await userEvent.keyboard(' ')
    const look = within(await screen.findByRole('dialog'))
    expect((await look.findByRole('img', { name: 'Ảnh tham khảo' })).getAttribute('src')).toBe(small)
    expect(look.queryByRole('img', { name: /MUG-ABC61/ })).toBeNull()
  })

  it('lets a Creative Lead approve the round of the quick look from the lightbox', async () => {
    readRun.mockResolvedValue(reviewSheet())
    approveRun.mockResolvedValue('done')
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press(' ')
    await userEvent.click(await screen.findByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(approveRun).toHaveBeenCalledWith({ task: 'DT-0002', seen_round: 2, seen_edits: 1 }))
    expect(await screen.findByText('Đã duyệt MUG-ABC62')).toBeTruthy()
  })

  it('opens the return step from "Trả sửa" in the quick look, and offers no decision to a lead without the feature to decide', async () => {
    readRun.mockResolvedValue(reviewSheet())
    const { unmount } = renderBoard()
    cardButton('MUG-ABC62').focus()
    press(' ')
    await userEvent.click(await screen.findByRole('button', { name: 'Trả sửa' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('decide')).toBe('1'))
    unmount()
    renderBoard(LEAD, [], '', false)
    cardButton('MUG-ABC62').focus()
    press(' ')
    await screen.findByRole('img', { name: 'Lần 2 · ảnh 1' })
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull()
  })

  it('says so when the card has no picture to look at', async () => {
    readRun.mockResolvedValue(sheet())
    renderBoard()
    cardButton('MUG-ABC61').focus()
    press(' ')
    expect(await screen.findByText(NO_PICTURE)).toBeTruthy()
  })

  it('approves the round the board shows on A, through the call of "Duyệt"', async () => {
    readRun.mockResolvedValue(reviewSheet())
    approveRun.mockResolvedValue('done')
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('a')
    await waitFor(() => expect(approveRun).toHaveBeenCalledWith({ task: 'DT-0002', seen_round: 2, seen_edits: 1 }))
    expect(await screen.findByText('Đã duyệt MUG-ABC62')).toBeTruthy()
  })

  it('approves nothing when the server refuses it or a newer round came in', async () => {
    readRun.mockResolvedValue(reviewSheet({ actions: actions(['return'], { approve: { allowed: false, reason: 'Không tự duyệt kết quả mình gửi.' } }) }))
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('a')
    expect(await screen.findByText('Không tự duyệt kết quả mình gửi.')).toBeTruthy()
    readRun.mockResolvedValue(reviewSheet({ rounds: [round({ round_no: 1 }), round({ round_no: 2 }), round({ round_no: 3 })] }))
    press('a')
    expect(await screen.findByText(NEWER_ROUND)).toBeTruthy()
    expect(approveRun).not.toHaveBeenCalled()
  })

  it('approves nothing on A when the designer edited the round after the card was drawn', async () => {
    // The card shows the first edit of round 2; the read finds a second one.
    readRun.mockResolvedValue(reviewSheet({ rounds: [round({ round_no: 1 }), round({ round_no: 2, result_files: '/private/files/r2-a.png', edits: 2 })] }))
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('a')
    expect(await screen.findByText(EDITED_ROUND)).toBeTruthy()
    expect(approveRun).not.toHaveBeenCalled()
  })

  it('sends one approval for a second A pressed while the first is on its way, then moves to the next card of the column', async () => {
    state.board = query(board([...cards, card({ name: 'DT-0004', sku: 'MUG-ABC64', status: 'submitted', rounds_count: 2 })]))
    readRun.mockResolvedValue(reviewSheet())
    let finish!: (value: string) => void
    approveRun.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('a')
    await waitFor(() => expect(approveRun).toHaveBeenCalledTimes(1))
    press('a')
    finish('done')
    expect(await screen.findByText('Đã duyệt MUG-ABC62')).toBeTruthy()
    expect(approveRun).toHaveBeenCalledTimes(1)
    expect(readRun).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(cardButton('MUG-ABC64'))
  })

  it('moves the focus to the next card of the column, across the lanes, after A and after T', async () => {
    const lane = (name: string, sku: string, status: 'todo' | 'submitted', designer: string) => card({ name, sku, status, designer, designer_name: designer, rounds_count: 2, last_edits: 1 })
    // Each card is alone in its cell: the next one of the column is in another cell.
    state.board = query(board([lane('DT-0001', 'MUG-ABC61', 'todo', 'Anna'), lane('DT-0005', 'MUG-ABC65', 'todo', 'Binh'), lane('DT-0002', 'MUG-ABC62', 'submitted', 'Anna'), lane('DT-0004', 'MUG-ABC64', 'submitted', 'Binh')]))
    readRun.mockResolvedValue(reviewSheet())
    approveRun.mockResolvedValue('done')
    renderBoard(LEAD, [], '?lanes=designer')
    cardButton('MUG-ABC62').focus()
    press('a')
    await waitFor(() => expect(approveRun).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.activeElement).toBe(cardButton('MUG-ABC64')))
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    cardButton('MUG-ABC61').focus()
    press('t')
    await waitFor(() => expect(claimRun).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(document.activeElement).toBe(cardButton('MUG-ABC65')))
  })

  it('drops a quick look that comes back after the person moved to another card', async () => {
    let answer!: (value: unknown) => void
    readRun.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press(' ')
    press('k')
    expect(document.activeElement).toBe(cardButton('MUG-ABC61'))
    answer(reviewSheet())
    await waitFor(() => expect(readRun).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('img', { name: 'Lần 2 · ảnh 1' })).toBeNull()
  })

  it('opens "Duyệt kết quả" on the page of the task on R, where sending back asks for a reason', async () => {
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('r')
    await waitFor(() => expect(opened()).toBe('/design/task/DT-0002?decide=1'))
  })

  it('gives A and R nothing to do for a Creative Lead who lacks the feature to decide', async () => {
    renderBoard(LEAD, MANAGE, '', false)
    cardButton('MUG-ABC62').focus()
    press('a')
    press('r')
    expect(readRun).not.toHaveBeenCalled()
    expect(new URLSearchParams(window.location.search).get('task')).toBeNull()
  })

  it('approves on A for a Seller who holds the feature to decide, whatever their roles', async () => {
    readRun.mockResolvedValue(reviewSheet())
    approveRun.mockResolvedValue('done')
    renderBoard(['VET Seller'])
    cardButton('MUG-ABC62').focus()
    press('a')
    await waitFor(() => expect(approveRun).toHaveBeenCalledWith({ task: 'DT-0002', seen_round: 2, seen_edits: 1 }))
  })

  it('takes the focused "Chờ làm" card on T, through the call of "Nhận việc"', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    press('t')
    await waitFor(() => expect(claimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo' }))
    expect(await screen.findByText('Đã nhận việc MUG-ABC61')).toBeTruthy()
  })

  it('opens the claim step of an order task with no category on T instead of claiming it', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo', work_type: 'order', category: null }), actions: actions(['claim']) }))
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    press('t')
    await waitFor(() => expect(opened()).toBe('/design/task/DT-0001?step=claim'))
    expect(claimRun).not.toHaveBeenCalled()
  })

  it('claims an order task that has its category on T with that category', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo', work_type: 'order', category: 'CAT-ORDER' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    press('t')
    await waitFor(() => expect(claimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'todo', category: 'CAT-ORDER' }))
  })

  it('takes back a claim made with T through "Trả lại việc"', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    unclaimRun.mockResolvedValue('todo')
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    press('t')
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(unclaimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' }))
    expect(await screen.findByText('Đã hoàn tác')).toBeTruthy()
  })

  it('takes back the move of the toast on Ctrl+Z or Cmd+Z, once, and only while the toast offers it', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    unclaimRun.mockResolvedValue('todo')
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    // No toast yet: nothing to take back, and the key stays the browser's.
    expect(fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true, cancelable: true })).toBe(true)
    press('t')
    await screen.findByRole('button', { name: 'Hoàn tác' })
    // A field keeps the key (it is its own undo), and Shift is redo.
    press('z', screen.getByLabelText('Tìm SKU'), { ctrlKey: true })
    press('z', cardButton('MUG-ABC61'), { ctrlKey: true, shiftKey: true })
    expect(unclaimRun).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(cardButton('MUG-ABC61'), { key: 'z', metaKey: true, cancelable: true })).toBe(false)
    press('z', cardButton('MUG-ABC61'), { ctrlKey: true })
    expect(await screen.findByText('Đã hoàn tác')).toBeTruthy()
    // The toast is gone: a third press has nothing to take back.
    press('z', cardButton('MUG-ABC61'), { ctrlKey: true })
    expect(unclaimRun).toHaveBeenCalledTimes(1)
    expect(unclaimRun).toHaveBeenCalledWith({ task: 'DT-0001', seen_status: 'in_progress' })
  })

  it('takes Ctrl+Z from the moment the toast is on the screen', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    unclaimRun.mockResolvedValue('todo')
    renderBoard(['VET Designer'])
    const card = cardButton('MUG-ABC61')
    card.focus()
    // An observer runs right after the button is drawn, before React runs the effects that wait for the paint.
    let left: boolean | undefined
    const observer = new MutationObserver(() => {
      if (left !== undefined || !screen.queryByRole('button', { name: 'Hoàn tác' })) return
      left = card.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    observer.observe(document.body, { childList: true, subtree: true })
    press('t')
    await waitFor(() => expect(left).toBeDefined())
    observer.disconnect()
    expect(left).toBe(false)
    await waitFor(() => expect(unclaimRun).toHaveBeenCalledTimes(1))
  })

  it('leaves Ctrl+Z alone while a dialog is open over the board', async () => {
    readRun.mockResolvedValue(sheet({ task: fields({ name: 'DT-0001', status: 'todo' }), actions: actions(['claim']) }))
    claimRun.mockResolvedValue('in_progress')
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    press('t')
    await screen.findByRole('button', { name: 'Hoàn tác' })
    press('?')
    await screen.findByRole('dialog', { name: 'Phím tắt của bảng' })
    press('z', document.activeElement ?? document.body, { ctrlKey: true })
    expect(unclaimRun).not.toHaveBeenCalled()
  })

  it('takes nothing on T when the server refuses it, or the card is not waiting in "Chờ làm"', async () => {
    readRun.mockResolvedValue(sheet({ actions: actions([], { claim: { allowed: false, reason: 'Task này đã có người nhận.' } }) }))
    renderBoard(['VET Designer'])
    cardButton('MUG-ABC61').focus()
    press('t')
    expect(await screen.findByText('Task này đã có người nhận.')).toBeTruthy()
    readRun.mockClear()
    cardButton('MUG-ABC62').focus()
    press('t')
    expect(readRun).not.toHaveBeenCalled()
    expect(claimRun).not.toHaveBeenCalled()
  })

  it('switches "Của tôi" with Q and focuses the SKU search with /', async () => {
    renderBoard()
    press('q')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('mine')).toBe('1'))
    press('q')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('mine')).toBeNull())
    press('/')
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Tìm SKU' }))
    // Typed into the search box, a key is text: Q switches nothing.
    press('q')
    expect(new URLSearchParams(window.location.search).get('mine')).toBeNull()
  })

  it('turns the view of the role\'s own "Giao cho tôi" with Q, as its button does, and says so in the hint', async () => {
    renderBoard(['VET Designer'])
    expect(screen.getByRole('button', { name: 'Giao cho tôi' }).getAttribute('aria-keyshortcuts')).toBe('Q')
    press('q')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('assigned')).toBe('me'))
    // The choice kept: the role's view is on (the key of "all" is gone).
    expect(window.localStorage.getItem(`vet.design.board.preset:${USER}`)).toBeNull()
    press('q')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('assigned')).toBeNull())
    expect(window.localStorage.getItem(`vet.design.board.preset:${USER}`)).toBe('all')
    press('?')
    expect(await within(await screen.findByRole('dialog', { name: 'Phím tắt của bảng' })).findByText('Bật hoặc tắt "Giao cho tôi"')).toBeTruthy()
  })

  it('names the keys of the SKU search, the "Của tôi" toggle and "Tạo task" for assistive technology', () => {
    renderBoard(LEAD, ['design.task.create'])
    expect(screen.getByRole('combobox', { name: 'Tìm SKU' }).getAttribute('aria-keyshortcuts')).toBe('/')
    expect(screen.getByRole('button', { name: 'Lọc' }).getAttribute('aria-keyshortcuts')).toBe('F')
    expect(screen.getByRole('button', { name: 'Ngày tạo' }).getAttribute('aria-keyshortcuts')).toBe('D')
    expect(screen.getByRole('button', { name: 'Của tôi' }).getAttribute('aria-keyshortcuts')).toBe('Q')
    expect(screen.getAllByRole('button', { name: 'Tạo task' })[0]!.getAttribute('aria-keyshortcuts')).toBe('N')
  })

  it('opens "Tạo task" on N only for who may create, once the options are in', async () => {
    const { unmount } = renderBoard(LEAD, ['design.task.create'])
    press('n')
    expect(screen.queryByRole('dialog', { name: 'Tạo task' })).toBeNull()
    unmount()
    state.options = query(options())
    const { unmount: again } = renderBoard()
    press('n')
    expect(screen.queryByRole('dialog', { name: 'Tạo task' })).toBeNull()
    again()
    renderBoard(LEAD, ['design.task.create'])
    press('n')
    expect(await screen.findByRole('dialog', { name: 'Tạo task' })).toBeTruthy()
  })

  it('starts "Tạo task" on the store the board is narrowed to', async () => {
    const stores = [
      { name: 'E2EDS', label: 'Demo design store', status: 'live' as const, default_designer: null, may_ask: true },
      { name: 'E2EB', label: 'Second design store', status: 'live' as const, default_designer: null, may_ask: true },
    ]
    state.options = query(options({ stores }))
    const { unmount } = renderBoard(LEAD, ['design.task.create'], '?store=E2EB')
    await userEvent.click(screen.getAllByRole('button', { name: 'Tạo task' }).at(-1)!)
    const dialog = await screen.findByRole('dialog', { name: 'Tạo task' })
    expect(within(dialog).getByText('Second design store')).toBeTruthy()
    unmount()
    renderBoard(LEAD, ['design.task.create'])
    await userEvent.click(screen.getAllByRole('button', { name: 'Tạo task' }).at(-1)!)
    expect(within(await screen.findByRole('dialog', { name: 'Tạo task' })).getByText('Chọn store')).toBeTruthy()
  })

  it('clears the filters on Shift+X, and not on X alone', async () => {
    renderBoard(LEAD, [], '?mine=1&designer=drawer%40example.test')
    press('x')
    expect(new URLSearchParams(window.location.search).get('mine')).toBe('1')
    const search = screen.getByRole('button', { name: 'Của tôi' })
    search.focus()
    press('X', document.body, { shiftKey: true })
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('mine')).toBeNull())
    // The key leaves the focus where it was; only the button "Xoá lọc" moves it.
    expect(document.activeElement).toBe(search)
    expect(new URLSearchParams(window.location.search).get('designer')).toBeNull()
  })

  it('selects the focused card on X and drops it on a second X, with no sheet opened', () => {
    renderBoard(LEAD, MANAGE)
    cardButton('MUG-ABC61').focus()
    press('x')
    expect(cardButton('MUG-ABC61').hasAttribute('data-selected')).toBe(true)
    expect(screen.getByText('1 task đã chọn')).toBeTruthy()
    press('x')
    expect(cardButton('MUG-ABC61').hasAttribute('data-selected')).toBe(false)
    expect(screen.queryByText('1 task đã chọn')).toBeNull()
    // No card has the focus: X selects nothing.
    ;(document.activeElement as HTMLElement).blur()
    press('x')
    expect(screen.queryByRole('region', { name: /đã chọn/ })).toBeNull()
    expect(new URLSearchParams(window.location.search).get('task')).toBeNull()
  })

  it('gives X and Escape to no one without the right to manage, and tells them nowhere', () => {
    renderBoard()
    cardButton('MUG-ABC61').focus()
    expect(press('x')).toBe(true)
    expect(cardButton('MUG-ABC61').hasAttribute('data-selected')).toBe(false)
    expect(screen.queryByRole('region', { name: /đã chọn/ })).toBeNull()
    expect(cardButton('MUG-ABC61').getAttribute('aria-keyshortcuts')).toBeNull()
  })

  it('names X as a key of the selectable cards for assistive technology', () => {
    renderBoard(LEAD, MANAGE)
    expect(cardButton('MUG-ABC61').getAttribute('aria-keyshortcuts')).toBe('X')
  })

  it('drops the selection on Escape, and leaves Escape alone when nothing is selected', () => {
    renderBoard(LEAD, MANAGE)
    cardButton('MUG-ABC61').focus()
    // fireEvent returns false when a listener called preventDefault.
    expect(press('Escape')).toBe(true)
    press('x')
    expect(press('Escape')).toBe(false)
    expect(cardButton('MUG-ABC61').hasAttribute('data-selected')).toBe(false)
    expect(screen.queryByRole('region', { name: /đã chọn/ })).toBeNull()
  })

  it('drops the selection when the filters change, and Shift+X on a selected card still clears the filters', async () => {
    renderBoard(LEAD, MANAGE, '?mine=1')
    cardButton('MUG-ABC61').focus()
    press('x')
    expect(screen.getByText('1 task đã chọn')).toBeTruthy()
    press('X', document.activeElement!, { shiftKey: true })
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('mine')).toBeNull())
    expect(cardButton('MUG-ABC61').hasAttribute('data-selected')).toBe(false)
    expect(screen.queryByText('1 task đã chọn')).toBeNull()
  })

  it('leaves A and R out of the keys under "?" for a Creative Lead who lacks the feature to decide', async () => {
    renderBoard(LEAD, MANAGE, '', false)
    press('?')
    const hint = await screen.findByRole('dialog', { name: 'Phím tắt của bảng' })
    expect(within(hint).queryByText('Duyệt kết quả đang chờ')).toBeNull()
    expect(within(hint).getByText('Bật hoặc tắt "Của tôi"')).toBeTruthy()
  })

  it('lists the keys under "?", A and R for who may decide', async () => {
    renderBoard()
    press('?')
    const hint = await screen.findByRole('dialog', { name: 'Phím tắt của bảng' })
    expect(within(hint).getByText('Duyệt kết quả đang chờ')).toBeTruthy()
    for (const text of ['Nhận việc (thẻ Chờ làm)', 'Bật hoặc tắt "Của tôi"', 'Tìm SKU', 'Xoá lọc']) expect(within(hint).getByText(text)).toBeTruthy()
    expect(within(hint).queryByText('Tạo task')).toBeNull()
    expect(within(hint).queryByText(/^Chọn hoặc bỏ chọn thẻ/)).toBeNull()
    expect(within(hint).queryByText('Bỏ chọn các thẻ')).toBeNull()
    // Open over the board, the hint keeps the keys: J moves nothing.
    press('j')
    expect(document.activeElement?.closest('[data-task]')).toBeNull()
  })

  it('lists X and Escape under "?" for who may select', async () => {
    renderBoard(LEAD, MANAGE)
    press('?')
    const hint = await screen.findByRole('dialog', { name: 'Phím tắt của bảng' })
    expect(within(hint).getByText(/^Chọn hoặc bỏ chọn thẻ/)).toBeTruthy()
    expect(within(hint).getByText('Bỏ chọn các thẻ')).toBeTruthy()
  })

  // Last: the sheet it opens stays in the address of the tests after it.
  it('opens the page of the focused card on Enter', async () => {
    renderBoard()
    press('j')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(opened()).toBe('/design/task/DT-0001'))
  })
})
