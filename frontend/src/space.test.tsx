// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseAppSpace } from '@vet/ui'
import { DESIGN_FEATURE } from './lib/design-board-api'
import BoardSpace from './space'
import { SPACE } from './space-data'

vi.mock('./routes/design/lookup', () => ({ DesignLookup: () => <h1>screen board</h1> }))
vi.mock('./routes/design/points', () => ({ DesignPoints: () => <h1>screen points</h1> }))
vi.mock('./routes/design/queue', () => ({ DesignQueue: () => <h1>screen queue</h1> }))
vi.mock('./routes/design/task', () => ({ DesignTaskPage: () => <h1>screen task</h1> }))
vi.mock('./routes/design/library', () => ({ DesignLibrary: () => <h1>screen library</h1> }))
vi.mock('./routes/design/team', () => ({ DesignTeam: () => <h1>screen team</h1> }))
vi.mock('./routes/design/claimable', () => ({ DesignClaimable: () => <h1>screen requests</h1> }))
vi.mock('./routes/design/requests', () => ({ DesignRequests: () => <h1>screen old requests</h1> }))
vi.mock('./routes/design/overview', () => ({ DesignOverview: () => <h1>screen overview</h1> }))
vi.mock('./routes/design/catalog', () => ({ DesignCatalog: () => <h1>screen catalog</h1> }))
// The frame listens on the socket of the Workspace's provider, which a test has none of.
vi.mock('./routes/design/space', () => ({ DesignSpace: () => <Outlet /> }))

afterEach(cleanup)

let goBack = () => {}
/** The address, and the browser's Back. */
function At() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    goBack = () => void navigate(-1)
  }, [navigate])
  return <p data-testid="at">{pathname + search}</p>
}

