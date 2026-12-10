// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v7'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider, type Query } from '@vet/ui'
import { bootOf, bootState, settleThenCleanup, mockViewport, query } from '@vet/ui/test-support'
import { actions, board, card, fields, round, sheet } from '../../test-support/design-board-fixtures'
import type { DesignBoardColumns, DesignTaskCard } from '../../types/design-board'
import { DesignBoard } from './board'
import { boardKey, NEWER_ROUND, NO_PICTURE } from './board-keys'

const state: { board: Query<DesignBoardColumns> } = { board: query<DesignBoardColumns>(null) }
const readRun = vi.fn()
const approveRun = vi.fn()

vi.mock('frappe-react-sdk', () => ({ useFrappeEventListener: () => undefined }))
// The saved views of the board are the Workspace's menu, checked in erp; here it reads nothing.
vi.mock('@vet/ui-src/components/saved-views-menu', () => ({ SavedViewsMenu: () => null }))
vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('../../lib/design-board-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/design-board-api')>()),
  useDesignSuggest: () => query([]),
  useDesignBoardOptions: () => query(null),
  useDesignBoard: () => state.board,
  useDesignRows: () => query({ rows: [], total: 0 }),
  useDesignTaskRead: () => ({ run: readRun, busy: false }),
  useDesignColumnPage: () => ({ run: vi.fn(), busy: false }),
  useDesignTask: () => query(null),
  useOptimisticMove: () => (_task: string, _to: unknown, run: () => Promise<unknown>) => run(),
  useApproveDesignTask: () => ({ run: approveRun, busy: false }),
  useClaimDesignTask: () => ({ run: vi.fn(), busy: false }),
  useResumeDesignTask: () => ({ run: vi.fn(), busy: false }),
}))

const LEAD = ['VET Creative Lead']
const USER = 'lead@example.test'

function renderBoard(roles: string[] = LEAD) {
  bootState.boot = bootOf(roles, { features: ['design.board.read', 'design.task.decide'] })
  bootState.pending = false
  window.history.pushState({}, '', '/design/board')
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

const waiting = card({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'submitted', rounds_count: 2 })
const cards = [card({ name: 'DT-0001', sku: 'MUG-ABC61' }), waiting, card({ name: 'DT-0003', sku: 'MUG-ABC63', status: 'done' })]
const cardButton = (sku: string) => screen.getByText(sku).closest<HTMLElement>('[data-task]')!
const press = (key: string, target: Element = document.activeElement ?? document.body) => fireEvent.keyDown(target, { key })
const reviewSheet = (extra = {}) =>
  sheet({
    task: fields({ name: 'DT-0002', sku: 'MUG-ABC62', status: 'submitted' }),
    rounds: [round({ round_no: 1 }), round({ round_no: 2, result_files: '/private/files/r2-a.png\n/private/files/r2-b.png' })],
    actions: actions(['approve', 'return']),
    ...extra,
  })

beforeEach(() => {
  mockViewport(1440)
  window.localStorage.clear()
  window.localStorage.setItem(`vet.design.board.preset:${USER}`, 'all')
  state.board = query(board(cards))
  readRun.mockReset()
  approveRun.mockReset()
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
    expect(boardKey(on('x'), focused, false)).toBeNull()
  })

  it('gives A and R only to a Creative Lead, on a card waiting for a decision', () => {
    expect([boardKey(on('a'), focused, true), boardKey(on('R'), focused, true)]).toEqual(['approve', 'return'])
    expect([boardKey(on('a'), focused, false), boardKey(on('r'), focused, false)]).toEqual([null, null])
    expect(boardKey(on('a'), { ...focused, status: 'in_progress' }, true)).toBeNull()
    expect(boardKey(on('a'), { ...focused, is_legacy: 1 }, true)).toBeNull()
    expect(boardKey(on('a'), null, true)).toBeNull()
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

  it('lets a Creative Lead approve the round of the quick look from the lightbox', async () => {
    readRun.mockResolvedValue(reviewSheet())
    approveRun.mockResolvedValue('done')
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press(' ')
    await userEvent.click(await screen.findByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(approveRun).toHaveBeenCalledWith({ task: 'DT-0002', seen_round: 2 }))
    expect(await screen.findByText('Đã duyệt MUG-ABC62')).toBeTruthy()
  })

  it('opens the return step from "Trả sửa" in the quick look, and offers no decision to another role', async () => {
    readRun.mockResolvedValue(reviewSheet())
    const { unmount } = renderBoard()
    cardButton('MUG-ABC62').focus()
    press(' ')
    await userEvent.click(await screen.findByRole('button', { name: 'Trả sửa' }))
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('decide')).toBe('1'))
    unmount()
    renderBoard(['VET Seller'])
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
    await waitFor(() => expect(approveRun).toHaveBeenCalledWith({ task: 'DT-0002', seen_round: 2 }))
    expect(await screen.findByText('Đã duyệt MUG-ABC62')).toBeTruthy()
  })

  it('approves nothing when the server refuses it or a newer round came in', async () => {
    readRun.mockResolvedValue(reviewSheet({ actions: actions(['return'], { approve: { allowed: false, reason: 'Không tự duyệt bài mình nộp.' } }) }))
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('a')
    expect(await screen.findByText('Không tự duyệt bài mình nộp.')).toBeTruthy()
    readRun.mockResolvedValue(reviewSheet({ rounds: [round({ round_no: 1 }), round({ round_no: 2 }), round({ round_no: 3 })] }))
    press('a')
    expect(await screen.findByText(NEWER_ROUND)).toBeTruthy()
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

  it('opens "Duyệt bài nộp" of the sheet on R, where sending back asks for a reason', async () => {
    renderBoard()
    cardButton('MUG-ABC62').focus()
    press('r')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('decide')).toBe('1'))
    expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0002')
  })

  it('gives A and R nothing to do for a person who is not a Creative Lead', async () => {
    renderBoard(['VET Seller'])
    cardButton('MUG-ABC62').focus()
    press('a')
    press('r')
    expect(readRun).not.toHaveBeenCalled()
    expect(new URLSearchParams(window.location.search).get('task')).toBeNull()
  })

  it('lists the keys under "?", A and R only for a Creative Lead', async () => {
    renderBoard()
    press('?')
    const hint = await screen.findByRole('dialog', { name: 'Phím tắt của bảng' })
    expect(within(hint).getByText('Duyệt bài đang chờ')).toBeTruthy()
    // Open over the board, the hint keeps the keys: J moves nothing.
    press('j')
    expect(document.activeElement?.closest('[data-task]')).toBeNull()
  })

  // Last: the sheet it opens stays in the address of the tests after it.
  it('opens the sheet of the focused card on Enter', async () => {
    renderBoard()
    press('j')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('task')).toBe('DT-0001'))
  })
})
