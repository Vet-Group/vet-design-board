import { FrappeContext, type FrappeConfig } from 'frappe-react-sdk'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { vi } from 'vitest'
import { SessionProvider } from '@vet/ui'
import { bootOf, bootState } from '@vet/ui/test-support'
import { DesignTaskPage } from '../routes/design/task'
import { DESIGNER } from './design-board-fixtures'

const BOARD = ['design.board.read', 'design.task.work']

/** The address, for a test to read. */
function At() {
  const { pathname, search } = useLocation()
  return <p data-testid="at">{pathname + search}</p>
}

/**
 * The page of a task (`/design/task/<name>`) as its route mounts it. The test file answers `useDesignTask` and
 * `useDesignBoardOptions`, and mocks the boot (`withBoot`); `get` answers the reads the page makes when asked.
 */
export function renderTaskPage(name: string, { search = '', features = BOARD, get = vi.fn().mockResolvedValue({ message: { rows: [], total: 0 } }) }: { search?: string; features?: string[]; get?: () => Promise<unknown> } = {}) {
  bootState.boot = bootOf(['VET Designer'], { features })
  bootState.pending = false
  const tree = () => (
    <FrappeContext.Provider value={{ call: { get } } as unknown as FrappeConfig}>
      <MemoryRouter initialEntries={[`/design/task/${name}${search}`]}>
        <SessionProvider value={{ user: DESIGNER, full_name: 'Designer One', roles: ['VET Designer'] }}>
          <At />
          <Routes>
            <Route path="/design/task/:name" element={<DesignTaskPage />} />
            <Route path="*" element={null} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    </FrappeContext.Provider>
  )
  const view = render(tree())
  return { ...view, again: () => view.rerender(tree()) }
}