/** The space as the shell mounts it: at `/design/*`, inside the Workspace's own routes. */
function open(path: string, before?: string) {
  render(
    <MemoryRouter initialEntries={before ? [before, path] : [path]}>
      <At />
      <Routes>
        <Route path="design/*" element={<BoardSpace />} />
        <Route path="*" element={<h1>shell not found</h1>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('the data of the space', () => {
  it('is a space the shell reads', () => {
    // The reader of @vet/ui drops the menu count, which it does not know yet; the shell takes it from the file of the space.
    const known = { ...SPACE, sub: SPACE.sub.map((screen) => Object.fromEntries(Object.entries(screen).filter(([key]) => key !== 'count'))) }
    expect(parseAppSpace({ app: 'vet_design_board', ...SPACE })).toEqual({ app: 'vet_design_board', ...known })
  })

  // The rules of vet_erp.vet_workspace.app_spaces, which leaves out a space that breaks one of them.
  it('keeps the rules of the server that lists it', () => {
    expect(SPACE.id).toMatch(/^[a-z][a-z0-9-]*$/)
    expect(Number.isFinite(SPACE.order)).toBe(true)
    expect(SPACE.label.trim()).not.toBe('')
    expect(SPACE.icon.trim()).not.toBe('')
    expect(SPACE.palette.method).toMatch(/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)+$/)
    expect(SPACE.palette.group.trim()).not.toBe('')
    expect(new Set(SPACE.sub.map((screen) => screen.id)).size).toBe(SPACE.sub.length)
    for (const screen of SPACE.sub) {
      expect(screen.path).toMatch(new RegExp(`^/${SPACE.id}(/[A-Za-z0-9_-]+)*$`))
      expect(screen.label.trim()).not.toBe('')
      expect(screen.features.length).toBeGreaterThan(0)
    }
  })

  // The sidebar of the shell marks the screen whose path starts the address, so no path may start another.
  it('has distinct screens, none under the path of another', () => {
    const paths = SPACE.sub.map((screen) => screen.path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const path of paths) expect(paths.filter((other) => other.startsWith(`${path}/`))).toEqual([])
  })

  it('lists one board, not a screen for each kind of its tasks', () => {
    const ids = SPACE.sub.map((screen) => screen.id as string)
    expect(ids).toContain('design-board')
    for (const kind of ['templates', 'video', 'orders', 'internal']) expect(ids).not.toContain(`design-${kind}`)
  })

  it('shows "Tải việc của nhóm" to the Creative Lead, not to everyone who may manage a task', () => {
    expect(SPACE.sub.find((screen) => screen.id === 'design-team')?.features).toEqual(['design.points.manage'])
  })

  it('counts the work of the person and the tasks they may claim, with methods of this app', () => {
    const counted = SPACE.sub.flatMap((screen) => (screen.count ? [[screen.id, screen.count.method]] : []))
    expect(counted).toEqual([
      ['design-queue', 'vet_design_board.screens.design_queue.menu_count'],
      ['design-requests', 'vet_design_board.screens.design_queue.claimable_count'],
    ])
  })

  it('opens on "Việc thiết kế" for a person who takes design work, and on the board for the others', () => {
    // The shell opens the first screen the person may see.
    expect(SPACE.sub.map((screen) => screen.id)).toEqual(['design-queue', 'design-requests', 'design-board', 'design-library', 'design-points', 'design-team', 'design-overview', 'design-catalog'])
    for (const screen of SPACE.sub.slice(0, 2)) expect(screen.features).toEqual(['design.task.work'])
  })

  it('names only features of the design board', () => {
    const known = new Set<string>(Object.values(DESIGN_FEATURE))
    for (const screen of SPACE.sub) for (const key of screen.features) expect(known, `${screen.id}: ${key}`).toContain(key)
  })
})

describe('the routes of the space', () => {
  it.each(SPACE.sub.map((entry) => [entry.path, entry.id.replace('design-', '')] as const))('open %s', (path, name) => {
    open(path)
    expect(screen.getByRole('heading', { name: `screen ${name}` })).toBeTruthy()
  })

  it('keep the design requests of before under a path of their own', () => {
    open('/design/requests/old')
    expect(screen.getByRole('heading', { name: 'screen old requests' })).toBeTruthy()
  })

  // Links sent long since: they have to open the task for good.
  it.each([
    ['the bell', '/design/board?task=DT-0001', '/design/task/DT-0001'],
    ['Web Push, to decide', '/design/board?task=DT-0001&decide=1', '/design/task/DT-0001?decide=1'],
    ['a step', '/design/board?task=DT-0001&step=claim', '/design/task/DT-0001?step=claim'],
    ['a name with other characters', '/design/board?task=a%2Fb%3Fc', '/design/task/a%2Fb%3Fc'],
    ['a board with filters, which stay behind', '/design/board?task=DT-0001&store=A&view=list', '/design/task/DT-0001'],
    ['a board locked to a part of the tasks', '/design/orders?task=DT-0001', '/design/task/DT-0001'],
    ['another such board', '/design/templates?task=DT-0001&decide=1', '/design/task/DT-0001?decide=1'],
  ])('lead a link of %s to the page of the task, in the place of the link', (_from, link, page) => {
    open(link, '/design/points')
    expect(screen.getByRole('heading', { name: 'screen task' })).toBeTruthy()
    expect(screen.getByTestId('at').textContent).toBe(page)
    act(() => goBack())
    expect(screen.getByRole('heading', { name: 'screen points' })).toBeTruthy()
  })

  it('keep the board for an address with no task', () => {
    open('/design/board?store=A&task=')
    expect(screen.getByRole('heading', { name: 'screen board' })).toBeTruthy()
  })

  // The former screens of one kind of tasks.
  it.each([
    ['/design/templates', '/design/board?kind=templates'],
    ['/design/video', '/design/board?kind=video'],
    ['/design/orders', '/design/board?kind=order'],
    ['/design/internal', '/design/board?kind=internal'],
    ['/design/orders?store=A&due=today', '/design/board?kind=order&store=A&due=today'],
    ['/design/video?view=list&q=a%26b%20c&kind=x', '/design/board?kind=video&view=list&q=a%26b+c'],
  ])('lead %s to the board of that kind, with its filters, in the place of the link', (link, board) => {
    open(link, '/design/points')
    expect(screen.getByRole('heading', { name: 'screen board' })).toBeTruthy()
    expect(screen.getByTestId('at').textContent).toBe(board)
    act(() => goBack())
    expect(screen.getByRole('heading', { name: 'screen points' })).toBeTruthy()
  })

  it('open one task under its name, and no page at /design/task itself', () => {
    open('/design/task/DT-0001')
    expect(screen.getByRole('heading', { name: 'screen task' })).toBeTruthy()
    cleanup()
    open('/design/task')
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
  })

  it('have no page at /design itself, nor under an unknown name', () => {
    open('/design')
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
    cleanup()
    open('/design/unknown')
    expect(screen.getByRole('heading', { name: 'Không tìm thấy màn này' })).toBeTruthy()
  })
})
