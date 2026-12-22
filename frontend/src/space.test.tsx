// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseAppSpace } from '@vet/ui'
import { DESIGN_FEATURE } from './lib/design-board-api'
import BoardSpace from './space'
import { SPACE } from './space-data'

vi.mock('./routes/design/board', () => ({ DesignBoard: ({ scope }: { scope?: string }) => <h1>{`screen ${scope ?? 'board'}`}</h1> }))
vi.mock('./routes/design/points', () => ({ DesignPoints: () => <h1>screen points</h1> }))
vi.mock('./routes/design/queue', () => ({ DesignQueue: () => <h1>screen queue</h1> }))
vi.mock('./routes/design/task', () => ({ DesignTaskPage: () => <h1>screen task</h1> }))
vi.mock('./routes/design/requests', () => ({ DesignRequests: () => <h1>screen requests</h1> }))
vi.mock('./routes/design/overview', () => ({ DesignOverview: () => <h1>screen overview</h1> }))
vi.mock('./routes/design/catalog', () => ({ DesignCatalog: () => <h1>screen catalog</h1> }))
// The frame listens on the socket of the Workspace's provider, which a test has none of.
vi.mock('./routes/design/space', () => ({ DesignSpace: () => <Outlet /> }))

afterEach(cleanup)

/** The space as the shell mounts it: at `/design/*`, inside the Workspace's own routes. */
function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="design/*" element={<BoardSpace />} />
        <Route path="*" element={<h1>shell not found</h1>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('the data of the space', () => {
  it('is a space the shell reads', () => {
    expect(parseAppSpace({ app: 'vet_design_board', ...SPACE })).toEqual({ app: 'vet_design_board', ...SPACE })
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

  it('shows "Trả đơn khách" only to designers and the Creative Lead', () => {
    expect(SPACE.sub.find((screen) => screen.id === 'design-orders')?.features).toEqual(['design.task.work', 'design.points.manage'])
  })

  it('offers "Việc của tôi", right after the board, only to a person who takes design work', () => {
    const at = SPACE.sub.findIndex((screen) => screen.id === 'design-queue')
    expect(SPACE.sub[at - 1]?.id).toBe('design-board')
    expect(SPACE.sub[at]?.features).toEqual(['design.task.work'])
  })

  it('names only features of the design board', () => {
    const known = new Set<string>(Object.values(DESIGN_FEATURE))
    for (const screen of SPACE.sub) for (const key of screen.features) expect(known, `${screen.id}: ${key}`).toContain(key)
  })
})

describe('the routes of the space', () => {
  // The screens of the board are the same page with a scope: the name of the scope, not of the route.
  const SCOPE_OF: Record<string, string> = { orders: 'order' }
  it.each(SPACE.sub.map((entry) => [entry.path, entry.id.replace('design-', '')] as const))('open %s', (path, name) => {
    open(path)
    expect(screen.getByRole('heading', { name: `screen ${SCOPE_OF[name] ?? name}` })).toBeTruthy()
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
