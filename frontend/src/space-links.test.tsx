// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import { FrappeContext, type FrappeConfig } from 'frappe-react-sdk'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { allowForLoadedMachine, bootOf, bootState, mockViewport, query, settleThenCleanup } from '@vet/ui/test-support'
import BoardSpace from './space'
import { actions, DESIGNER, fields, options, round, sheet } from './test-support/design-board-fixtures'
import type { DesignTaskSheet } from './types/design-board'

const state: { sheet: DesignTaskSheet } = { sheet: sheet() }
const read = vi.fn()

vi.mock('@vet/ui-src/lib/frappe-core', async (original) => (await import('@vet/ui/test-support')).withBoot(await original<object>()))
vi.mock('./lib/design-board-realtime', () => ({ useDesignTaskChanged: () => undefined }))
// The frame listens on the socket of the Workspace's provider, which a test has none of.
vi.mock('./routes/design/space', () => ({ DesignSpace: () => <Outlet /> }))
vi.mock('./lib/design-board-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/design-board-api')>()
  const idle = () => ({ run: vi.fn(), busy: false })
  return {
    ...actual,
    // The moves call the server; here a page only opens.
    ...Object.fromEntries(Object.keys(actual).filter((name) => /^use(Claim|Unclaim|Submit|Resume|Cancel|Lock|Approve|Return|Pause|Set|Add|Remove|Assign|Update|Edit|Recall|Withdraw|Void|Revise|Annotate|Change|Create)/.test(name)).map((name) => [name, idle])),
    useDesignTask: (name: string) => {
      read(name)
      return query(state.sheet)
    },
    useDesignBoardOptions: (enabled = true) => query(enabled ? options() : null),
    useSkuLookup: () => query(null),
    useDesignDuplicates: () => query([]),
  }
})

allowForLoadedMachine()

const get = vi.fn()
const waiting = (extra: Partial<DesignTaskSheet> = {}) => sheet({ task: fields({ theme: 'Mèo', status: 'submitted', designer: DESIGNER, rounds_count: 1 }), rounds: [round()], ...extra })

/** Follows a link as it was sent: a whole address, which the Workspace reads under `/workspace`. */
function follow(link: string, features: string[]) {
  bootState.boot = bootOf(['VET Designer'], { features })
  bootState.pending = false
  const { pathname, search } = new URL(link, 'https://erp.example.test')
  render(
    <FrappeContext.Provider value={{ call: { get } } as unknown as FrappeConfig}>
      <MemoryRouter initialEntries={[pathname + search]} basename="/workspace">
        <SessionProvider value={{ user: DESIGNER, full_name: 'Designer One', roles: ['VET Designer'] }}>
          <Routes>
            <Route path="design/*" element={<BoardSpace />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    </FrappeContext.Provider>,
  )
}

beforeEach(() => {
  mockViewport(1440)
  read.mockClear()
  get.mockReset().mockResolvedValue({ message: { rows: [], total: 0, next: null } })
})
afterEach(settleThenCleanup)

describe('a link to a task sent before it had a page', () => {
  it('of the bell opens the task', async () => {
    state.sheet = waiting()
    follow('/workspace/design/board?task=DT-0001', ['design.board.read'])
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Mèo')
    expect(read).toHaveBeenCalledWith('DT-0001')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('of a Lark card opens the task', async () => {
    state.sheet = waiting()
    follow('https://erp.example.test/workspace/design/board?task=a1b2c3d4e5', ['design.board.read', 'design.task.work'])
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Mèo')
    expect(read).toHaveBeenCalledWith('a1b2c3d4e5')
  })

  it('to decide opens the decision, only for a person who may take it', async () => {
    state.sheet = waiting({ actions: actions(['approve', 'return']) })
    follow('/workspace/design/board?task=DT-0001&decide=1', ['design.board.read', 'design.task.decide'])
    expect(await screen.findByRole('region', { name: 'Quyết định của bạn' })).toBeTruthy()
    const foot = within(screen.getByRole('region', { name: 'Thao tác với task' }))
    expect(foot.getByRole('button', { name: 'Duyệt' })).toBeTruthy()
    expect(foot.getByRole('button', { name: 'Trả sửa' })).toBeTruthy()
    await settleThenCleanup()
    state.sheet = waiting()
    follow('/workspace/design/board?task=DT-0001&decide=1', ['design.board.read'])
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Quyết định của bạn' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull()
  })

  it.each(['/workspace/design/board?task=DT-0001', '/workspace/design/orders?task=DT-0001'])('opens for a person who reads no board but gave the task out: %s', async (link) => {
    state.sheet = waiting({ task: fields({ theme: 'Mèo', work_type: 'order', status: 'in_progress', designer: DESIGNER }) })
    follow(link, ['fulfillment.design_task'])
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Mèo')
    // The task alone: no way to the board they may not read.
    expect(screen.queryByRole('link', { name: /Bảng thiết kế|Việc thiết kế/ })).toBeNull()
  })

  it('shows nothing of the task to a person with no right to it, and does not ask for it', () => {
    state.sheet = waiting()
    follow('/workspace/design/board?task=DT-0001', ['catalog.read'])
    expect(screen.queryByText('Mèo')).toBeNull()
    expect(screen.getByRole('heading').textContent).toMatch(/Không tìm thấy|không tồn tại/i)
    expect(read).not.toHaveBeenCalled()
  })
})
