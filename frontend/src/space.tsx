import type { ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { NotFound } from '@vet/ui'
import { DesignBoard } from './routes/design/board'
import { DesignCatalog } from './routes/design/catalog'
import { DesignLookup } from './routes/design/lookup'
import { DesignOverview } from './routes/design/overview'
import { DesignPoints } from './routes/design/points'
import { DesignQueue } from './routes/design/queue'
import { DesignRequests } from './routes/design/requests'
import { DesignSpace } from './routes/design/space'
import { DesignTaskPage } from './routes/design/task'
import { designTaskPath } from './lib/design-board-api'

/**
 * A task in the address of a board (`?task=`) leads to its page, before the board is asked whether the person may read it.
 * That is the link of the bell, of Web Push, of a Lark card, of Ctrl+K and of the page of an order, all long since sent: it
 * has to work for good. `decide` and `step` go along; the filters are the board's own.
 */
function TaskLinkRedirect({ children }: { children: ReactNode }) {
  const { search } = useLocation()
  const asked = new URLSearchParams(search)
  const task = asked.get('task')
  if (!task) return children
  const kept = new URLSearchParams([...asked].filter(([key]) => key === 'decide' || key === 'step')).toString()
  return <Navigate replace to={`${designTaskPath(task)}${kept && `?${kept}`}`} />
}

/**
 * The screens of the design board's space (ADR-14): the Workspace shell compiles this module into its build and
 * mounts it at `/design/*`, so the paths below are the ones under `/design` that `space-data.ts` lists. The default
 * export is what the shell's registry (`scripts/gen-spaces.mjs`) imports.
 */
export default function BoardSpace() {
  return (
    <Routes>
      {/* No path of its own: /design alone is not found. */}
      <Route element={<DesignSpace />}>
        <Route path="board" element={<TaskLinkRedirect><DesignLookup /></TaskLinkRedirect>} />
        <Route path="queue" element={<DesignQueue />} />
        {/* One task, opened from a list: no item of the menu, so not in `space-data.ts`. */}
        <Route path="task/:name" element={<DesignTaskPage />} />
        {/* The same board locked to a part of the tasks; a key apiece, so a person's move between them starts a fresh board. */}
        <Route path="templates" element={<TaskLinkRedirect><DesignBoard key="templates" scope="templates" /></TaskLinkRedirect>} />
        <Route path="video" element={<TaskLinkRedirect><DesignBoard key="video" scope="video" /></TaskLinkRedirect>} />
        <Route path="orders" element={<TaskLinkRedirect><DesignBoard key="order" scope="order" /></TaskLinkRedirect>} />
        <Route path="internal" element={<TaskLinkRedirect><DesignBoard key="internal" scope="internal" /></TaskLinkRedirect>} />
        <Route path="requests" element={<DesignRequests />} />
        <Route path="points" element={<DesignPoints />} />
        <Route path="overview" element={<DesignOverview />} />
        <Route path="catalog" element={<DesignCatalog />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
