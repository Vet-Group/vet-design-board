import { Route, Routes } from 'react-router-dom'
import { NotFound } from '@vet/ui'
import { DesignBoard } from './routes/design/board'
import { DesignCatalog } from './routes/design/catalog'
import { DesignOverview } from './routes/design/overview'
import { DesignPoints } from './routes/design/points'
import { DesignQueue } from './routes/design/queue'
import { DesignRequests } from './routes/design/requests'
import { DesignSpace } from './routes/design/space'
import { DesignTaskPage } from './routes/design/task'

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
        <Route path="board" element={<DesignBoard />} />
        <Route path="queue" element={<DesignQueue />} />
        {/* One task, opened from a list: no item of the menu, so not in `space-data.ts`. */}
        <Route path="task/:name" element={<DesignTaskPage />} />
        {/* The same board locked to a part of the tasks; a key apiece, so a person's move between them starts a fresh board. */}
        <Route path="templates" element={<DesignBoard key="templates" scope="templates" />} />
        <Route path="video" element={<DesignBoard key="video" scope="video" />} />
        <Route path="orders" element={<DesignBoard key="order" scope="order" />} />
        <Route path="internal" element={<DesignBoard key="internal" scope="internal" />} />
        <Route path="requests" element={<DesignRequests />} />
        <Route path="points" element={<DesignPoints />} />
        <Route path="overview" element={<DesignOverview />} />
        <Route path="catalog" element={<DesignCatalog />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
